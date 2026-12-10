import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
// @ts-ignore Node executes the TypeScript source directly.
import { serveRevision } from '../lib/revision-endpoint.ts';
// @ts-ignore Node executes the TypeScript source directly.
import { requestSessionHash } from '../lib/session-token.ts';
// @ts-ignore Node executes the TypeScript source directly.
import { resolveIdentity } from '../lib/access.ts';
import type { IdentityContext } from '../lib/access';

type Context = IdentityContext & { revision: number };
const token = 'a'.repeat(64);
const tokenHash = createHash('sha256').update(token).digest('hex');
const request = (cookie?: string, signal?: AbortSignal) => new Request('https://example.test/api/game/revision', {
  headers: cookie === undefined ? {} : { cookie }, signal,
});
const signedRequest = (signal?: AbortSignal) => request(`euno_session=${token}`, signal);
const context = (): Context => ({ revision: 42, state: { players: [{ id: 'p1' }] }, auth: {
  sessions: [{ hash: tokenHash, role: 'host', expiresAt: 2000 }],
  viewers: [{ id: 'v1', name: 'Projector', enabled: true }],
} });
const allowed = (value: Context, hash: string, now: number) => resolveIdentity(value, hash, now).role !== 'public';

test('missing and malformed cookies are denied before a database lookup', async () => {
  let loads = 0;
  for (const cookie of [undefined, '', 'other_cookie=value', 'euno_session=bad', `euno_session=${'A'.repeat(64)}`, `euno_session=${'a'.repeat(65)}`, `euno_session=${'a'.repeat(63)}`]) {
    const response = await serveRevision(request(cookie), {
      sessionHash: requestSessionHash,
      load: async () => { loads++; return context(); },
      authorized: allowed,
      now: () => 1000,
    });
    assert.equal(response.status, 401);
    assert.equal('revision' in await response.json(), false);
  }
  assert.equal(loads, 0);
});

test('session hashing accepts only the exact cookie and hashes its token', async () => {
  assert.equal(await requestSessionHash(request(`other=value; euno_session=${token}; third=value`)), tokenHash);
  assert.equal(await requestSessionHash(request(`prefix_euno_session=${token}`)), null);
});

test('53 participants, host and projector receive only revision metadata using dummy storage', async () => {
  const stored = context();
  stored.state.players = Array.from({ length: 53 }, (_, index) => ({ id: `p${index + 1}` }));
  const fixtureTokens = Array.from({ length: 55 }, (_, index) => (index + 1).toString(16).padStart(64, '0'));
  stored.auth.sessions = fixtureTokens.map((value, index) => ({
    hash: createHash('sha256').update(value).digest('hex'),
    role: index === 0 ? 'host' : index === 54 ? 'viewer' : 'player',
    ...(index > 0 && index < 54 ? { playerId: `p${index}` } : {}),
    ...(index === 54 ? { viewerId: 'v1' } : {}),
    expiresAt: 2000,
  }));
  let loads = 0;
  const responses = await Promise.all(fixtureTokens.map(value => serveRevision(request(`euno_session=${value}`), {
    sessionHash: requestSessionHash,
    load: async () => { loads++; return stored; },
    authorized: allowed,
    now: () => 1000,
  })));
  assert.equal(loads, 55);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { revision: 42, serverNow: 1000 });
    assert.equal(response.headers.get('cache-control'), 'no-store, private');
    assert.equal(response.headers.get('vary'), 'Cookie');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('each check revalidates expiry, revocation, roster membership and the matching snapshot', async () => {
  let stored: Context | null = context();
  const check = () => serveRevision(signedRequest(), {
    sessionHash: requestSessionHash,
    load: async () => stored,
    authorized: allowed,
    now: () => 1000,
  });
  assert.equal((await check()).status, 200);
  stored.auth.sessions[0].expiresAt = 1000;
  assert.equal((await check()).status, 401, 'expiry boundary denies access');
  stored = context();
  stored.auth.sessions[0] = { hash: tokenHash, role: 'viewer', viewerId: 'v1', expiresAt: 2000 };
  assert.equal((await check()).status, 200);
  stored.auth.viewers![0].enabled = false;
  stored.revision = 43;
  const revoked = await check();
  assert.equal(revoked.status, 401);
  assert.equal('revision' in await revoked.json(), false);
  stored = context();
  stored.auth.sessions[0] = { hash: tokenHash, role: 'player', playerId: 'p1', expiresAt: 2000 };
  assert.equal((await check()).status, 200);
  stored.state.players = [];
  assert.equal((await check()).status, 401);
  stored = context();
  stored.auth.sessions = [];
  assert.equal((await check()).status, 401);
  stored = null;
  assert.equal((await check()).status, 401);
});

test('database failures return a finite sanitized response', async () => {
  const response = await serveRevision(signedRequest(), {
    sessionHash: requestSessionHash,
    load: async () => { throw new Error('postgres://private-user:private-password@db.example/private'); },
    authorized: allowed,
  });
  assert.equal(response.status, 503);
  const body = await response.text();
  assert.equal(body.includes('private'), false);
  assert.equal(body.includes('postgres'), false);
});

test('timeout aborts the pooled query even when the transport never settles', async () => {
  const observed: { signal?: AbortSignal } = {};
  const response = await serveRevision(signedRequest(), {
    sessionHash: requestSessionHash,
    load: signal => { observed.signal = signal; return new Promise<Context>(() => {}); },
    authorized: allowed,
    timeoutMs: 30,
  });
  assert.equal(response.status, 503);
  assert.equal(observed.signal?.aborted, true);
});

test('disconnect before authentication avoids storage and disconnect during a query cancels it', async () => {
  const alreadyGone = new AbortController();
  alreadyGone.abort();
  let loads = 0;
  const response = await serveRevision(signedRequest(alreadyGone.signal), {
    sessionHash: requestSessionHash,
    load: async () => { loads++; return context(); },
    authorized: allowed,
  });
  assert.equal(response.status, 503);
  assert.equal(loads, 0);
  const gone = new AbortController();
  const observed: { signal?: AbortSignal } = {};
  const pending = serveRevision(signedRequest(gone.signal), {
    sessionHash: async () => tokenHash,
    load: signal => { observed.signal = signal; gone.abort(); return new Promise<Context>(() => {}); },
    authorized: allowed,
  });
  assert.equal((await pending).status, 503);
  assert.equal(observed.signal?.aborted, true);
});
