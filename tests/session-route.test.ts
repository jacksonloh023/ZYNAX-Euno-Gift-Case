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
function fixture(viewerCount = 0): StoredGame {
  const initial = createGame('dummy-event', 'TEST', [{ name: 'Dummy A', contributed: 1 }, { name: 'Dummy B', contributed: 2 }], 1000);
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
    playerCodes: [{ id: 'p1', name: 'Dummy A', code: 'DUMMY-A' }, { id: 'p2', name: 'Dummy B', code: 'DUMMY-B' }],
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

test('a CAS conflict reloads capacity and never overwrites a concurrent session', async () => {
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
