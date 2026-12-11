import './route-test-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
// @ts-ignore Node executes the authored source through the test-only loader.
import { createGame, applyCommand } from '../lib/game.ts';
// @ts-ignore Node executes the authored source through the test-only loader.
import { configureMockStore, inspectMockStore } from './mock-store.ts';
import type { Session, StoredGame } from '../lib/store';
// Dynamic import ensures the mock loader is registered before route resolution.
// @ts-ignore Node executes the authored source through the test-only loader.
const { GET, POST } = await import('../app/api/game/route.ts');

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const hostToken = '1'.repeat(64);
const playerToken = '2'.repeat(64);
const viewerToken = '3'.repeat(64);
const expiresAt = () => Date.now() + 60 * 60 * 1000;
const viewer = (value: string, id = 'v1'): Session => ({ hash: hash(value), role: 'viewer', viewerId: id, expiresAt: expiresAt() });
function fixture(viewerCount = 0, roster = [{ name: 'Dummy A', contributed: 1 }, { name: 'Dummy B', contributed: 2 }]): StoredGame {
  const initial = createGame('dummy-event', 'TEST', roster, 1000);
  const state = applyCommand(initial, { type: 'start' }, { role: 'host' }, 1000, () => 0);
  state.revision = 12;
  state.paused = true;
  state.deadline = null;
  state.pauseRemaining = 18000;
  state.players[0].gift = 2;
  state.players[0].cards = ['steal'];
  state.players[0].position = 7;
  const sessions: Session[] = [
    { hash: hash(hostToken), role: 'host', expiresAt: expiresAt() },
    { hash: hash(playerToken), role: 'player', playerId: 'p1', expiresAt: expiresAt() },
    ...Array.from({ length: viewerCount }, (_, index) => viewer(String(index + 3).repeat(64))),
  ];
  return { revision: 12, state, history: [initial], auth: {
    hostCodeHash: hash('DUMMY-HOST'),
    playerCodes: state.players.map(({id, name}) => ({id, name, code: name.toUpperCase().replaceAll(' ', '-')})),
    viewers: [{ id: 'v1', name: 'Dummy projector', code: 'VIEW-DUMMY', enabled: true }],
    sessions,
  } };
}
function post(body: Record<string, unknown>, cookieToken?: string) {
  return POST(new Request('https://game.test/api/game', {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: 'game.test', origin: 'https://game.test',
      ...(cookieToken ? { cookie: `euno_session=${cookieToken}` } : {}),
    },
    body: JSON.stringify(body),
  }));
}
function login(cookieToken?: string) {
  return post({ type: 'viewerJoin', code: 'VIEW-DUMMY' }, cookieToken);
}

test('a host bank save survives unrelated live updates and protects edits from a second host screen', async () => {
  const initial = fixture();
  const original = initial.state.challengeBank[0];
  const revision = initial.revision;
  const concurrent = structuredClone(initial);
  concurrent.state.currentIndex = 1;
  concurrent.state.revision = ++concurrent.revision;
  configureMockStore(initial, {conflictOnceWith: concurrent});

  const mine = {...original, prompt: 'Which clue did the detective find?'};
  const save = (challenge: typeof original, previous: typeof original | null, expectedRevision = revision) =>
    post({type: 'command', expectedRevision, command: {type: 'saveChallenge', challenge, previous}}, hostToken);
  assert.equal((await save(mine, original)).status, 200);
  const saved = inspectMockStore().stored!;
  assert.equal(saved.state.currentIndex, 1);
  assert.equal(saved.revision, concurrent.revision + 1);
  assert.deepEqual(saved.state.challengeBank[0], mine);
  assert.deepEqual(saved.auth, initial.auth);

  const theirs = {...original, answer: 'A different answer from the other host.'};
  // Even a host who has polled the latest revision can still be editing an older draft.
  const conflict = await save(theirs, original, saved.revision);
  assert.equal(conflict.status, 409);
  assert.deepEqual((await conflict.json()).game.challengeBank[0], mine);
  assert.equal((await save(mine, original)).status, 200);
  assert.equal(inspectMockStore().stored!.revision, saved.revision);

  const added = {...original, id: 'new-fixture-clue', prompt: 'Another clue'};
  assert.equal((await save(added, null)).status, 200);
  assert.equal((await save(added, null)).status, 200);
  assert.equal((await save({...added, duration: 31}, null)).status, 409);
  assert.equal(inspectMockStore().stored!.state.challengeBank.filter(clue => clue.id === added.id).length, 1);
});

