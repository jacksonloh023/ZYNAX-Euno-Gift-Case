"use client";

import {memo, useEffect, useState, useSyncExternalStore} from "react";
import type {StealRecap as RoundStealRecap} from "@/lib/game";

const phoneWidth = "(max-width: 699px)";
function observeWidth(notify: () => void) {
  const media = window.matchMedia(phoneWidth);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}
const pageSizeForScreen = () => window.matchMedia(phoneWidth).matches ? 2 : 3;
const desktopPageSize = () => 3;
const gift = (value: number) => "#" + String(value).padStart(2, "0");

export const StealRecap = memo(function StealRecap({recap}: {recap: RoundStealRecap}) {
  const size = useSyncExternalStore(observeWidth, pageSizeForScreen, desktopPageSize);
  const [position, setPosition] = useState(0);
  const [paused, setPaused] = useState(false);
  const total = recap.entries.length;
  const pages = Math.ceil(total / size);
  const page = Math.floor(Math.min(position, Math.max(0, total - 1)) / size);
  const start = page * size;

  useEffect(() => {
    if (paused || pages < 2) return;
    let timer: ReturnType<typeof setInterval>;
    function setVisibleTimer() {
      clearInterval(timer);
      if (document.visibilityState === "visible") {
        timer = setInterval(() =>
          setPosition(index => (Math.floor(Math.min(index, total - 1) / size) + 1) % pages * size), 8000);
      }
    }
    setVisibleTimer();
    document.addEventListener("visibilitychange", setVisibleTimer);
    return () => {clearInterval(timer); document.removeEventListener("visibilitychange", setVisibleTimer);};
  }, [total, size, pages, paused]);

  function step(delta: number) {
    setPaused(true);
    setPosition((page + delta + pages) % pages * size);
  }
  if (!total) return null;
  return <section className="steal-recap" data-round={recap.round} aria-labelledby="steal-recap-title">
    <header className="steal-recap-header">
      <div className="steal-recap-heading">
        <h2 id="steal-recap-title">Round {recap.round} Steal recap</h2>
        <span>{total} recorded {total === 1 ? "attempt" : "attempts"}</span>
      </div>
      {pages > 1 && <div className="steal-recap-controls" role="group" aria-label="Recap pages">
        <button type="button" aria-label="Previous recap page" onClick={() => step(-1)}>‹</button>
        <span className="num" aria-label={`Page ${page + 1} of ${pages}`}>{page + 1} / {pages}</span>
        <button type="button" aria-label="Next recap page" onClick={() => step(1)}>›</button>
        <button type="button" onClick={() => setPaused(value => !value)}>{paused ? "Resume recap" : "Pause recap"}</button>
      </div>}
    </header>
    <ol className="steal-recap-entries" start={start + 1} aria-label="Steal attempts in order"
      aria-live={paused ? "polite" : "off"} aria-atomic="true">
      {recap.entries.slice(start, start + size).map(entry =>
        <li key={entry.id} data-status={entry.status}>
          <span className="steal-recap-status">{entry.status === "blocked" ? "Firewall blocked" : "Swapped"}</span>
          {entry.status === "blocked" ? <>
            <p><strong>{entry.target}</strong> blocked <strong>{entry.actor}</strong>’s Steal.</p>
            <small>{entry.actor} kept {gift(entry.actorGift)}. {entry.target} kept {gift(entry.targetGift)}.</small>
          </> : <>
            <p><strong>{entry.actor}</strong> took <b>{gift(entry.targetGift)}</b> from <strong>{entry.target}</strong>.</p>
            <small>{entry.target} received {gift(entry.actorGift)} in return.</small>
          </>}
        </li>
      )}
    </ol>
  </section>;
});
