import { useEffect, useRef, useState } from "react";
import type { HistoryItem } from "../core/history.ts";
// Only the type comes from history.ts: it imports the planner, which the page must not load.
import { HISTORY_PAGE_SIZE } from "../core/historyPageSize.ts";
import { ResultText } from "./ResultText.tsx";

// M38b. The island's history thread: earlier instructions and the text shown as their answers,
// above the input, oldest at the top and the newest just above where you type.
//
// When the island opens it shows the turns from the last 10 minutes (`recent`, decided in main by
// the app's clock). Older ones wait behind "Earlier", and past the first page "Earlier" asks main
// for the next one. Each turn says how it was asked (typed or spoken), how it ended when it did
// not simply finish, and — when main marked it `followUp` — that a follow-up question would be
// sent with it now. That mark is the planner's own rule (core/history.ts); this page never works
// it out.
//
// An answer is drawn by ResultText, so a link in it is a link only if the app would open it, and
// main checks it again (resultLinks). Nothing here is ever parsed as markup.
//
// `refreshKey` changes when the island opens and when an instruction is submitted: the thread is
// read again then, so a finished turn moves up into it and the one now running (still live, so
// not in the history) does not appear twice.

const STATE_WORDS: Partial<Record<HistoryItem["state"], string>> = {
  failed: "didn't work",
  cancelled: "cancelled",
  expired: "timed out",
  interrupted: "interrupted",
};

export function HistoryThread({
  refreshKey,
  load,
}: {
  refreshKey: number;
  load: (before?: number) => Promise<HistoryItem[]>;
}): JSX.Element | null {
  // Newest first, as main pages them.
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [showOlder, setShowOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  // A reply to an earlier read must not overwrite a later one.
  const readRef = useRef(0);

  useEffect(() => {
    const read = ++readRef.current;
    setShowOlder(false);
    setExpanded(new Set());
    load()
      .then((page) => {
        if (read !== readRef.current) return;
        setItems(page);
        setHasMore(page.length >= HISTORY_PAGE_SIZE);
      })
      .catch(() => {
        if (read === readRef.current) setItems([]);
      });
  }, [refreshKey, load]);

  // The newest turn sits just above the input: keep the thread scrolled to its bottom when it is
  // read again.
  useEffect(() => {
    const list = listRef.current;
    if (list !== null && !showOlder) list.scrollTop = list.scrollHeight;
  }, [items, showOlder]);

  const older = items.filter((item) => !item.recent);
  const recent = items.filter((item) => item.recent);
  const canShowEarlier = (!showOlder && (older.length > 0 || hasMore)) || (showOlder && hasMore);
  if (recent.length === 0 && !canShowEarlier && !(showOlder && older.length > 0)) return null;

  const earlier = (): void => {
    if (!showOlder) {
      setShowOlder(true);
      if (older.length > 0) return;
    }
    const oldest = items.at(-1);
    if (oldest === undefined) return;
    const read = readRef.current;
    void load(oldest.createdAt)
      .then((page) => {
        if (read !== readRef.current) return;
        setItems((now) => [...now, ...page]);
        setHasMore(page.length >= HISTORY_PAGE_SIZE);
      })
      .catch(() => undefined);
  };

  const toggle = (id: string): void =>
    setExpanded((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const turn = (item: HistoryItem): JSX.Element => {
    const word = STATE_WORDS[item.state];
    const open = expanded.has(item.id);
    return (
      <li key={item.id} className="turn">
        <div className="turn-ask">
          <span className="turn-input">{item.input === "spoken" ? "said" : item.input === "typed" ? "typed" : "asked"}</span>
          <span className="turn-instruction">{item.instruction}</span>
        </div>
        {item.result !== null && (
          <div
            className={open ? "turn-answer" : "turn-answer clamped"}
            onClick={(event) => {
              // A click on a link opens it (ResultText); anywhere else opens or closes the answer.
              if ((event.target as HTMLElement).closest("a") === null) toggle(item.id);
            }}
          >
            <ResultText text={item.result} />
          </div>
        )}
        {(word !== undefined || item.followUp) && (
          <div className="turn-meta">
            {word !== undefined && <span className="turn-state">{word}</span>}
            {item.followUp && <span className="turn-followup">follow-ups can use this</span>}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="history-thread" ref={listRef}>
      {canShowEarlier && (
        <button type="button" className="history-earlier" onClick={earlier}>
          Earlier
        </button>
      )}
      {showOlder && older.length > 0 && (
        <>
          <div className="history-divider">Older — not used for follow-ups</div>
          <ol className="turns">{[...older].reverse().map(turn)}</ol>
        </>
      )}
      {recent.length > 0 && <ol className="turns">{[...recent].reverse().map(turn)}</ol>}
    </div>
  );
}