test('only the host may edit the challenge bank, including while a live clue awaits its timer tick', async () => {
  const stored = fixture(1);
  stored.state.paused = false;
  stored.state.pauseRemaining = null;
  stored.state.turnStatus = 'challenge';
  stored.state.challenge = structuredClone(stored.state.challengeBank[0]);
  stored.state.deadline = Date.now() - 1000;
  configureMockStore(stored);
  const original = stored.state.challenge;
  const edited = { ...original, prompt: 'Who left the map?', answer: 'The cartographer', duration: 14 };
  const save = (challenge: typeof edited, token?: string) => post({
    type: 'command', expectedRevision: stored.revision, command: { type: 'saveChallenge', challenge },
  }, token);
  assert.equal((await save(edited, playerToken)).status, 403);
  assert.equal((await save(edited, viewerToken)).status, 403);
  assert.equal((await save(edited)).status, 401);
  for (const change of [{prompt: ' '}, {answer: ''}, {duration: 0}, {id: ''}]) {
    assert.equal((await save({...edited, ...change}, hostToken)).status, 400);
  }
  assert.deepEqual(inspectMockStore().stored, stored);
  const response = await save(edited, hostToken);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).game.challenge, original);
  const after = inspectMockStore().stored!;
  assert.deepEqual(after.state, { ...stored.state, revision: stored.revision + 1, challengeBank: [edited, ...stored.state.challengeBank.slice(1)] });
  assert.deepEqual(after.auth, stored.auth);
  for (const token of [playerToken, viewerToken]) {
    const projection = await (await GET(new Request('https://game.test/api/game', {
      headers: { cookie: 'euno_session=' + token },
    }))).json();
    assert.equal(projection.game.turnStatus, 'awaiting-verdict');
    assert.equal(projection.game.challenge.prompt, original.prompt);
    assert.equal(projection.game.challenge.answer, undefined);
    assert.equal(projection.game.challengeBank[0].answer, undefined);
  }
});

function cardRoom() {
  const stored = fixture();
  const roster = ['Guard', 'Third', 'Second', 'Fourth', 'Other'].map((name, i) => ({name, contributed: i + 1}));
  const s = applyCommand(createGame('fifo-game', 'TEST', roster, 4000), {type: 'start'}, {role: 'host'}, 5000, () => .22);
  // No exchange in this chain gives anyone their own contribution.
  [4, 5, 2, 3, 1].forEach((gift, i) => { s.players[i].gift = gift; s.players[i].allocation = gift; });
  s.players[0].cards = ['firewall']; s.players[2].cards = ['steal', 'steal'];
  s.players[1].cards = ['steal']; s.players[3].cards = ['steal']; s.round = 2;
  s.deadline = null;
  stored.state = s; stored.history = [];
  const tokens = roster.map((_, i) => String(i + 2).repeat(64));
  stored.auth.sessions = [stored.auth.sessions[0], ...tokens.map((token, i) => ({
    role: 'player' as const, playerId: s.players[i].id, hash: hash(token), expiresAt: expiresAt()
  }))];
  return {stored, tokens};
}
function cardIntent(s: StoredGame, action: 'steal'|'request', targetId: string|null) {
  return {type: 'command', command: {type: action, targetId}, expectedRevision: s.revision,
    cardIntent: {id: crypto.randomUUID(), gameId: s.state.id, startedAt: s.state.log[0].at,
      round: s.state.round, phase: s.state.phase}};
}

