"use client";

import {useCallback, useEffect, useRef, useState} from "react";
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

type SwapFeed = {scope: string; notices: GameNoticeContent[]};

function useSwapQueue(feed: SwapFeed | null) {
  const scope = feed?.scope;
  const handled = useRef(new Map<string, Set<string>>());
  const [receipts, setReceipts] = useState<{scope: string; ids: Set<string>} | null>(null);
  useEffect(() => {
    if (!scope) { setReceipts(null); return; }
    let ids = handled.current.get(scope);
    if (!ids) {
      ids = new Set<string>();
      try {
        const saved: unknown = JSON.parse(sessionStorage.getItem("euno.swap-receipts.v1." + scope) ?? "[]");
        if (Array.isArray(saved)) ids = new Set(saved.filter((id): id is string => typeof id === "string"));
      } catch { /* Receipt IDs also survive navigation in memory. */ }
      handled.current.set(scope, ids);
    }
    setReceipts({scope, ids});
  }, [scope]);

  const next = feed && receipts && receipts.scope === scope
    ? feed.notices.find(item => !receipts.ids.has(item.id)) : undefined;
  const id = next?.id;
  const dismiss = useCallback(() => {
    if (!scope || !id) return;
    const ids = handled.current.get(scope);
    if (!ids || ids.has(id)) return;
    const updated = new Set(ids).add(id);
    handled.current.set(scope, updated);
    // No names, gift numbers or access codes are stored on the device.
    try { sessionStorage.setItem("euno.swap-receipts.v1." + scope, JSON.stringify([...updated])); } catch { /* Keep receipts in memory. */ }
    setReceipts({scope, ids: updated});
  }, [scope, id]);
  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout>;
    function waitWhileVisible() {
      clearTimeout(timer);
      if (document.visibilityState === "visible") timer = setTimeout(dismiss, noticeDuration);
    }
    waitWhileVisible();
    document.addEventListener("visibilitychange", waitWhileVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", waitWhileVisible);
    };
  }, [id, dismiss]);
  return {next, dismiss};
}

export function LiveGameNotice({notice, projector, swaps = null}: {
  notice: GameNoticeContent | null; projector: boolean; swaps?: SwapFeed | null;
}) {
  const swap = useSwapQueue(swaps);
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
  return <GameNotice notice={swap.next ?? (notice && id === openId ? notice : null)}
    projector={projector} onDismiss={swap.next ? swap.dismiss : dismiss}/>;
}
