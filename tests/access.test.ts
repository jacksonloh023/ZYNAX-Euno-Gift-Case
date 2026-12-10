import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node executes the TypeScript source directly.
import {resolveIdentity,updateViewerAccess} from '../lib/access.ts';
// @ts-ignore Node executes the TypeScript source directly.
import {createGame,publicView} from '../lib/game.ts';
const state=()=>createGame('test','TEST',[{name:'A',contributed:1},{name:'B',contributed:2}],0);
const auth=()=>({hostCodeHash:'host',playerCodes:[],sessions:[{hash:'h',role:'host' as const,expiresAt:9999},{hash:'p',role:'player' as const,playerId:'p1',expiresAt:9999}]});

test('legacy host/player sessions work while unknown and expired sessions are denied',()=>{
 const s={revision:1,state:state(),auth:auth(),history:[]};
 assert.equal(resolveIdentity(s,'h',100).role,'host');assert.equal(resolveIdentity(s,'p',100).role,'player');
 for(const token of [null,'unknown'])assert.equal(resolveIdentity(s,token,100).role,'public');
 assert.equal(resolveIdentity(s,'h',10000).role,'public');
});

test('host viewer configuration is immutable and validates unique names',()=>{
 const a=auth(),r=updateViewerAccess(a,{action:'create',name:' Projector '},{id:'v1',code:'VIEW-A'});
 assert.equal(r.viewers![0].name,'Projector');assert.equal(r.viewers![0].enabled,true);assert.equal('viewers' in a,false);
 for(const name of ['', 'projector', 'x'.repeat(61), 'bad\nname'])assert.throws(()=>updateViewerAccess(r,{action:'create',name},{id:'v2',code:'VIEW-B'}));
 assert.throws(()=>updateViewerAccess(r,{action:'revoke',viewerId:'missing'},{id:'unused',code:'unused'}));
});

test('revocation and renewal remove viewer sessions without affecting other identities',()=>{
 let a=updateViewerAccess(auth(),{action:'create',name:'Projector'},{id:'v1',code:'VIEW-A'});
 a=updateViewerAccess(a,{action:'create',name:'Guest'},{id:'v2',code:'VIEW-B'});
 a.sessions.push({hash:'v',role:'viewer',viewerId:'v1',expiresAt:9999},{hash:'other',role:'viewer',viewerId:'v2',expiresAt:9999});
 const stored=(value:typeof a)=>({revision:1,state:state(),auth:value,history:[]});
 assert.equal(resolveIdentity(stored(a),'v',100).role,'viewer');
 const revoked=updateViewerAccess(a,{action:'revoke',viewerId:'v1'},{id:'unused',code:'unused'});
 assert.equal(resolveIdentity(stored(revoked),'v',100).role,'public');assert.equal(resolveIdentity(stored(revoked),'other',100).role,'viewer');
 const enabled=updateViewerAccess(revoked,{action:'enable',viewerId:'v1'},{id:'unused',code:'unused'});
 assert.equal(resolveIdentity(stored(enabled),'v',100).role,'public','re-enabling cannot revive an old session');
 const renewed=updateViewerAccess(a,{action:'renew',viewerId:'v1'},{id:'unused',code:'VIEW-NEW'});
 assert.equal(renewed.viewers![0].code,'VIEW-NEW');assert.equal(resolveIdentity(stored(renewed),'v',100).role,'public');
 assert.equal(resolveIdentity(stored(renewed),'h',100).role,'host');assert.equal(resolveIdentity(stored(renewed),'p',100).role,'player');
});

test('a viewer projection hides allocations, contributions, cards, answers, and pending requests',()=>{
 const s=state();s.players[0].gift=2;s.players[0].allocation=2;s.players[0].cards=['steal'];
 s.phase='final-window';s.requests={p1:'p2'};
 const view=publicView(s);
 assert.equal(view.players[0].gift,2);assert.deepEqual(view.requests,{});
 assert.ok(view.players.every((p:any)=>p.allocation===undefined&&p.contributed===undefined&&p.cards===undefined));
 assert.ok(view.challengeBank.every((c:any)=>c.answer===undefined));
 for (const participant of s.players) {
   const privateView = publicView(s, participant.id);
   assert.ok(privateView.players.every((p: Record<string, unknown>) => !Object.hasOwn(p, 'contributed')));
 }
 assert.deepEqual(publicView(s, undefined, true).players.map((p: {contributed:number}) => p.contributed), [1, 2]);
});
