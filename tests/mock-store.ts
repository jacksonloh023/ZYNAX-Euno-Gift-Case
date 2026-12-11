import type { State } from '../lib/game';
import type { PrivateAuth, Session, StoredGame } from '../lib/store';
// @ts-ignore Node executes the TypeScript source through the test-only loader.
import { admitSession } from '../lib/session-policy.ts';

let current: StoredGame | null = null;
let conflictOnceWith: StoredGame | undefined;
let counts = { loads: 0, commitAttempts: 0, successfulCommits: 0, initializations: 0 };

export function configureMockStore(value: StoredGame, options: { conflictOnceWith?: StoredGame } = {}) {
  current = structuredClone(value);
  conflictOnceWith = options.conflictOnceWith && structuredClone(options.conflictOnceWith);
  counts = { loads: 0, commitAttempts: 0, successfulCommits: 0, initializations: 0 };
}

export function inspectMockStore() {
  return { stored: structuredClone(current), counts: { ...counts } };
}

export async function loadGame(): Promise<StoredGame | null> {
  counts.loads++;
  return structuredClone(current);
}

export async function updateCardGame(change: (stored: StoredGame) => StoredGame): Promise<StoredGame | null> {
  if (!current) return null;
  const snapshot = structuredClone(current);
  const next = change(snapshot);
  if (next === snapshot) return snapshot;
  return commitGame(snapshot, next);
}

export async function commitSession(previous: StoredGame, incoming: Session, presentedHash: string | null, now: number): Promise<StoredGame | null> {
  admitSession(previous.auth.sessions, incoming, presentedHash, now);
  counts.commitAttempts++;
  if (conflictOnceWith) {
    current = conflictOnceWith;
    conflictOnceWith = undefined;
    return null;
  }
  if (!current) return null;
  const sessions = admitSession(current.auth.sessions, incoming, presentedHash, now);
  const revision = current.revision + 1;
  current = {...current, revision, state: {...current.state, revision}, auth: {...current.auth, sessions}};
  counts.successfulCommits++;
  return structuredClone(current);
}

export async function commitGame(previous: StoredGame, next: StoredGame): Promise<StoredGame | null> {
  counts.commitAttempts++;
  if (conflictOnceWith) {
    current = conflictOnceWith;
    conflictOnceWith = undefined;
    return null;
  }
  if (!current || current.revision !== previous.revision) return null;
  const revision = previous.revision + 1;
  current = structuredClone({ ...next, revision, state: { ...next.state, revision }, history: next.history.slice(-30) });
  counts.successfulCommits++;
  return structuredClone(current);
}

export async function initializeGame(state: State, auth: PrivateAuth): Promise<StoredGame | null> {
  counts.initializations++;
  if (current) return null;
  current = structuredClone({ revision: 1, state: { ...state, revision: 1 }, auth, history: [] });
  return structuredClone(current);
}
