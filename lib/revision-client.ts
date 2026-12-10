export type RevisionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

type Timer = ReturnType<typeof setTimeout>;

export type RevisionTimers = {
  now: () => number;
  setTimeout: (callback: () => void, delay: number) => Timer;
  clearTimeout: (timer: Timer) => void;
  random: () => number;
};

export type RevisionSyncOptions = {
  check: (signal: AbortSignal) => Promise<{ authorized: boolean; revision: number }>;
  getRevision: () => number;
  refresh: () => Promise<void>;
  onUnauthorized: () => void;
  status: (value: RevisionStatus) => void;
  isOnline?: () => boolean;
  intervalMs?: number;
  safetyMs?: number;
  timers?: RevisionTimers;
};

/**
 * Short authenticated reads replace a persistent event/database connection.
 * Integration: check must honor its signal and reject failed/malformed responses;
 * getRevision returns the currently accepted state revision (-1 before loading).
 * The refresh owner must cancel/ignore its own stale responses on logout because
 * its existing callback has no signal. onUnauthorized should clear that state.
 */
export function startRevisionSync(options: RevisionSyncOptions) {
  const timers: RevisionTimers = options.timers ?? {
    now: () => Date.now(),
    setTimeout: (callback, delay) => setTimeout(callback, delay),
    clearTimeout: timer => clearTimeout(timer),
    random: () => Math.random(),
  };
  const positiveMs = (value: number | undefined, fallback: number) =>
    value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
  const intervalMs = positiveMs(options.intervalMs, 1_000);
  const safetyMs = positiveMs(options.safetyMs, 15_000);
  let stopped = false;
  let authorized = false;
  let failures = 0;
  let lastStatus: RevisionStatus | undefined;
  let pollTimer: Timer | undefined;
  let safetyTimer: Timer | undefined;
  let checkController: AbortController | undefined;
  let refreshTask: Promise<void> | undefined;
  let refreshDirty = false;
  let lastRefreshAt = timers.now();

  const online = () => options.isOnline?.() !== false;

  function status(value: RevisionStatus) {
    if (stopped || lastStatus === value) return;
    lastStatus = value;
    options.status(value);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    if (pollTimer !== undefined) timers.clearTimeout(pollTimer);
    if (safetyTimer !== undefined) timers.clearTimeout(safetyTimer);
    pollTimer = safetyTimer = undefined;
    checkController?.abort();
    refreshDirty = false;
  }

  function scheduleSafety() {
    if (stopped || !authorized) return;
    if (safetyTimer !== undefined) timers.clearTimeout(safetyTimer);
    const remaining = Math.max(0, safetyMs - (timers.now() - lastRefreshAt));
    safetyTimer = timers.setTimeout(() => {
      safetyTimer = undefined;
      if (stopped) return;
      if (!online()) {
        status('offline');
        // Retry on the regular cadence without querying while offline.
        safetyTimer = timers.setTimeout(scheduleSafety, intervalMs);
        return;
      }
      void refresh().finally(() => {
        if (stopped) return;
        // A failed safety fetch must not cause an immediate retry loop.
        if (timers.now() - lastRefreshAt >= safetyMs) lastRefreshAt = timers.now();
        scheduleSafety();
      });
    }, remaining);
  }

  function requestRefresh(): Promise<void> {
    if (stopped || !authorized) return Promise.resolve();
    if (refreshTask) {
      refreshDirty = true;
      return refreshTask;
    }
    const task = (async () => {
      do {
        refreshDirty = false;
        if (stopped) return;
        if (!online()) { status('offline'); return; }
        await options.refresh();
        if (stopped) return;
        lastRefreshAt = timers.now();
        scheduleSafety();
      } while (refreshDirty && !stopped);
    })();
    refreshTask = task;
    // Attach both handlers so background callers cannot leave a rejected task.
    void task.then(() => {
      if (refreshTask === task) refreshTask = undefined;
    }, () => {
      if (refreshTask === task) refreshTask = undefined;
      refreshDirty = false;
    });
    return task;
  }

  // Focus/deadline refreshes use the same coalescing and never reject outward.
  async function refresh() {
    if (stopped) return;
    try { await requestRefresh(); }
    catch { if (!stopped) status(online() ? 'reconnecting' : 'offline'); }
  }

  function scheduleCheck() {
    if (stopped) return;
    const base = failures === 0 ? intervalMs : Math.min(15_000, intervalMs * 2 ** Math.min(failures - 1, 20));
    const jitter = Math.max(0, Math.min(1, timers.random())) * 100;
    pollTimer = timers.setTimeout(() => {
      pollTimer = undefined;
      void check();
    }, Math.min(15_000, base + jitter));
  }

  async function check() {
    if (stopped || checkController) return;
    if (!online()) {
      status('offline');
      scheduleCheck();
      return;
    }
    const controller = new AbortController();
    checkController = controller;
    try {
      const result = await options.check(controller.signal);
      if (stopped) return;
      if (!result.authorized) {
        stop();
        options.onUnauthorized();
        return;
      }
      if (!Number.isSafeInteger(result.revision) || result.revision < 0) throw Error('Invalid game revision');
      authorized = true;
      if (result.revision !== options.getRevision()) await requestRefresh();
      if (stopped) return;
      failures = 0;
      status(online() ? 'live' : 'offline');
      if (safetyTimer === undefined) scheduleSafety();
    } catch {
      if (stopped) return;
      failures = Math.min(failures + 1, 21);
      status(online() ? 'reconnecting' : 'offline');
    } finally {
      if (checkController === controller) checkController = undefined;
      if (!stopped) scheduleCheck();
    }
  }

  status('connecting');
  void check();
  return { refresh, stop };
}