test('card submissions from the same snapshot process off-turn in receipt order, with no duplicate on retry', async () => {
  const {stored,tokens} = cardRoom(); configureMockStore(stored);
  const first = cardIntent(stored, 'steal', 'p1');
  assert.equal((await post(first, tokens[2])).status, 200);
  assert.equal((await post(first, tokens[2])).status, 200);
  assert.equal(inspectMockStore().counts.successfulCommits, 1);
  assert.equal((await post(cardIntent(stored, 'steal', 'p1'), tokens[1])).status, 200);
  assert.equal((await post(cardIntent(stored, 'steal', 'p1'), tokens[3])).status, 200);
  const result = inspectMockStore().stored!;
  assert.equal(result.state.currentIndex, 0);
  assert.deepEqual(result.state.players.map(p => p.gift), [3,4,2,5,1]);
  assert.deepEqual(result.state.players[0].cards, []);
  assert.deepEqual(result.state.players[2].cards, ['steal']);
  assert.deepEqual(result.state.players[0].swapNotices?.map(n => [n.status,n.received]),
    [['blocked',4],['swapped',5],['swapped',3]]);
  assert.equal((await post(cardIntent(stored, 'steal', 'p1'), tokens[2])).status, 409);
  assert.equal((await post({type:'undo', expectedRevision:result.revision},hostToken)).status,200);
  assert.equal((await post(first, tokens[2])).status,409);
  assert.equal(inspectMockStore().stored!.state.players[0].gift,5);
});

test('card intents validate player, event, and current phase and do not grant host commands', async () => {
  const {stored,tokens} = cardRoom(); configureMockStore(stored);
  const body = cardIntent(stored,'steal','p1');
  for (const [overrides,token,status] of [
    [{}, undefined, 401], [{},hostToken,403], [{command:{type:'finish'}},tokens[1],400],
    [{cardIntent:{...body.cardIntent,startedAt:10}},tokens[1],409],
    [{cardIntent:{...body.cardIntent,phase:'final-window'}},tokens[1],409],
    [{cardIntent:{...body.cardIntent,round:1}},tokens[1],409],
  ] as const) assert.equal((await post({...body,...overrides},token)).status,status);
  assert.equal(inspectMockStore().counts.successfulCommits,0);
});

test('the projector and players receive the same Steal recap when the host advances to the next round', async () => {
  const {stored,tokens} = cardRoom();
  const projectorToken = '9'.repeat(64);
  stored.auth.sessions.push(viewer(projectorToken));
  stored.state.currentIndex = 4;
  stored.state.players[4].gift = null;
  configureMockStore(stored);
  async function read(token: string) {
    const res = await GET(new Request('https://game.test/api/game', {headers:{cookie:'euno_session=' + token}}));
    assert.equal(res.status, 200);
    return (await res.json()).game;
  }
  const blocked = cardIntent(stored, 'steal', 'p1');
  assert.equal((await post(blocked, tokens[2])).status, 200);
  assert.equal((await post(blocked, tokens[2])).status, 200);
  assert.equal((await post(cardIntent(stored, 'steal', 'p1'), tokens[1])).status, 200);
  const before = await read(projectorToken);
  assert.equal(before.stealRecap, null);
  assert.equal(before.roundSteals, undefined);
  assert.ok(before.players.every((p:Record<string,unknown>) => p.swapNotices === undefined));
  assert.equal((await read(tokens[0])).players[0].swapNotices.length, 2);

  const revision = () => inspectMockStore().stored!.revision;
  assert.equal((await post({type:'command',command:{type:'next'},expectedRevision:revision()},hostToken)).status,200);
  const released = await read(projectorToken);
  assert.equal(released.round, 3);
  assert.equal(released.stealRecap.round, 2);
  assert.deepEqual(released.stealRecap.entries.map((e:Record<string,unknown>) =>
    [e.actor,e.target,e.status,e.actorGift,e.targetGift]),
    [['Second','Guard','blocked',2,4],['Third','Guard','swapped',5,4]]);
  assert.deepEqual((await read(tokens[4])).stealRecap, released.stealRecap);
  assert.equal((await post({type:'undo',expectedRevision:revision()},hostToken)).status,200);
  assert.equal((await read(projectorToken)).stealRecap, null);
});

