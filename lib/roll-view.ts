type Animation = { from: number; to: number; value: number; startedAt: number; revealAt: number };
export function rollVisual(state: {turnStatus: string; boardPosition?: number; rollEvent?: Animation | null; paused: boolean; pauseRemaining?: number | null; lastRoll: number | null; players: Array<{position:number}>; currentIndex:number}, now:number) {
  const event=state.rollEvent;
  const rolling=state.turnStatus==='rolling'&&!!event;
  if(!rolling||!event)return {rolling:false,progress:1,position:state.boardPosition??state.players[state.currentIndex]?.position??0,face:state.lastRoll};
  const duration=event.revealAt-event.startedAt;
  const elapsed=state.paused?duration-(state.pauseRemaining??duration):now-event.startedAt;
  const progress=Math.max(0,Math.min(1,elapsed/duration));
  const steps=Math.floor(progress*event.value);
  return {rolling:true,progress,position:progress===1?event.to:(event.from+steps)%12,face:progress===1?event.value:1+Math.floor(Math.max(0,elapsed)/85)%6};
}
