import type { Session } from './store';

export const HOST_SESSION_LIMIT = 10;
export const PLAYER_SESSION_LIMIT = 5;
export const VIEWER_SESSION_LIMIT = 3;

export const SESSION_DEVICE_LIMITS = Object.freeze({
  host: HOST_SESSION_LIMIT,
  player: PLAYER_SESSION_LIMIT,
  viewer: VIEWER_SESSION_LIMIT,
});

export type SessionPrincipal =
  | { role: 'host' }
  | { role: 'player'; playerId: string }
  | { role: 'viewer'; viewerId: string };

export class SessionCapacityError extends Error {
  readonly code = 'SESSION_CAPACITY';
  readonly principal: SessionPrincipal;
  readonly limit: number;

  constructor(principal: SessionPrincipal, limit: number) {
    super(`This ${principal.role} account has reached its ${limit}-device limit. Sign out on another device or wait for a session to expire.`);
    this.name = 'SessionCapacityError';
    this.principal = principal;
    this.limit = limit;
  }
}

function principalOf(session: Session): SessionPrincipal | null {
  if (session.role === 'host') return { role: 'host' };
  if (session.role === 'player' && typeof session.playerId === 'string' && session.playerId.trim()) {
    return { role: 'player', playerId: session.playerId };
  }
  if (session.role === 'viewer' && typeof session.viewerId === 'string' && session.viewerId.trim()) {
    return { role: 'viewer', viewerId: session.viewerId };
  }
  return null;
}

function samePrincipal(session: Session, principal: SessionPrincipal): boolean {
  if (session.role !== principal.role) return false;
  if (principal.role === 'host') return true;
  if (principal.role === 'player') return session.playerId === principal.playerId;
  return session.viewerId === principal.viewerId;
}

/**
 * Admit an already authenticated identity without evicting other devices.
 * A presented session can be rotated only within the same principal. Existing
 * above-limit collections may rotate that device, but cannot add another one.
 * The caller must commit the returned list with its normal revision check.
 */
export function admitSession(
  sessions: readonly Session[],
  incoming: Session,
  presentedSessionHash: string | null,
  now: number,
): Session[] {
  const principal = principalOf(incoming);
  if (!principal) throw new TypeError('A session requires a valid role and account identity.');
  if (!Number.isFinite(now) || !Number.isFinite(incoming.expiresAt) || incoming.expiresAt <= now) {
    throw new TypeError('A new session must have a future expiration.');
  }
  if (typeof incoming.hash !== 'string' || !incoming.hash) throw new TypeError('A session requires a token hash.');

  const active = sessions.filter(session => session.expiresAt > now);
  const replacementIndex = presentedSessionHash === null ? -1 : active.findIndex(
    session => session.hash === presentedSessionHash && samePrincipal(session, principal),
  );
  const count = active.filter(session => samePrincipal(session, principal)).length;
  const limit = SESSION_DEVICE_LIMITS[principal.role];

  if (replacementIndex === -1 && count >= limit) throw new SessionCapacityError(principal, limit);

  return [
    ...active.filter((_session, index) => index !== replacementIndex),
    { ...incoming },
  ];
}
