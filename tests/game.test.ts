import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Native Node strip-types resolves the TypeScript source directly.
import { createGame, applyCommand, publicView, readyCardCount, hasPendingFinalRequests, SPACE_TYPES, ROLL_DURATION_MS } from '../lib/game.ts';
import type { State, StealRecapEntry } from '../lib/game.ts';
const host = { role: 'host' as const };
const player = (playerId: string) => ({ role: 'player' as const, playerId });
const roster = (n = 4) => Array.from({ length: n }, (_, i) => ({ name: 'Detective ' + (i + 1), contributed: i + 1 }));
function random(seed: number) { return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }; }
function completedRoll(s:State,actor:{role:'player';playerId:string},now:number,rng:()=>number):State {const rolling=applyCommand(s,{type:'roll'},actor,now,rng);return applyCommand(rolling,{type:'tick'},host,rolling.deadline!,rng);}
function started(n = 4): State { return applyCommand(createGame('case', 'EUNO', roster(n), 0), { type: 'start' }, host, 1000, random(17)); }
function run(s: State, type: string, fields: Record<string, unknown> = {}, now = 2000): State { return applyCommand(s, { type, ...fields }, host, s.rollEvent&&s.turnStatus!=='rolling'?Math.max(now,s.rollEvent.revealAt+100):now, random(19)); }
function gifted(): State {
  const s = started();
  s.players.forEach((p, i) => { p.allocation = [2, 3, 4, 1][i]; p.gift = p.allocation; p.cards = ['steal']; });
  s.turnStatus = 'card-action'; s.heistFromRound = 1; return s;
}
function final(): State { return run(run(gifted(), 'recovery'), 'openFinal'); }

