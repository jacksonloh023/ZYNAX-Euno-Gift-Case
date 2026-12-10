export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Compatibility for already-open screens: a finite, database-free hint.
// New screens use authenticated revision requests. No game data is emitted.
export function GET(): Response {
  return new Response('retry: 10000\n\nevent: ready\ndata: {"revision":0}\n\n', {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
