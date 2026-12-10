import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node loads the TypeScript source directly.
import {createGame,applyCommand,type State} from '../lib/game.ts';
const host={role:'host' as const};
const roster=[{name:'A',contributed:1},{name:'B',contributed:2},{name:'C',contributed:3}];
const restart={type:'restart',confirmation:'RESTART'};

test('restart clears progress while retaining event configuration and player identities',()=>{
 const s=applyCommand(createGame('same-event','SAME',roster,0),{type:'start'},host,1000,()=>0);
 s.title='Our case';s.maxRounds=9;s.settings.turnSeconds=25;
 s.challengeBank=[{id:'custom',prompt:'Custom clue',answer:'Custom answer',duration:10}];
 s.players[0].gift=2;s.players[0].cards=['steal'];s.players[0].position=7;s.players[0].stealUsed=true;
 s.currentIndex=1;s.round=4;s.heistFromRound=3;s.lockedGifts=[2];s.requests={p1:'p2'};
 s.resolutions=[{playerId:'p1',targetId:'p2',status:'blocked',message:'Old result'}];
 s.lastRoll=5;s.lastOutcome={kind:'pass',message:'Old outcome'};s.paused=true;s.pauseRemaining=1200;
 const original=structuredClone(s),r=applyCommand(s,restart,host,5000);
 assert.deepEqual(s,original);assert.equal(r.id,s.id);assert.equal(r.roomCode,s.roomCode);assert.equal(r.revision,s.revision+1);
 assert.equal(r.title,s.title);assert.equal(r.maxRounds,9);assert.deepEqual(r.settings,s.settings);assert.deepEqual(r.challengeBank,s.challengeBank);
 assert.deepEqual(r.players.map(p=>({id:p.id,name:p.name,contributed:p.contributed})),s.players.map(p=>({id:p.id,name:p.name,contributed:p.contributed})));
 assert.ok(r.players.every(p=>p.gift===null&&p.allocation===null&&p.cards.length===0&&p.position===0&&!p.stealUsed));
 assert.equal(r.phase,'lobby');assert.equal(r.round,0);assert.equal(r.currentIndex,0);assert.equal(r.turnStatus,'ready');
 assert.equal(r.heistFromRound,null);assert.equal(r.deadline,null);assert.equal(r.rollEvent,null);assert.equal(r.challenge,null);assert.equal(r.lastRoll,null);
 assert.equal(r.paused,false);assert.equal(r.pauseRemaining,null);assert.equal(r.lastOutcome,null);
 assert.deepEqual(r.lockedGifts,[]);assert.deepEqual(r.requests,{});assert.deepEqual(r.resolutions,[]);assert.equal(r.log.length,1);
 const started=applyCommand(r,{type:'start'},host,6000,()=>0);
 assert.equal(started.phase,'board');assert.equal(started.currentIndex,0);assert.equal(started.round,1);
 assert.ok(started.players.every(p=>p.allocation!==null&&p.allocation!==p.contributed&&p.gift===null));
});

test('restart requires both host authorization and explicit confirmation',()=>{
 const s=createGame('test','TEST',roster,0);
 assert.throws(()=>applyCommand(s,restart,{role:'player',playerId:'p1'},1000),/host/);
 for(const confirmation of [undefined,'','restart','RESET'])assert.throws(()=>applyCommand(s,{type:'restart',confirmation},host,1000),/Type RESTART/);
});

test('restart works while paused, rolling, awaiting a verdict, or after finishing',()=>{
 for(const phase of ['lobby','board','recovery','final-window','resolving','finished'] as State['phase'][]){
  const s=createGame('test','TEST',roster,0);s.phase=phase;s.paused=true;s.turnStatus='awaiting-verdict';
  assert.equal(applyCommand(s,restart,host,1000).phase,'lobby');
 }
 const rolling=applyCommand(applyCommand(createGame('test','TEST',roster,0),{type:'start'},host,1000,()=>0),{type:'roll'},host,2000,()=>0);
 const r=applyCommand(rolling,restart,host,100000,()=>{throw Error('Restart must not resolve the previous roll');});
 assert.equal(r.phase,'lobby');assert.equal(r.rollEvent,null);assert.ok(r.players.every(p=>p.allocation===null));
});
