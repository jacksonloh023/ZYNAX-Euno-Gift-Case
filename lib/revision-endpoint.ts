export type RevisionDependencies<Context extends { revision: number }> = {
  sessionHash: (request: Request) => Promise<string | null>;
  load: (signal: AbortSignal) => Promise<Context | null>;
  authorized: (context: Context, sessionHash: string, now: number) => boolean;
  now?: () => number;
  timeoutMs?: number;
};

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'no-store, private',
    Vary: 'Cookie',
    'X-Content-Type-Options': 'nosniff',
  } });
}

/** No writes or subscriptions: authenticate against the same snapshot as revision. */
export async function serveRevision<Context extends { revision: number }>(
  request: Request,
  dependencies: RevisionDependencies<Context>,
): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const now = dependencies.now || Date.now;
  let rejectAborted: (reason: Error) => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => { rejectAborted = reject; });
  const onAbort = () => rejectAborted(new Error('Revision request ended'));
  controller.signal.addEventListener('abort', onAbort, { once: true });
  request.signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, dependencies.timeoutMs ?? 3000);
  if (request.signal.aborted) abort();
  try {
    return await Promise.race([aborted, (async () => {
      controller.signal.throwIfAborted();
      const hash = await dependencies.sessionHash(request);
      controller.signal.throwIfAborted();
      if (!hash) return json({ error: 'Sign in to receive live updates.' }, 401);
      const context = await dependencies.load(controller.signal);
      controller.signal.throwIfAborted();
      const timestamp = now();
      if (!context || !dependencies.authorized(context, hash, timestamp)) {
        return json({ error: 'Sign in to receive live updates.' }, 401);
      }
      if (!Number.isSafeInteger(context.revision) || context.revision < 1) throw new Error('Invalid revision');
      return json({ revision: context.revision, serverNow: timestamp }, 200);
    })()]);
  } catch {
    return json({ error: 'Live updates are temporarily unavailable. Please try again.' }, 503);
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', onAbort);
  }
}