test('board has exactly six vaults, four challenges and two glitches', () => {
  assert.equal(SPACE_TYPES.length, 12);
  for (const [kind, count] of [['vault', 6], ['challenge', 4], ['glitch', 2]] as const) assert.equal(SPACE_TYPES.filter(x => x === kind).length, count);
});
test('53 unique no-own-gift allocations hold across 100 random seeds', () => {
  for (let seed = 0; seed < 100; seed++) {
    const s = applyCommand(createGame('case', 'ROOM', roster(53), 0), { type: 'start' }, host, 1, random(seed));
    assert.equal(new Set(s.players.map(p => p.allocation)).size, 53);
    for (const p of s.players) { assert.notEqual(p.allocation, p.contributed); assert.equal(p.gift, null); }
    assert.deepEqual(s.players.map(p => p.id), roster(53).map((_, i) => 'p' + (i + 1)));
  }
  assert.equal(started(200).players.length, 200);
});
test('lobby validation, immutable commands and event pacing defaults', () => {
  assert.throws(() => createGame('x', 'X', [{ name: 'A', contributed: 1 }, { name: 'B', contributed: 1 }]), /unique/);
  assert.throws(() => run(createGame('x', 'X', roster(1)), 'start'), /At least two/);
  const s = createGame('x', 'X', roster(), 0);
  assert.deepEqual(s.settings, { turnSeconds: 18, challengeSeconds: 8, finalSeconds: 120 });
  assert.throws(() => applyCommand(s, { type: 'start' }, player('p1')), /host/);
  const next = run(s, 'settings', { maxRounds: 7, challengeSeconds: 3 });
  assert.equal(s.maxRounds, 5); assert.equal(next.maxRounds, 7);
  assert.ok(next.challengeBank.every(c => c.duration === 3));
  assert.throws(() => run(next, 'settings', { maxRounds: -1 }), /integer/);
  assert.throws(() => run(started(), 'setRoster', { roster: roster() }), /unavailable/);
});
test('challenge expiry waits for a host verdict and cannot be bypassed or auto-failed', () => {
  let s = completedRoll(started(), player('p1'), 2000, () => 0);
  assert.equal(s.turnStatus, 'challenge'); const deadline = s.deadline!;
  s = run(s, 'tick', {}, deadline + 1);
  assert.equal(s.turnStatus, 'awaiting-verdict'); assert.equal(s.players[0].gift, null);
  assert.throws(() => run(s, 'next'), /unresolved/);
  assert.throws(() => run(s, 'recovery'), /unresolved/);
  assert.throws(() => applyCommand(s, { type: 'verdict', result: 'pass' }, player('p1')), /host/);
  assert.throws(() => applyCommand(s, { type: 'roll' }, player('p1')), /roll once/);
  s = run(s, 'verdict', { result: 'pass' }, deadline + 50000);
  assert.equal(s.players[0].gift, s.players[0].allocation);
});
test('editing the bank retains the live clue and timer, and the next draw uses the saved version', () => {
  const live = completedRoll(started(), player('p1'), 2000, () => 0);
  const replacement = { ...live.challenge!, prompt: 'Find the next witness.', answer: 'Euno', duration: 17 };
  const saved = applyCommand(live, { type: 'saveChallenge', challenge: replacement }, host, live.deadline! + 1);
  assert.deepEqual(saved, { ...live, revision: live.revision + 1, challengeBank: [replacement, ...live.challengeBank.slice(1)] });
  assert.deepEqual(publicView(saved, undefined, true).challenge, live.challenge);
  assert.equal(publicView(saved, 'p1').challenge.answer, undefined);
  assert.ok(!JSON.stringify(publicView(saved)).includes('"answer"'));
  const verdict = applyCommand(saved, { type: 'verdict', result: 'fail' }, host, 14000);
  const next = applyCommand(verdict, { type: 'next' }, host, 14001);
  const rolling = applyCommand(next, { type: 'roll' }, player('p2'), 14002, () => 0.35);
  const drawn = applyCommand(rolling, { type: 'tick' }, host, rolling.deadline!, () => 0);
  assert.deepEqual(drawn.challenge, replacement);
  assert.equal(drawn.deadline, rolling.deadline! + 17000);
});
test('hosts can add bank entries while paused, rolling, or in a later phase without playing the game', () => {
  const lobby = createGame('case', 'ROOM', roster(), 0);
  const rolling = applyCommand(started(), { type: 'roll' }, player('p1'), 2000, () => 0);
  const paused = applyCommand(rolling, { type: 'pause' }, host, 2800);
  const recovery = run(started(), 'recovery');
  const window = run(recovery, 'openFinal');
  const closed = run(window, 'closeFinal');
  const finished = run(closed, 'finish');
  const challenge = { id: 'bonus', prompt: 'Who found the missing key?', answer: 'Euno', duration: 12 };
  const command = { type: 'saveChallenge', challenge };
  for (const snapshot of [lobby, paused, rolling, recovery, window, closed, finished]) {
    const saved = applyCommand(snapshot, command, host, 500000);
    assert.deepEqual(saved, { ...snapshot, revision: snapshot.revision + 1, challengeBank: [...snapshot.challengeBank, challenge] });
    assert.equal(applyCommand(saved, command, host), saved);
  }
  const saved = applyCommand(paused, command, host);
  const restarted = applyCommand(saved, { type: 'restart', confirmation: 'RESTART' }, host);
  assert.deepEqual(restarted.challengeBank, saved.challengeBank);
});
test('failed challenges give no gift and no reroll in the same turn', () => {
  let s = completedRoll(started(), player('p1'), 2000, () => 0);
  s = run(s, 'verdict', { result: 'fail' });
  assert.equal(s.players[0].gift, null);
  assert.throws(() => applyCommand(s, { type: 'roll' }, player('p1')), /roll once/);
  assert.equal(run(s, 'next').currentIndex, 1);
});
test('privacy removes all sealed allocations, answers and other players cards', () => {
  const s = gifted(); s.players[1].cards = ['steal', 'firewall'];
  s.challenge = { id: 'secret', prompt: 'A question', answer: 'UNIQUE_SECRET_ANSWER', duration: 8 }; s.challengeBank = [s.challenge];
  const own = publicView(s, 'p1');
  assert.deepEqual(own.players[0].cards, ['steal']); assert.equal(own.players[1].cards, undefined); assert.equal(own.players[1].cardCount, 2);
  assert.ok(own.players.every((p: Record<string, unknown>) => !Object.hasOwn(p, 'allocation')));
  assert.ok(!JSON.stringify(own).includes('UNIQUE_SECRET_ANSWER'));
  assert.ok(publicView(s).players.every((p: Record<string, unknown>) => !Object.hasOwn(p, 'cards')));
  assert.equal(publicView(s, undefined, true).challenge.answer, 'UNIQUE_SECRET_ANSWER');
  own.players[0].name = 'Changed'; assert.notEqual(s.players[0].name, 'Changed');
});
test('rolls require the current ungifted player; gifted players keep scheduled card turns', () => {
  assert.throws(() => applyCommand(started(), { type: 'roll' }, player('p2')), /another detective/);
  const g = gifted();
  assert.throws(() => applyCommand(g, { type: 'roll' }, player('p1')), /without a gift/);
  const next = run(g, 'next');
  assert.equal(next.currentIndex, 1); assert.equal(next.turnStatus, 'card-action');
  assert.throws(() => applyCommand(next, { type: 'roll' }, player('p2')), /without a gift/);
});
test('glitches keep gifts pending and cap hands at two cards', () => {
  let s = started(); s.boardPosition = 2; s.players[0].cards = ['steal', 'firewall'];
  s = completedRoll(s, player('p1'), 2000, () => 0);
  assert.equal(s.players[0].gift, null); assert.equal(s.players[0].cards.length, 2); assert.equal(s.turnStatus, 'ready');
});

