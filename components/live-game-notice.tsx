"use client";

import {useEffect, useRef, useState} from "react";
import {GameNotice, type GameNoticeContent} from "./game-notice";
import {noticeDuration} from "@/lib/board-notice";

type Seen = {id: string; until: number};
const storageKey = "euno.board-notices.v1";
function readSeen(): Seen[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(value) ? value.filter(entry => typeof entry?.id === "string" && Number.isFinite(entry.until)).slice(-24) : [];
  } catch { return []; }
}
function saveSeen(entries: Seen[]) {
  try { sessionStorage.setItem(storageKey, JSON.stringify(entries)); } catch { /* In-memory dismissal still works. */ }
}

export function LiveGameNotice({notice, projector}: {notice: GameNoticeContent | null; projector: boolean}) {
  const seen = useRef<Seen[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const id = notice?.id;

  useEffect(() => {
    if (!id) { setOpenId(null); return; }
    const entries = seen.current ?? readSeen();
    const previous = entries.find(entry => entry.id === id);
    const until = previous?.until ?? Date.now() + noticeDuration;
    seen.current = previous ? entries : [...entries, {id, until}].slice(-24);
    if (!previous) saveSeen(seen.current);
    const remaining = until - Date.now();
    if (remaining <= 0) { setOpenId(null); return; }
    setOpenId(id);
    const timer = setTimeout(() => setOpenId(null), remaining);
    return () => clearTimeout(timer);
  }, [id]);

  function dismiss() {
    const entry = seen.current?.find(item => item.id === id);
    if (entry && seen.current) { entry.until = 0; saveSeen(seen.current); }
    setOpenId(null);
  }
  return <GameNotice notice={notice && id === openId ? notice : null} projector={projector} onDismiss={dismiss}/>;
}
