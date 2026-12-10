import type { PrivateAuth, Session } from './store';

export type Identity = { role: 'public' | 'host' | 'player' | 'viewer'; playerId?: string; viewerId?: string; viewerName?: string };

export type IdentityContext = {
  auth: {
    sessions: Session[];
    viewers?: Array<{ id: string; name: string; enabled: boolean }>;
  };
  state: { players: ReadonlyArray<{ id: string }> };
};

export function resolveIdentity(stored: IdentityContext, sessionHash: string | null, now = Date.now()): Identity {
  const session = stored.auth.sessions.find(s => s.hash === sessionHash && s.expiresAt > now);
  if (!session) return { role: 'public' };
  if (session.role === 'host') return { role: 'host' };
  if (session.role === 'viewer') {
    const viewer = stored.auth.viewers?.find(v => v.id === session.viewerId && v.enabled);
    return viewer ? { role: 'viewer', viewerId: viewer.id, viewerName: viewer.name } : { role: 'public' };
  }
  return session.role === 'player' && stored.state.players.some(p => p.id === session.playerId)
    ? { role: 'player', playerId: session.playerId } : { role: 'public' };
}

export function updateViewerAccess(auth: PrivateAuth, input: { action?: unknown; viewerId?: unknown; name?: unknown }, credential: { id: string; code: string }): PrivateAuth {
  const viewers = (auth.viewers || []).map(v => ({ ...v }));
  if (input.action === 'create') {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 60 || /[\u0000-\u001f\u007f]/.test(input.name)) throw Error('Viewer names must contain 1 to 60 printable characters.');
    if (viewers.length >= 100) throw Error('At most 100 viewer invitations are allowed.');
    const name = input.name.trim();
    if (viewers.some(v => v.name.toLowerCase() === name.toLowerCase())) throw Error('Use a unique name for each viewer invitation.');
    return { ...auth, viewers: [...viewers, { ...credential, name, enabled: true }] };
  }
  const viewer = viewers.find(v => v.id === input.viewerId);
  if (!viewer) throw Error('Choose an existing viewer invitation.');
  if (input.action === 'revoke') viewer.enabled = false;
  else if (input.action === 'enable') viewer.enabled = true;
  else if (input.action === 'renew') viewer.code = credential.code;
  else throw Error('Choose create, enable, revoke, or renew.');
  // Revocation and renewal invalidate all devices using this invitation.
  const sessions = input.action === 'enable' ? auth.sessions : auth.sessions.filter(s => s.role !== 'viewer' || s.viewerId !== viewer.id);
  return { ...auth, viewers, sessions };
}