test('a valid Steal immediately swaps current gifts and preserves independent turns; invalid attempts cost nothing', () => {
  let s = gifted(); const original = structuredClone(s);
  assert.throws(() => applyCommand(s, { type: 'steal', targetId: 'p1' }, player('p1')), /another detective/);
  assert.deepEqual(s, original);
  s = applyCommand(s, { type: 'steal', targetId: 'p3' }, player('p1'), 2000);
  assert.deepEqual(s.players.map(p => p.gift), [4, 3, 2, 1]); assert.deepEqual(s.lockedGifts, []);
  assert.equal(s.players[0].cards.length, 0);
  s = applyCommand(s, {type:'steal',targetId:'p1'}, player('p2'), 2020);
  assert.deepEqual(s.players.map(p => p.gift), [3,4,2,1]);
  assert.equal(s.currentIndex, 0); assert.equal(s.turnStatus, 'card-action');
});
test('Firewall consumes one of each card, blocks swapping, and creates no locks', () => {
  let s = gifted(); s.players[2].cards = ['firewall', 'firewall']; s.players[0].cards = ['steal', 'steal'];
  s = applyCommand(s, { type: 'steal', targetId: 'p3' }, player('p1'), 2000);
  assert.deepEqual(s.players.map(p => p.gift), [2, 3, 4, 1]);
  assert.deepEqual(s.players[0].cards, ['steal']); assert.deepEqual(s.players[2].cards, ['firewall']); assert.deepEqual(s.lockedGifts, []);
  s = applyCommand(s, {type:'steal',targetId:'p3'}, player('p1'), 2010);
  assert.deepEqual(s.players[2].cards, []); assert.deepEqual(s.players[0].cards, []);
  assert.throws(() => applyCommand(s, {type:'steal',targetId:'p3'}, player('p1')), /active Steal/);
});
test('newly drawn cards mature automatically in the next round, and a legacy held card remains ready', () => {
  let s = started(); s.boardPosition = 2;
  s = completedRoll(s, player('p1'), 2000, () => 0);
  assert.deepEqual(s.players[0].cards, ['steal']); assert.deepEqual(s.players[0].pendingCards, ['steal']);
  for (const [i, p] of s.players.entries()) p.gift = i === 3 ? null : [2,3,4][i];
  assert.throws(() => applyCommand(s, {type:'steal',targetId:'p3'}, player('p1')), /active Steal/);
  s.players[2].cards = ['firewall','firewall']; s.players[2].pendingCards = ['firewall'];
  assert.equal(readyCardCount(s.players[2],'firewall'),1);
  assert.equal(publicView(s,'p2').players[2].pendingCards, undefined);
  for (let i = 0; i < 4; i++) s = run(s, 'next');
  assert.equal(s.round, 2); assert.equal(s.heistFromRound, null);
  assert.equal(readyCardCount(s.players[0],'steal'),1); assert.equal(readyCardCount(s.players[2],'firewall'),2);
  s = applyCommand(s, {type:'steal',targetId:'p3'}, player('p1'));
  assert.deepEqual(s.players[2].cards,['firewall']); assert.equal(s.players[0].gift,2);
});
test('round limit reveals all pending gifts without new cards or rolls', () => {
  let s = started(53); s.maxRounds = 1; const beforeCards = s.players.map(p => [...p.cards]);
  for (let i = 0; i < 53; i++) s = run(s, 'next');
  assert.equal(s.phase, 'recovery'); assert.ok(s.players.every(p => p.gift === p.allocation));
  assert.equal(new Set(s.players.map(p => p.gift)).size, 53); assert.deepEqual(s.players.map(p => p.cards), beforeCards);
  assert.throws(() => applyCommand(s, { type: 'roll' }, player('p1')), /unavailable/);
});
test('all-gifted players finish the current round; host recovery remains a cutoff override', () => {
  let s = gifted();
  assert.throws(() => run(s, 'openFinal'), /unavailable/);
  for (let i = 1; i <= 3; i++) { s = run(s, 'next'); assert.equal(s.phase, 'board'); assert.equal(s.currentIndex, i); }
  s = run(s, 'next'); assert.equal(s.phase, 'recovery');
  assert.equal(run(started(), 'recovery').phase, 'recovery');
});
test('final requests can replace/cancel privately, then freeze at the exact deadline', () => {
  let s = final(); assert.equal(s.deadline, 122000);
  s = applyCommand(s, { type: 'request', targetId: 'p3' }, player('p1'), 3000);
  s = applyCommand(s, { type: 'request', targetId: 'p4' }, player('p1'), 4000);
  assert.deepEqual(s.requests, { p1: 'p4' }); assert.deepEqual(publicView(s, 'p2').requests, {});
  s = applyCommand(s, { type: 'request', targetId: null }, player('p1'), 5000); assert.deepEqual(s.requests, {});
  s = applyCommand(s, { type: 'request', targetId: 'p3' }, player('p1'), 6000);
  assert.throws(() => applyCommand(s, { type: 'request', targetId: null }, player('p1'), 122000), /unavailable|closed/);
  s = run(s, 'tick', {}, 122000); assert.equal(s.phase, 'resolving');
  assert.throws(() => applyCommand(s, { type: 'request', targetId: 'p4' }, player('p1'), 122001), /unavailable/);
  assert.equal(s.resolutions.length,1);
  assert.equal(run(s, 'finish').phase,'finished');
});
function queueFixture() {
  const s = started(6);
  for (const [index,p] of s.players.entries()) {
    p.allocation = [5,3,4,6,2,1][index]; p.gift = p.allocation;
    p.cards = p.id === 'p1' ? ['firewall'] : ['steal'];
  }
  return s;
}
test('a board round publishes its FIFO Steals only on handoff to the next round', () => {
  let s = queueFixture();
  s.players[5].gift = null; // A second board round will be needed.
  const originalLog = structuredClone(s.log);
  for (const id of ['p3', 'p2', 'p4']) {
    s = applyCommand(s, { type: 'steal', targetId: 'p1' }, player(id), 2200);
  }
  for (const detective of [undefined, 'p1', 'p5']) {
    const view = publicView(s, detective);
    assert.equal(view.stealRecap, null);
    assert.equal(Object.hasOwn(view, 'roundSteals'), false);
    assert.deepEqual(view.log, originalLog);
  }
  assert.equal(publicView(s, 'p1').players[0].swapNotices.length, 3);
  assert.equal(publicView(s, undefined, true).log.length, originalLog.length + 3);
  for (let i = 1; i < s.players.length; i++) s = run(s, 'next');
  assert.equal(publicView(s).stealRecap, null);
  const beforeBoundary = s;
  s = run(s, 'next');
  const recap = publicView(s).stealRecap;
  assert.equal(s.round, 2);
  assert.equal(recap.round, 1);
  const expected = [
    { actor: 'Detective 3', target: 'Detective 1', status: 'blocked', actorGift: 4, targetGift: 5 },
    { actor: 'Detective 2', target: 'Detective 1', status: 'swapped', actorGift: 3, targetGift: 5 },
    { actor: 'Detective 4', target: 'Detective 1', status: 'swapped', actorGift: 6, targetGift: 3 },
  ];
  assert.deepEqual(recap.entries.map(({id, ...entry}: StealRecapEntry) => entry), expected);
  assert.equal(new Set(recap.entries.map((entry: StealRecapEntry) => entry.id)).size, 3);
  s = applyCommand(s, { type: 'steal', targetId: 'p2' }, player('p5'), 2250);
  const reloaded = JSON.parse(JSON.stringify(run(s, 'pause')));
  assert.deepEqual(publicView(reloaded, 'p1').stealRecap, recap);
  assert.deepEqual(publicView(reloaded, undefined, true).stealRecap, recap);
  assert.equal(publicView(beforeBoundary).stealRecap, null);
  assert.deepEqual(publicView(run(beforeBoundary, 'next')).stealRecap, recap);
  assert.equal(publicView(run(s, 'restart', { confirmation: 'RESTART' })).stealRecap, null);
});
test('only the last board round is published at recovery, and final exchanges leave it frozen', () => {
  let s = queueFixture();
  s = applyCommand(s, { type: 'steal', targetId: 'p1' }, player('p3'), 2200);
  for (let i = 0; i < s.players.length; i++) s = run(s, 'next');
  assert.equal(s.phase, 'recovery');
  const recap = publicView(s).stealRecap;
  assert.equal(recap.round, 1);
  assert.equal(recap.entries.length, 1);
  s = run(run(s, 'recovery'), 'openFinal');
  s = applyCommand(s, { type: 'request', targetId: 'p1' }, player('p2'), 2300);
  s = run(run(s, 'closeFinal', {}, 2400), 'finish');
  assert.equal(s.resolutions[0].status, 'swapped');
  assert.deepEqual(publicView(s).stealRecap, recap);
  assert.ok(!Object.hasOwn(s, 'roundSteals'));
});
test('known empty rounds replace prior recaps; legacy snapshots begin with newly observed attempts', () => {
  let s = queueFixture();
  delete s.roundSteals;
  s.players[5].gift = null;
  s.log.push({ at: 2050, message: 'Detective 1 used Firewall to block Detective 2.' });
  assert.equal(publicView(run(s, 'recovery')).stealRecap, null);
  s = applyCommand(s, { type: 'steal', targetId: 'p1' }, player('p3'), 2200);
  for (let i = 0; i < s.players.length; i++) s = run(s, 'next');
  assert.equal(publicView(s).stealRecap.entries.length, 1);
  assert.equal(publicView(s).stealRecap.entries[0].actor, 'Detective 3');
  const earlyRecovery = run(s, 'recovery');
  assert.deepEqual(publicView(earlyRecovery).stealRecap, { round: 2, entries: [] });
  for (let i = 0; i < s.players.length; i++) s = run(s, 'next');
  assert.deepEqual(publicView(s).stealRecap, { round: 2, entries: [] });
});
test('final window processes receipt order in one transition; one Firewall absorbs only the first valid attempt', () => {
  let s = run(run(queueFixture(), 'recovery'), 'openFinal');
  for (const id of ['p3','p2','p4']) s = applyCommand(s, {type:'request',targetId:'p1'}, player(id), 2100);
  assert.deepEqual(publicView(s,undefined,true).requestOrder,['p3','p2','p4']);
  assert.deepEqual(publicView(s,'p2').requestOrder,['p2']); assert.deepEqual(publicView(s).requestOrder,[]);
  s = run(s, 'closeFinal', {}, 2600);
  assert.deepEqual(s.resolutions.map(row=>[row.playerId,row.status]),[['p3','blocked'],['p2','swapped'],['p4','swapped']]);
  assert.deepEqual(s.players.map(p=>p.gift),[6,5,4,3,2,1]); assert.deepEqual(s.lockedGifts,[]);
  assert.deepEqual(s.players.slice(0,4).map(p=>p.cards),[[],[],[],[]]);
  const inbox = publicView(s,'p1').players[0].swapNotices;
  assert.deepEqual(inbox.map((n: {status:string;given:number;received:number;incoming:boolean})=>[n.status,n.given,n.received,n.incoming]),
    [['blocked',5,5,true],['swapped',5,3,true],['swapped',3,6,true]]);
  assert.notEqual(inbox[0].id,inbox[1].id);
  assert.equal(publicView(s,'p2').players[1].swapNotices[0].incoming,false);
  assert.equal(publicView(s,'p2').players[0].swapNotices,undefined);
  assert.ok(publicView(s).players.every((p: Record<string,unknown>)=>!Object.hasOwn(p,'swapNotices')));
  assert.equal(run(s,'resolveNext'),s);
  assert.equal(run(s,'finish').phase,'finished');
});
test('a changed final target goes to the tail, identical retries retain their place, and withdrawal releases the place', () => {
  let s = run(run(queueFixture(),'recovery'),'openFinal');
  const request = (id:string, targetId:string|null) => {s = applyCommand(s,{type:'request',targetId},player(id),2500);};
  request('p3','p1'); request('p2','p1'); request('p3','p1');
  assert.deepEqual(s.requestOrder,['p3','p2']);
  request('p3','p4'); assert.deepEqual(s.requestOrder,['p2','p3']);
  request('p2',null); request('p2','p1'); assert.deepEqual(s.requestOrder,['p3','p2']);
});
test('off-turn board Steals proceed during another roll without replacing its result or clock', () => {
  let s = queueFixture(); s.currentIndex=5; s.players[5].gift=null; s.turnStatus='awaiting-roll';
  s = applyCommand(s,{type:'roll'},player('p6'),2500,()=>0.2);
  const original = structuredClone(s);
  for (const id of ['p3','p2','p4']) s=applyCommand(s,{type:'steal',targetId:'p1'},player(id),2600);
  assert.equal(s.currentIndex,5); assert.equal(s.turnStatus,'rolling');
  assert.deepEqual(s.rollEvent,original.rollEvent); assert.deepEqual(s.lastOutcome,original.lastOutcome);
  assert.equal(s.deadline,original.deadline); assert.equal(s.players[0].gift,6);
});
test('the announced landing gift survives a later off-turn exchange', () => {
  let s = queueFixture();
  s.players[0].gift = null;
  s.players[0].cards = [];
  s.turnStatus = 'awaiting-roll';
  s = completedRoll(s, player('p1'), 2000, () => 0.2);
  assert.equal(s.lastOutcome?.revealedGift, 5);
  s = applyCommand(s, { type: 'steal', targetId: 'p1' }, player('p3'), 5350);
  assert.equal(s.players[0].gift, 4);
  assert.equal(s.lastOutcome?.revealedGift, 5);
});
test('final window promotes last-round draws; a pending Firewall cannot block during that board round', () => {
  let s=queueFixture(); s.players[0].pendingCards=['firewall'];
  s=applyCommand(s,{type:'steal',targetId:'p1'},player('p3'),2100);
  assert.equal(s.players[0].gift,4); assert.deepEqual(s.players[0].cards,['firewall']);
  s.players[1].pendingCards=['steal'];
  s=run(run(s,'recovery'),'openFinal');
  s=applyCommand(s,{type:'request',targetId:'p1'},player('p2'),2500);
  s=run(s,'tick',{},s.deadline!);
  assert.equal(s.resolutions[0].status,'blocked'); assert.deepEqual(s.players[0].cards,[]);
});
test('automatic processing resumes an older partially resolved queue without spending cards twice', () => {
  let s = queueFixture(); s.phase='resolving'; s.deadline=null; s.turnStatus='ready';
  s.requests={p3:'p1',p2:'p1',p4:'p1'}; s.players[2].cards=[]; s.players[0].cards=[];
  s.resolutions=[{playerId:'p3',targetId:'p1',status:'blocked',message:'Already blocked'}];
  s.lockedGifts=[5];
  assert.equal(hasPendingFinalRequests(s),true); assert.deepEqual(publicView(s).lockedGifts,[]);
  s=run(s,'tick');
  assert.deepEqual(s.resolutions.map(r=>r.status),['blocked','swapped','swapped']); assert.equal(s.players[0].gift,6);
  assert.equal(hasPendingFinalRequests(s),false);
});
test('two detectives may exchange back to the gifts they brought, on the board or in the final window', () => {
  const game = started(2);
  for (const detective of game.players) detective.gift = detective.allocation;
  game.players[0].cards = ['steal'];
  const board = applyCommand(game, { type: 'steal', targetId: 'p2' }, player('p1'), 2100);
  const window = run(run(game, 'recovery'), 'openFinal');
  const queued = applyCommand(window, { type: 'request', targetId: 'p2' }, player('p1'), 2100);
  const closed = run(queued, 'closeFinal', {}, 2200);
  assert.equal(closed.resolutions[0].status, 'swapped');
  for (const result of [board, closed]) {
    assert.deepEqual(result.players.map(p => p.gift), [1, 2]);
    assert.deepEqual(result.players[0].cards, []);
    assert.ok(result.players.every(p => p.swapNotices?.[0].received === p.contributed));
  }
});
test('Firewall can block a bid for the gift a detective brought, then the remaining bids settle at expiry', () => {
  let s = run(run(queueFixture(), 'recovery'), 'openFinal');
  for (const id of ['p5', 'p3', 'p2']) {
    s = applyCommand(s, { type: 'request', targetId: 'p1' }, player(id), 2100);
  }
  const expired = run(s, 'closeFinal', {}, s.deadline!);
  assert.equal(expired.phase, 'resolving');
  assert.deepEqual(expired.resolutions.map(row => row.status), ['blocked', 'swapped', 'swapped']);
  assert.deepEqual(expired.players[4].cards, []);
  assert.deepEqual(run(s, 'resolveNext', {}, s.deadline!), expired);
});
test('pause/resume preserves remaining challenge and final-window time', () => {
  let s = completedRoll(started(), player('p1'), 2000, () => 0); const expiry = s.deadline!;
  s = run(s, 'pause', {}, 7000); assert.equal(s.pauseRemaining, expiry - 7000); assert.equal(s.deadline, null);
  s = run(s, 'tick', {}, 999999); assert.equal(s.turnStatus, 'challenge');
  assert.throws(() => run(s, 'verdict', { result: 'pass' }), /Resume/);
  s = run(s, 'resume', {}, 1000000); assert.equal(s.deadline, 1000000 + expiry - 7000);
  let f = final(); f = run(f, 'pause', {}, 12000); f = run(f, 'tick', {}, 999999); assert.equal(f.phase, 'final-window');
  f = run(f, 'resume', {}, 1000000); assert.equal(f.deadline, 1110000);
});
