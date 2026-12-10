import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Node strip-types resolves the authored source directly.
import { startRevisionSync, type RevisionTimers, type RevisionStatus } from '../lib/revision-client.ts';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class Clock {
  time = 0;
  sequence = 0;
  tasks = new Map<number, { at: number; callback: () => void }>();
  timers: RevisionTimers = {
    now: () => this.time,
    random: () => 0,
    setTimeout: (callback, delay) => {
      const id = ++this.sequence;
      this.tasks.set(id, { at: this.time + delay, callback });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: timer => { this.tasks.delete(timer as unknown as number); },
  };
  async advance(ms: number) {
    const end = this.time + ms;
    let turns = 0;
    for (;;) {
      const next = [...this.tasks].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next || next[1].at > end) break;
      assert.ok(++turns <= 5_000, 'bounded synthetic timer work');
      this.time = next[1].at;
      this.tasks.delete(next[0]);
      next[1].callback();
      await settle();
    }
    this.time = end;
    await settle();
  }
}

for (const clientCount of [54, 55]) {
  test(`${clientCount} synthetic clients converge without unchanged-revision state reads`, async () => {
    const clock = new Clock();
    let revision = 1;
    let checks = 0;
    let refreshes = 0;
    const local = Array.from({ length: clientCount }, () => ({ revision: 1 }));
    const clients = local.map(current => startRevisionSync({
      timers: clock.timers,
      check: async () => { checks++; return { authorized: true, revision }; },
      getRevision: () => current.revision,
      refresh: async () => { refreshes++; current.revision = revision; },
      onUnauthorized: () => assert.fail('valid synthetic identity'),
      status: () => {},
    }));
    await settle();
    assert.equal(checks, clientCount);
    assert.equal(refreshes, 0);
    revision = 2;
    await clock.advance(1_000);
    assert.ok(local.every(current => current.revision === 2));
    assert.equal(refreshes, clientCount);
    await clock.advance(5_000);
    assert.equal(refreshes, clientCount);
    clients.forEach(client => client.stop());
    assert.equal(clock.tasks.size, 0);
  });
}

test('initial mismatch refreshes once and timer safety refreshes every fifteen seconds', async () => {
  const clock = new Clock();
  let revision = -1;
  let calls = 0;
  const sync = startRevisionSync({
    timers: clock.timers,
    check: async () => ({ authorized: true, revision: 4 }),
    getRevision: () => revision,
    refresh: async () => { calls++; revision = 4; },
    onUnauthorized: () => assert.fail('authorized'),
    status: () => {},
  });
  await settle();
  assert.equal(calls, 1);
  await clock.advance(14_999);
  assert.equal(calls, 1);
  await clock.advance(1);
  assert.equal(calls, 2);
  await clock.advance(15_000);
  assert.equal(calls, 3);
  sync.stop();
  assert.equal(clock.tasks.size, 0);
});

for (const reason of ['expiry', 'revocation']) {
  test(`${reason} stops checks and safety reads and notifies once`, async () => {
    const clock = new Clock();
    let authorized = true;
    let checks = 0;
    let denied = 0;
    let refreshes = 0;
    const sync = startRevisionSync({
      timers: clock.timers,
      check: async () => { checks++; return { authorized, revision: 1 }; },
      getRevision: () => 1,
      refresh: async () => { refreshes++; },
      onUnauthorized: () => { denied++; },
      status: () => {},
    });
    await settle();
    authorized = false;
    await clock.advance(1_000);
    await sync.refresh();
    await clock.advance(60_000);
    assert.equal(checks, 2);
    assert.equal(denied, 1);
    assert.equal(refreshes, 0);
    assert.equal(clock.tasks.size, 0);
  });
}

test('stop during a revision request aborts it and ignores its later result', async () => {
  const clock = new Clock();
  const response = deferred<{ authorized: boolean; revision: number }>();
  let signal!: AbortSignal;
  let callbacks = 0;
  const sync = startRevisionSync({
    timers: clock.timers,
    check: incoming => { signal = incoming; return response.promise; },
    getRevision: () => { callbacks++; return 1; },
    refresh: async () => { callbacks++; },
    onUnauthorized: () => { callbacks++; },
    status: () => { callbacks++; },
  });
  sync.stop();
  const before = callbacks;
  assert.equal(signal.aborted, true);
  response.resolve({ authorized: false, revision: 1 });
  await settle();
  await clock.advance(60_000);
  assert.equal(callbacks, before);
  assert.equal(clock.tasks.size, 0);
});

test('a pending revision request never overlaps another check', async () => {
  const clock = new Clock();
  const response = deferred<{ authorized: boolean; revision: number }>();
  let checks = 0;
  const sync = startRevisionSync({
    timers: clock.timers,
    check: () => { checks++; return response.promise; },
    getRevision: () => 1,
    refresh: async () => assert.fail('unchanged revision'),
    onUnauthorized: () => assert.fail('authorized'),
    status: () => {},
  });
  await clock.advance(10_000);
  assert.equal(checks, 1);
  response.resolve({ authorized: true, revision: 1 });
  await settle();
  await clock.advance(999);
  assert.equal(checks, 1);
  await clock.advance(1);
  assert.equal(checks, 2);
  sync.stop();
});

