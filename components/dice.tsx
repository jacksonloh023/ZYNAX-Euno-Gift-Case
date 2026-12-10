export const pipPositions: Record<number,readonly number[]>={1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
export function Dice({value,rolling=false,paused=false}:{value:number|null;rolling?:boolean;paused?:boolean}) {
  return <div className={`live-die ${rolling?'is-rolling':''} ${paused?'is-paused':''}`} role="img" aria-label={rolling?'Dice rolling':value?`Dice result: ${value}`:'Dice ready to roll'} data-face={value??'ready'}>
    {value?Array.from({length:9},(_,i)=><span key={i} className={pipPositions[value]?.includes(i)?'pip visible':'pip'}/>):<span className="dice-question">?</span>}
  </div>;
}
