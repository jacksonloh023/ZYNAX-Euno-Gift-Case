"use client";
import {useState,useEffect,useCallback,useMemo,useRef,type FormEvent,type ReactNode} from "react";
import {Button} from "@/components/ui/button";
import {CaseBriefing} from "@/components/case-briefing";
import {PlayGuide} from "@/components/play-guide";
import {ViewerAccess,type ViewerInvitation} from "@/components/viewer-access";
import {GiftPickupChecklist} from "@/components/gift-pickup";
import {Dice} from "@/components/dice";
import {LiveRollDie} from "@/components/live-roll-die";
import {LiveGameNotice} from "@/components/live-game-notice";
import {boardNotice,privateSwapFeed,upcomingTurnReminder} from "@/lib/board-notice";
import {BoardEuno} from "@/components/board-euno";
import {rollVisual} from "@/lib/roll-view";
import {readyCardCount,type Card,type RollEvent,type SwapNotice} from "@/lib/game";
import {startRevisionSync,type RevisionStatus} from "@/lib/revision-client";
type P={id:string;name:string;gift:number|null;cards?:Card[];pendingCards?:Card[];swapNotices?:SwapNotice[];position:number};
type C={id:string;prompt:string;answer?:string;duration:number};
type G={pickups?:Record<string,number>;rollEvent?:RollEvent|null;pauseRemaining?:number|null;title:string;id:string;players:P[];phase:string;round:number;maxRounds:number;currentIndex:number;turnStatus:string;deadline:number|null;paused:boolean;lastRoll:number|null;challenge:C|null;challengeBank?:C[];requests:Record<string,string>;requestOrder?:string[];resolutions:{playerId:string;message:string}[];log:{at:number;message:string}[];lastOutcome:{kind:string;message:string;at?:number;revealedGift?:number}|null;settings:{turnSeconds:number;challengeSeconds:number;finalSeconds:number}};
type Data={game:G|null;eventExists?:boolean;viewers?:ViewerInvitation[];viewerId?:string;viewerName?:string;role:string;playerId?:string;revision:number;canUndo?:boolean;serverNow?:number;playerCodes?:{id:string;name:string;code:string}[];hostAccessCode?:string;error?:string};
type FullRead={controller:AbortController;epoch:number;identity:string;task:Promise<void>};
type CardAttempt={scope:string;key:string;body:Record<string,unknown>};
const identityKey=(value:Data|null)=>value&&['host','player','viewer'].includes(value.role)?`${value.role}:${value.playerId??''}:${value.viewerId??''}`:'';
type View="home"|"host"|"board"|"watch"|"player"|"rules";
const kinds=["vault","challenge","vault","glitch","challenge","vault","vault","challenge","vault","glitch","challenge","vault"];
const pos=[[1,1],[1,2],[1,3],[1,4],[2,4],[3,4],[4,4],[4,3],[4,2],[4,1],[3,1],[2,1]];
const labels:Record<string,string>={vault:"Evidence vault",challenge:"Clue challenge",glitch:"Mystery lead"};
const phases:Record<string,string>={lobby:"Case briefing",board:"Board investigation",recovery:"Guaranteed recovery","final-window":"Final request window",resolving:"Resolve final requests",finished:"Case closed"};
const sample="Avery\nJordan\nSam\nRiley\nMorgan\nCasey\nTaylor\nJamie";
const number=(n:number|null|undefined)=>n==null?"Pending":`#${String(n).padStart(2,"0")}`;
function cardInventory(player:P){
 const kinds:Card[]=["steal","firewall"];
 return kinds.map(kind=>{
  const held=player.cards?.filter(card=>card===kind).length??0;
  const ready=readyCardCount(player,kind);
  return {kind,name:kind==="steal"?"Steal":"Firewall",held,ready,waiting:held-ready};
 }).filter(card=>card.held>0);
}
const clock=(n:number)=>`${String(Math.floor(Math.max(n,0)/60)).padStart(2,"0")}:${String(Math.max(n,0)%60).padStart(2,"0")}`;
const rosterOf=(s:string)=>s.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).map((s,i)=>{const m=s.match(/^(.*),\s*(\d+)$/);return {name:m?m[1].trim():s,contributed:m?Number(m[2]):i+1};});
function Euno({size=240,pose}:{size?:number;pose?:string}){return <img className="euno" src={pose?'/assets/euno-'+pose+'.webp':'/assets/euno.png'} width={size} height={size} alt={pose?'Euno the detective, '+pose.replaceAll('-',' '):'Euno, ZYNAX’s penguin detective'}/>;}
function Icon({name}:{name:string}){return <span className="icon" aria-hidden="true"><img src={`/assets/${name}.svg`} alt=""/></span>;}
function Badge({children,tone="gold"}:{children:ReactNode;tone?:string}){return <span className={`badge badge-${tone}`}>{children}</span>;}
function Stat({value,label}:{value:ReactNode;label:string}){return <div className="stat"><strong className="num">{value}</strong><span>{label}</span></div>;}
function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}){return <label className="field"><span>{label}</span>{children}{hint&&<small>{hint}</small>}</label>;}
function download(name:string,rows:unknown[][]){const csv=rows.map(r=>r.map(v=>`"${String(v??"").replaceAll('"','""')}"`).join(",")).join("\r\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}

export default function GameApp(){
 const [viewerCode,setViewerCode]=useState("");const viewerLinkAttempt=useRef("");
 const cardRetry=useRef<CardAttempt|null>(null);
 const boardPickerHeading=useRef<HTMLHeadingElement>(null),boardStealButton=useRef<HTMLButtonElement>(null),boardContent=useRef<HTMLDivElement>(null);
 const [restartOpen,setRestartOpen]=useState(false),[restartWord,setRestartWord]=useState('');
 const [liveStatus,setLiveStatus]=useState<RevisionStatus|'idle'>('idle'),[setupCode,setSetupCode]=useState('');
 const clockBase=useRef({serverNow:Date.now(),localMono:0,roundTrip:Infinity}),authEpoch=useRef(0),posting=useRef(false);
 const [d,setD]=useState<Data|null>(null),[view,setView]=useState<View>("home"),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[now,setNow]=useState(Date.now());
 const acceptClock=useCallback((serverNow:unknown,started:number)=>{
  if(typeof serverNow!=='number'||!Number.isFinite(serverNow))return;
  const received=performance.now(),roundTrip=received-started,previous=clockBase.current;
  // A slow save is a poorer clock sample than a recent fast read.
  if(received-previous.localMono<60_000&&roundTrip>previous.roundTrip)return;
  const estimated=serverNow+roundTrip/2;
  clockBase.current={serverNow:estimated,localMono:received,roundTrip};
  setNow(estimated);
 },[]);
 const dataRef=useRef<Data|null>(null),fullRead=useRef<FullRead|null>(null);
 const [tab,setTab]=useState("live"),[verdict,setVerdict]=useState<"pass"|"fail"|null>(null),[target,setTarget]=useState(""),[targetScreen,setTargetScreen]=useState<"board"|"player"|null>(null),[playerTab,setPlayerTab]=useState("case");
 const [code,setCode]=useState(""),[key,setKey]=useState(""),[newKey,setNewKey]=useState(""),[copied,setCopied]=useState(false),[roster,setRoster]=useState(""),[title,setTitle]=useState("The Christmas Gift Case");
 const [settings,setSettings]=useState({maxRounds:5,turnSeconds:18,challengeSeconds:8,finalSeconds:120}),[edit,setEdit]=useState<C>({id:"",prompt:"",answer:"",duration:8});
 const g=d?.game??null,active=g?.players[g.currentIndex],me=g?.players.find(p=>p.id===d?.playerId),host=d?.role==="host";
 const seconds=g?.deadline?Math.ceil((g.deadline-now)/1000):0;
 const exchangeTargets=useMemo(()=>g&&me?g.players.filter(p=>p.id!==me.id&&p.gift!==null):[],[g,me]);
 const canSteal=d?.role==="player"&&!!g&&!!me&&!g.paused&&me.gift!==null&&exchangeTargets.length>0&&readyCardCount(me,"steal")>0&&
  (g.phase==="board"||g.phase==="final-window"&&seconds>0);
 const cardScope=g&&d?.role==="player"?JSON.stringify([d.playerId,g.id,g.log[0]?.at,g.round,g.phase]):null;
 const challenge=g?.phase==="board"&&["challenge","awaiting-verdict"].includes(g.turnStatus),waiting=challenge&&(g?.turnStatus==="awaiting-verdict"||!g?.paused&&seconds<=0);
 const rollView=g?rollVisual(g,now):{rolling:false,progress:1,position:0,face:null},isRolling=rollView.rolling;
 const inMotion=isRolling&&rollView.progress<1;
 const shownRoll=g?.lastRoll??(isRolling&&!inMotion?g?.rollEvent?.value:null)??null;
 const landingSpace=shownRoll!==null?String(rollView.position+1).padStart(2,'0'):null;
 const rollLabel=inMotion?(g?.paused?'Roll paused':'Rolling…'):shownRoll!==null?`Rolled ${shownRoll}`:active?.gift!=null?'Card turn':'Ready to roll';
 const gameDie=g&&<LiveRollDie event={g.rollEvent} lastRoll={g.lastRoll} rolling={isRolling} progress={rollView.progress} paused={g.paused}/>;
 const landingAge=g?.rollEvent?now-g.rollEvent.revealAt:undefined;
 const notice=boardNotice(g,{role:d?.role??"public",playerId:d?.playerId,viewerId:d?.viewerId,view},
  labels[kinds[g?.rollEvent?.to??active?.position??0]],now);
 const swapFeed=useMemo(()=>privateSwapFeed(g,{role:d?.role??"public",playerId:d?.playerId,view}),[g,d?.role,d?.playerId,view]);
 const watchMode=view==='watch'||d?.role==='viewer';
 const canRollHere=!watchMode&&d?.role==='player'&&d.playerId===active?.id&&g?.phase==='board'&&g.turnStatus==='awaiting-roll'&&active?.gift===null&&!g.paused;
 const go=useCallback((v:View)=>{setTargetScreen(null);setView(v);setError("");setRestartOpen(false);setRestartWord("");const u=new URL(location.href);if(u.searchParams.get("view")==="rules"&&v!=="rules")u.hash="";u.searchParams.set("view",v);history.pushState({},"",u);window.scrollTo({top:0});},[]);
 const clearAccessCodes=useCallback((clearGenerated=true)=>{
  setKey('');setCode('');setViewerCode('');setSetupCode('');viewerLinkAttempt.current='';setCopied(false);
  if(clearGenerated)setNewKey('');
 },[]);
 const clearPrivateDrafts=useCallback(()=>{
  cardRetry.current=null;
  setRoster('');setTarget('');setTargetScreen(null);setEdit({id:'',prompt:'',answer:'',duration:8});setVerdict(null);
  setRestartOpen(false);setRestartWord('');setTab('live');setPlayerTab('case');
 },[]);
 const acceptData=useCallback((value:Data)=>{
  const previous=dataRef.current;
  const sameIdentity=identityKey(previous)===identityKey(value);
  // A new identity or public downgrade must win over the old identity's revision.
  if(previous&&sameIdentity&&previous.revision>value.revision)return;
  if(!sameIdentity){clearAccessCodes();clearPrivateDrafts();}
  dataRef.current=value;setD(value);
 },[clearAccessCodes,clearPrivateDrafts]);
 const abortFullRead=useCallback((owner?:string)=>{const pending=fullRead.current;if(!pending||owner!==undefined&&pending.identity!==owner)return;fullRead.current=null;pending.controller.abort();},[]);
 const refreshStrict=useCallback(():Promise<void>=>{
  if(posting.current)return Promise.reject(Error('A game update is in progress.'));
  const epoch=authEpoch.current,pending=fullRead.current;
  if(pending&&pending.epoch===epoch&&!pending.controller.signal.aborted)return pending.task;
  abortFullRead();
  const controller=new AbortController(),owner=identityKey(dataRef.current),started=performance.now();
  const task=Promise.resolve().then(async()=>{
   try{
    if(controller.signal.aborted||epoch!==authEpoch.current)throw Error('The game request was superseded.');
    const r=await fetch('/api/game',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10_000)])});
    const value=await r.json() as Data;
    if(controller.signal.aborted||epoch!==authEpoch.current)throw Error('The game request was superseded.');
    if(!r.ok)throw Error(value.error||'The case could not be loaded.');
    if(!value||typeof value.role!=='string'||!Number.isSafeInteger(value.revision)||value.revision<0)throw Error('The game response was invalid.');
    acceptClock(value.serverNow,started);acceptData(value);
   }catch(cause){
    if(!controller.signal.aborted&&epoch===authEpoch.current)setError(cause instanceof Error?cause.message:'The case could not be loaded.');
    throw cause;
   }finally{
    if(fullRead.current?.controller===controller)fullRead.current=null;
    if(!controller.signal.aborted&&epoch===authEpoch.current)setLoading(false);
   }
  });
  fullRead.current={controller,epoch,identity:owner,task};
  return task;
 },[acceptClock,acceptData,abortFullRead]);
 const refresh=useCallback(async()=>{try{await refreshStrict();}catch{/* The read reports current errors; event handlers do not reject. */}},[refreshStrict]);
 useEffect(()=>{
  clockBase.current.localMono=performance.now();
  const read=()=>{setTargetScreen(null);const v=new URLSearchParams(location.search).get('view');setView(['host','board','watch','player','rules'].includes(v||'')?v as View:'home');};
  read();void refresh();window.addEventListener('popstate',read);
  const focus=()=>{if(document.visibilityState==='visible')void refresh();};
  document.addEventListener('visibilitychange',focus);window.addEventListener('online',focus);
  const t=setInterval(()=>setNow(clockBase.current.serverNow+performance.now()-clockBase.current.localMono),100);
  return()=>{abortFullRead();clearInterval(t);window.removeEventListener('popstate',read);document.removeEventListener('visibilitychange',focus);window.removeEventListener('online',focus);};
 },[refresh,abortFullRead]);
 const authenticatedIdentity=identityKey(d);
 useEffect(()=>{
  if(!authenticatedIdentity){setLiveStatus('idle');return;}
  let active=true;
  const sync=startRevisionSync({
   check:async signal=>{
    const epoch=authEpoch.current,started=performance.now();
    if(posting.current)throw Error('A game update is in progress.');
    const r=await fetch('/api/game/revision',{cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(5_000)])});
    if(!active||signal.aborted||epoch!==authEpoch.current)throw Error('The identity changed during the revision read.');
    if(r.status===401)return {authorized:false,revision:0};
    if(!r.ok)throw Error('Live updates are temporarily unavailable.');
    const value:unknown=await r.json();
    if(!active||signal.aborted||epoch!==authEpoch.current)throw Error('The identity changed during the revision read.');
    if(!value||typeof value!=='object'||!('revision' in value)||!Number.isSafeInteger(value.revision)||(value.revision as number)<0)throw Error('The revision response was invalid.');
    if('serverNow' in value)acceptClock(value.serverNow,started);
    return {authorized:true,revision:value.revision as number};
   },
   getRevision:()=>dataRef.current?.revision??-1,
   refresh:refreshStrict,
   status:value=>{if(active)setLiveStatus(value);},
   isOnline:()=>navigator.onLine,
   onUnauthorized:()=>{
    if(!active)return;
    authEpoch.current++;abortFullRead();
    const previous=dataRef.current;
    const publicData:Data={game:null,role:'public',eventExists:previous?.eventExists??!!previous?.game,revision:previous?.revision??0};
    dataRef.current=publicData;setD(publicData);setLiveStatus('idle');
    clearAccessCodes();clearPrivateDrafts();
   },
  });
  return()=>{active=false;sync.stop();abortFullRead(authenticatedIdentity);};
 },[authenticatedIdentity,refreshStrict,abortFullRead,clearAccessCodes,clearPrivateDrafts,acceptClock]);
 useEffect(()=>{if(!g?.deadline||g.paused)return;const remaining=g.deadline-(clockBase.current.serverNow+performance.now()-clockBase.current.localMono);const t=setTimeout(()=>void refresh(),Math.max(0,remaining)+100+Math.random()*150);return()=>clearTimeout(t);},[g?.deadline,g?.paused,refresh]);
 useEffect(()=>{cardRetry.current=null;setTarget('');setTargetScreen(null);if(g?.phase==='lobby')setPlayerTab('case');},[cardScope,g?.phase]);
 useEffect(()=>{
  if(targetScreen!=="board"||view!=="board")return;
  if(canSteal){boardPickerHeading.current?.focus();}
  else {setTargetScreen(null);boardContent.current?.focus({preventScroll:true});}
 },[targetScreen,view,canSteal]);
 useEffect(()=>{setVerdict(null);},[g?.currentIndex,g?.challenge?.id,g?.round]);
 useEffect(()=>{if(g&&host)setSettings({maxRounds:g.maxRounds,...g.settings});},[g?.id,host]);
 async function post(body:Record<string,unknown>,settled?:()=>void){
  if(posting.current)return null;
  posting.current=true;const epoch=++authEpoch.current;abortFullRead();
  if(body.type==='logout'){clearAccessCodes();clearPrivateDrafts();}
  const started=performance.now();setBusy(true);setError("");
  try{
   const r=await fetch("/api/game",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
   const v=await r.json() as Data;if(epoch!==authEpoch.current)return null;
   if(r.ok||r.status>=400&&r.status<500)settled?.();
   acceptClock(v.serverNow,started);if(v.game!==undefined)acceptData(v);
   if(!r.ok)throw Error(v.error||"That action could not be completed.");
   if(['setup','hostLogin','join','viewerJoin'].includes(String(body.type)))clearAccessCodes(body.type!=='setup');
   // The newly generated organizer code stays visible until sign-out/identity change.
   if(body.type==='setup'&&v.hostAccessCode)setNewKey(v.hostAccessCode);
   return v;
  }catch(e){if(epoch===authEpoch.current)setError(e instanceof Error?e.message:"That action could not be completed.");return null;}
  finally{posting.current=false;setBusy(false);void refresh();}
 }
 function sendCard(attempt:CardAttempt){
  return post(attempt.body,()=>{if(cardRetry.current===attempt)cardRetry.current=null;});
 }
 function cmd(type:string,extra:Record<string,unknown>={}){
  const body={type:"command",command:{type,...extra},expectedRevision:d?.revision};
  if(!cardScope||!g||!g.log[0]||(type!=="steal"&&type!=="request")){
   cardRetry.current=null;return post(body);
  }
  const key=JSON.stringify([type,extra.targetId]);
  let attempt=cardRetry.current;
  if(!attempt||attempt.scope!==cardScope||attempt.key!==key){
   attempt={scope:cardScope,key,body:{...body,cardIntent:{id:crypto.randomUUID(),gameId:g.id,startedAt:g.log[0].at,round:g.round,phase:g.phase}}};
   cardRetry.current=attempt;
  }
  return sendCard(attempt);
 }
 useEffect(()=>{if(loading||!['board','watch'].includes(view))return;const u=new URL(location.href);const invitation=new URLSearchParams(u.hash.slice(1)).get('viewer');if(!invitation||viewerLinkAttempt.current===invitation)return;viewerLinkAttempt.current=invitation;u.hash='';history.replaceState({},'',u);setViewerCode(invitation);if(d?.role==='host'||d?.role==='player')return;void post({type:'viewerJoin',code:invitation});},[loading,view]);
 async function setup(demo=false){const entries=rosterOf(demo?sample:roster);if(entries.length<2){setError("Add at least two detectives, one per line.");return;}const v=await post({type:"setup",setupCode,title:demo?"Sample rehearsal / The Gift Case":title,roster:entries});if(v){setRoster(entries.map(p=>p.name).join("\n"));setTab("participants");go("host");}}
 async function login(e:FormEvent,asHost:boolean){e.preventDefault();if(await post({type:asHost?"hostLogin":"join",code:asHost?key:code}))go(asHost?"host":"player");}
 const link=(v:View,s:string)=><a href={`?view=${v}`} aria-current={view===v?"page":undefined} onClick={e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();go(v);}}>{s}</a>;
 const header=<header className="site-header">
   <a className="bureau-brand" href="?view=home" aria-label="ZYNAX case briefing" onClick={e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();go('home');}}>
     <img src="/assets/zynax.png" alt="ZYNAX" width="144" height="58"/>
     <span className="site-title">Detective Bureau</span>
   </a>
   <nav aria-label="Main navigation">
     {view==='board'||view==='watch'?<>
       {watchMode&&<Badge tone="green">View only</Badge>}
       {d?.role==='viewer'?<Button variant="ghost" onClick={async()=>{if(await post({type:'logout'}))go('home');}}>Leave viewer screen</Button>:<>
         {d?.role==='player'?link('player','My board'):!host&&link('player','Player sign in')}
         {host&&link('host','Host desk')}
       </>}
     </>:<>
       {link('rules','How to play')}{link('board','Live board')}
       {view==='home'?<button type="button" className="header-host" onClick={()=>go('host')}>Open host control</button>:host&&link('host','Host desk')}
       {d?.role==='player'&&link('player','My board')}
     </>}
   </nav>
   <span className="live-status" data-status={liveStatus} role="status">{liveStatus==='idle'?'Sign in for live updates':liveStatus==='live'?'Live updates':liveStatus==='offline'?'Offline / reconnecting':liveStatus==='reconnecting'?'Reconnecting…':'Connecting…'}</span>
 </header>;
 const Btn=useCallback(({type,children,disabled=false,secondary=false,extra={}}:{type:string;children:ReactNode;disabled?:boolean;secondary?:boolean;extra?:Record<string,unknown>})=><Button variant={secondary?"secondary":"default"} disabled={busy||disabled} onClick={()=>void cmd(type,extra)}>{children}</Button>,[busy,d?.revision]);

 function Home(){return <CaseBriefing title={g?.title || "The Christmas Gift Case"} detectives={g?.players.length??53} registered={!!g} spaces={kinds} onJoin={()=>go("player")} onWatch={()=>go("watch")} onRules={()=>go("rules")}/>;}
 function Setup(){return <section className="paper setup-layout"><div><Badge>Host setup</Badge><h1>Open your gift case.</h1><p>Register the committee in playing order.</p><form onSubmit={e=>{e.preventDefault();void setup();}}><Field label="Private setup code" hint="Only the organizer needs this code to create the event."><input required type="password" autoComplete="off" value={setupCode} onChange={e=>setSetupCode(e.target.value)}/></Field><Field label="Event title"><input required maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></Field><Field label="Committee members" hint="One name per line, in playing order."><textarea required rows={9} placeholder={"Mei Tan\nAaron Lim\nBella Wong"} value={roster} onChange={e=>setRoster(e.target.value)}/></Field><Button type="submit" disabled={busy}>Create event</Button></form></div><aside className="setup-aside"><Euno/><h2>Rehearse before the party.</h2><p>Try the complete game with eight sample detectives. Replace the roster before starting your real game.</p><Button variant="secondary" disabled={busy} onClick={()=>void setup(true)}>Start a sample rehearsal</Button><small>An event is created once. Save your host code after setup.</small></aside></section>;}
 function Login({asHost=false}:{asHost?:boolean}) {
  return <section className="paper login-sheet">
   <h1>{asHost?"The host desk":"Your invitation"}</h1>
   <p>{asHost?"Enter the host access code you saved when you opened the case.":"Use the private code your host sent with your name."}</p>
   <form onSubmit={e=>void login(e,asHost)}>
    <Field label={asHost?"Host access code":"Private player code"}>
     <input required type={asHost?"password":"text"} autoComplete="off" spellCheck={false} value={asHost?key:code} onChange={e=>asHost?setKey(e.target.value):setCode(e.target.value)}/>
    </Field>
    <Button type="submit" disabled={busy}>{busy?"Opening…":asHost?"Open host desk":"Join the case"}</Button>
   </form>
   <Euno size={240} pose={asHost?"checking-clues":"on-the-case"}/>
  </section>;
 }
 function Owners({compact=false}:{compact?:boolean}){
  if(!g)return null;
  const revealed=g.players.filter(player=>player.gift!==null).length;
  return <section className={`ownership case-ledger ${compact?'paper':''}`} aria-label="Gift holders">
   <div className="ledger-head"><h2>{g.phase==='finished'?'Final gift evidence':'Gift holders'}</h2><span className="ledger-count" aria-label={`${revealed} of ${g.players.length} gifts revealed`}>{revealed} / {g.players.length}</span></div>
   <progress className="ledger-progress" value={revealed} max={g.players.length||1} aria-label="Gifts revealed"/>
   <div className="table-scroll" role="region" aria-label="Gift ownership list" tabIndex={0}><table>
    <thead><tr><th scope="col">Detective</th><th scope="col">Gift</th><th scope="col">Status</th></tr></thead>
    <tbody>{g.players.map(player=>{
     const status=player.gift===null?'Awaiting gift':g.phase==='finished'?'Final':'Available';
     return <tr key={player.id}><td>{player.name}</td><td className="ledger-gift num">{player.gift===null?<span aria-label="Pending">—</span>:number(player.gift)}</td><td><span className={player.gift===null?'ledger-pending':'ledger-held'}>{status}</span></td></tr>;
    })}</tbody>
   </table></div>
  </section>;
 }
 function PublicClue(){return <section className="public-challenge"><div className="roll-result-strip">{gameDie}<strong>Rolled {g?.lastRoll}</strong><span>{landingSpace && `Space ${landingSpace} / `}Clue challenge</span></div><div className="challenge-heading"><h1>{waiting?"Time is up. Verdict pending.":`${active?.name}, follow the clue.`}</h1><Stat value={g?.paused?"Paused":waiting?"Review":clock(seconds)} label={waiting?"Host confirmation pending":"Answering time"}/></div><div className="paper clue-display"><div><h2>{g?.challenge?.prompt}</h2><p>Give your answer aloud to the host.</p></div><BoardEuno size={250} pose="checking-clues" paused={!!g?.paused} reactionAgeMs={landingAge}/></div><div className="answering-status"><Badge>{g?.paused?"Answering paused":waiting?"Awaiting host verdict":"Answering in progress"}</Badge><p>The host confirms Pass or Fail after your answer.</p></div><p className="page-footnote">The timer ends the answering window. It does not decide the result.</p></section>;}
 function ViewerLogin(){return <section className="paper login-sheet"><Badge tone="green">View only</Badge><h1>Watch Euno’s investigation.</h1><p>Ask the host for a viewer invitation. The host controls access and can revoke it at any time.</p><form onSubmit={async e=>{e.preventDefault();if(await post({type:'viewerJoin',code:viewerCode}))go('watch');}}><Field label="Viewer access code" hint="Use the code from your host, or open their invitation link."><input required autoComplete="off" value={viewerCode} onChange={e=>setViewerCode(e.target.value)}/></Field><Button type="submit" disabled={busy}>Open live view</Button></form><p>Players: {link('player','Sign in with your player code')}. Hosts: {link('host','Open host control')}.</p><Euno size={180} pose="watching"/></section>;}
 function renderBoardTrack(action?:ReactNode){
  if(!g)return null;
  const spaces:Record<string,{icon:string;rule:string}>={
   vault:{icon:'gift',rule:'Land here to open your assigned gift. Your gift number appears in the ledger for everyone to see.'},
   challenge:{icon:'clue',rule:'Answer the clue aloud. The host confirms Pass or Fail. A pass opens your gift. A fail leaves it sealed for a later turn or recovery.'},
   glitch:{icon:'lead',rule:'Draw a secret Steal or Firewall if you have a free slot. Check My board to see your card. It becomes ready next round.'}
  };
  const next=g.players[(g.currentIndex+1)%g.players.length];
  const hasGift=active?.gift!=null;
  return <figure className="case-track">
     <div className="game-board" role="group" aria-label="Twelve-space detective game board" data-rolling={inMotion}>
      {kinds.map((kind,index)=>{
       const current=rollView.position===index;
       const serial=String(index+1).padStart(2,'0');
       const markerRoll=current&&!inMotion?shownRoll:null;
       const positionLabel=markerRoll!==null?`, landed with roll ${markerRoll}`:current?', current position':'';
       return <button key={index} type="button" className={`board-space space-${kind}${current?' current-space':''}${current&&inMotion?' spinning-space':''}`} style={{gridRow:pos[index][0],gridColumn:pos[index][1]}} aria-label={`Space ${serial}, ${labels[kind]}${positionLabel}. Read rule`} aria-haspopup="dialog" aria-controls={'rule-'+kind} onClick={()=>{const dialog=document.getElementById('rule-'+kind);if(dialog instanceof HTMLDialogElement)dialog.showModal();}}>
        <span className="space-top">
         {markerRoll!==null?<span className="landing-space-id">Space {serial}</span>:<Icon name={spaces[kind].icon}/>}
         <span className="space-number num" data-landing-roll={markerRoll??undefined}>{markerRoll??serial}</span>
        </span><strong>{labels[kind]}</strong>
       </button>;
      })}
      <div className="board-centre">
       <BoardEuno size={180} pose={hasGift?'eureka':'on-the-case'} paused={g.paused} rollProgress={inMotion?rollView.progress:undefined} reactionAgeMs={landingAge}/>
       <div className="turn-docket"><small>{isRolling?'Following the dice':'Current detective'}</small><h2>{active?.name}</h2>
        <div className="board-dice-readout">{gameDie}<div>
         <strong className="roll-label" aria-live="polite">{rollLabel}</strong>
         <span className="board-timer num">{g.paused?'Paused':g.deadline?clock(seconds):'Turn complete'}</span>
        </div></div>
        {hasGift&&<div className="board-gift-reveal" aria-live="polite"><small>Gift received</small><strong className="num">{number(g.lastOutcome?.revealedGift??active?.gift)}</strong></div>}
       </div>
      </div>
     </div>
     <figcaption className="track-caption"><span>{landingSpace?`Rolled ${shownRoll}. Landed on space ${landingSpace}.`:g.turnStatus==="awaiting-roll"?`Roll from space ${String(rollView.position+1).padStart(2,"0")}.`:'Select a space to read its rule.'}</span>{next&&<span>Up next <strong>{next.name}</strong></span>}{action}</figcaption>
     {Object.entries(spaces).map(([kind,space])=><dialog className={'space-rule space-'+kind} id={'rule-'+kind} key={kind} aria-labelledby={'rule-title-'+kind}>
      <div className="rule-face"><Icon name={space.icon}/><h2 id={'rule-title-'+kind}>{labels[kind]}</h2><p>{space.rule}</p><form method="dialog"><Button type="submit">Back to the board</Button></form></div>
     </dialog>)}
  </figure>;
 }
 function Board(){
  if(!g&&d?.eventExists)return ViewerLogin();
  if(!g)return <section className="empty-case"><Euno pose="watching"/><h1>The case opens soon.</h1><p>Your host has not registered the event yet.</p></section>;
  if(challenge)return PublicClue();
  if(g.phase==='board'&&g.challenge&&g.lastOutcome&&['pass','fail'].includes(g.lastOutcome.kind)){
   const passed=g.lastOutcome?.kind==='pass';
   return <section className="verdict-display"><div><Badge tone={passed?'green':'rust'}>{passed?'Pass':'Fail'} confirmed by host</Badge><h1>{passed?'Clue accepted.':'This lead stays open.'}</h1><p>{passed?`The host accepted ${active?.name}’s answer.`:`${active?.name}’s gift remains sealed until a later turn or recovery.`}</p>{passed&&<strong className="reveal-gift num">{number(g.lastOutcome.revealedGift??active?.gift)}</strong>}<small>The host opens the next turn.</small></div><BoardEuno size={340} pose={passed?'good-job':'nope'} paused={g.paused} reactionAgeMs={g.lastOutcome.at!==undefined?now-g.lastOutcome.at:g.log.length?now-g.log[g.log.length-1].at:undefined}/></section>;
  }
  const phaseNotes:Record<string,[string,string]>={
   lobby:['Gather your detectives.','The game begins when the host opens the first round.'],
   recovery:['Every gift, accounted for.','Recovery has opened all remaining gifts. Your cards stay with you.'],
   'final-window':['Plan your final exchange.','Players with a ready Steal can queue one private request before the window closes.'],
   resolving:['Final requests are closed.','Requests are processed in the order received. The host confirms ownership for pickup.'],
   finished:['Your final gift is ready.','Find your name in the ledger and collect the gift beside it.']
  };
  const phaseNote=phaseNotes[g.phase];
  return <div className="case-board-view">
   <div className="board-heading"><h1>{g.title}</h1><div className="board-stats">
    <Stat value={g.round+' / '+g.maxRounds} label="Round"/><Stat value={g.players.filter(player=>player.gift!==null).length+' / '+g.players.length} label="Gifts revealed"/>
    <Badge tone={g.paused?'gold':'green'}>{g.paused?'Game paused':inMotion?'Dice in motion':phases[g.phase]}</Badge>
   </div></div>
   {canRollHere&&<section className="board-your-turn"><div><strong>It’s your turn, {me?.name}.</strong><span>Roll to move the shared marker.</span></div><Button disabled={busy} onClick={()=>void cmd('roll')}>{busy?'Starting roll…':'Roll the dice'}</Button></section>}
   {g.phase==='board'?<div className="board-layout">
    {renderBoardTrack()}
    {Owners({compact:true})}
   </div>:<>{phaseNote&&<section className="phase-display"><div><h2>{phaseNote[0]}</h2><p>{phaseNote[1]}</p>{g.phase==='final-window'&&<strong className="phase-timer num">{g.paused?'Paused':clock(seconds)}</strong>}</div><BoardEuno size={280} pose={g.phase==='finished'?'case-solved':g.phase==='recovery'?'eureka':'watching'} paused={g.paused}/></section>}{Owners({})}</>}
   {g.lastOutcome&&<p className="live-outcome" aria-live="polite">{g.lastOutcome.message}</p>}
  </div>;
 }
 function Verdict(){return <section className="verdict-layout"><div className="verdict-reference"><h2>{g?.challenge?.prompt}</h2><Badge tone="rust">Reference answer / Host only</Badge><h3>{g?.challenge?.answer}</h3><p>Use your judgment. Accept a clear spoken response that satisfies this clue.</p><div className="euno-guidance"><Euno size={160}/><p>Check the response.<br/>Choose Pass or Fail.<br/>Confirm once to publish.</p></div></div><section className="verdict-panel"><h2>Your verdict</h2><p>{active?.name} / {number(active?.gift)}</p><Badge>{verdict?`${verdict==="pass"?"Pass":"Fail"} selected`:"No result selected"}</Badge><p>Selecting a result does not publish it. Confirm your choice below.</p><div className="verdict-options" role="group" aria-label="Challenge result">{(["pass","fail"] as const).map(v=><Button key={v} aria-pressed={verdict===v} variant={verdict===v?"default":"secondary"} disabled={busy} onClick={()=>setVerdict(v)}>{v==="pass"?"Pass":"Fail"}{verdict===v?" selected":""}</Button>)}</div><hr/><p>{verdict==="pass"?"On confirmation: reveal the assigned gift.":verdict==="fail"?"On confirmation: keep the gift pending.":"Choose a result to enable confirmation."}</p><Button disabled={!verdict||busy||g?.paused} onClick={async()=>{if(await cmd("verdict",{result:verdict}))setVerdict(null);}}>{busy?"Confirming…":verdict?`Confirm ${verdict} result`:"Confirm result"}</Button><div className="button-row"><Button variant="secondary" disabled={busy} onClick={()=>void cmd(g?.paused?"resume":"pause")}>{g?.paused?"Resume answering":"Pause answering"}</Button><Button variant="secondary" disabled={busy||!d?.canUndo} onClick={()=>void post({type:"undo",expectedRevision:d?.revision})}>Undo last action</Button></div><small>Timer expiry never selects Fail. The challenge stays pending until you confirm a verdict.</small></section></section>;}
 function Host(){if(!g)return d?.eventExists?Login({asHost:true}):Setup();if(!host)return Login({asHost:true});return <div className="host-content"><div className="page-title"><div><h1>Run the investigation.</h1><p>{g.title}</p></div><div className="host-title-actions"><Badge tone="green">{phases[g.phase]}{g.paused?" / Paused":""}</Badge><Button variant="destructive" disabled={busy} onClick={()=>{setRestartWord("");setRestartOpen(true);}}>Restart game</Button></div></div>{restartOpen&&<form className="restart-confirmation" aria-labelledby="restart-title" onKeyDown={e=>{if(e.key==="Escape"&&!busy){setRestartOpen(false);setRestartWord("");}}} onSubmit={async e=>{e.preventDefault();if(restartWord.trim()!=="RESTART")return;if(await cmd("restart",{confirmation:"RESTART"})){setRestartOpen(false);setRestartWord("");setTab("live");setTarget("");setTargetScreen(null);setVerdict(null);}}}><h2 id="restart-title">Restart this game?</h2><p>Return all {g.players.length} detectives to the lobby. This clears gifts, cards, turns, timers, requests, pickup marks, and Undo history. Participants, invitation codes, settings, and the challenge bank are kept.</p><Field label="Type RESTART to confirm" hint="This cannot be undone. Export the ownership list first if you need a record."><input autoFocus autoComplete="off" spellCheck={false} value={restartWord} disabled={busy} onChange={e=>setRestartWord(e.target.value)}/></Field><div className="button-row"><Button variant="secondary" disabled={busy} onClick={()=>{setRestartOpen(false);setRestartWord("");}}>Cancel</Button><Button type="submit" variant="destructive" disabled={busy||restartWord.trim()!=="RESTART"}>{busy?"Restarting…":"Restart and return to lobby"}</Button></div></form>}{newKey&&<div className="host-key"><div><strong>Save your host access code</strong><p>This private code reopens the host desk on another device.</p><code>{newKey}</code></div><Button variant="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(newKey);setCopied(true);}catch{setError("Select and copy the host code manually.");}}}>{copied?"Copied":"Copy host code"}</Button><Button variant="ghost" onClick={()=>setNewKey("")}>I’ve saved it</Button></div>}<nav className="host-tabs" aria-label="Host sections">{[["live","Live game"],["pickup","Gift pickup"],["participants","Participants"],["challenges","Challenge bank"],["settings","Game settings"],["viewers","View-only access"]].map(([k,s])=><button key={k} type="button" aria-current={tab===k?"page":undefined} onClick={()=>{setTab(k);if(k==="participants")setRoster(g.players.map(p=>p.name).join("\n"));}}>{s}</button>)}</nav>
 {tab==="live"&&<>{challenge?Verdict():<div className={g.phase==="board"?"host-live-top case-board-view host-live-board":"host-live-top"}>
  {g.phase==="board"&&renderBoardTrack(g.turnStatus==="awaiting-roll"?<Button variant="secondary" disabled={busy||g.paused} onClick={()=>void cmd("roll")}>Host roll override</Button>:undefined)}
  <section className="active-turn"><div className="section-title"><h2>{g.phase==="lobby"?"Ready to open the case?":active?.name}</h2><Badge>{number(active?.gift)}</Badge></div><p>{g.phase==="lobby"?`${g.players.length} detectives registered. Check the roster before starting.`:`Turn ${g.currentIndex+1} of ${g.players.length} / ${g.turnStatus.replaceAll("-"," ")}`}</p><div className="facts"><Stat value={g.phase==="lobby"?"Ready":g.paused?"Paused":clock(seconds)} label="Turn timer"/><Stat value={`${g.round} / ${g.maxRounds}`} label="Current round"/></div><div className="button-row">{g.phase==="lobby"?<Btn type="start">Start the investigation</Btn>:<><Btn type={g.paused?"resume":"pause"} disabled={g.phase==="finished"}>{g.paused?"Resume game":"Pause game"}</Btn><Btn type="next" secondary disabled={g.paused||g.phase!=="board"||isRolling}>End turn</Btn></>}<Button variant="secondary" disabled={busy||!d?.canUndo} onClick={()=>void post({type:"undo",expectedRevision:d?.revision})}>Undo last action</Button></div></section><section className="event-controls"><h2>Event controls</h2><div className="button-row"><Btn type="recovery" secondary disabled={g.phase!=="board"||g.paused||isRolling}>Start recovery</Btn></div><p className="helper">Recovery reveals all pending gifts and readies the remaining cards for the final window.</p><div className="button-row"><Btn type="openFinal" secondary disabled={g.phase!=="recovery"||g.paused}>Open final request window</Btn><Btn type="closeFinal" secondary disabled={g.phase!=="final-window"||g.paused}>Close submissions</Btn><Btn type="finish" secondary disabled={g.phase!=="resolving"||g.paused}>Confirm final ownership</Btn></div></section></div>}
 {(g.phase==="final-window"||g.phase==="resolving")&&<section className="queue-section"><div className="section-title"><h2>Final request queue</h2><strong className="num">{g.phase==="final-window"?clock(seconds):"Submissions closed"}</strong></div><p>Requests resolve automatically in the order received when submissions close. Each exchange uses the target’s gift at that moment.</p><div className="table-scroll"><table><thead><tr><th>Detective</th><th>Target</th><th>Resolution</th></tr></thead><tbody>{(g.requestOrder??Object.keys(g.requests)).map(id=><tr key={id}><td>{g.players.find(p=>p.id===id)?.name}</td><td>{g.players.find(t=>t.id===g.requests[id])?.name}</td><td>{g.resolutions.find(r=>r.playerId===id)?.message||"Queued"}</td></tr>)}</tbody></table>{Object.keys(g.requests).length===0&&<p className="empty-inline">No requests submitted. The host can confirm final ownership after the window closes.</p>}</div></section>}
 {g.phase==="finished"&&<Button onClick={()=>setTab("pickup")}>Open gift pickup checklist</Button>}
 <div className="host-live-bottom"><section><h2>Turn order</h2><div className="table-scroll"><table><thead><tr><th>Order / Detective</th><th>Gift</th><th>Private cards</th><th>Status</th></tr></thead><tbody>{g.players.map((p,i)=><tr key={p.id} className={i===g.currentIndex?"current-row":""}><td>{String(i+1).padStart(2,"0")} / {p.name}</td><td>{number(p.gift)}</td><td>{cardInventory(p).map(card=>`${card.name} × ${card.held}${card.waiting?` (${card.waiting} ready next round)`:''}`).join(', ')||'None'}</td><td>{g.phase==="finished"?"Final":i===g.currentIndex?"Current detective":p.gift!==null?"Gift revealed":"Dice turn pending"}</td></tr>)}</tbody></table></div></section><section className="activity"><h2>Recent activity</h2>{g.log.slice(-6).reverse().map((l,i)=><p key={`${l.at}-${i}`}>{l.message}</p>)}</section></div></>}
 {tab==="pickup"&&<GiftPickupChecklist finished={g.phase==="finished"} players={g.players} pickups={g.pickups} busy={busy} onChange={(playerId,gift,collected)=>void cmd("setPickup",{playerId,gift,collected})}/>}
 {tab==="participants"&&<section><div className="section-title"><h2>Participant register</h2><Button variant="secondary" onClick={()=>download("euno-private-invitations.csv",[["Detective","Private player code"],...g.players.map(p=>[p.name,d?.playerCodes?.find(c=>c.id===p.id)?.code])])}>Export private invitations</Button></div><p className="helper">Keep invitation codes private. Do not project this register.</p><div className="registration-layout"><div className="table-scroll"><table><thead><tr><th>Order</th><th>Detective</th><th>Private code</th></tr></thead><tbody>{g.players.map((p,i)=><tr key={p.id}><td>{i+1}</td><td>{p.name}</td><td><code>{d?.playerCodes?.find(c=>c.id===p.id)?.code}</code></td></tr>)}</tbody></table></div><form onSubmit={e=>{e.preventDefault();void cmd("setRoster",{roster:rosterOf(roster)});}}><Field label="Playing order" hint="One name per line. Finalize the order before starting."><textarea rows={10} value={roster} disabled={g.phase!=="lobby"} onChange={e=>setRoster(e.target.value)}/></Field><Button type="submit" disabled={busy||g.phase!=="lobby"}>Save participant list</Button><small>Saving participants starts a new undo history.</small>{g.phase!=="lobby"&&<small>The roster is locked during play to preserve ownership and turn order.</small>}</form></div></section>}
 {tab==="challenges"&&<section className="registration-layout"><div><h2>Challenge bank</h2><p>Answers stay private. Every result needs the host’s confirmed verdict.</p><div className="challenge-list">{g.challengeBank?.map(c=><button key={c.id} type="button" onClick={()=>setEdit({...c})}><strong>{c.prompt}</strong><span>{c.duration} seconds</span></button>)}</div><Button variant="secondary" onClick={()=>setEdit({id:`clue-${Date.now()}`,prompt:"",answer:"",duration:g.settings.challengeSeconds})}>Add challenge</Button></div><form onSubmit={e=>{e.preventDefault();void cmd("saveChallenge",{challenge:{...edit,id:edit.id||`clue-${Date.now()}`}});}}><h2>Edit a clue</h2><Field label="Challenge prompt"><textarea rows={4} required value={edit.prompt} onChange={e=>setEdit({...edit,prompt:e.target.value})}/></Field><Field label="Host-only reference answer"><textarea rows={3} required value={edit.answer} onChange={e=>setEdit({...edit,answer:e.target.value})}/></Field><Field label="Answering time in seconds"><input type="number" min={3} max={120} value={edit.duration} onChange={e=>setEdit({...edit,duration:Number(e.target.value)})}/></Field><Button type="submit" disabled={busy||g.phase!=="lobby"}>Save challenge</Button>{g.phase!=="lobby"&&<small>Prepare the bank before starting the game.</small>}</form></section>}
 {tab==="settings"&&<form className="settings-form" onSubmit={e=>{e.preventDefault();void cmd("settings",settings);}}><h2>Game settings</h2><p>The round limit is a ceiling. The host can start recovery at the event time cutoff.</p>{[["maxRounds","Maximum board rounds",1,20],["turnSeconds","Turn timer (seconds)",5,3600],["challengeSeconds","Default answering time (seconds)",3,120],["finalSeconds","Final request window (seconds)",10,3600]].map(([k,l,min,max])=><Field key={k} label={String(l)}><input type="number" min={Number(min)} max={Number(max)} value={settings[k as keyof typeof settings]} onChange={e=>setSettings({...settings,[k]:Number(e.target.value)})}/></Field>)}<Button type="submit" disabled={busy||g.phase!=="lobby"}>Apply settings</Button>{g.phase!=="lobby"&&<small>Settings are locked once play begins.</small>}</form>}
 {tab==="viewers"&&<ViewerAccess viewers={d?.viewers||[]} busy={busy} onManage={async change=>!!await post({type:"viewerAccess",...change,expectedRevision:d?.revision})}/>}
 <footer className="host-footer"><span>Progress saved after each accepted action</span><Button variant="secondary" onClick={()=>download("euno-gift-ownership.csv",[["Detective","Gift","Final"],...g.players.map(p=>[p.name,p.gift,g.phase==="finished"?"Yes":"No"])])}>Export ownership list</Button><Button variant="ghost" onClick={async()=>{if(await post({type:"logout"}))go("home");}}>Sign out of host desk</Button></footer></div>;}

 function closeTargets(){
  setTargetScreen(null);
  if(view==="board")requestAnimationFrame(()=>{(boardStealButton.current??boardContent.current)?.focus({preventScroll:true});});
 }
 function Targets(){
  if(!g||!me)return null;
  const final=g.phase==="final-window",onBoard=targetScreen==="board";
  const selected=exchangeTargets.some(p=>p.id===target);
  return <>
    <h2 ref={onBoard?boardPickerHeading:undefined} tabIndex={onBoard?-1:undefined} id="exchange-target-title">Choose your exchange target.</h2>
    <p>Your gift is {number(me.gift)}. {final?"Your request joins the final queue.":"Confirm to use one ready Steal."} Each request uses the chosen detective’s gift when it is processed.</p>
    <fieldset className="target-list"><legend className="visually-hidden">Exchange target</legend>
      {exchangeTargets.map(p=><label key={p.id} className={`target-row ${target===p.id?"selected":""}`}>
        <input type="radio" name="target" value={p.id} checked={target===p.id}
          onChange={()=>{if(p.id!==target)cardRetry.current=null;setTarget(p.id);}}/>
        <strong>{p.name}</strong><span className="num">{number(p.gift)}</span>
      </label>)}
    </fieldset>
    {!exchangeTargets.length&&<p>No other gifts have been revealed yet.</p>}
    <small>A ready Firewall blocks one incoming Steal automatically.</small>
    <Button disabled={busy||!canSteal||!selected} onClick={async()=>{
      if(await cmd(final?"request":"steal",{targetId:target}))closeTargets();
    }}>{final?"Submit final request":"Confirm exchange attempt"}</Button>
    <Button variant="ghost" onClick={closeTargets}>{onBoard?"Back to live board":"Back to my case"}</Button>
  </>;
 }
 function StealActions(onBoard=false){
  if(!g||!me)return null;
  const final=g.phase==="final-window",request=final?g.requests[me.id]:undefined;
  const expanded=onBoard&&targetScreen==="board";
  return <>
    {request&&<div className="request-summary">
      <strong>Target: {g.players.find(p=>p.id===request)?.name}</strong>
      <p>You can change or cancel your request before submissions close. Changing target moves you to the back of the queue.</p>
      <Button variant="secondary" disabled={busy||g.paused||seconds<=0} onClick={async()=>{
        if(await cmd("request",{targetId:null}))closeTargets();
      }}>Cancel request</Button>
    </div>}
    <Button ref={onBoard?boardStealButton:undefined} disabled={busy||!canSteal}
      aria-controls={onBoard?"board-exchange-picker":undefined} aria-expanded={onBoard?expanded:undefined}
      onClick={()=>{
        if(expanded){closeTargets();return;}
        setTarget(request??"");setTargetScreen(onBoard?"board":"player");
      }}>{final?request?"Change final request":"Submit final Steal request":"Use Steal card"}</Button>
  </>;
 }
 function BoardExchange(){
  if(view!=="board"||!canSteal||!me)return null;
  const expanded=targetScreen==="board";
  return <section className="board-exchange" aria-label="Your private Steal controls" onKeyDown={event=>{
    if(expanded&&event.key==="Escape"){event.preventDefault();closeTargets();}
  }}>
    <div className="board-exchange-bar">
      <div className="board-exchange-title"><Icon name="steal"/><div><strong>Your Steal card</strong><span>{me.name} · Gift {number(me.gift)}</span></div></div>
      <div className="board-exchange-actions">{StealActions(true)}</div>
    </div>
    <div id="board-exchange-picker" className="board-exchange-picker" hidden={!expanded}>
      {expanded&&Targets()}
    </div>
  </section>;
 }
 function Player(){if(!g&&d?.eventExists)return Login({});if(!g)return <section className="paper login-sheet"><Euno/><h1>Your case is being prepared.</h1><p>The host needs to register the event before you can join.</p></section>;if(d?.role!=="player"||!me)return Login({});const turn=g.phase==="board"&&active?.id===me.id,request=g.requests[me.id];
 const reminder=upcomingTurnReminder(g,me.id);
 return <section className="player-sheet"><div className="private-identity"><strong>{me.name}</strong><small>Only you and the host</small></div>
 <nav className="player-nav" aria-label="Player navigation"><button type="button" aria-current={playerTab==="case"?"page":undefined} onClick={()=>{setPlayerTab("case");setTargetScreen(null);}}>My case</button><button type="button" aria-current={playerTab==="holders"?"page":undefined} onClick={()=>setPlayerTab("holders")}>Gift holders</button><button type="button" onClick={()=>go("rules")}>Rules</button></nav>
 <div role="status" aria-atomic="true" className={reminder?"turn-reminder":"visually-hidden"}>{reminder}</div>
 {playerTab==="holders"?Owners({}):targetScreen==="player"?Targets():<>{g.phase==="finished"?<><Badge tone="green">Ownership confirmed</Badge><h1>Your final gift.</h1></>:g.phase==="final-window"?<><div className="section-title"><strong className="player-clock num">{clock(seconds)}</strong><span>Final requests</span></div><h1>{request?"Your move is queued.":"One last exchange?"}</h1></>:<>{!reminder&&<Badge tone={turn?"green":"gold"}>{g.paused?"Game paused":turn?"It’s your turn":g.phase==="lobby"?"Waiting for the host":"Await your name"}</Badge>}<h1>{me.gift===null?"Follow your next lead.":"Your gift evidence."}</h1></>}
 {me.gift!==null?<div className="personal-gift">{turn&&shownRoll!==null?gameDie:<Icon name="gift-gold"/>}<div><span>Your current gift</span><strong className="num">{number(me.gift)}</strong><Badge tone="green">{g.phase==="finished"?"Final":"Available"}</Badge>{turn&&shownRoll!==null&&<small>{rollLabel}</small>}</div></div>:<div className="roll-stage">{turn?gameDie:<Dice value={null}/>}<strong className="num player-clock">{turn&&!challenge?clock(seconds):"Gift pending"}</strong></div>}
 {challenge&&turn?<div className="private-challenge"><h2>{g.challenge?.prompt}</h2><Badge>{waiting?"Host verdict pending":"Answer aloud"}</Badge><p>The host selects Pass or Fail and confirms. Timer expiry never decides your result.</p></div>:me.gift===null?<><Button disabled={busy||!turn||g.turnStatus!=="awaiting-roll"||g.paused} onClick={()=>void cmd("roll")}>{busy||turn&&isRolling?"Rolling…":turn?"Roll the dice":"Roll available on your turn"}</Button><p>Only detectives without gifts roll. Follow your landing-space instruction.</p></>:<p>{g.phase==="finished"?"Collect this gift from the helpers.":"You have a gift, so you skip dice rolls. You can use a ready Steal even during another detective’s turn."}</p>}
 {g.phase!=="finished"&&<>
   <h2>Your secret cards</h2>
   {me.cards?.length?cardInventory(me).map(card=><div className={`power-card power-${card.kind}`} key={card.kind}>
     <Icon name={card.kind}/><div><strong>{card.name} × {card.held}</strong>
       <p>{card.kind==="steal"?"Swap gifts with another detective.":"Automatically block one valid incoming Steal."}</p>
       <small>{[card.ready&&`${card.ready} ready now`,card.waiting&&`${card.waiting} ready next round`].filter(Boolean).join(" · ")}</small>
     </div></div>):<p className="empty-inline">No cards yet. A mystery lead can add a card to your private hand.</p>}
   {StealActions()}
   <small>{g.phase==="resolving"?"Submissions are closed. The host confirms final ownership for pickup.":g.phase==="final-window"?"Final requests resolve in the order received when submissions close.":"Cards drawn this round become ready next round. A ready Steal can be played whenever both detectives hold a gift."}</small>
 </>}{g.lastOutcome&&<p className="player-outcome" aria-live="polite">{g.lastOutcome.message}</p>}</>}
 <Button variant="ghost" onClick={async()=>{if(await post({type:"logout"}))go("home");}}>Leave this private screen</Button></section>;}
 function Rules() {
  const returnView:View=d?.role==="player"?"player":d?.role==="host"?"host":d?.role==="viewer"?"watch":"home";
  const returnLabel={player:"Back to My board",host:"Back to host desk",watch:"Back to live board",home:"Back to briefing"}[returnView];
  return <PlayGuide returnLabel={returnLabel} onReturn={()=>go(returnView)} maxRounds={g?.maxRounds} finalSeconds={g?.settings.finalSeconds}/>;
 }
 return <main className={`app-shell view-${view} ${view==="host"?"light-shell":""}`}><div className="shell">{header}<LiveGameNotice notice={notice} swaps={swapFeed} projector={d?.role==="viewer"||view==="watch"}/>{error&&<div className="error-message" role="alert"><span>{error}</span><Button variant="ghost" onClick={()=>{setError("");const attempt=cardRetry.current;if(attempt&&attempt.scope===cardScope)void sendCard(attempt);else void refresh();}}>{cardRetry.current&&cardRetry.current.scope===cardScope?"Retry card action":"Retry"}</Button></div>}{loading&&view!=="home"?<section className="loading-case" aria-live="polite"><Euno size={180}/><p>Opening the case…</p></section>:view==="home"?Home():view==="host"?Host():(view==="board"||view==="watch")?<>{BoardExchange()}<div ref={boardContent} tabIndex={-1} className="board-content">{Board()}</div></>:view==="player"?Player():Rules()}<noscript>Enable JavaScript for the live game controls. The case briefing and rules remain available in the source package.</noscript></div></main>;
}
