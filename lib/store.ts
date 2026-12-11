import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { gameStore } from "@/db/schema";
import type { State } from "@/lib/game";
import { restoreStealRecap } from './legacy-steal-recap';
import { Client, neon } from '@neondatabase/serverless';
import type { IdentityContext } from './access';
import { prepareSessionAdmission, type SessionPrincipal } from './session-policy';

// Tests use their own key, while production and its projector share `event`.
const EVENT_KEY = process.env.GAME_STORE_KEY || "event";

export type Session = {
  hash: string;
  role: "host" | "player" | "viewer";
  playerId?: string;
  viewerId?: string;
  expiresAt: number;
};

export type PrivateAuth = {
  hostCodeHash: string;
  playerCodes: Array<{ id: string; name: string; code: string }>;
  viewers?: Array<{ id: string; name: string; code: string; enabled: boolean }>;
  sessions: Session[];
  cardBarrier?: number;
  cardReceipts?: Record<string, {id: string; action: string; target: string | null; revision: number}>;
};

export type StoredGame = {
  revision: number;
  state: State;
  auth: PrivateAuth;
  history: State[];
};

export type RevisionContext = IdentityContext & { revision: number };

/** A short pooled HTTP query; it does not allocate a retained PostgreSQL session. */
export async function loadRevisionContext(signal: AbortSignal): Promise<RevisionContext | null> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not configured');
  const sql = neon(url);
  const [row] = await sql.query(`
    SELECT revision,
      COALESCE(auth::jsonb -> 'sessions', '[]'::jsonb) AS sessions,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'id', viewer ->> 'id', 'name', viewer ->> 'name', 'enabled', viewer -> 'enabled'))
        FROM jsonb_array_elements(COALESCE(auth::jsonb -> 'viewers', '[]'::jsonb)) AS entry(viewer)), '[]'::jsonb) AS viewers,
      jsonb_path_query_array(state::jsonb, '$.players[*].id') AS player_ids
    FROM game_store WHERE key = $1 LIMIT 1
  `, [EVENT_KEY], { fetchOptions: { signal } });
  if (!row) return null;
  return {
    revision: row.revision as number,
    auth: { sessions: row.sessions as Session[], viewers: row.viewers as NonNullable<IdentityContext['auth']['viewers']> },
    state: { players: (row.player_ids as string[]).map(id => ({ id })) },
  };
}

export async function loadGame(): Promise<StoredGame | null> {
  const [row] = await getDb().select().from(gameStore).where(eq(gameStore.key, EVENT_KEY)).limit(1);
  return row ? decodeGame(row) : null;
}

type GameRow = {revision: number; state: string; auth: string; history: string};
function decodeGame(row: GameRow): StoredGame {
  const state = JSON.parse(row.state) as State;
  const history = JSON.parse(row.history) as State[];
  restoreStealRecap(state, history);
  state.revision = row.revision;
  return {
    revision: row.revision,
    state,
    auth: JSON.parse(row.auth) as PrivateAuth,
    history,
  };
}

function credentialForAccount(auth: PrivateAuth, principal: SessionPrincipal): Partial<PrivateAuth> | null {
  if (principal.role === 'host') return {hostCodeHash: auth.hostCodeHash};
  if (principal.role === 'player') {
    const entry = auth.playerCodes.find(player => player.id === principal.playerId);
    return entry ? {playerCodes: [entry]} : null;
  }
  const entry = auth.viewers?.find(viewer => viewer.id === principal.viewerId && viewer.enabled);
  return entry ? {viewers: [entry]} : null;
}

