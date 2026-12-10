import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-ignore Node runs the authored TypeScript in this suite.
import {applyCommand, createGame, publicView, type State} from '../lib/game.ts';
// @ts-ignore Node runs the authored TypeScript in this suite.
import {restoreStealRecap} from '../lib/legacy-steal-recap.ts';

function olderSave() {
  const roster = ['Jo','Mei','Sam','Bo'].map((name,i) => ({name,contributed:i+1}));
  let state = applyCommand(createGame('test','TEST',roster,1), {type:'start'}, {role:'host'}, 2, () => .3);
  state.round = 2;
  state.currentIndex = 3;
  [3,4,1,null].forEach((gift,i) => {state.players[i].gift = gift;});
  state.players[0].cards = ['firewall'];
  state.players[1].cards = ['steal'];
  state.players[2].cards = ['steal','steal'];
  const history: State[] = [];
  function steal(playerId: string) {
    history.push(state);
    state = applyCommand(state, {type:'steal', targetId:'p1'}, {role:'player',playerId}, 50);
  }
  steal('p3');
  steal('p2');
  history.push(state);
  state = applyCommand(state, {type:'next'}, {role:'host'}, 50);
  steal('p3');
  // Old database rows lack both round fields and have untagged activity log messages.
  for (const snapshot of [state,...history]) {
    delete snapshot.roundSteals;
    delete snapshot.stealRecap;
    for (const entry of snapshot.log) delete entry.boardSteal;
  }
  return {state,history};
}

test('older receipts with identical timestamps use their exact pre-action revision to recover round and gift order', () => {
  const {state,history} = olderSave();
  restoreStealRecap(state, history);
  const recap = state.stealRecap!;
  assert.equal(recap.round,2);
  assert.deepEqual(recap.entries.map(e=>[e.actor,e.target,e.actorGift,e.targetGift,e.status]),
    [['Sam','Jo',1,3,'blocked'],['Mei','Jo',4,3,'swapped']]);
  assert.deepEqual(state.roundSteals?.map(e=>[e.actor,e.targetGift]),[['Sam',4]]);
  restoreStealRecap(state, history);
  const onScreen = publicView(state);
  assert.deepEqual(onScreen.stealRecap.entries, recap.entries);
  assert.equal(onScreen.roundSteals,undefined);
  assert.equal(recap.entries.length,2);
});

test('an old receipt without its own board snapshot is never assigned to a recap', () => {
  const {state,history} = olderSave();
  restoreStealRecap(state, [history[1], {...history[3], phase:'final-window'}]);
  assert.deepEqual(state.stealRecap?.entries.map(e=>e.actor), ['Mei']);
  assert.equal(state.roundSteals,undefined);
  const otherRun = olderSave();
  restoreStealRecap(otherRun.state, otherRun.history.map(s=>({...s,id:'other'})));
  assert.equal(otherRun.state.stealRecap,undefined);
  assert.equal(otherRun.state.roundSteals,undefined);
});
