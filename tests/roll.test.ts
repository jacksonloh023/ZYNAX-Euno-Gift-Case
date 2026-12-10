import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node loads the TypeScript source directly.
import {createGame,applyCommand,publicView,ROLL_DURATION_MS} from '../lib/game.ts';
// @ts-ignore Node loads the TypeScript source directly.
import {rollVisual} from '../lib/roll-view.ts';
const host={role:'host' as const};
const p1={role:'player' as const,playerId:'p1'};
function start(){return applyCommand(createGame('test','EUNO',[{name:'A',contributed:1},{name:'B',contributed:2}],0),{type:'start'},host,1000,()=>0);}

test('a roll lasts 3.2 seconds before movement and gift ownership commit',()=>{
 const s=start();const rolling=applyCommand(s,{type:'roll'},p1,2000,()=>.2);
 assert.equal(rolling.turnStatus,'rolling');assert.equal(rolling.deadline,2000+ROLL_DURATION_MS);
 assert.equal(rolling.players[0].gift,null);assert.equal(rolling.players[0].position,0);assert.equal(rolling.lastRoll,null);
 for(const type of ['roll','next','recovery','verdict','announceHeist'])assert.throws(()=>applyCommand(rolling,{type},host,2500),/dice to stop/);
 const before=applyCommand(rolling,{type:'tick'},host,rolling.deadline!-1);
 assert.equal(before.turnStatus,'rolling');assert.equal(before.players[0].gift,null);
 const result=applyCommand(rolling,{type:'tick'},host,rolling.deadline!,()=>0);
 assert.equal(result.lastRoll,2);assert.equal(result.players[0].position,2);assert.equal(result.players[0].gift,result.players[0].allocation);
 assert.equal(result.turnStatus,'card-action');assert.match(result.lastOutcome!.message,/rolled 2.*gift #/);
 assert.equal(publicView(rolling).players[0].allocation,undefined);
});

test('challenge time begins after the animation and waits for a host verdict',()=>{
 const rolling=applyCommand(start(),{type:'roll'},p1,2000,()=>0);
 const clue=applyCommand(rolling,{type:'tick'},host,rolling.deadline!,()=>0);
 assert.equal(clue.turnStatus,'challenge');assert.equal(clue.lastRoll,1);
 assert.equal(clue.deadline,rolling.deadline!+clue.challenge!.duration*1000);
 const expired=applyCommand(clue,{type:'tick'},host,clue.deadline!);
 assert.equal(expired.turnStatus,'awaiting-verdict');assert.equal(expired.players[0].gift,null);
});

test('all screens derive the same spinning position and resume from the paused progress',()=>{
 const rolling=applyCommand(start(),{type:'roll'},p1,2000,()=>.2);
 const frame=rollVisual(rolling,3000);
 assert.deepEqual(rollVisual(structuredClone(rolling),3000),frame);
 const paused=applyCommand(rolling,{type:'pause'},host,3000);
 assert.deepEqual(rollVisual(paused,999999),frame);
 const still=applyCommand(paused,{type:'tick'},host,999999);
 assert.equal(still.turnStatus,'rolling');assert.equal(still.players[0].gift,null);
 const resumed=applyCommand(paused,{type:'resume'},host,1000000);
 assert.deepEqual(rollVisual(resumed,1000000),frame);
 assert.equal(resumed.deadline,1002200);
 assert.equal(rollVisual(resumed,resumed.deadline!).position,resumed.rollEvent!.to);
 const result=applyCommand(resumed,{type:'tick'},host,resumed.deadline!);
 const next=applyCommand(result,{type:'next'},host,resumed.deadline!+10);
 assert.equal(next.rollEvent,null);assert.equal(next.lastRoll,null);
});

test('the marker advances exactly one numbered space per pip, including across space 12',()=>{
 for(let from=0;from<12;from++){
  for(let value=1;value<=6;value++){
   const startedAt=1000, to=(from+value)%12;
   const state={turnStatus:'rolling',paused:false,currentIndex:0,players:[{position:from}],lastRoll:null,
    rollEvent:{from,to,value,startedAt,revealAt:startedAt+ROLL_DURATION_MS}};
   const visited:number[]=[];
   for(let ms=0;ms<=ROLL_DURATION_MS;ms+=10){
    const {position}=rollVisual(state,startedAt+ms);
    if(visited.at(-1)!==position)visited.push(position);
   }
   assert.deepEqual(visited,Array.from({length:value+1},(_,step)=>(from+step)%12));
  }
 }
});

test('the next detective rolls from the shared landing, including across rounds and skipped turns', () => {
  const four = applyCommand(start(), {type: 'roll'}, p1, 2000, () => .5);
  const clue = applyCommand(four, {type: 'tick'}, host, four.deadline!, () => 0);
  assert.equal(clue.boardPosition, 4); // space 05
  const failed = applyCommand(clue, {type: 'verdict', result: 'fail'}, host, 6000);
  const handoff = applyCommand(failed, {type: 'next'}, host, 6001);
  const p2 = {role: 'player' as const, playerId: 'p2'};
  for (const view of [publicView(handoff), publicView(handoff, 'p2'), publicView(handoff, undefined, true)]) {
    assert.equal(rollVisual(view, 6002).position, 4);
    assert.equal(view.players[view.currentIndex].position, 4);
    assert.equal(view.lastRoll, null);
  }
  const two = applyCommand(handoff, {type: 'roll'}, p2, 6100, () => .2);
  assert.deepEqual([two.rollEvent?.from, two.rollEvent?.value, two.rollEvent?.to], [4, 2, 6]);
  const landed = applyCommand(two, {type: 'tick'}, host, two.deadline!);
  const roundTwo = applyCommand(landed, {type: 'next'}, host, 10000);
  assert.equal(roundTwo.round, 2);
  assert.equal(rollVisual(roundTwo, 10000).position, 6);
  const cardTurn = applyCommand(roundTwo, {type: 'next'}, host, 10001);
  assert.equal(cardTurn.turnStatus, 'card-action');
  const nextRound = applyCommand(cardTurn, {type: 'next'}, host, 10002);
  const six = applyCommand(nextRound, {type: 'roll'}, p1, 10003, () => .99);
  assert.deepEqual([six.rollEvent?.from, six.rollEvent?.to], [6, 0]);
  assert.equal(rollVisual(handoff, 11000).position, 4); // saved undo snapshot
  const fresh = applyCommand(six, {type: 'restart', confirmation: 'RESTART'}, host, 11001);
  assert.equal(applyCommand(fresh, {type: 'start'}, host, 11002).boardPosition, 0);
});

test('an older in-flight throw and a saved handoff keep the last actual landing', () => {
  const oldRoll = applyCommand(start(), {type: 'roll'}, p1, 2000, () => .5);
  delete oldRoll.boardPosition;
  const paused = applyCommand(oldRoll, {type: 'pause'}, host, 2500);
  assert.equal(paused.boardPosition, 0);
  const resumed = applyCommand(paused, {type: 'resume'}, host, 6500);
  const landed = applyCommand(resumed, {type: 'tick'}, host, resumed.deadline!, () => 0);
  assert.equal(landed.boardPosition, 4);
  const judged = applyCommand(landed, {type: 'verdict', result: 'pass'}, host, 10000);
  const oldNext = applyCommand(judged, {type: 'next'}, host, 10001);
  delete oldNext.boardPosition;
  assert.equal(oldNext.rollEvent, null);
  assert.equal(oldNext.players[1].position, 0);
  assert.equal(publicView(oldNext).boardPosition, 4);
  assert.equal(oldNext.boardPosition, undefined); // reading it never writes to the event
  const nextRoll = applyCommand(oldNext, {type: 'roll'}, host, 10002, () => .2);
  assert.deepEqual([nextRoll.rollEvent?.from, nextRoll.rollEvent?.to], [4, 6]);
});
