import type {CSSProperties} from "react";

type Pose = "on-the-case" | "watching" | "checking-clues" | "eureka" | "good-job" | "nope" | "case-solved";

type Props = {
  pose: Pose;
  size?: number;
  paused?: boolean;
  rollProgress?: number;
  reactionAgeMs?: number;
};

const descriptions: Record<Pose, string> = {
  "on-the-case": "Euno salutes",
  watching: "Euno peeks out to watch",
  "checking-clues": "Euno checks a clue on the clipboard",
  eureka: "Euno spots a lead",
  "good-job": "Euno applauds",
  nope: "Euno signals a missed clue",
  "case-solved": "Euno celebrates the solved case",
};

// Sample the same timeline as the die, including a spectator joining mid-throw.
function followDie(progress: number) {
  const arc = Math.sin(Math.PI * progress);
  const follow = Math.sin(3 * Math.PI * progress) * arc;
  const peek = -7 + 7 * arc;
  return `translate(${peek}%, ${-2.4 * arc}%) rotate(${2.8 * follow}deg)`;
}

function reactToLanding(pose: Pose, age: number) {
  const t = age / 1150;
  const beat = Math.sin(Math.PI * t);
  if (pose === "eureka" || pose === "good-job" || pose === "case-solved") {
    const hop = t < .55 ? Math.sin(Math.PI * t / .55) : .32 * Math.sin(Math.PI * (t - .55) / .45);
    return `translateY(${-12 * hop}%) rotate(${-5 * hop}deg) scaleY(${1 + .03 * hop})`;
  }
  if (pose === "nope") return `rotate(${-5 * Math.sin(4 * Math.PI * t) * beat}deg)`;
  return `translateY(${1.8 * beat}%) rotate(${5 * beat}deg)`;
}

export function BoardEuno({pose, size = 180, paused = false, rollProgress, reactionAgeMs}: Props) {
  const tracking = rollProgress !== undefined;
  const displayedPose = tracking ? "watching" : pose;
  const reacting = !tracking && !paused && reactionAgeMs !== undefined && reactionAgeMs >= 0 && reactionAgeMs < 1150;
  const attentive = !tracking && reactionAgeMs === undefined && pose === "on-the-case";
  const motion = tracking
    ? followDie(Math.min(1, Math.max(0, rollProgress)))
    : reacting ? reactToLanding(pose, reactionAgeMs) : "none";
  const src = `/assets/euno-${displayedPose}.webp`;
  const style = {"--euno-size": `${size}px`, "--euno-motion": motion} as CSSProperties;

  return <span className="euno board-euno" data-action={tracking ? "track" : reacting ? "react" : attentive ? "attend" : "rest"}
    data-paused={paused || undefined} style={style}>
    <img className="board-euno-figure" src={src} width={size} height={size} alt={descriptions[displayedPose]} draggable={false}/>
    {tracking && <span className="board-euno-door" aria-hidden="true"/>}
  </span>;
}
