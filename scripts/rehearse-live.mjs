import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';
import { startLiveSync } from '../lib/live-client.ts';
import { createGame } from '../lib/game.ts';
import { createHash } from 'node:crypto';

if(!process.env.GAME_STORE_KEY?.startsWith('qa-'))throw Error('Rehearsal requires an isolated qa- event key');
const sql=neon(process.env.DATABASE_URL);
const ports=[5180,5181];const workers=[];const screens=[];const sources=[];
const remote=process.env.REMOTE_BASE;
const baseFor=port=>remote || `http://127.0.0.1:${port}`;
let protectionCookie='';
let log='';let checks=0;let stage='initial setup';
const check=(value,label)=>{assert.ok(value,label);checks++;};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(predicate,timeout=15000)=>{const end=Date.now()+timeout;while(!predicate()){if(Date.now()>end)throw Error('Timed out waiting for live screen convergence');await pause(25);}};
const api=async(port,jar,body)=>{
  const cookies=[protectionCookie,jar.cookie].filter(Boolean).join('; ');
  const r=await fetch(`${baseFor(port)}/api/game`,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json',Origin:baseFor(port)} :{}),...(cookies?{Cookie:cookies}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  if(r.headers.get('set-cookie'))jar.cookie=r.headers.get('set-cookie').split(';')[0];
  return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')};
};
const host={};let state;let lastPublished=0;
async function command(type,extra={}){
  stage='host command '+type;
  state=(await api(ports[0],host)).data;
  const r=await api(ports[0],host,{type:'command',expectedRevision:state.revision,command:{type,...extra}});
  assert.equal(r.status,200,`host ${type}: ${r.data.error}`);state=r.data;lastPublished=Date.now();
  if(type==='roll'){
    check(state.game.turnStatus==='rolling','server publishes the rolling state');
    if(screens.length){stage='rolling signal fan-out';await until(()=>screens.every(s=>s.revision===state.revision));check(screens.every(s=>s.view.game.turnStatus==='rolling'),'all 54 screens observe the same live spin');}
    const tooSoon=await api(ports[0],host,{type:'command',expectedRevision:state.revision,command:{type:'next'}});
    check(tooSoon.status===400,'host cannot skip the active animation');
    await pause(Math.max(0,state.game.deadline-state.serverNow)+100);
    state=(await api(ports[0],host)).data;
    check(state.game.turnStatus!=='rolling'&&state.game.lastRoll>=1&&state.game.lastRoll<=6,'server commits the dice result after the animation');
    if(screens.length)await until(()=>screens.every(s=>s.revision===state.revision));
  }
  return state;
}
// The production browser uses EventSource. This adapter supplies its same
// events over actual HTTP streams in Node, including simulated disconnection.
class HttpSource extends EventTarget {
  onerror=null;controller=new AbortController();closed=false;
  constructor(url){super();sources.push(this);void this.read(url);}
  async read(url){try{const r=await fetch(url,{signal:this.controller.signal,headers:protectionCookie?{Cookie:protectionCookie}:{}});assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/event-stream/);const reader=r.body.getReader();const decoder=new TextDecoder();let pending='';while(!this.closed){const item=await reader.read();if(item.done)throw Error('Stream ended');pending+=decoder.decode(item.value,{stream:true});let end;while((end=pending.indexOf('\n\n'))>=0){const frame=pending.slice(0,end);pending=pending.slice(end+2);const event=frame.match(/^event: (.+)$/m)?.[1];const raw=frame.match(/^data: (.+)$/m)?.[1];if(!event||!raw)continue;const data=JSON.parse(raw);assert.deepEqual(Object.keys(data).sort(),event==='heartbeat'?['serverNow']:['revision','serverNow']);if(event==='revision')this.lastSignal=data;this.dispatchEvent(new MessageEvent(event,{data:raw}));}}}catch(e){if(!this.closed){this.error=e;this.onerror?.(new Event('error'));}}}
  close(){this.closed=true;this.controller.abort();}
  drop(){this.controller.abort();this.onerror?.(new Event('error'));}
}
async function start(port){const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{windowsHide:true,env:process.env,stdio:['ignore','pipe','pipe']});workers.push(child);child.stdout.on('data',b=>{log=(log+b).slice(-5000);});child.stderr.on('data',b=>{log=(log+b).slice(-5000);});const end=Date.now()+20000;while(Date.now()<end){try{const r=await fetch(`http://127.0.0.1:${port}/`);if(r.ok)return;}catch{}await pause(150);}throw Error('Next.js did not start');}
let report;
try{
  // A retry of this script uses a new QA key instead of touching production.
  process.env.GAME_STORE_KEY=remote?process.env.REMOTE_STORE_KEY:'qa-'+crypto.randomUUID();
  if(!process.env.GAME_STORE_KEY?.startsWith('qa-'))throw Error('Remote test key must be isolated');
  if(remote){
    assert.equal(new URL(process.env.REMOTE_SHARE_URL).origin,remote,'share link must match the intended preview');
    const response=await fetch(process.env.REMOTE_SHARE_URL,{redirect:'manual'});
    protectionCookie=response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
    assert.ok(protectionCookie,'protected preview must issue its access cookie');
    // Prove the deployed preview uses its isolated key before any setup POST.
    const probe=createGame('preview-probe-'+crypto.randomUUID(),'PROBE',[{name:'Probe A',contributed:1},{name:'Probe B',contributed:2}],Date.now());
    const probeToken=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
    const probeAuth={hostCodeHash:'',playerCodes:[],sessions:[{hash:createHash('sha256').update(probeToken).digest('hex'),role:'host',expiresAt:Date.now()+60000}]};
    await sql`INSERT INTO game_store (key,revision,state,auth,history) VALUES (${process.env.GAME_STORE_KEY},1,${JSON.stringify(probe)},${JSON.stringify(probeAuth)},'[]')`;
    check((await api(ports[0],{cookie:'euno_session='+probeToken})).data.game?.id===probe.id,'preview is proven to use its isolated database key');
    await sql`DELETE FROM game_store WHERE key=${process.env.GAME_STORE_KEY}`;
  }else await Promise.all(ports.map(start));
  check((await api(ports[0],{})).data.game===null,'isolated empty QA event');
  const roster=Array.from({length:53},(_,i)=>({name:`Rehearsal Detective ${i+1}`,contributed:i+1}));
  check((await api(ports[0],{}, {type:'setup',roster,setupCode:'wrong'})).status===403,'public setup requires organizer code');
  const setup=await api(ports[0],host,{type:'setup',title:'53-person synchronization rehearsal',roster,setupCode:process.env.SETUP_KEY});
  assert.equal(setup.status,201,setup.data.error);state=setup.data;
  check(/HttpOnly/.test(setup.cookie),'server session cookie is HttpOnly');
  check((await api(ports[1],{})).data.revision===state.revision,'distinct Next.js processes share persisted state');
  await command('settings',{title:'53-person synchronization rehearsal'});
  check(state.canUndo===true,'ordinary host actions are undoable');
  await command('setRoster',{roster});
  check(state.canUndo===false,'saving participants clears undo history');
  check((await api(ports[0],host,{type:'undo',expectedRevision:state.revision})).status===400,'old participant roster cannot be restored with undo');
  setup.data.playerCodes=state.playerCodes;
  const spectator={};
  let access=await api(ports[0],host,{type:'viewerAccess',action:'create',name:'Projector',expectedRevision:state.revision});
  check(access.status===200,'host creates a named view-only invitation');state=access.data;
  const projectorId=state.viewers[0].id,projectorCode=state.viewers[0].code;
  check((await api(ports[0],spectator,{type:'viewerJoin',code:projectorCode})).data.role==='viewer','projector joins as view-only');
  check((await api(ports[0],{})).data.game===null,'uninvited public visitor cannot read game details');
  const players=[];
  // Five simultaneous logins per batch exercise compare-and-swap contention.
  for(let offset=0;offset<53;offset+=5){await Promise.all(setup.data.playerCodes.slice(offset,offset+5).map(async credential=>{const jar={};for(let attempt=0;attempt<8;attempt++){const r=await api(ports[0],jar,{type:'join',code:credential.code});if(r.status===200){players.push({jar,id:credential.id});return;}if(r.status!==409)throw Error(r.data.error);await pause(70+Math.random()*200);}throw Error('Player could not join');}));}
  check(players.length===53,'all 53 private player sessions join');
  for(const player of players){const view=(await api(ports[1],player.jar)).data;check(view.role==='player'&&view.playerId===player.id,'private identity survives another process');check(!view.playerCodes&&view.game.challengeBank.every(c=>!c.answer),'host credentials and reference answers stay hidden');check(view.game.players.every(p=>p.id===player.id||!p.cards),'other players cards stay hidden');}
  stage='connecting 54 screens';
  for(let i=0;i<54;i++){
    const screen={revision:-1,status:'',arrived:0,view:null,jar:i===53?spectator:players[i].jar};
    screen.sync=startLiveSync({connect:()=>new HttpSource(`${baseFor(ports[1])}/api/game/events`),status:s=>{screen.status=s;},refresh:async()=>{const r=await api(ports[1],screen.jar);assert.equal(r.status,200,r.data.error);screen.view=r.data;screen.revision=r.data.revision;screen.arrived=Date.now();}});
    screens.push(screen);
  }
  await until(()=>screens.every(s=>s.status==='live'&&s.revision>0),25000);
  check(screens.length===54,'53 participant streams and one projector stream are live');
  await command('start');
  await until(()=>screens.every(s=>s.revision===state.revision));
  const spread=Math.max(...screens.map(s=>s.arrived))-Math.min(...screens.map(s=>s.arrived));
  const latency=Math.max(...screens.map(s=>s.arrived))-lastPublished;
  check(screens[53].view.role==='viewer','projector uses a host-issued view-only session');
  const projection=screens[53].view;
  check(!projection.playerCodes&&!projection.viewers&&projection.game.players.every(p=>!p.cards&&p.allocation===undefined&&p.contributed===undefined)&&projection.game.challengeBank.every(c=>!c.answer),'viewer receives no private cards, answers, allocations, or access codes');
  for(const type of ['roll','steal','request','restart','pause','verdict'])check((await api(ports[0],spectator,{type:'command',expectedRevision:state.revision,command:{type,confirmation:'RESTART'}})).status===403,'viewer cannot '+type);
  check((await api(ports[0],spectator,{type:'undo',expectedRevision:state.revision})).status===403,'viewer cannot undo');
  check((await api(ports[0],players[0].jar,{type:'viewerAccess',action:'create',name:'Unauthorized',expectedRevision:state.revision})).status===403,'participant cannot grant viewing access');
  check(sources.filter(s=>s.lastSignal).length===54,'transactional signal reaches all streams across processes');
  check(spread<3000&&latency<5000,'all screens converge promptly without two-second polling');
  const stale=state.revision;
  await command('pause');await until(()=>screens.every(s=>s.revision===state.revision));
  check((await api(ports[0],host,{type:'command',expectedRevision:stale,command:{type:'resume'}})).status===409,'stale concurrent command is rejected');
  const lastActive=sources.filter(s=>!s.closed)[0];lastActive.drop();
  await command('resume');
  await until(()=>screens.every(s=>s.status==='live'&&s.revision===state.revision));
  check(sources.length>54,'disconnected screen reconnects and catches up');
  for(const result of ['pass','fail']){
    let judged=false;
    for(let attempt=0;attempt<30&&!judged;attempt++){
      await command('roll');
      if(state.game.turnStatus==='challenge'){
        const player=players.find(p=>p.id===state.game.players[state.game.currentIndex].id);
        check((await api(ports[0],player.jar,{type:'command',expectedRevision:state.revision,command:{type:'verdict',result}})).status===403,'player cannot confirm a verdict');
        await command('verdict',{result});
        await until(()=>screens.every(s=>s.revision===state.revision));
        check(screens.every(s=>s.view.game.lastOutcome?.kind===result),`all 54 screens receive the host-confirmed ${result}`);
        judged=true;
      }
      await command('next');
    }
    check(judged,`rehearsal exercised ${result}`);
  }
  stage='host restart and live reset';
  const credentials=structuredClone(state.playerCodes);
  const settings=structuredClone(state.game.settings);
  const restartBody={type:'command',expectedRevision:state.revision,command:{type:'restart',confirmation:'RESTART'}};
  check((await api(ports[0],{},restartBody)).status===401,'public viewer cannot restart');
  check((await api(ports[0],players[0].jar,restartBody)).status===403,'participant cannot restart');
  check((await api(ports[0],host,{...restartBody,command:{type:'restart'}})).status===400,'restart requires explicit confirmation');
  await command('pause');
  const oldRevision=state.revision;
  await command('restart',{confirmation:'RESTART'});
  await until(()=>screens.every(s=>s.revision===state.revision));
  check(screens.every(s=>s.view.game.phase==='lobby'&&s.view.game.players.every(p=>p.gift===null&&p.position===0)),'all 54 screens return to the cleared lobby');
  check(state.canUndo===false,'restart clears Undo history');
  check((await api(ports[0],host,{type:'undo',expectedRevision:state.revision})).status===400,'undo cannot restore the previous game');
  check(JSON.stringify(state.playerCodes)===JSON.stringify(credentials),'invitation codes survive restart');
  check(JSON.stringify(state.game.settings)===JSON.stringify(settings),'settings survive restart');
  check(screens.slice(0,53).every(s=>s.view.role==='player'),'signed-in participants stay signed in');
  check((await api(ports[0],host,{type:'command',expectedRevision:oldRevision,command:{type:'restart',confirmation:'RESTART'}})).status===409,'stale restart cannot reset a newer game');
  await command('start');
  await until(()=>screens.every(s=>s.revision===state.revision));
  check(screens.every(s=>s.view.game.phase==='board'&&s.view.game.round===1),'new investigation starts on every screen after restart');
  const manage=async(action,viewerId)=>{state=(await api(ports[0],host)).data;const r=await api(ports[0],host,{type:'viewerAccess',action,viewerId,expectedRevision:state.revision});assert.equal(r.status,200,r.data.error);state=r.data;};
  await manage('renew',projectorId);
  await until(()=>screens[53].view.role==='public'&&screens[53].view.game===null);
  check((await api(ports[0],{}, {type:'viewerJoin',code:projectorCode})).status===401,'renewal invalidates the old invitation');
  check((await api(ports[0],spectator,{type:'viewerJoin',code:state.viewers[0].code})).data.role==='viewer','renewed invitation restores approved viewer access');
  await until(()=>screens[53].view.role==='viewer');
  await manage('revoke',projectorId);
  await until(()=>screens[53].view.game===null&&screens[53].view.role==='public');
  check((await api(ports[0],{}, {type:'viewerJoin',code:state.viewers[0].code})).status===401,'revoked invitations cannot sign in again');
  check(screens.slice(0,53).every(s=>s.view.role==='player'&&s.view.game),'revocation leaves participant access intact');
  await manage('enable',projectorId);
  check((await api(ports[0],spectator)).data.game===null,'re-enabling access does not resurrect old viewer sessions');
  check((await api(ports[0],spectator,{type:'viewerJoin',code:state.viewers[0].code})).data.role==='viewer','host can re-enable a viewer invitation');
  state=(await api(ports[0],host)).data;await until(()=>screens.every(s=>s.revision===state.revision));
  report={passed:true,checks,participants:53,projectors:1,liveConnections:54,environment:remote?'Vercel preview':'two local Next.js processes',screenArrivalSpreadMs:spread,maxNotificationToStateMs:latency,reconnectVerified:true,privacyVerified:true,restartVerified:true,viewerAccessVerified:true,eventKey:process.env.GAME_STORE_KEY};
  await writeFile(remote?'work/vercel-rehearsal.json':'work/live-rehearsal.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}catch(error){console.error('Rehearsal failed:',error.message);console.error(JSON.stringify({stage,checks,revision:state?.revision,phase:state?.game?.phase,turnStatus:state?.game?.turnStatus,screens:screens.reduce((all,s)=>{const key=s.status+':'+s.revision+':'+s.view?.game?.turnStatus;all[key]=(all[key]||0)+1;return all;},{}),streamErrors:sources.filter(s=>s.error).map(s=>s.error.message).slice(-4)}));console.error(log);process.exitCode=1;}
finally{
  for(const s of screens)s.sync.stop();for(const s of sources)s.close();
  for(const worker of workers){worker.kill();await Promise.race([once(worker,'exit').catch(()=>{}),pause(2000)]);}
  // Remove only this run's generated QA row. Real event state is never read or changed.
  await sql`DELETE FROM game_store WHERE key = ${process.env.GAME_STORE_KEY}`;
}
