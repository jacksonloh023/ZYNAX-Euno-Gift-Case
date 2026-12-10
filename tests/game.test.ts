import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Native Node strip-types resolves the TypeScript source directly.
import { createGame, applyCommand, publicView, SPACE_TYPES, ROLL_DURATION_MS } from '../lib/game.ts';
import type { State } from '../lib/game.ts';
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
  let s = started(); s.players[0].position = 2; s.players[0].cards = ['steal', 'firewall'];
  s = completedRoll(s, player('p1'), 2000, () => 0);
  assert.equal(s.players[0].gift, null); assert.equal(s.players[0].cards.length, 2); assert.equal(s.turnStatus, 'ready');
});

test('invalid steals consume nothing; swaps lock both gifts until next round', () => {
  let s = gifted(); const original = structuredClone(s);
  assert.throws(() => applyCommand(s, { type: 'steal', targetId: 'p2' }, player('p1')), /own contributed/);
  assert.deepEqual(s, original);
  s = applyCommand(s, { type: 'steal', targetId: 'p3' }, player('p1'), 2000);
  assert.deepEqual(s.players.map(p => p.gift), [4, 3, 2, 1]); assert.deepEqual(s.lockedGifts, [4, 2]);
  assert.equal(s.players[0].cards.length, 0); assert.equal(s.players[0].stealUsed, true);
  s = run(s, 'next');
  assert.throws(() => applyCommand(s, { type: 'steal', targetId: 'p1' }, player('p2')), /locked/);
  s.players[3].gift = null;
  s = run(run(run(s, 'next'), 'next'), 'next');
  assert.equal(s.round, 2); assert.deepEqual(s.lockedGifts, []);
  assert.equal(s.players[0].stealUsed, false); assert.equal(s.turnStatus, 'card-action');
});
test('Firewall consumes one of each card, blocks swapping, and creates no locks', () => {
  let s = gifted(); s.players[2].cards = ['firewall', 'firewall']; s.players[0].cards = ['steal', 'steal'];
  s = applyCommand(s, { type: 'steal', targetId: 'p3' }, player('p1'), 2000);
  assert.deepEqual(s.players.map(p => p.gift), [2, 3, 4, 1]);
  assert.deepEqual(s.players[0].cards, ['steal']); assert.deepEqual(s.players[2].cards, ['firewall']); assert.deepEqual(s.lockedGifts, []);
  assert.throws(() => applyCommand(s, { type: 'steal', targetId: 'p3' }, player('p1')), /already been used/);
});
test('announced heist becomes active next round, with fixed original turn order', () => {
  let s = gifted(); s.heistFromRound = null; s.players[3].gift = null;
  s = run(s, 'announceHeist'); assert.equal(s.heistFromRound, 2);
  assert.throws(() => applyCommand(s, { type: 'steal', targetId: 'p3' }, player('p1')), /not active/);
  for (let i = 0; i < 4; i++) s = run(s, 'next');
  assert.equal(s.round, 2); assert.equal(s.currentIndex, 0);
  s = applyCommand(s, { type: 'steal', targetId: 'p3' }, player('p1')); assert.equal(s.players[0].gift, 4);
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
  assert.throws(() => run(s, 'finish'), /every submitted request/);
});
test('final queue follows roster order, rechecks changed ownership and cancels without consumption', () => {
  let s = final();
  s = applyCommand(s, { type: 'request', targetId: 'p1' }, player('p3'), 2100);
  s = applyCommand(s, { type: 'request', targetId: 'p4' }, player('p2'), 2200);
  s = applyCommand(s, { type: 'request', targetId: 'p3' }, player('p1'), 2300);
  s = run(s, 'closeFinal', {}, 2400);
  s = run(s, 'resolveNext'); assert.equal(s.resolutions[0].playerId, 'p1'); assert.equal(s.resolutions[0].status, 'swapped');
  s = run(s, 'resolveNext'); assert.equal(s.resolutions[1].playerId, 'p2'); assert.equal(s.resolutions[1].status, 'swapped');
  s = run(s, 'resolveNext'); assert.equal(s.resolutions[2].playerId, 'p3'); assert.equal(s.resolutions[2].status, 'cancelled');
  assert.deepEqual(s.players[2].cards, ['steal']); assert.equal(new Set(s.players.map(p => p.gift)).size, 4);
  for (const p of s.players) assert.notEqual(p.gift, p.contributed);
  s = run(s, 'finish'); assert.equal(s.phase, 'finished'); assert.ok(s.players.every(p => p.cards.length === 0));
});
test('final no-own-contributed validation cancels without spending a Steal card', () => {
  let s = final(); s = applyCommand(s, { type: 'request', targetId: 'p2' }, player('p1'), 2100);
  s = run(run(s, 'closeFinal'), 'resolveNext');
  assert.equal(s.resolutions[0].status, 'cancelled'); assert.match(s.resolutions[0].message, /own contributed/);
  assert.deepEqual(s.players[0].cards, ['steal']);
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
