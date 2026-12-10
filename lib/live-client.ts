export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

// Dependency injection lets the same reconnect/coalescing code run in the
// browser and in the 54-connection integration rehearsal.
export function startLiveSync(options: {
  connect: () => EventSource;
  refresh: () => Promise<void>;
  status: (value: LiveStatus) => void;
  isOnline?: () => boolean;
  fallbackMs?: number;
}) {
  let stopped = false;
  let running = false;
  let dirty = false;
  let source: EventSource;
  let connected = false;
  let lastHeartbeat = Date.now();
  let retry: ReturnType<typeof setTimeout> | undefined;
  async function refresh() {
    if (stopped) return;
    if (running) { dirty = true; return; }
    running = true;
    try { await options.refresh(); }
    catch { if (!stopped) options.status('reconnecting'); }
    finally {
      running = false;
      if (dirty && !stopped) { dirty = false; void refresh(); }
    }
  }
  function open() {
    if (stopped) return;
    connected = false;
    lastHeartbeat = Date.now();
    source = options.connect();
    source.addEventListener('ready', () => {
      if (stopped) return;
      connected = true;
      lastHeartbeat = Date.now();
      options.status('live');
      void refresh(); // Always resync, including revisions missed offline.
    });
    source.addEventListener('revision', () => { if(stopped)return; lastHeartbeat = Date.now(); void refresh(); });
    source.addEventListener('heartbeat', () => { if(!stopped)lastHeartbeat = Date.now(); });
    source.onerror = () => {
      if (stopped) return;
      connected = false;
      source.close();
      options.status(options.isOnline?.() === false ? 'offline' : 'reconnecting');
      retry = setTimeout(open, 1000 + Math.random() * 1500);
    };
  }
  options.status('connecting');
  open();
  void refresh();
  const fallback = setInterval(() => {
    if (connected && Date.now() - lastHeartbeat > 40_000) {
      connected = false;
      source.close();
      options.status('reconnecting');
      open();
    }
    // A slow safety refresh repairs any missed signal and advances timers.
    void refresh();
  }, options.fallbackMs || 15_000);
  return {
    refresh,
    stop() { stopped = true; clearInterval(fallback); clearTimeout(retry); source.close(); },
  };
}
