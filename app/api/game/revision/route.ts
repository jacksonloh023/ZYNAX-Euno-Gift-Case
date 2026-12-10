import { resolveIdentity } from '@/lib/access';
import { serveRevision } from '@/lib/revision-endpoint';
import { requestSessionHash } from '@/lib/session-token';
import { loadRevisionContext } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 10;

export function GET(request: Request): Promise<Response> {
  return serveRevision(request, {
    sessionHash: requestSessionHash,
    load: loadRevisionContext,
    authorized: (context, hash, now) => resolveIdentity(context, hash, now).role !== 'public',
  });
}
