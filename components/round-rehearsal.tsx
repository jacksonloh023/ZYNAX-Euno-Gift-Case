"use client";

import {useEffect, useRef, useState} from "react";
import {BoardEuno} from "./board-euno";
import {LiveRollDie} from "./live-roll-die";
import {Button} from "./ui/button";
import type {RollEvent} from "@/lib/game";
import "./round-rehearsal.css";

type Step = "ready" | "rolling" | "clue" | "host" | "result" | "next" | "other-rolling" | "complete";
type Verdict = "pass" | "fail";

// Both practice screens share these scripted throws. Their clock is local to the guide.
const duration = 1700;
const meiRoll: RollEvent = {id: "practice-mei", playerId: "mei", from: 0, to: 4, value: 4, startedAt: 0, revealAt: duration};
const joRoll: RollEvent = {id: "practice-jo", playerId: "jo", from: 0, to: 2, value: 2, startedAt: 0, revealAt: duration};
const clue = "Which tool helps a detective read a tiny fingerprint?";
const tiles = [
  [1, 1, "vault"], [1, 2, "clue"], [1, 3, "vault"], [1, 4, "lead"],
  [2, 4, "clue"], [3, 4, "vault"], [4, 4, "vault"], [4, 3, "clue"],
  [4, 2, "vault"], [4, 1, "lead"], [3, 1, "clue"], [2, 1, "vault"],
] as const;

function describeStep(step: Step, passed: boolean) {
  switch (step) {
    case "ready": return "Mei, it’s your turn.";
    case "rolling": return "Mei is rolling.";
    case "clue": return "Rolled 4. Clue challenge on space 05.";
    case "host": return "Waiting for the host’s verdict.";
    case "result": return passed ? "Pass confirmed. Mei receives gift #24." : "Fail confirmed. Mei’s gift stays sealed.";
    case "next": return "Jo is up next.";
    case "other-rolling": return "Jo is rolling.";
    case "complete": return "Jo rolled 2. The vault on space 03 reveals gift #11.";
  }
}

