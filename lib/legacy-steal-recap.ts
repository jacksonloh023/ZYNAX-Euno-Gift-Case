import type {State, StealRecapEntry} from './game';

/** Older receipts carry the revision immediately before a Steal, but no round number. */
export function restoreStealRecap(state: State, history: State[]): void {
  if (state.phase === 'lobby' || state.roundSteals !== undefined || state.stealRecap !== undefined) return;
  const publishedRound = state.phase === 'board' ? state.round - 1 : state.round;
  const boardStates = history.filter(s => s.id === state.id && s.log[0]?.at === state.log[0]?.at &&
    s.phase === 'board' && (s.round === publishedRound || s.round === state.round));
  if (!boardStates.length) return;

  const before = new Map(boardStates.map(s => [s.revision, s]));
  const exchanges = new Map<number, StealRecapEntry>();
  for (const player of state.players) {
    for (const receipt of player.swapNotices ?? []) {
      if (receipt.incoming) continue;
      const [rev, actorId, targetId] = receipt.id.split('/');
      const snapshot = before.get(Number(rev));
      if (!snapshot || actorId !== player.id ||
          receipt.id !== [snapshot.revision, actorId, targetId, receipt.at].join('/')) continue;
      const actor = snapshot.players.find(p => p.id === actorId);
      const target = snapshot.players.find(p => p.id === targetId);
      if (!actor || !target || actor.gift === null || target.gift === null || actor.gift !== receipt.given) continue;
      const status = receipt.status ?? 'swapped';
      if (receipt.received !== (status === 'blocked' ? actor.gift : target.gift)) continue;
      exchanges.set(snapshot.revision, {id: receipt.id, actor: actor.name, target: target.name,
        actorGift: actor.gift, targetGift: target.gift, status});
    }
  }

  // The retained undo history is chronological. A board action resolves at most one Steal.
  // A receipt without its exact snapshot cannot be assigned to a round.
  for (const snapshot of boardStates) {
    const entry = exchanges.get(snapshot.revision);
    if (!entry) continue;
    if (snapshot.round === publishedRound) {
      (state.stealRecap ??= {round: publishedRound, entries: []}).entries.push(entry);
    } else {
      (state.roundSteals ??= []).push(entry);
    }
  }
}
