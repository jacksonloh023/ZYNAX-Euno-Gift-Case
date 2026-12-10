import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore Node's test runner loads the TypeScript source.
import {applyCommand, createGame, ROLL_DURATION_MS} from "../lib/game.ts";
// @ts-ignore Node's test runner loads the TypeScript source.
import {boardNotice, noticeDuration, upcomingTurnReminder} from "../lib/board-notice.ts";

const host = {role: "host" as const};
const player = {role: "player" as const, playerId: "p1"};
const desk = {...host, view: "host"};
const pocket = {...player, view: "player"};
const projector = {role: "viewer", viewerId: "screen", view: "watch"};
const origin = 1000;
const landedAt = origin + ROLL_DURATION_MS;

test("My board counts scheduled turns, including card turns, and stops counting at recovery", () => {
  const run = {...begin(), players: [
    {id: "a", gift: null}, {id: "b", gift: null}, {id: "c", gift: 3}, {id: "d", gift: null}
  ]};
  assert.equal(upcomingTurnReminder(run, "c"), "You’re up in 2 turns");
  assert.equal(upcomingTurnReminder({...run, currentIndex: 1}, "c"), "You’re up next");
  for (const id of ["a", "d", "unknown"]) assert.equal(upcomingTurnReminder(run, id), null);
  assert.equal(upcomingTurnReminder({...run, currentIndex: 3}, "b"), "You’re up in 2 turns");
  assert.equal(upcomingTurnReminder({...run, currentIndex: 3, round: run.maxRounds}, "a"), null);
  const allRevealed = run.players.map((p, i) => ({...p, gift: i + 1}));
  assert.equal(upcomingTurnReminder({...run, players: allRevealed, currentIndex: 1}, "a"), null);
  assert.equal(upcomingTurnReminder({...run, players: allRevealed, currentIndex: 1}, "c"), "You’re up next");
  assert.equal(upcomingTurnReminder({...run, paused: true}, "c"), null);
  for (const phase of ["lobby", "recovery", "final-window", "resolving", "finished"]) {
    assert.equal(upcomingTurnReminder({...run, phase}, "c"), null);
  }
});

function begin() {
  const roster = ["Mei", "Jo"].map((name, index) => ({name, contributed: index + 1}));
  return applyCommand(createGame("case", "Euno", roster, 0), {type: "start"}, host, 100, () => 0);
}

test("only the active player, host and approved projector receive the live turn prompt", () => {
  const game = begin();
  for (const recipient of [desk, pocket, {...pocket, view: "board"}, projector]) {
    assert.equal(boardNotice(game, recipient, "Evidence vault", origin)?.kind, "turn");
  }
  for (const recipient of [{role: "public", view: "watch"}, {...projector, view: "home"},
    {...pocket, view: "rules"}, {...pocket, playerId: "p2"}, {...pocket, playerId: "p2", view: "board"}]) {
    assert.equal(boardNotice(game, recipient, "Evidence vault", origin), null);
  }
  const next = applyCommand(game, {type: "next"}, host, origin);
  assert.equal(boardNotice(next, pocket, "Evidence vault", origin), null);
  assert.equal(boardNotice(next, {...pocket, playerId: "p2"}, "Evidence vault", origin)?.actor, "Jo");
});

test("the roll notice withholds its result until the landing is confirmed and expires after the event", () => {
  const rolling = applyCommand(begin(), {type: "roll"}, player, origin, () => .9);
  for (const recipient of [pocket, desk, projector]) {
    const moving = boardNotice(rolling, recipient, "Evidence vault", origin + 800);
    assert.equal(moving?.kind, "rolling");
    assert.equal(moving?.roll, undefined);
    assert.equal(boardNotice(rolling, recipient, "Evidence vault", landedAt), null);
  }
  const landed = applyCommand(rolling, {type: "tick"}, host, landedAt);
  for (const recipient of [pocket, desk, projector]) {
    const result = boardNotice(landed, recipient, "Evidence vault", landedAt + 1);
    assert.equal(result?.kind, "result");
    assert.equal(result?.roll, 6);
    assert.equal(result?.title, "Landed on space 07");
    assert.match(result!.detail!, /Gift #02 revealed/);
    assert.equal(boardNotice(landed, recipient, "Evidence vault", landedAt + 400)?.id, result?.id);
    assert.equal(boardNotice(landed, recipient, "Evidence vault", landedAt + noticeDuration), null);
  }
});

test("a pause preserves roll identity and a confirmed host verdict gets its own notice", () => {
  const rolling = applyCommand(begin(), {type: "roll"}, host, origin, () => 0);
  const paused = applyCommand(rolling, {type: "pause"}, host, origin + 100);
  const moving = boardNotice(rolling, desk, "Clue challenge", origin);
  const onHold = boardNotice(paused, desk, "Clue challenge", origin + 5000);
  assert.equal(onHold?.id, moving?.id);
  assert.equal(onHold?.title, "Roll paused");
  const clue = applyCommand(rolling, {type: "tick"}, host, landedAt, () => 0);
  const landing = boardNotice(clue, projector, "Clue challenge", landedAt);
  for (const result of ["pass", "fail"] as const) {
    const judged = applyCommand(clue, {type: "verdict", result}, host, landedAt + 100);
    const notice = boardNotice(judged, projector, "Clue challenge", landedAt + 101);
    assert.equal(notice?.kind, "verdict");
    assert.notEqual(notice?.id, landing?.id);
    assert.equal(notice?.title, result === "pass" ? "Host confirmed Pass" : "Host confirmed Fail");
    assert.ok(!JSON.stringify(notice).includes(clue.challenge!.answer));
  }
});
