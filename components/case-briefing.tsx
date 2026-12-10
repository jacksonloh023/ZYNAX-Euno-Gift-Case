"use client";

import {useEffect, useRef, useState} from "react";
import {DieTray} from "@/components/die-tray";
import {makePracticeThrow, readyOrientation} from "@/lib/die-throw";

type BriefingProps = {
  title: string;
  detectives: number;
  registered: boolean;
  spaces: readonly string[];
  onJoin: () => void;
  onWatch: () => void;
  onRules: () => void;
};

const fieldNotes: Record<string, {title: string; rule: string}> = {
  vault: {title: "Evidence vault", rule: "On the live board, landing here reveals your gift number."},
  challenge: {title: "Clue challenge", rule: "Answer the clue aloud. If the host confirms a pass, your gift is revealed."},
  glitch: {title: "Mystery lead", rule: "Draw a private Steal or Firewall card if there’s room in your two-card hand."},
};

function PracticeRoll({spaces}: Pick<BriefingProps, "spaces">) {
  const [position, setPosition] = useState(0);
  const [throwData, setThrowData] = useState<ReturnType<typeof makePracticeThrow> | null>(null);
  const [start, setStart] = useState(readyOrientation);
  const [rolling, setRolling] = useState(false);
  const finish = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (finish.current !== null) clearTimeout(finish.current); }, []);

  function roll() {
    if (finish.current !== null) return;
    const next = makePracticeThrow();
    setStart(throwData?.rest ?? readyOrientation);
    setThrowData(next);
    const advance = () => setPosition(previous => (previous + next.result) % spaces.length);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      advance();
      return;
    }
    setRolling(true);
    finish.current = setTimeout(() => {
      advance();
      setRolling(false);
      finish.current = null;
    }, next.duration);
  }

  const landed = throwData !== null && !rolling;
  const note = fieldNotes[spaces[position]];
  return (
    <section className="practice-desk" aria-labelledby="practice-title">
      <div className="practice-intro">
        <h2 id="practice-title">Practice roll</h2>
        <p>Try a turn here before you play.</p>
      </div>
      <div className="practice-route">
        <ol className="practice-track" aria-hidden="true">
          {spaces.map((space, i) => {
            const serial = String(i + 1).padStart(2, "0");
            const markerRoll = landed && i === position ? throwData.result : null;
            return <li key={i} data-kind={space} data-here={i === position || undefined}
              data-landing-roll={markerRoll ?? undefined} title={`Space ${serial}`}>{markerRoll ?? serial}</li>;
          })}
        </ol>
        <p className="practice-note" aria-live="polite" aria-atomic="true">
          {rolling ? "Rolling…" : landed
            ? <><strong>Rolled {throwData.result}. Landed on space {String(position + 1).padStart(2, "0")}.</strong> {note.title}. {note.rule}</>
            : "Start at space 01. See where the die takes you."}
        </p>
      </div>
      <button className="practice-trigger" type="button" aria-disabled={rolling} onClick={roll}>
        <DieTray throwData={throwData} start={start} rolling={rolling}/>
        <span className="practice-action-label">{rolling ? "Rolling…" : landed ? "Roll again" : "Roll for practice"}</span>
      </button>
    </section>
  );
}

export function CaseBriefing({title, detectives, registered, spaces, onJoin, onWatch, onRules}: BriefingProps) {
  return (
    <div className="briefing-desk">
      <section className="case-cover" aria-labelledby="case-title">
        <div className="cover-copy">
          <p className="cover-provenance"><span aria-hidden="true" className="cover-rule"/>CS Society gift exchange</p>
          <h1 id="case-title">{title}</h1>
          <p className="cover-blurb">A wrapped gift for every detective. Join Euno at the board to uncover yours.</p>
          <div className="cover-actions">
            <button type="button" className="cover-join" onClick={onJoin}>Join as player</button>
            <button type="button" className="cover-watch" onClick={onWatch}>Watch the game</button>
          </div>
        </div>
        <figure className="cover-plate"><img src="/assets/euno-case-cover.webp" width="1240" height="930" fetchPriority="high" alt="Euno peers through a magnifying glass at a red-ribboned gift under the bureau lamp."/></figure>
      </section>
      <div className="file-index">
        <span><strong>{detectives}</strong> detectives {registered ? "registered" : "invited"}</span>
        <span><strong>{spaces.length}</strong> board spaces</span>
        <button type="button" onClick={onRules}>Read the field guide</button>
      </div>
      <PracticeRoll spaces={spaces}/>
    </div>
  );
}
