export type Card = 'steal' | 'firewall';
export type Phase = 'lobby' | 'board' | 'recovery' | 'final-window' | 'resolving' | 'finished';
export type Challenge = { id: string; prompt: string; answer: string; duration: number };
export type SwapNotice = { id: string; status?: 'swapped' | 'blocked'; by: string; incoming: boolean; given: number; received: number; at: number };
export type StealRecapEntry = { id: string; actor: string; target: string; status: 'swapped' | 'blocked'; actorGift: number; targetGift: number };
export type StealRecap = { round: number; entries: StealRecapEntry[] };
export type Player = { id: string; name: string; contributed: number; gift: number | null; allocation: number | null; cards: Card[]; pendingCards?: Card[]; swapNotices?: SwapNotice[]; position: number; stealUsed: boolean };
export type RollEvent = { id: string; playerId: string; from: number; to: number; value: number; startedAt: number; revealAt: number };
export const ROLL_DURATION_MS = 3200;
export type State = {
  id: string; roomCode: string; title: string; revision: number; phase: Phase; players: Player[];
  round: number; maxRounds: number; currentIndex: number; heistFromRound: number | null;
  turnStatus: 'awaiting-roll' | 'rolling' | 'challenge' | 'awaiting-verdict' | 'card-action' | 'ready';
  rollEvent?: RollEvent | null;
  /** Last committed landing of the single shared board marker (zero-based). */
  boardPosition?: number;
  deadline: number | null; challenge: Challenge | null; lastRoll: number | null; paused: boolean;
  pauseRemaining: number | null; requests: Record<string, string>; requestOrder?: string[];
  /** Only completed board rounds are published. Older snapshots may predate tracking. */
  roundSteals?: StealRecapEntry[]; stealRecap?: StealRecap | null;
  resolutions: Array<{ playerId: string; targetId: string; status: string; message: string }>;
  /** Host's handover record, keyed by player and bound to the collected final gift. */
  pickups?: Record<string, number>;
  log: Array<{ at: number; message: string; boardSteal?: true }>;
  settings: { turnSeconds: number; challengeSeconds: number; finalSeconds: number };
  challengeBank: Challenge[]; lastOutcome: { kind: string; message: string; at?: number; revealedGift?: number } | null; lockedGifts: number[];
};
type Actor = { role: 'host' | 'player'; playerId?: string };
export const SPACE_TYPES = ['vault', 'challenge', 'vault', 'glitch', 'challenge', 'vault', 'vault', 'challenge', 'vault', 'glitch', 'challenge', 'vault'] as const;
const defaults: Challenge[] = [
  { id: 'case-1', prompt: 'What has keys but cannot open a lock?', answer: 'A piano or keyboard.', duration: 8 },
  { id: 'case-2', prompt: 'What gets wetter the more it dries?', answer: 'A towel.', duration: 8 },
  { id: 'case-3', prompt: 'Name three things a detective might carry.', answer: 'Accept three reasonable items, such as a notebook, torch, and magnifying glass.', duration: 8 },
  { id: 'case-4', prompt: 'What travels around the world while staying in a corner?', answer: 'A stamp.', duration: 8 },
  { id: 'case-5', prompt: 'Say red lorry, yellow lorry three times.', answer: 'Host decides whether the tongue twister is completed.', duration: 8 },
  { id: 'case-6', prompt: 'What has a face and two hands but no arms or legs?', answer: 'A clock.', duration: 8 },
];
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function integer(value: unknown, min: number, max: number, label: string): number {
  check(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max, label + ' must be an integer from ' + min + ' to ' + max + '.'); return value;
}
function makeRoster(roster: Array<{ name: string; contributed: number }>): Player[] {
  check(Array.isArray(roster) && roster.length <= 200, 'Provide at most 200 players.');
  const gifts = new Set<number>();
  return roster.map((entry, i) => {
    check(entry && typeof entry.name === 'string' && entry.name.trim().length > 0 && entry.name.trim().length <= 60, 'Each player needs a name of 1-60 characters.');
    const contributed = integer(entry.contributed, 1, 9999, 'Gift number');
    check(!gifts.has(contributed), 'Each contributed gift number must be unique.'); gifts.add(contributed);
    return { id: 'p' + (i + 1), name: entry.name.trim(), contributed, gift: null, allocation: null, cards: [], position: 0, stealUsed: false };
  });
}
export function createGame(id: string, roomCode: string, roster: Array<{ name: string; contributed: number }>, now = Date.now()): State {
  return { id, roomCode, title: 'The Christmas Gift Case', revision: 0, phase: 'lobby', players: makeRoster(roster), round: 0, maxRounds: 5, currentIndex: 0, heistFromRound: null, turnStatus: 'ready', deadline: null, challenge: null, lastRoll: null, paused: false, pauseRemaining: null, requests: {}, resolutions: [], log: [{ at: now, message: 'The gift case is open. Gather your detectives.' }], settings: { turnSeconds: 18, challengeSeconds: 8, finalSeconds: 120 }, challengeBank: structuredClone(defaults), lastOutcome: null, lockedGifts: [] };
}
function randomIndex(size: number, rng: () => number): number { const n = rng(); check(Number.isFinite(n) && n >= 0 && n < 1, 'Random source must return a value from 0 up to 1.'); return Math.floor(n * size); }
function note(s: State, now: number, kind: string, message: string, revealedGift?: number | null) {
  s.lastOutcome = { kind, message, at: now };
  if (revealedGift != null) s.lastOutcome.revealedGift = revealedGift;
  s.log.push({ at: now, message });
}
function exchangeLog(s: State, now: number, message: string, steal?: StealRecapEntry) {
  // An exchange on another player's turn must not replace or re-date their roll or verdict.
  if (s.lastOutcome && s.lastOutcome.at === undefined) s.lastOutcome.at = s.log.at(-1)?.at ?? now;
  if (s.phase === 'board' && steal) {
    (s.roundSteals ??= []).push(steal);
    s.log.push({ at: now, message, boardSteal: true });
  } else {
    s.log.push({ at: now, message });
  }
}
function publishStealRecap(s: State) {
  s.stealRecap = s.roundSteals ? { round: s.round, entries: s.roundSteals } : null;
  delete s.roundSteals;
}
function unresolved(s: State) { return s.turnStatus === 'challenge' || s.turnStatus === 'awaiting-verdict'; }
function sharedPosition(s: State): number {
  if (s.boardPosition !== undefined) return s.boardPosition;
  // Older saves tracked one position per detective and cleared rollEvent on handoff.
  if (s.rollEvent) return s.turnStatus === 'rolling' ? s.rollEvent.from : s.rollEvent.to;
  for (let i = s.log.length - 1; i >= 0; i--) {
    const landed = /^([\s\S]+) rolled [1-6](?: and |, )/.exec(s.log[i].message);
    if (!landed) continue;
    const matches = s.players.filter(player => player.name === landed[1]);
    if (matches.length === 1) return matches[0].position;
    break;
  }
  return s.players[s.currentIndex]?.position ?? 0;
}
function beginTurn(s: State, now: number) {
  const p = s.players[s.currentIndex]; p.stealUsed = false;
  s.turnStatus = p.gift === null ? 'awaiting-roll' : 'card-action'; s.challenge = null; s.lastRoll = null; s.rollEvent = null; s.deadline = now + s.settings.turnSeconds * 1000;
}
function finishRoll(s: State, now: number, rng: () => number) {
  const event = s.rollEvent;
  check(event && event.playerId === s.players[s.currentIndex]?.id, 'The rolling detective is missing.');
  const p = s.players[s.currentIndex];
  s.lastRoll = event.value; p.position = event.to; s.boardPosition = event.to;
  const space = SPACE_TYPES[p.position];
  if (space === 'vault') { reveal(p); s.turnStatus = 'card-action'; s.deadline = now + s.settings.turnSeconds * 1000; note(s, now, 'vault', p.name + ' rolled ' + event.value + ' and received gift #' + p.gift + '.', p.gift); }
  else if (space === 'glitch') {
    const card: Card = randomIndex(2, rng) === 0 ? 'steal' : 'firewall';
    if (p.cards.length < 2) {
      p.cards.push(card);
      (p.pendingCards ??= []).push(card);
      note(s, now, 'glitch', p.name + ' rolled ' + event.value + ' and found a secret card.');
    }
    else note(s, now, 'glitch', p.name + ' rolled ' + event.value + ', but their two card slots are full.');
    s.turnStatus = 'ready'; s.deadline = now + s.settings.turnSeconds * 1000;
  } else {
    check(s.challengeBank.length > 0, 'Add a challenge before rolling.');
    s.challenge = structuredClone(s.challengeBank[randomIndex(s.challengeBank.length, rng)]); s.turnStatus = 'challenge';
    s.deadline = now + s.challenge.duration * 1000; note(s, now, 'challenge', p.name + ' rolled ' + event.value + ' and uncovered a clue. The host will judge the result.');
  }
}
function recover(s: State, now: number) {
  if (s.phase === 'board') publishStealRecap(s);
  s.phase = 'recovery'; s.deadline = null; s.challenge = null; s.turnStatus = 'ready'; s.lockedGifts = [];
  for (const p of s.players) { check(p.allocation !== null, 'Gift allocation is missing.'); if (p.gift === null) p.gift = p.allocation; delete p.pendingCards; }
  note(s, now, 'recovery', 'Recovery complete. Every detective now has a gift.');
}
function reveal(p: Player) { check(p.allocation !== null, 'Gift allocation is missing.'); p.gift = p.allocation; }
export function readyCardCount(p: {cards?: readonly string[]; pendingCards?: readonly string[]}, card: Card): number {
  const held = p.cards?.filter(item => item === card).length ?? 0;
  const pending = p.pendingCards?.filter(item => item === card).length ?? 0;
  return held - pending;
}
function attempt(s: State, p: Player, targetId: string, now: number): { status: string; message: string } {
  const target = s.players.find(x => x.id === targetId);
  const cancelled = (message: string) => ({status: 'cancelled', message});
  if (!target || target.id === p.id) return cancelled('Choose another detective.');
  if (p.gift === null || target.gift === null) return cancelled('Both detectives must have gifts.');
  if (readyCardCount(p, 'steal') < 1) return cancelled('An active Steal card is required.');
  const actorGift = p.gift, targetGift = target.gift;
  p.cards.splice(p.cards.indexOf('steal'), 1);
  const blocked = readyCardCount(target, 'firewall') > 0;
  if (blocked) {
    target.cards.splice(target.cards.indexOf('firewall'), 1);
  } else {
    p.gift = targetGift;
    target.gift = actorGift;
  }
  const status = blocked ? 'blocked' : 'swapped';
  const id = [s.revision, p.id, target.id, now].join('/');
  (p.swapNotices ??= []).push({id, status, by: target.name, incoming: false, given: actorGift, received: p.gift, at: now});
  (target.swapNotices ??= []).push({id, status, by: p.name, incoming: true, given: targetGift, received: target.gift, at: now});
  const message = blocked ? target.name + ' used Firewall to block ' + p.name + '.' : p.name + ' and ' + target.name + ' swapped gifts.';
  exchangeLog(s, now, message, { id, actor: p.name, target: target.name, status, actorGift, targetGift });
  return { status, message };
}