test('final requests from different players with one snapshot are accepted and automatically settled in FIFO order', async () => {
  const {stored,tokens} = cardRoom(); stored.state.phase='final-window'; stored.state.deadline=Date.now()+120_000;
  configureMockStore(stored);
  for (const index of [2,1,3]) assert.equal((await post(cardIntent(stored,'request','p1'),tokens[index])).status,200);
  const queued=inspectMockStore().stored!;
  assert.deepEqual(queued.state.requestOrder,['p3','p2','p4']);
  assert.equal((await post({type:'command',expectedRevision:queued.revision,command:{type:'closeFinal'}},hostToken)).status,200);
  const s=inspectMockStore().stored!.state;
  assert.deepEqual(s.resolutions.map(r=>[r.playerId,r.status]),[['p3','blocked'],['p2','swapped'],['p4','swapped']]);
  assert.deepEqual(s.players.map(p=>p.gift),[3,4,2,5,1]);
});

test('an older open tab cannot have its latest card submission overwritten by a delayed request', async () => {
  const {stored,tokens} = cardRoom();
  stored.state.phase = 'final-window';
  stored.state.deadline = Date.now() + 120_000;
  configureMockStore(stored);
  const delayed = cardIntent(stored, 'request', 'p5');
  const prior = {type: 'command', expectedRevision: stored.revision, command: {type: 'request', targetId: 'p1'}};
  assert.equal((await post(prior, tokens[1])).status, 200);
  assert.equal((await post(delayed, tokens[1])).status, 409);
  assert.deepEqual(inspectMockStore().stored!.state.requests, {p2:'p1'});
});

test('a late card submission closes the final window and returns the already queued results', async () => {
  const {stored,tokens} = cardRoom();
  Object.assign(stored.state, {phase:'final-window', deadline: Date.now() - 1, requests:{p2:'p1'}, requestOrder:['p2']});
  configureMockStore(stored);
  const response = await post(cardIntent(stored, 'request', 'p1'), tokens[3]);
  assert.equal(response.status, 409);
  const view = await response.json();
  assert.equal(view.game.phase, 'resolving');
  assert.deepEqual(view.game.resolutions.map((row: {playerId:string;status:string}) => [row.playerId,row.status]), [['p2','blocked']]);
  assert.deepEqual(inspectMockStore().stored!.state.requests, {p2:'p1'});
});

test('52 simultaneous players each get one usable personal session on their first submission', async () => {
  const roster = Array.from({length: 52}, (_, i) => ({name: 'Detective ' + (i + 1), contributed: i + 1}));
  const before = fixture(1, roster);
  before.auth.sessions = before.auth.sessions.filter(session => session.role !== 'player');
  configureMockStore(before);

  const replies = await Promise.all(before.auth.playerCodes.map(({code}) => post({type: 'join', code})));
  const cookies = replies.map(reply => {
    assert.equal(reply.status, 200);
    const cookie = reply.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie && /^euno_session=[a-f0-9]{64}$/.test(cookie));
    return cookie;
  });
  assert.equal(new Set(cookies).size, roster.length);
  const views = await Promise.all(cookies.map(async cookie => {
    const response = await GET(new Request('https://game.test/api/game', {headers: {cookie}}));
    assert.equal(response.status, 200);
    return response.json();
  }));
  assert.deepEqual(views.map(view => [view.role, view.playerId]), before.auth.playerCodes.map(({id}) => ['player', id]));

  const after = inspectMockStore().stored!;
  assert.equal(after.revision, before.revision + roster.length);
  assert.deepEqual(after.history, before.history);
  assert.deepEqual(after.state, {...before.state, revision: after.revision});
  assert.deepEqual({...after.auth, sessions: before.auth.sessions}, before.auth);
  assert.deepEqual(after.auth.sessions.filter(session => session.role !== 'player'), before.auth.sessions);
  assert.equal(after.auth.sessions.length, before.auth.sessions.length + roster.length);
});

