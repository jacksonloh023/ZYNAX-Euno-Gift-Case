import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node executes the TypeScript source directly.
import { admitSession, HOST_SESSION_LIMIT, PLAYER_SESSION_LIMIT, VIEWER_SESSION_LIMIT, SESSION_DEVICE_LIMITS, SessionCapacityError } from '../lib/session-policy.ts';
import type { Session } from '../lib/store';

const now = 100;
const host = (hash: string): Session => ({ hash, role: 'host', expiresAt: 200 });
const player = (hash: string, playerId = 'p1'): Session => ({ hash, role: 'player', playerId, expiresAt: 200 });
const viewer = (hash: string, viewerId = 'v1'): Session => ({ hash, role: 'viewer', viewerId, expiresAt: 200 });
const mixed = (): Session[] => [host('host-device'), player('player-device'), viewer('other-viewer', 'v2')];

test('device limits are explicit for each role', () => {
  assert.equal(HOST_SESSION_LIMIT, 10);
  assert.equal(PLAYER_SESSION_LIMIT, 5);
  assert.equal(VIEWER_SESSION_LIMIT, 3);
  assert.deepEqual(SESSION_DEVICE_LIMITS, { host: 10, player: 5, viewer: 3 });
});

test('a viewer admission retains unrelated unexpired sessions and removes expired entries', () => {
  const sessions = [...mixed(), { ...viewer('expired'), expiresAt: now }, { ...player('older'), expiresAt: 99 }];
  const before = structuredClone(sessions);
  const incoming = viewer('new-viewer');
  const result = admitSession(sessions, incoming, 'host-device', now);
  assert.deepEqual(result, [...mixed(), incoming]);
  assert.deepEqual(sessions, before);
  assert.notEqual(result, sessions);
  assert.notEqual(result.at(-1), incoming);
});

test('a presented session rotates only for the same role and identity', () => {
  const sessions = [...mixed(), viewer('current'), viewer('second'), viewer('third')];
  const result = admitSession(sessions, viewer('renewed'), 'current', now);
  assert.deepEqual(result, [...mixed(), viewer('second'), viewer('third'), viewer('renewed')]);
  assert.throws(() => admitSession(sessions, viewer('new'), 'other-viewer', now), SessionCapacityError);
  assert.throws(() => admitSession(sessions, viewer('new'), 'player-device', now), SessionCapacityError);
});

test('a full principal rejects another device without mutating its mixed-role collection', () => {
  const sessions = [...mixed(), viewer('first'), viewer('second'), viewer('third')];
  const before = structuredClone(sessions);
  assert.throws(() => admitSession(sessions, viewer('new'), null, now), (error: unknown) => {
    assert.ok(error instanceof SessionCapacityError);
    assert.equal(error.code, 'SESSION_CAPACITY');
    assert.equal(error.limit, 3);
    assert.deepEqual(error.principal, { role: 'viewer', viewerId: 'v1' });
    return true;
  });
  assert.deepEqual(sessions, before);
});

test('limits group players and viewers by role plus account ID', () => {
  const sessions = [host('h'), player('p1'), player('p2'), player('p3'), player('p4'), player('p5'), viewer('v1', 'p1'), viewer('v2', 'p1'), viewer('v3', 'p1')];
  assert.throws(() => admitSession(sessions, player('sixth'), null, now), SessionCapacityError);
  assert.throws(() => admitSession(sessions, viewer('fourth', 'p1'), null, now), SessionCapacityError);
  assert.equal(admitSession(sessions, player('other-player', 'p2'), null, now).length, sessions.length + 1);
  assert.equal(admitSession(sessions, viewer('other-viewer', 'v2'), null, now).length, sessions.length + 1);
});

test('host sessions share one principal', () => {
  const sessions = [host('h1'), host('h2'), host('h3'), host('h4'), host('h5'), host('h6'), host('h7'), host('h8'), host('h9'), host('h10'), player('p'), viewer('v')];
  assert.throws(() => admitSession(sessions, host('h11'), null, now), SessionCapacityError);
  assert.deepEqual(admitSession(sessions, host('renewed'), 'h1', now), [...sessions.slice(1), host('renewed')]);
});

test('legacy above-limit sessions remain present and may rotate without increasing their count', () => {
  const sessions = [...mixed(), viewer('first'), viewer('second'), viewer('third'), viewer('legacy-extra')];
  const result = admitSession(sessions, viewer('renewed'), 'first', now);
  assert.deepEqual(result, [...mixed(), viewer('second'), viewer('third'), viewer('legacy-extra'), viewer('renewed')]);
  assert.throws(() => admitSession(sessions, viewer('new'), null, now), SessionCapacityError);
  const other = admitSession(sessions, player('additional-player'), null, now);
  assert.deepEqual(other, [...sessions, player('additional-player')]);
});

test('an expired presented device does not bypass the active-device limit', () => {
  const sessions = [...mixed(), viewer('first'), viewer('second'), viewer('third'), { ...viewer('expired'), expiresAt: now }];
  assert.throws(() => admitSession(sessions, viewer('new'), 'expired', now), SessionCapacityError);
});

test('expiry frees capacity and invalid incoming identities are rejected', () => {
  const sessions = [...mixed(), viewer('first'), viewer('second'), { ...viewer('expired'), expiresAt: now }];
  assert.deepEqual(admitSession(sessions, viewer('third'), null, now), [...mixed(), viewer('first'), viewer('second'), viewer('third')]);
  assert.throws(() => admitSession(sessions, { hash: 'invalid', role: 'player', expiresAt: 200 }, null, now), TypeError);
  assert.throws(() => admitSession(sessions, { hash: 'invalid', role: 'viewer', viewerId: ' ', expiresAt: 200 }, null, now), TypeError);
});