export function RoundRehearsal() {
  const [step, setStep] = useState<Step>("ready");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [progress, setProgress] = useState(0);
  const primaryAction = useRef<HTMLButtonElement>(null);
  const firstVerdict = useRef<HTMLButtonElement>(null);
  const rolling = step === "rolling" || step === "other-rolling";

  useEffect(() => {
    if (step === "host") firstVerdict.current?.focus({preventScroll: true});
  }, [step]);

  useEffect(() => {
    if (step !== "rolling" && step !== "other-rolling") return;
    const landing = step === "rolling" ? "clue" : "complete";
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStep(landing);
      return;
    }
    const start = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - start) / duration;
      setProgress(Math.min(1, elapsed));
      if (elapsed >= 1) setStep(landing);
    }, 60);
    return () => window.clearInterval(timer);
  }, [step]);

  const jo = step === "next" || step === "other-rolling" || step === "complete";
  const event = jo ? joRoll : meiRoll;
  const landed = step !== "ready" && step !== "next" && !rolling;
  const position = landed ? event.to : Math.floor((rolling ? progress : 0) * event.value);
  const confirmed = step === "result" || jo;
  const passed = confirmed && verdict === "pass";
  const description = describeStep(step, passed);
  const demoStage = jo ? 3 : step === "host" || step === "result" ? 2 : step === "clue" ? 1 : 0;
  const waitingForChoice = step === "host" && !verdict;
  const labels: Record<Step, string> = {
    ready: "Roll the dice", rolling: "Dice rolling…", clue: "I've answered aloud",
    host: "Confirm demo verdict", result: "See Jo’s turn", next: "Watch Jo roll",
    "other-rolling": "Dice rolling…", complete: "Play again",
  };

  function reset() {
    setVerdict(null);
    setProgress(0);
    setStep("ready");
    primaryAction.current?.focus({preventScroll: true});
  }
  function advance() {
    switch (step) {
      case "ready": setProgress(0); setStep("rolling"); break;
      case "clue": setStep("host"); break;
      case "host": if (verdict) setStep("result"); break;
      case "result": setStep("next"); break;
      case "next": setProgress(0); setStep("other-rolling"); break;
      case "complete": reset(); break;
    }
  }

  const die = <LiveRollDie rolling={rolling} paused={false} progress={rolling ? progress : 1}
    event={rolling || landed ? event : null} lastRoll={landed ? event.value : null}/>;

  return <section id="practice-round" className="round-rehearsal" aria-labelledby="practice-title" data-step={step}>
    <div className="rehearsal-intro">
      <h2 id="practice-title">Play a practice round</h2>
      <p>Play as Mei, then watch Jo take the second turn. This two-player demo runs on your device.</p>
    </div>
    <ol className="rehearsal-stages" aria-label="Practice round progress">
      {["Roll", "Answer aloud", "Host verdict", "Next detective"].map((stage, index) =>
        <li key={stage} aria-current={demoStage === index ? "step" : undefined} data-done={index < demoStage || step === "complete"}>{stage}</li>
      )}
    </ol>
    <div className="rehearsal-panes">
      <article className="rehearsal-phone" aria-label="Mei’s private phone">
        <h3><span className="rehearsal-phone-icon" aria-hidden="true"/> My board</h3>
        <div className="rehearsal-pocket">
          <p className="rehearsal-name">Mei <span>Your phone</span></p>
          {step === "ready" || step === "rolling" ? <>
            <strong className="rehearsal-headline">{rolling ? "Rolling…" : "It’s your turn"}</strong>
            <div className="rehearsal-private-die">{die}</div>
            <p>Your gift is sealed. On your turn, use <b>Roll the dice</b> on My board or the live board.</p>
          </> : step === "clue" || step === "host" ? <>
            <span className="rehearsal-tag">Clue challenge</span>
            <strong className="rehearsal-headline">{clue}</strong>
            <p>{step === "clue" ? "Say your answer aloud to the host." : "The host listens and confirms Pass or Fail. An expired timer still leaves the decision with the host."}</p>
          </> : <>
            <span className="rehearsal-tag">Your current gift</span>
            <strong className="rehearsal-gift">{passed ? "#24" : "Pending"}</strong>
            <p>{step === "result" ? passed ? "Look in Gift holders to see who owns each revealed gift." : "You can roll again on a later board turn if your gift is still sealed."
              : step === "complete" ? passed ? "Both gifts are revealed. The host can now open the final exchange window after recovery." : "Jo has a gift. You still have a roll when the next board round begins."
              : "It’s Jo’s turn. Follow the move on the shared board."}</p>
          </>}
        </div>
      </article>
      <article className="rehearsal-projector" aria-label="Shared projector preview">
        <h3><span className="rehearsal-screen-icon" aria-hidden="true"/> Projector</h3>
        <div className="rehearsal-track" aria-label={`Shared board. ${jo ? "Jo" : "Mei"} on space ${position + 1}.`}>
          {tiles.map(([row, col, kind], index) => <span key={index}
            className={`rehearsal-tile rehearsal-${kind}`} style={{gridRow: row, gridColumn: col}}
            data-current={index === position || undefined} data-landed={index === position && landed || undefined} aria-hidden="true">
            {String(index + 1).padStart(2, "0")}{position === index && (landed ? <b>{event.value}</b> : <i/>)}
          </span>)}
          <div className="rehearsal-centre">
            <BoardEuno pose={step === "complete" || passed ? "good-job" : step === "host" || step === "clue" ? "checking-clues" : "on-the-case"}
              size={76} rollProgress={rolling ? progress : undefined}/>
            <span>{jo ? "Jo" : "Mei"}{landed ? ` rolled ${event.value}` : rolling ? " is rolling" : " to roll"}</span>
          </div>
        </div>
        <div className="rehearsal-public-result">{die}<p>{description}</p></div>
      </article>
    </div>
    <div className="rehearsal-controls">
      {step === "host" && <fieldset className="rehearsal-verdict">
        <legend>Try the demo host desk</legend>
        <p>“A magnifying glass” fits this clue. Try either verdict to see the outcome.</p>
        <div>{(["pass", "fail"] as const).map(choice => <Button key={choice} ref={choice === "pass" ? firstVerdict : undefined}
          variant="secondary" aria-pressed={verdict === choice} onClick={() => setVerdict(choice)}>
          {choice === "pass" ? "Pass" : "Fail"}
        </Button>)}</div>
      </fieldset>}
      <div className="rehearsal-actions">
        <Button ref={primaryAction} onClick={advance} aria-disabled={rolling || waitingForChoice}>{labels[step]}</Button>
        {step !== "ready" && step !== "complete" && <Button variant="ghost" onClick={reset}>Restart demo</Button>}
      </div>
      <span className="visually-hidden" role="status" aria-atomic="true">{description}</span>
    </div>
  </section>;
}
