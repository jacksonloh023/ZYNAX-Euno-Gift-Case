import { applyCommand, createGame, hasPendingFinalRequests, publicView, type Challenge, type State } from "@/lib/game";
import { commitGame, initializeGame, loadGame, updateCardGame, type PrivateAuth, type Session, type StoredGame } from "@/lib/store";

import { resolveIdentity as identity, updateViewerAccess } from "@/lib/access";
import { admitSession, SessionCapacityError } from "@/lib/session-policy";
import { requestSessionHash } from "@/lib/session-token";
import { restoreStealRecap } from "@/lib/legacy-steal-recap";

const COOKIE = "euno_session";
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_BODY = 32 * 1024;
const DEMO_NAMES = ["Avery", "Jordan", "Sam", "Riley", "Morgan", "Casey", "Taylor", "Jamie"];

type RosterEntry = { name: string; contributed: number };
type ChallengeEdit = {type: 'saveChallenge'; challenge?: Partial<Challenge>; previous?: Challenge | null};

function matchesOriginalClue(state: State, edit: ChallengeEdit): boolean {
  const current = state.challengeBank.find(clue => clue.id === edit.challenge?.id);
  const original = edit.previous;
  if (!current) return original === null;
  return !!original && current.id === original.id && current.prompt === original.prompt &&
    current.answer === original.answer && current.duration === original.duration;
}

class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function randomToken(bytes = 32): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, "0")).join("");
}

async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function equalSecret(a: string, b: string): boolean {
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return difference === 0;
}

function projection(stored: StoredGame | null, sessionHash: string | null) {
  if (!stored) return { game: null, eventExists: false, role: "public", revision: 0 };
  const who = identity(stored, sessionHash);
  if (who.role === "public") return { game: null, eventExists: true, role: "public", revision: stored.revision };
  return {
    eventExists: true,
    game: publicView(stored.state, who.playerId, who.role === "host"),
    ...who,
    revision: stored.revision,
    ...(who.role === "host" ? { playerCodes: stored.auth.playerCodes, viewers: stored.auth.viewers || [], canUndo: stored.history.length > 0 } : {}),
  };
}

function json(body: unknown, status = 200, cookie?: string): Response {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private", "Vary": "Cookie" });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(JSON.stringify({ ...(body as Record<string, unknown>), serverNow: Date.now() }), { status, headers });
}

function sessionCookie(request: Request, token: string, clear = false): string {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${clear ? 0 : SESSION_MS / 1000}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
}

function validateRoster(value: unknown): RosterEntry[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 200) throw new RequestError("Use a roster of 2 to 200 players.");
  const names = new Set<string>();
  const gifts = new Set<number>();
  return value.map(entry => {
    if (!entry || typeof entry !== "object") throw new RequestError("Each player needs a name and contribution status.");
    const { name, contributed } = entry as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 60 || /[\u0000-\u001f\u007f]/.test(name)) throw new RequestError("Player names must contain 1 to 60 printable characters.");
    if (typeof contributed !== "number" || !Number.isInteger(contributed) || contributed < 1 || contributed > 9999) throw new RequestError("Each contributed gift number must be an integer from 1 to 9999.");
    if (gifts.has(contributed)) throw new RequestError("Each contributed gift number must be unique.");
    gifts.add(contributed);
    const normalized = name.trim().toLocaleLowerCase("en-US");
    if (names.has(normalized)) throw new RequestError("Player names must be unique. Add a surname or initial to distinguish players.");
    names.add(normalized);
    return { name: name.trim(), contributed };
  });
}