/** Compare only this account's credential and devices; merge into the latest event row. */
export async function commitSession(previous: StoredGame, incoming: Session, presentedHash: string | null, now: number): Promise<StoredGame | null> {
  const {principal, devices, active, replacementIndex} = prepareSessionAdmission(previous.auth.sessions, incoming, presentedHash, now);
  const credential = credentialForAccount(previous.auth, principal);
  if (!credential) return null;
  const rotatedHash = replacementIndex < 0 ? null : active[replacementIndex].hash;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not configured');
  // Both subqueries read the UPDATE target's auth. When a concurrent writer
  // commits, Postgres rechecks the predicate and merges against that newer row.
  const [row] = await neon(url).query(`
    UPDATE game_store AS game
    SET revision = game.revision + 1,
        state = jsonb_set(game.state::jsonb, '{revision}', to_jsonb(game.revision + 1))::text,
        auth = jsonb_set(game.auth::jsonb, '{sessions}', (
          SELECT COALESCE(jsonb_agg(device ORDER BY pos), '[]'::jsonb)
          FROM (
            SELECT device, pos,
              min(pos) FILTER (WHERE device @> $3::jsonb AND device ->> 'hash' = $6::text) OVER () AS rotated_pos
            FROM jsonb_array_elements(game.auth::jsonb -> 'sessions') WITH ORDINALITY AS entries(device, pos)
            WHERE (device ->> 'expiresAt')::numeric > $5
          ) AS active
          WHERE pos IS DISTINCT FROM rotated_pos
        ) || jsonb_build_array($7::jsonb))::text
    WHERE game.key = $1 AND game.auth::jsonb @> $2::jsonb
      AND (
        SELECT COALESCE(jsonb_agg(device ORDER BY pos), '[]'::jsonb)
        FROM jsonb_array_elements(game.auth::jsonb -> 'sessions') WITH ORDINALITY AS entries(device, pos)
        WHERE device @> $3::jsonb AND (device ->> 'expiresAt')::numeric > $5
      ) = $4::jsonb
    RETURNING game.revision, game.state, game.auth, game.history
  `, [EVENT_KEY, JSON.stringify(credential), JSON.stringify(principal), JSON.stringify(devices), now, rotatedHash, JSON.stringify(incoming)]);
  return row ? decodeGame(row as GameRow) : null;
}

/** The database queues card writers on the event row, including writers on different Vercel instances. */
export async function updateCardGame(change: (game: StoredGame) => StoredGame): Promise<StoredGame | null> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not configured');
  const client = new Client({connectionString, connectionTimeoutMillis: 10000});
  await client.connect();
  try {
    await client.query('BEGIN');
    const {rows} = await client.query<GameRow>(
      'SELECT revision, state, auth, history FROM game_store WHERE key = $1 FOR UPDATE', [EVENT_KEY]);
    if (!rows.length) { await client.query('COMMIT'); return null; }
    const current = decodeGame(rows[0]);
    const next = change(current);
    if (next !== current) {
      next.revision = current.revision + 1;
      next.state = {...next.state, revision: next.revision};
      await client.query(
        'UPDATE game_store SET revision = $2, state = $3, auth = $4, history = $5 WHERE key = $1',
        [EVENT_KEY, next.revision, JSON.stringify(next.state), JSON.stringify(next.auth), JSON.stringify(next.history)]);
    }
    await client.query('COMMIT');
    return next;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

export async function initializeGame(state: State, auth: PrivateAuth): Promise<StoredGame | null> {
  const stored: StoredGame = { revision: 1, state: { ...state, revision: 1 }, auth, history: [] };
  const inserted = await getDb().insert(gameStore).values({
    key: EVENT_KEY,
    revision: stored.revision,
    state: JSON.stringify(stored.state),
    auth: JSON.stringify(auth),
    history: "[]",
  }).onConflictDoNothing().returning({ key: gameStore.key });
  return inserted.length ? stored : null;
}

/** Commit all private and public data with one conditional UPDATE. */
export async function commitGame(previous: StoredGame, next: StoredGame): Promise<StoredGame | null> {
  const revision = previous.revision + 1;
  const state = { ...next.state, revision };
  const history = next.history.slice(-30);
  const updated = await getDb().update(gameStore).set({
    revision,
    state: JSON.stringify(state),
    auth: JSON.stringify(next.auth),
    history: JSON.stringify(history),
  }).where(and(eq(gameStore.key, EVENT_KEY), eq(gameStore.revision, previous.revision)))
    .returning({ key: gameStore.key });
  return updated.length ? { ...next, state, revision, history } : null;
}