test('route rejects a full viewer account without changing its cookie or stored game', async () => {
  const before = fixture(3);
  configureMockStore(before);
  const response = await login(hostToken);
  assert.equal(response.status, 409);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.match((await response.json()).error, /device limit/);
  const after = inspectMockStore();
  assert.deepEqual(after.stored, before);
  assert.equal(after.counts.commitAttempts, 0);
  assert.equal(after.counts.successfulCommits, 0);
  assert.equal(after.counts.initializations, 0);
});

test('allowed route admission preserves host/player authority and all game progress', async () => {
  const before = fixture(2);
  configureMockStore(before);
  const response = await login(hostToken);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).role, 'viewer');
  const cookie = response.headers.get('set-cookie') || '';
  assert.match(cookie, /^euno_session=[a-f0-9]{64}; HttpOnly; SameSite=Lax;/);
  const after = inspectMockStore();
  assert.equal(after.counts.successfulCommits, 1);
  assert.equal(after.stored!.revision, before.revision + 1);
  assert.deepEqual(after.stored!.state, { ...before.state, revision: before.revision + 1 });
  assert.deepEqual(after.stored!.history, before.history);
  assert.deepEqual(after.stored!.auth.playerCodes, before.auth.playerCodes);
  assert.deepEqual(after.stored!.auth.viewers, before.auth.viewers);
  assert.equal(after.stored!.auth.hostCodeHash, before.auth.hostCodeHash);
  assert.deepEqual(after.stored!.auth.sessions.slice(0, before.auth.sessions.length), before.auth.sessions);
  assert.equal(after.stored!.auth.sessions.length, before.auth.sessions.length + 1);
});

test('a concurrent admission that fills the last slot preserves the other viewer session', async () => {
  const before = fixture(2);
  const concurrent = structuredClone(before);
  concurrent.revision++;
  concurrent.state.revision = concurrent.revision;
  concurrent.auth.sessions.push(viewer('6'.repeat(64)));
  configureMockStore(before, { conflictOnceWith: concurrent });
  const response = await login();
  assert.equal(response.status, 409);
  assert.equal(response.headers.get('set-cookie'), null);
  const after = inspectMockStore();
  assert.equal(after.counts.commitAttempts, 1);
  assert.equal(after.counts.successfulCommits, 0);
  assert.equal(after.counts.loads, 2);
  assert.deepEqual(after.stored, concurrent);
});

test('a viewer invitation revoked during sign-in cannot open a session', async () => {
  const before = fixture();
  const revoked = structuredClone(before);
  revoked.auth.viewers![0].enabled = false;
  revoked.state.revision = ++revoked.revision;
  configureMockStore(before, {conflictOnceWith: revoked});

  const response = await login();
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.deepEqual(inspectMockStore().stored, revoked);
});

test('same-principal route login rotates only that presented device at capacity', async () => {
  const before = fixture(3);
  configureMockStore(before);
  const response = await login(viewerToken);
  assert.equal(response.status, 200);
  const after = inspectMockStore().stored!;
  const token = response.headers.get('set-cookie')!.match(/^euno_session=([a-f0-9]{64});/)![1];
  assert.equal(after.auth.sessions.length, before.auth.sessions.length);
  assert.equal(after.auth.sessions.some(session => session.hash === hash(viewerToken)), false);
  assert.equal(after.auth.sessions.filter(session => session.hash === hash(token)).length, 1);
  assert.deepEqual(after.auth.sessions.slice(0, -1), before.auth.sessions.filter(session => session.hash !== hash(viewerToken)));
  assert.deepEqual(after.history, before.history);
  assert.deepEqual(after.state, { ...before.state, revision: before.revision + 1 });
});

test('legacy collections above the old global tail retain every unrelated active session', async () => {
  const before = fixture();
  const expiration = expiresAt();
  before.auth.sessions = [
    ...Array.from({ length: 999 }, (_, index): Session => ({ hash: hash(`legacy-host-${index}`), role: 'host', expiresAt: expiration })),
    { hash: hash(playerToken), role: 'player', playerId: 'p1', expiresAt: expiration },
  ];
  configureMockStore(before);
  const response = await login();
  assert.equal(response.status, 200);
  const after = inspectMockStore().stored!;
  assert.equal(after.auth.sessions.length, 1001);
  assert.deepEqual(after.auth.sessions.slice(0, 1000), before.auth.sessions);
  assert.deepEqual(after.history, before.history);
  assert.deepEqual(after.state, { ...before.state, revision: before.revision + 1 });
});