function syncPlayerCredentials(auth: PrivateAuth, state: State, previous?: State, reissue = false): PrivateAuth {
  const ids = new Set(state.players.map(p => p.id));
  const changedIds = new Set(state.players.filter(player => {
    const old = previous?.players.find(p => p.id === player.id);
    return reissue || (old && (old.name !== player.name || old.contributed !== player.contributed));
  }).map(p => p.id));
  return {
    ...auth,
    playerCodes: state.players.map(player => {
      const existing = auth.playerCodes.find(p => p.id === player.id);
      return { id: player.id, name: player.name, code: existing && !changedIds.has(player.id) ? existing.code : randomToken(12).toUpperCase() };
    }),
    sessions: auth.sessions.filter(s => s.role === "host" || (s.role === "viewer" ? !!auth.viewers?.some(v => v.id === s.viewerId && v.enabled) : !!s.playerId && ids.has(s.playerId) && !changedIds.has(s.playerId))),
  };
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length")) > MAX_BODY) throw new RequestError("Request exceeds the 32 KB limit.");
  if (!request.body) throw new RequestError("Send a JSON request body.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); throw new RequestError("Request exceeds the 32 KB limit."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new RequestError("Request body must be valid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RequestError("Request body must be a JSON object.");
  return value as Record<string, unknown>;
}

// Timer transitions are persisted and never grade a challenge. A concurrent
// command wins or loses through the same revision check as every other write.
async function advanceTimers(stored: StoredGame): Promise<StoredGame> {
  let current = stored;
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = Date.now();
    const s = current.state;
    const expired = s.deadline != null && s.deadline <= now &&
      (s.phase === 'final-window' || ['challenge', 'rolling'].includes(s.turnStatus));
    if (s.paused || (!expired && !(s.phase === 'resolving' && hasPendingFinalRequests(s)))) return current;
    const next = applyCommand(current.state, { type: "tick" }, { role: "host" }, now);
    const saved = await commitGame(current, { ...current, state: next });
    if (saved) return saved;
    const latest = await loadGame();
    if (!latest) throw new Error("Missing game");
    current = latest;
  }
  return current;
}

async function submitCard(body: Record<string, unknown>, sessionHash: string | null) {
  if (!sessionHash) throw new RequestError('Sign in with your player code.', 401);
  const command = body.command as Record<string, unknown> | undefined;
  const intent = body.cardIntent as Record<string, unknown> | null;
  const expected = body.expectedRevision;
  if (body.type !== 'command' || !command || !['steal', 'request'].includes(String(command.type)) ||
      !intent || typeof intent.id !== 'string' || !/^[a-f\d-]{36}$/i.test(intent.id) ||
      typeof intent.gameId !== 'string' || !Number.isSafeInteger(intent.startedAt) ||
      !Number.isSafeInteger(intent.round) || !['board', 'final-window'].includes(String(intent.phase)) ||
      typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 1 ||
      !(typeof command.targetId === 'string' || (command.type === 'request' && command.targetId === null))) {
    throw new RequestError('Open your board and choose a card action again.');
  }
  const id = intent.id, action = String(command.type), target = command.targetId as string | null;
  let conflict: string | undefined;
  const saved = await updateCardGame(current => {
    const now = Date.now(), who = identity(current, sessionHash, now);
    if (who.role !== 'player' || !who.playerId) throw new RequestError('Only a signed-in player can send this card request.', who.role === 'public' ? 401 : 403);
    const s = current.state, last = current.auth.cardReceipts?.[who.playerId];
    if (last?.id === id && last.action === action && last.target === target) return current;
    if (s.phase === 'final-window' && !s.paused && s.deadline !== null && s.deadline <= now) {
      conflict = 'The final window has closed. Your board shows the exchange results.';
      return {...current, state: applyCommand(s, {type: 'tick'}, {role: 'host'}, now)};
    }
    // Other detectives' requests may have changed the gifts. This intent targets a
    // person, so use their current holding while protecting restarts, undo and edits.
    if (last?.id === id || expected > current.revision || expected < (current.auth.cardBarrier ?? 0) ||
        expected < (last?.revision ?? 0) || intent.gameId !== s.id || intent.startedAt !== s.log[0]?.at ||
        intent.round !== s.round || intent.phase !== s.phase) {
      conflict = 'Your card screen has changed. Check your current gift and cards before trying again.';
      return current;
    }
    let next: State;
    try { next = applyCommand(s, {type: action, targetId: target}, {role: 'player', playerId: who.playerId}, now); }
    catch (e) { throw new RequestError(e instanceof Error ? e.message : 'This card is unavailable.'); }
    const receipt = {id, action, target, revision: current.revision + 1};
    return {...current, state: next,
      auth: {...current.auth, cardReceipts: {...current.auth.cardReceipts, [who.playerId]: receipt}},
      history: next === s ? current.history : [...current.history, s].slice(-30)};
  });
  if (!saved) throw new RequestError('There is no event to play.', 409);
  const view = projection(saved, sessionHash);
  return conflict ? json({...view, error: conflict}, 409) : json(view);
}

