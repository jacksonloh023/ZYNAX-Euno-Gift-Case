import type {RollEvent} from "./game";
import type {GameNoticeContent} from "../components/game-notice";

type NoticeGame = {
  id: string; phase: string; round: number; paused: boolean; currentIndex: number;
  players: {id: string; name: string; gift: number | null; position: number}[];
  turnStatus: string; rollEvent?: RollEvent | null; lastRoll: number | null;
  challenge: unknown; lastOutcome: {kind: string} | null; log: {at: number}[];
};
type Recipient = {role: string; playerId?: string; viewerId?: string; view: string};

export const noticeDuration = 8000;

type TurnQueue = Pick<NoticeGame, "phase" | "paused" | "currentIndex" | "round"> & {
  maxRounds: number;
  players: {id: string; gift: number | null}[];
};

export function upcomingTurnReminder(game: TurnQueue, playerId: string): string | null {
  if (game.phase !== "board" || game.paused || !game.players[game.currentIndex]) return null;
  const place = game.players.findIndex(player => player.id === playerId);
  if (place < 0 || place === game.currentIndex) return null;

  let distance = place - game.currentIndex;
  if (distance < 0) {
    // At the round boundary the game enters recovery if every gift has been revealed.
    if (game.round >= game.maxRounds || game.players.every(player => player.gift !== null)) return null;
    distance += game.players.length;
  }
  if (distance === 1) return "You’re up next";
  if (distance === 2) return "You’re up in 2 turns";
  return null;
}

/** Only public board facts go into a notice, even when the host has a private projection. */
export function boardNotice(game: NoticeGame | null, who: Recipient, spaceLabel: string, now: number): GameNoticeContent | null {
  if (!game || game.phase !== "board") return null;
  const player = game.players[game.currentIndex];
  if (!player) return null;
  const onBoard = who.view === "board" || who.view === "watch";
  const ownTurn = who.role === "player" && who.playerId === player.id;
  const eligible = (ownTurn && (onBoard || who.view === "player")) ||
    (who.role === "host" && (onBoard || who.view === "host")) || (who.role === "viewer" && onBoard);
  if (!eligible) return null;

  const recipient = [who.role, who.playerId, who.viewerId].join("/");
  const turn = [recipient, game.id, game.log[0]?.at, game.round, player.id].join(":");
  const event = game.rollEvent;
  if (event && event.playerId !== player.id) return null;
  const actor = player.name;
  const rollId = event?.id ?? turn;
  const lastEntry = game.log.at(-1)?.at;
  const outcome = game.lastOutcome?.kind;
  const gift = player.gift === null ? null : "#" + String(player.gift).padStart(2, "0");

  if (game.turnStatus === "rolling" && event) {
    if (!game.paused && now >= event.revealAt) return null;
    return {id: turn + "/rolling/" + rollId, kind: "rolling", actor,
      title: game.paused ? "Roll paused" : "Rolling the die",
      detail: "From space " + String(event.from + 1).padStart(2, "0") + "."};
  }

  if (game.lastRoll !== null) {
    if (game.challenge && (outcome === "pass" || outcome === "fail")) {
      if (lastEntry === undefined || now - lastEntry >= noticeDuration) return null;
      return {id: turn + "/verdict/" + rollId + "/" + lastEntry + "/" + outcome, kind: "verdict", actor,
        title: outcome === "pass" ? "Host confirmed Pass" : "Host confirmed Fail",
        detail: outcome === "pass" && gift ? "Gift " + gift + " revealed." : "The gift stays sealed."};
    }
    const justLanded = outcome === "vault" || outcome === "challenge" || outcome === "glitch";
    const finishedAt = justLanded ? lastEntry ?? event?.revealAt : event?.revealAt;
    if (finishedAt === undefined || now - finishedAt >= noticeDuration) return null;
    const space = String((event?.to ?? player.position) + 1).padStart(2, "0");
    let detail = spaceLabel + ".";
    if (outcome === "vault" && gift) detail += " Gift " + gift + " revealed.";
    if (outcome === "challenge") detail += ownTurn ? " Answer the clue aloud." : " Awaiting the host’s verdict.";
    return {id: turn + "/result/" + rollId, kind: "result", actor, roll: game.lastRoll,
      title: "Landed on space " + space, detail};
  }

  if (game.paused) return null;
  if (game.turnStatus === "awaiting-roll") {
    return {id: turn + "/turn", kind: "turn", actor,
      title: ownTurn ? "Your turn to roll" : "Up to roll",
      detail: ownTurn ? "Roll the die on your board." : "Waiting for the detective’s roll."};
  }
  if (game.turnStatus === "card-action" && gift) {
    return {id: turn + "/turn", kind: "turn", actor,
      title: ownTurn ? "Your card turn" : "Card turn", detail: "Gift " + gift + " is already revealed."};
  }
  return null;
}
