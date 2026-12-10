"use client";

import {useLayoutEffect, useMemo, useRef} from "react";
import {DieTray} from "@/components/die-tray";
import {makeLiveThrow, readyOrientation} from "@/lib/die-throw";
import type {RollEvent} from "@/lib/game";

type Props = {
  event?: RollEvent | null;
  lastRoll: number | null;
  rolling: boolean;
  paused: boolean;
  progress: number;
};

export function LiveRollDie({event, lastRoll, rolling, paused, progress}: Props) {
  const tray = useRef<HTMLSpanElement>(null);
  const result = rolling && event ? event.value : lastRoll;
  const id = event?.id ?? "";
  const duration = event ? Math.max(1, event.revealAt - event.startedAt) : 0;
  const plan = useMemo(() => makeLiveThrow(result, id, duration), [result, id, duration]);
  const moving = !!plan && rolling && progress < 1;

  useLayoutEffect(() => {
    if (!moving || !tray.current) return;
    // Seek all three CSS tracks together, including on a late join or a host pause.
    // While playing, the browser interpolates between updates from the game clock.
    const elapsed = Math.max(0, progress) * duration;
    for (const track of tray.current.getAnimations({subtree: true})) {
      track.currentTime = elapsed;
    }
  }, [id, moving, paused, progress, duration]);

  const label = moving ? paused ? "Dice roll paused" : "Dice rolling" :
    plan ? `Dice result: ${plan.result}` : "Dice ready to roll";
  return <span className="live-roll-die" ref={tray} role="img" aria-label={label}
    data-roll-id={id || undefined} data-face={moving ? "rolling" : plan?.result ?? "ready"} data-paused={paused || undefined}>
    <DieTray key={id} throwData={plan} start={readyOrientation} rolling={moving} showQuestion={!plan}/>
  </span>;
}