function failure(error: unknown): Response {
  if (error instanceof RequestError) return json({ error: error.message }, error.status);
  if (error instanceof SessionCapacityError) return json({ error: error.message }, 409);
  return json({ error: "The game database is temporarily unavailable. Please try again." }, 503);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const [stored, sessionHash] = await Promise.all([loadGame(), requestSessionHash(request)]);
    return json(projection(stored && identity(stored, sessionHash).role !== "public" ? await advanceTimers(stored) : stored, sessionHash));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const origin = request.headers.get("origin");
    // Next.js may expose an internal localhost URL behind the production proxy.
    // Compare with the actual HTTP Host rather than that internal URL.
    const url = new URL(request.url);
    const requestHost = request.headers.get('host') || url.host;
    const protocol = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() || url.protocol.replace(':', '');
    if (origin && origin !== `${protocol}://${requestHost}`) throw new RequestError("Cross-origin game updates are not allowed.", 403);
    const body = await readBody(request);
    const sessionHash = await requestSessionHash(request);
    if (body.cardIntent !== undefined) return await submitCard(body, sessionHash);
    if (body.type === "setup") {
      const setupKey = process.env.SETUP_KEY;
      if (!setupKey || typeof body.setupCode !== 'string' || !equalSecret(await hash(body.setupCode.trim()), await hash(setupKey))) {
        throw new RequestError('Enter the private event setup code supplied to the organizer.', 403);
      }
      if (await loadGame()) throw new RequestError("This event is already set up. Sign in with the host access code.", 409);
      const roster = body.roster === undefined ? DEMO_NAMES.map((name, i) => ({ name, contributed: i + 1 })) : validateRoster(body.roster);
      if (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 100)) throw new RequestError("Event title must contain 1 to 100 characters.");
      const now = Date.now();
      const state = createGame(crypto.randomUUID(), randomToken(3).toUpperCase(), roster, now);
      if (typeof body.title === "string") Object.assign(state, { title: body.title.trim() });
      const hostAccessCode = `HOST-${randomToken(24).toUpperCase()}`;
      const token = randomToken();
      const tokenHash = await hash(token);
      const auth = syncPlayerCredentials({ hostCodeHash: await hash(hostAccessCode), playerCodes: [], sessions: [{ hash: tokenHash, role: "host", expiresAt: now + SESSION_MS }] }, state);
      const saved = await initializeGame(state, auth);
      if (!saved) throw new RequestError("Another host just set up this event. Use its host access code.", 409);
      return json({ ...projection(saved, tokenHash), hostAccessCode }, 201, sessionCookie(request, token));
    }
    if (body.type === "logout") {
      for (let attempt = 0; attempt < 5; attempt++) {
        const stored = await loadGame();
        if (!stored || !sessionHash || !stored.auth.sessions.some(s => s.hash === sessionHash)) return json(projection(stored, null), 200, sessionCookie(request, "", true));
        const saved = await commitGame(stored, { ...stored, auth: { ...stored.auth, sessions: stored.auth.sessions.filter(s => s.hash !== sessionHash) } });
        if (saved) return json(projection(saved, null), 200, sessionCookie(request, "", true));
      }
      throw new RequestError("The game is busy. Please try signing out again.", 409);
    }
    const bankEdit = body.type === 'command' && (body.command as {type?: string} | null)?.type === 'saveChallenge'
      ? body.command as ChallengeEdit : null;
    const checkOriginal = bankEdit !== null && Object.hasOwn(bankEdit, 'previous');
    for (let attempt = 0; attempt < 5; attempt++) {
      const loaded = await loadGame();
      if (!loaded) throw new RequestError("This event has not been set up yet.", 409);
      // Bank edits only affect future draws, even if a live timer has just expired.
      const stored = bankEdit ? loaded : await advanceTimers(loaded);
      const now = Date.now();
      if (body.type === "hostLogin" || body.type === "join" || body.type === "viewerJoin") {
        if (typeof body.code !== "string" || body.code.length > 100) throw new RequestError("Enter your access code.", 401);
        const code = body.code.trim().toUpperCase();
        let session: Omit<Session, "hash" | "expiresAt">;
        if (body.type === "hostLogin") {
          if (!equalSecret(await hash(code), stored.auth.hostCodeHash)) throw new RequestError("That host access code is not valid.", 401);
          session = { role: "host" };
        } else if (body.type === "viewerJoin") {
          const viewer = stored.auth.viewers?.find(v => v.enabled && equalSecret(v.code, code));
          if (!viewer) throw new RequestError("That viewer invitation is not valid or has been revoked. Ask the host for access.", 401);
          session = { role: "viewer", viewerId: viewer.id };
        } else {
          const player = stored.auth.playerCodes.find(p => equalSecret(p.code, code));
          if (!player) throw new RequestError("That player access code is not valid. Ask the host for your personal code.", 401);
          session = { role: "player", playerId: player.id };
        }
        const token = randomToken();
        const tokenHash = await hash(token);
        const sessions = admitSession(stored.auth.sessions, { ...session, hash: tokenHash, expiresAt: now + SESSION_MS }, sessionHash, now);
        const saved = await commitGame(stored, { ...stored, auth: { ...stored.auth, sessions } });
        if (!saved) continue;
        return json(projection(saved, tokenHash), 200, sessionCookie(request, token));
      }
      if (body.type !== "command" && body.type !== "undo" && body.type !== "viewerAccess") throw new RequestError("Unknown game request.");
      const who = identity(stored, sessionHash, now);
      if (who.role === "public") throw new RequestError("Sign in as the host or join with your personal player code.", 401);
      if (who.role === "viewer") throw new RequestError("View-only accounts cannot change the game.", 403);
      if (!Number.isSafeInteger(body.expectedRevision) || (body.expectedRevision as number) < 1) throw new RequestError("Include the current expectedRevision with your update.");
      if (bankEdit && who.role !== 'host') throw new RequestError("Only the host may edit challenges.", 403);
      if (body.expectedRevision !== stored.revision && (!checkOriginal || (body.expectedRevision as number) > stored.revision)) {
        return json({ error: "The game changed. Review the latest state and try again.", ...projection(stored, sessionHash) }, 409);
      }
      if (body.type === "viewerAccess") {
        if (who.role !== "host") throw new RequestError("Only the host may manage viewer access.", 403);
        let auth: PrivateAuth;
        try { auth = updateViewerAccess(stored.auth, body, { id: crypto.randomUUID(), code: `VIEW-${randomToken(16).toUpperCase()}` }); }
        catch (error) { throw new RequestError(error instanceof Error ? error.message : "Viewer access could not be updated."); }
        const saved = await commitGame(stored, { ...stored, auth });
        if (saved) return json(projection(saved, sessionHash));
        continue;
      }
      let nextState: State;
      let history: State[];
      let reissue = false;
      if (body.type === "undo") {
        if (who.role !== "host") throw new RequestError("Only the host can undo an action.", 403);
        if (!stored.history.length) throw new RequestError("There is no action to undo.");
        nextState = stored.history[stored.history.length - 1];
        history = stored.history.slice(0, -1);
        restoreStealRecap(nextState, history);
      } else {
        if (!body.command || typeof body.command !== "object" || Array.isArray(body.command)) throw new RequestError("Include a game command.");
        const command = { ...body.command } as Record<string, unknown>;
        if (typeof command.type !== "string") throw new RequestError("Include a command type.");
        if (command.type === "tick") throw new RequestError("Timers are managed by the server.");
        if (who.role !== "host" && !["roll", "steal", "request"].includes(command.type)) throw new RequestError("Only the host may perform this action.", 403);
        if (command.type === "setRoster") { command.roster = validateRoster(command.roster); reissue = true; }
        try { nextState = applyCommand(stored.state, command, { role: who.role, playerId: who.playerId }, now); }
        catch (error) { throw new RequestError(error instanceof Error ? error.message : "This action is not available."); }
        if (nextState === stored.state) return json(projection(stored, sessionHash));
        if (checkOriginal && !matchesOriginalClue(stored.state, bankEdit)) {
          return json({error: 'This clue was edited on another host screen. Review the saved version before saving again.', ...projection(stored, sessionHash)}, 409);
        }
        history = ['setRoster', 'restart'].includes(command.type) ? [] : [...stored.history, stored.state].slice(-30);
      }
      const auth = bankEdit ? stored.auth : syncPlayerCredentials(stored.auth, nextState, stored.state, reissue);
      if (body.type === 'undo' || reissue || (body.command as {type?: string} | undefined)?.type === 'restart') {
        auth.cardBarrier = stored.revision + 1;
        delete auth.cardReceipts;
      } else if (body.type === 'command') {
        // An older open tab can still submit cards with an exact revision.
        // A delayed intent from that detective must also respect this newer choice.
        const command = body.command as {type: string; playerId?: string; targetId?: string | null};
        if (command.type === 'steal' || command.type === 'request') {
          const playerId = who.playerId ?? (command.type === 'steal' ? stored.state.players[stored.state.currentIndex]?.id : command.playerId);
          if (playerId) auth.cardReceipts = {...auth.cardReceipts, [playerId]: {
            id: crypto.randomUUID(), action: command.type, target: command.targetId ?? null, revision: stored.revision + 1
          }};
        }
      }
      const saved = await commitGame(stored, { ...stored, state: nextState, history, auth });
      if (saved) return json(projection(saved, sessionHash));
      // Retry against the latest row, checking the original clue or the full revision again.
    }
    const latest = await loadGame();
    return json({ error: "The game is busy. Review the latest state and try again.", ...projection(latest, sessionHash) }, 409);
  } catch (error) { return failure(error); }
}