// Earlier snapshots saved only the insertion-ordered requests object.
function finalOrder(s: State): string[] { return s.requestOrder ?? Object.keys(s.requests); }
export function hasPendingFinalRequests(s: State): boolean {
  return s.phase === 'resolving' && Object.keys(s.requests).length > s.resolutions.length;
}
function settleFinalRequests(s: State, now: number) {
  const processed = new Set(s.resolutions.map(row => row.playerId));
  for (const id of finalOrder(s)) {
    if (processed.has(id)) continue;
    const targetId = s.requests[id];
    const p = s.players.find(player => player.id === id);
    if (!p || !targetId) continue;
    const result = attempt(s, p, targetId, now);
    s.resolutions.push({playerId: id, targetId, ...result});
    if (result.status === 'cancelled') exchangeLog(s, now, p.name + ' request was cancelled: ' + result.message);
  }
}
function closeFinalWindow(s: State, now: number) {
  s.phase = 'resolving';
  s.deadline = null;
  settleFinalRequests(s, now);
  note(s, now, 'resolving', 'Final submissions are closed. Exchanges have been processed in request order.');
}

export function applyCommand(state: State, command: any, actor: Actor, now = Date.now(), rng: () => number = Math.random): State {
  check(command && typeof command.type === 'string', 'A command type is required.');
  check(actor?.role === 'host' || actor?.role === 'player', 'A valid actor is required.');
  if (actor.role !== 'host') check(['roll', 'steal', 'request'].includes(command.type) && state.players.some(p => p.id === actor.playerId), 'Only the host may perform this action.');
  if (command.type === 'saveChallenge') {
    // Editing the bank must never advance a timer or modify an already drawn clue.
    const c = command.challenge;
    check(c && typeof c.id === 'string' && c.id.length > 0 && c.id.length <= 100, 'Challenge needs an ID.');
    check(typeof c.prompt === 'string' && c.prompt.trim().length > 0 && c.prompt.length <= 2000, 'Challenge needs a prompt.');
    check(typeof c.answer === 'string' && c.answer.trim().length > 0 && c.answer.length <= 2000, 'Challenge needs a host answer.');
    const challenge: Challenge = { id: c.id, prompt: c.prompt.trim(), answer: c.answer.trim(), duration: integer(c.duration, 3, 3600, 'Challenge duration') };
    const index = state.challengeBank.findIndex(entry => entry.id === challenge.id);
    const previous = state.challengeBank[index];
    if (previous && previous.prompt === challenge.prompt && previous.answer === challenge.answer && previous.duration === challenge.duration) return state;
    const edited = structuredClone(state);
    if (index === -1) edited.challengeBank.push(challenge);
    else edited.challengeBank[index] = challenge;
    edited.revision++;
    return edited;
  }
  if (command.type === 'restart') {
    check(actor.role === 'host', 'Only the host may restart the game.');
    check(command.confirmation === 'RESTART', 'Type RESTART to confirm restarting the game.');
    const fresh = createGame(state.id, state.roomCode, state.players.map(p => ({ name: p.name, contributed: p.contributed })), now);
    fresh.players.forEach((p, i) => { p.id = state.players[i].id; });
    Object.assign(fresh, { title: state.title, maxRounds: state.maxRounds, settings: structuredClone(state.settings), challengeBank: structuredClone(state.challengeBank), revision: state.revision + 1, rollEvent: null });
    fresh.log = [{ at: now, message: 'The host restarted the game. Participants are ready in the lobby.' }];
    return fresh;
  }
  const s = structuredClone(state);
  // Existing games may still carry locks from the retired one-swap-per-round rule.
  s.lockedGifts = [];
  if (s.phase === 'board') s.boardPosition = sharedPosition(s);
  if (!s.paused && s.deadline !== null && now >= s.deadline) {
    if (s.phase === 'board' && s.turnStatus === 'rolling') finishRoll(s, now, rng);
    else if (s.phase === 'board' && s.turnStatus === 'challenge') { s.turnStatus = 'awaiting-verdict'; s.deadline = null; }
    else if (s.phase === 'final-window') closeFinalWindow(s, now);
  }
  const host = () => check(actor.role === 'host', 'Only the host may perform this action.');
  const phase = (...phases: Phase[]) => check(phases.includes(s.phase), 'This action is unavailable during ' + s.phase + '.');
  const current = () => { phase('board'); check(actor.role === 'host' || actor.playerId === s.players[s.currentIndex]?.id, 'It is another detective turn.'); return s.players[s.currentIndex]; };
  check(!s.paused || ['resume', 'tick'].includes(command.type), 'Resume the game before taking an action.');
  check(s.turnStatus !== 'rolling' || ['steal', 'pause', 'resume', 'tick'].includes(command.type), 'Wait for the dice to stop before taking another action.');
  switch (command.type) {
    case 'setRoster': host(); phase('lobby'); s.players = makeRoster(command.roster); break;
    case 'settings': {
      host(); phase('lobby');
      if (command.title !== undefined) { check(typeof command.title === 'string' && command.title.trim().length > 0 && command.title.length <= 100, 'Title must contain 1-100 characters.'); s.title = command.title.trim(); }
      if (command.maxRounds !== undefined) s.maxRounds = integer(command.maxRounds, 1, 20, 'Maximum rounds');
      if (command.challengeSeconds !== undefined) for (const c of s.challengeBank) if (c.duration === s.settings.challengeSeconds) c.duration = integer(command.challengeSeconds, 3, 3600, 'Challenge duration');
      for (const key of ['turnSeconds', 'challengeSeconds', 'finalSeconds'] as const) if (command[key] !== undefined) s.settings[key] = integer(command[key], key === 'challengeSeconds' ? 3 : key === 'turnSeconds' ? 5 : 10, 3600, key);
      break;
    }
    case 'start': {
      host(); phase('lobby'); check(s.players.length >= 2, 'At least two detectives are needed.');
      const order = s.players.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) { const j = randomIndex(i + 1, rng); [order[i], order[j]] = [order[j], order[i]]; }
      const shift = 1 + randomIndex(order.length - 1, rng);
      for (let i = 0; i < order.length; i++) s.players[order[i]].allocation = s.players[order[(i + shift) % order.length]].contributed;
      s.roundSteals = [];
      s.phase = 'board'; s.round = 1; s.currentIndex = 0; s.boardPosition = 0; beginTurn(s, now); note(s, now, 'start', 'The investigation begins. Gift allocations are sealed.'); break;
    }
    case 'roll': {
      const p = current(); check(p.gift === null && s.turnStatus === 'awaiting-roll', 'Only a detective without a gift may roll once on their turn.');
      const value = 1 + randomIndex(6, rng);
      const from = sharedPosition(s);
      s.rollEvent = { id: `${s.round}-${p.id}-${s.revision}-${now}`, playerId: p.id, from, to: (from + value) % SPACE_TYPES.length, value, startedAt: now, revealAt: now + ROLL_DURATION_MS };
      s.turnStatus = 'rolling'; s.lastRoll = null; s.deadline = s.rollEvent.revealAt;
      note(s, now, 'rolling', p.name + ' is rolling the dice.');
      break;
    }
    case 'verdict': {
      host(); phase('board'); check(unresolved(s) && s.challenge !== null, 'There is no unresolved challenge.'); check(command.result === 'pass' || command.result === 'fail', 'Choose pass or fail.');
      const p = s.players[s.currentIndex]; if (command.result === 'pass') reveal(p);
      s.turnStatus = p.gift === null ? 'ready' : 'card-action'; s.deadline = null;
      note(s, now, command.result, command.result === 'pass' ? p.name + ' passed and received gift #' + p.gift + '.' : p.name + ' will investigate again next round.', command.result === 'pass' ? p.gift : null); break;
    }
    case 'next': {
      host(); phase('board'); check(!unresolved(s), 'Judge the unresolved challenge before advancing.');
      s.currentIndex++;
      if (s.currentIndex === s.players.length) {
        if (s.round >= s.maxRounds || s.players.every(p => p.gift !== null)) { s.currentIndex = 0; recover(s, now); break; }
        publishStealRecap(s);
        s.roundSteals = [];
        s.round++; s.currentIndex = 0;
        for (const player of s.players) delete player.pendingCards;
      }
      beginTurn(s, now); break;
    }
    case 'announceHeist': host(); phase('board'); return state; // Older host tabs may still send this command.
    case 'steal': {
      phase('board');
      const p = actor.role === 'host' ? s.players[s.currentIndex] : s.players.find(person => person.id === actor.playerId);
      check(p, 'Choose a detective.');
      const result = attempt(s, p, command.targetId, now);
      check(result.status !== 'cancelled', result.message);
      break;
    }
    case 'recovery': host(); phase('board', 'recovery'); check(!unresolved(s), 'Judge the unresolved challenge before recovery.'); recover(s, now); break;
    case 'openFinal': host(); phase('recovery'); check(!unresolved(s) && s.players.length >= 2 && s.players.every(p => p.gift !== null), 'Every detective must have a gift before the final window.'); s.phase = 'final-window'; s.requests = {}; s.requestOrder = []; s.resolutions = []; s.challenge = null; s.deadline = now + s.settings.finalSeconds * 1000; s.turnStatus = 'ready'; note(s, now, 'final-window', 'The final ' + s.settings.finalSeconds + '-second exchange window is open. Submit, replace, or cancel one target.'); break;
    case 'request': {
      phase('final-window'); check(s.deadline !== null && now < s.deadline, 'The final request window has closed.');
      const id = actor.role === 'host' ? command.playerId : actor.playerId;
      const p = s.players.find(x => x.id === id); check(p, 'Choose a detective.');
      const order = finalOrder(s);
      if (command.targetId === null) {
        if (!Object.hasOwn(s.requests, p.id)) return state;
        delete s.requests[p.id];
        s.requestOrder = order.filter(id => id !== p.id);
        break;
      }
      check(readyCardCount(p, 'steal') > 0 && p.gift !== null, 'A gift and active Steal card are required.');
      const target = s.players.find(x => x.id === command.targetId); check(target && target.id !== p.id && target.gift !== null, 'Choose another detective with a gift.');
      if (s.requests[p.id] === target.id) return state;
      s.requestOrder = [...order.filter(id => id !== p.id), p.id];
      s.requests[p.id] = target.id; break;
    }
    case 'closeFinal':
      host();
      if (state.phase === 'final-window' && s.phase === 'resolving') break; // The timer just settled the requests.
      phase('final-window'); closeFinalWindow(s, now); break;
    case 'resolveNext': // Compatibility for host tabs from before automatic processing.
      host(); phase('resolving');
      if (!hasPendingFinalRequests(s)) {
        if (s.phase === state.phase) return state;
        break;
      }
      settleFinalRequests(s, now); break;
    case 'finish': host(); phase('resolving'); settleFinalRequests(s, now); s.phase = 'finished'; s.deadline = null; for (const p of s.players) { p.cards = []; delete p.pendingCards; } note(s, now, 'finished', 'Case closed. All remaining cards have expired.'); break;
    case 'setPickup': {
      host();
      phase('finished');
      const player = s.players.find(p => p.id === command.playerId);
      check(player && player.gift !== null && player.gift === command.gift, 'Choose the detective and their final gift.');
      check(typeof command.collected === 'boolean', 'Choose whether the gift has been collected.');
      if ((s.pickups?.[player.id] === player.gift) === command.collected) return state;
      if (command.collected) {
        s.pickups ??= {};
        s.pickups[player.id] = player.gift;
      } else if (s.pickups) {
        delete s.pickups[player.id];
      }
      break;
    }
    case 'pause': host(); phase('board', 'recovery', 'final-window', 'resolving'); s.paused = true; s.pauseRemaining = s.deadline === null ? null : Math.max(0, s.deadline - now); s.deadline = null; break;
    case 'resume': host(); check(s.paused, 'The game is not paused.'); s.paused = false; s.deadline = s.pauseRemaining === null ? null : now + s.pauseRemaining; if (s.turnStatus === 'rolling' && s.rollEvent && s.deadline !== null) { s.rollEvent.revealAt = s.deadline; s.rollEvent.startedAt = s.deadline - ROLL_DURATION_MS; } s.pauseRemaining = null; break;
    case 'tick': host(); if (!s.paused && hasPendingFinalRequests(s)) settleFinalRequests(s, now); break;
    default: throw new Error('Unknown game command.');
  }
  s.revision++; return s;
}
export function publicView(state: State, playerId?: string, host = false): any {
  const view: any = structuredClone(state);
  delete view.roundSteals;
  view.stealRecap ??= null;
  view.lockedGifts = [];
  if (state.phase === 'board') {
    view.boardPosition = sharedPosition(state);
    view.heistFromRound = 1; // Already-open versions of the board still check this flag.
    // Already-open versions of the board read the active detective's position.
    if (view.players[view.currentIndex]) view.players[view.currentIndex].position = view.boardPosition;
  }
  // Notification inboxes belong to their player, independent of public ownership and host access.
  for (const player of view.players) if (player.id !== playerId) delete player.swapNotices;
  if (host) { view.requestOrder = finalOrder(state); return view; }
  view.log = view.log.filter((entry: State['log'][number]) => !entry.boardSteal);
  delete view.pickups;
  for (const player of view.players) {
    delete player.allocation;
    delete player.contributed;
    if (player.id !== playerId) {
      player.cardCount = player.cards.length;
      delete player.cards;
      delete player.pendingCards;
    }
  }
  view.challengeBank = view.challengeBank.map(({ id, prompt, duration }: Challenge) => ({ id, prompt, duration }));
  if (view.challenge) delete view.challenge.answer;
  if (view.phase === 'final-window') {
    view.requests = playerId && view.requests[playerId] ? { [playerId]: view.requests[playerId] } : {};
    view.requestOrder = Object.keys(view.requests);
  }
  return view;
}
