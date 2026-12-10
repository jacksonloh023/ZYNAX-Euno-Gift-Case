import {memo, type CSSProperties} from "react";
import {dieSides, readyOrientation, type DieThrow} from "@/lib/die-throw";
import {pipPositions} from "@/components/dice";

type Props = {throwData: DieThrow | null; start: string; rolling: boolean; showQuestion?: boolean};

export const DieTray = memo(function DieTray({throwData, start, rolling, showQuestion}: Props) {
  const motion = {
    "--die-start": start,
    "--die-impact": throwData?.impact,
    "--die-stop": throwData?.stop,
    "--die-rest": throwData?.rest ?? readyOrientation,
    "--throw-time": `${throwData?.duration ?? 0}ms`,
    "--throw-travel": `${throwData?.travel ?? 0}px`,
    "--throw-lift": `${throwData?.lift ?? 0}px`,
  } as CSSProperties;

  return <span className="practice-die" aria-hidden="true" style={motion} data-rolling={rolling || undefined} data-result={rolling ? undefined : throwData?.result}>
    <span className="practice-shadow"/>
    <span className="practice-hop"><span className="practice-view"><span className="practice-cube">
      {dieSides.map(side => <span key={side.value} className="practice-face" data-value={side.value}
        style={{transform: `${side.place} translateZ(calc(var(--die-edge) / 2))`}}>
        {showQuestion && side.value === 5 ? <span className="tray-question">?</span> :
          pipPositions[side.value].map(pip => <i key={pip} style={{gridRow: Math.floor(pip / 3) + 1, gridColumn: pip % 3 + 1}}/>)}
      </span>)}
    </span></span></span>
  </span>;
});
