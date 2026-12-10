"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';

export type ViewerInvitation={id:string;name:string;code:string;enabled:boolean};
export type ViewerChange={action:'create'|'enable'|'revoke'|'renew';viewerId?:string;name?:string};

export function ViewerAccess({viewers,busy,onManage}:{viewers:ViewerInvitation[];busy:boolean;onManage:(change:ViewerChange)=>Promise<boolean>}) {
 const [name,setName]=useState(''),[origin,setOrigin]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>setOrigin(location.origin),[]);
 return <section className="viewer-access"><div><h2>View-only access</h2><p>Create a named invitation for each viewer or the projector. Viewers see the live board, dice, challenges, and revealed gifts. They cannot roll, use cards, or control the game.</p></div>
  <form className="viewer-create" onSubmit={async e=>{e.preventDefault();if(await onManage({action:'create',name})){setName('');setNotice('Viewer invitation created. Share its link privately.');}}}>
   <label className="field"><span>Viewer name</span><input required maxLength={60} placeholder="Projector or guest name" value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label><Button type="submit" disabled={busy||!name.trim()}>Create viewer invitation</Button>
  </form>
  <p className="helper">Revoking access disconnects that viewer from game details. Renewing a link invalidates its previous link and signs out its devices. Participants and hosts keep their own access.</p>
  {notice&&<p role="status">{notice}</p>}
  {viewers.length?<div className="viewer-list">{viewers.map(v=>{const url=origin?`${origin}/?view=watch#viewer=${v.code}`:'';return <article className="viewer-card" key={v.id}><div className="section-title"><h3>{v.name}</h3><span className={`badge badge-${v.enabled?'green':'rust'}`}>{v.enabled?'Access enabled':'Access revoked'}</span></div><label className="field"><span>Invitation link</span><input aria-label={`${v.name} invitation link`} readOnly value={url} onFocus={e=>e.target.select()}/></label><div className="button-row"><Button variant="secondary" disabled={!v.enabled||busy||!origin} onClick={async()=>{try{await navigator.clipboard.writeText(url);setNotice(`${v.name} invitation link copied.`);}catch{setNotice('Select and copy the invitation link manually.');}}}>Copy link</Button><Button variant={v.enabled?'destructive':'secondary'} disabled={busy} onClick={async()=>{if(await onManage({action:v.enabled?'revoke':'enable',viewerId:v.id}))setNotice(`${v.name}: access ${v.enabled?'revoked':'enabled'}.`);}}>{v.enabled?'Revoke access':'Enable access'}</Button><Button variant="secondary" disabled={busy} onClick={async()=>{if(await onManage({action:'renew',viewerId:v.id}))setNotice(`${v.name}: previous link and sessions revoked. Share the new link when access is enabled.`);}}>Renew link</Button></div></article>;})}</div>:<p className="empty-inline">No viewers invited yet. Create a Projector invitation to display the game on a shared screen.</p>}
 </section>;
}