const pickup = { type: 'setPickup', playerId: 'p1', gift: 2, collected: true };

function finalFixture(): StoredGame {
  const stored = fixture(1);
  const host = {role: 'host' as const};
  for (const type of ['resume', 'recovery', 'openFinal', 'closeFinal', 'finish']) {
    stored.state = applyCommand(stored.state, {type}, host, 2000);
  }
  stored.revision = stored.state.revision;
  return stored;
}

test('the pickup checklist accepts legacy finished games, stays private and can correct or undo a handover', async () => {
  const before = finalFixture();
  assert.equal(before.state.pickups, undefined);
  configureMockStore(before);
  const send = (command: Record<string, unknown>, token = hostToken) =>
    post({type: 'command', command, expectedRevision: inspectMockStore().stored!.revision}, token);
  assert.equal((await send(pickup, playerToken)).status, 403);
  assert.equal((await send(pickup, viewerToken)).status, 403);
  for (const change of [{gift: 1}, {collected: 'true'}, {playerId: 'missing'}]) {
    assert.equal((await send({...pickup, ...change})).status, 400);
  }
  assert.equal(inspectMockStore().counts.successfulCommits, 0);
  const result = await (await send(pickup)).json();
  assert.deepEqual(result.game.pickups, {p1: 2});
  assert.deepEqual(inspectMockStore().stored!.state, {...before.state, revision: before.revision + 1, pickups: {p1: 2}});
  assert.deepEqual(inspectMockStore().stored!.auth, before.auth);
  assert.equal((await send(pickup)).status, 200);
  assert.equal(inspectMockStore().counts.successfulCommits, 1);
  for (const token of [hostToken, playerToken, viewerToken]) {
    const state = await (await GET(new Request('https://game.test/api/game', {
      headers: {cookie: 'euno_session=' + token},
    }))).json();
    assert.deepEqual(state.game.pickups, token === hostToken ? {p1: 2} : undefined);
  }
  const corrected = await (await send({...pickup, collected: false})).json();
  assert.deepEqual(corrected.game.pickups, {});
  const undo = () => post({type: 'undo', expectedRevision: inspectMockStore().stored!.revision}, hostToken);
  assert.deepEqual((await (await undo()).json()).game.pickups, {p1: 2});
  assert.equal((await (await undo()).json()).game.pickups, undefined);
  await send(pickup);
  const restarted = await (await send({type: 'restart', confirmation: 'RESTART'})).json();
  assert.equal(restarted.game.phase, 'lobby');
  assert.equal(restarted.game.pickups, undefined);
  assert.equal(restarted.canUndo, false);
});

test('pickup requests require final ownership and cannot overwrite a newer host checklist', async () => {
  const active = fixture();
  active.state.paused = false;
  configureMockStore(active);
  assert.equal((await post({type: 'command', expectedRevision: active.revision, command: pickup}, hostToken)).status, 400);
  assert.deepEqual(inspectMockStore().stored, active);

  const before = finalFixture();
  const concurrent = structuredClone(before);
  concurrent.state = applyCommand(before.state, {...pickup, playerId: 'p2', gift: 1}, {role: 'host'});
  concurrent.revision = concurrent.state.revision;
  concurrent.history.push(before.state);
  configureMockStore(before, {conflictOnceWith: concurrent});
  const response = await post({type: 'command', expectedRevision: before.revision, command: pickup}, hostToken);
  assert.equal(response.status, 409);
  assert.deepEqual((await response.json()).game.pickups, {p2: 1});
  assert.deepEqual(inspectMockStore().stored, concurrent);
  const retry = await post({type: 'command', expectedRevision: concurrent.revision, command: pickup}, hostToken);
  assert.equal(retry.status, 200);
  assert.deepEqual((await retry.json()).game.pickups, {p1: 2, p2: 1});
});
