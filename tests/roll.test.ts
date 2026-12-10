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