test('stop during a full refresh does not schedule or call back after it settles', async () => {
  const clock = new Clock();
  const response = deferred<void>();
  let refreshes = 0;
  let callbacks = 0;
  const sync = startRevisionSync({
    timers: clock.timers,
    check: async () => ({ authorized: true, revision: 2 }),
    getRevision: () => { callbacks++; return 1; },
    refresh: () => { refreshes++; return response.promise; },
    onUnauthorized: () => { callbacks++; },
    status: () => { callbacks++; },
  });
  await settle();
  assert.equal(refreshes, 1);
  sync.stop();
  const before = callbacks;
  response.resolve();
  await settle();
  await sync.refresh();
  await clock.advance(60_000);
  assert.equal(callbacks, before);
  assert.equal(refreshes, 1);
  assert.equal(clock.tasks.size, 0);
});

test('errors back off exponentially to fifteen seconds and success resets cadence', async () => {
  const clock = new Clock();
  const calls: number[] = [];
  const statuses: RevisionStatus[] = [];
  let failing = true;
  const sync = startRevisionSync({
    timers: clock.timers,
    check: async () => { calls.push(clock.time); if (failing) throw Error('synthetic unavailable'); return { authorized: true, revision: 1 }; },
    getRevision: () => 1,
    refresh: async () => {},
    onUnauthorized: () => assert.fail('authorized'),
    status: value => statuses.push(value),
  });
  await settle();
  await clock.advance(45_000);
  assert.deepEqual(calls, [0, 1_000, 3_000, 7_000, 15_000, 30_000, 45_000]);
  failing = false;
  await clock.advance(15_000);
  assert.equal(statuses.at(-1), 'live');
  await clock.advance(1_000);
  assert.equal(calls.at(-1), 61_000);
  sync.stop();
});

test('a failed state refresh is retried with backoff and can recover', async () => {
  const clock = new Clock();
  let revision = 0;
  let refreshes = 0;
  let failing = true;
  const statuses: RevisionStatus[] = [];
  const sync = startRevisionSync({
    timers: clock.timers,
    check: async () => ({ authorized: true, revision: 1 }),
    getRevision: () => revision,
    refresh: async () => { refreshes++; if (failing) throw Error('synthetic state failure'); revision = 1; },
    onUnauthorized: () => assert.fail('authorized'),
    status: value => statuses.push(value),
  });
  await settle();
  assert.equal(refreshes, 1);
  assert.equal(statuses.at(-1), 'reconnecting');
  await clock.advance(1_000);
  assert.equal(refreshes, 2);
  failing = false;
  await clock.advance(1_999);
  assert.equal(refreshes, 2);
  await clock.advance(1);
  assert.equal(refreshes, 3);
  assert.equal(revision, 1);
  assert.equal(statuses.at(-1), 'live');
  sync.stop();
  assert.equal(clock.tasks.size, 0);
});

test('focus and revision changes coalesce behind one running full refresh', async () => {
  const clock = new Clock();
  const first = deferred<void>();
  let serverRevision = 1;
  let localRevision = 1;
  let checks = 0;
  let running = 0;
  let maximum = 0;
  let refreshes = 0;
  const sync = startRevisionSync({
    timers: clock.timers,
    check: async () => { checks++; return { authorized: true, revision: serverRevision }; },
    getRevision: () => localRevision,
    refresh: async () => {
      running++;
      maximum = Math.max(maximum, running);
      refreshes++;
      if (refreshes === 1) await first.promise;
      localRevision = serverRevision;
      running--;
    },
    onUnauthorized: () => assert.fail('authorized'),
    status: () => {},
  });
  await settle();
  const refresh = sync.refresh();
  void sync.refresh();
  void sync.refresh();
  serverRevision = 2;
  await clock.advance(1_000);
  assert.equal(checks, 2);
  assert.equal(refreshes, 1);
  await clock.advance(4_000);
  assert.equal(checks, 2, 'next check waits for completion');
  first.resolve();
  await refresh;
  await settle();
  assert.equal(refreshes, 2);
  assert.equal(maximum, 1);
  assert.equal(localRevision, 2);
  sync.stop();
  assert.equal(clock.tasks.size, 0);
});

test('offline clients perform no reads and recover on the next scheduled check', async () => {
  const clock = new Clock();
  let connected = false;
  let checks = 0;
  let refreshes = 0;
  const statuses: RevisionStatus[] = [];
  const sync = startRevisionSync({
    timers: clock.timers,
    isOnline: () => connected,
    check: async () => { checks++; return { authorized: true, revision: 1 }; },
    getRevision: () => 1,
    refresh: async () => { refreshes++; },
    onUnauthorized: () => assert.fail('authorized'),
    status: value => statuses.push(value),
  });
  await clock.advance(2_000);
  assert.equal(checks, 0);
  assert.equal(statuses.at(-1), 'offline');
  connected = true;
  await clock.advance(1_000);
  assert.equal(checks, 1);
  assert.equal(statuses.at(-1), 'live');
  connected = false;
  await clock.advance(20_000);
  await sync.refresh();
  assert.equal(checks, 1);
  assert.equal(refreshes, 0);
  connected = true;
  await clock.advance(1_000);
  assert.ok(checks >= 2);
  assert.equal(refreshes, 1, 'overdue safety refresh resumes after reconnect');
  sync.stop();
  assert.equal(clock.tasks.size, 0);
});

test('default jitter stays within one hundred milliseconds', async () => {
  const clock = new Clock();
  clock.timers.random = () => 1;
  let checks = 0;
  const sync = startRevisionSync({
    timers: clock.timers,
    check: async () => { checks++; return { authorized: true, revision: 1 }; },
    getRevision: () => 1,
    refresh: async () => {},
    onUnauthorized: () => assert.fail('authorized'),
    status: () => {},
  });
  await settle();
  await clock.advance(1_099);
  assert.equal(checks, 1);
  await clock.advance(1);
  assert.equal(checks, 2);
  sync.stop();
});
