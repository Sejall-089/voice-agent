import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
// Only the type comes from history.ts: it imports the planner, which the page must not load.
import type { HistoryItem } from "../../../core/history.ts";
import { HISTORY_PAGE_SIZE } from "../../../core/historyPageSize.ts";
import { HISTORY_TAGS, HISTORY_UNDO_MS, type HistoryTagState } from "../../../core/historySearch.ts";
import { ResultText } from "../../ResultText.tsx";
import { AskAgainIcon, CheckIcon, CopyIcon, SearchIcon, TrashIcon } from "../settingsIcons.tsx";

// M39g. History, in the Voice Agent window (moved out of the island, where M38b put it).
//
//   - A timeline, newest first, a heading per day. Each entry: how it was asked, the instruction,
//     the answer shown for it, its tag when it did not simply finish, and — when main marked it —
//     "follow-ups can use this" (the planner's own rule, core/history.ts; never worked out here).
//   - A long answer is clamped to three lines, the third fading out; a click opens it (a click on
//     a link opens the link instead, through main's check).
//   - Actions are icons only: copy (a green check for COPIED_MS), ask again, delete. Each sends
//     the entry's id; main reads the text it copies or puts in the island.
//   - Delete is instant, with Undo for HISTORY_UNDO_MS. The delete itself waits in main.
//   - The search sits beside the title, an underline. A tag's word ("cancelled") lists that tag
//     (core/historySearch.ts decides). Ctrl+F focuses it; Esc clears it.

export const COPIED_MS = 1_500;
export const SEARCH_DEBOUNCE_MS = 200;

type Toast = { kind: "undo"; id: string } | { kind: "note"; sentence: string };

const dayKey = (time: number): string => new Date(time).toDateString();

function dayHeading(time: number, now: number): string {
  const day = dayKey(time);
  if (day === dayKey(now)) return "Today";
  if (day === dayKey(now - 86_400_000)) return "Yesterday";
  return new Date(time).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

const timeOf = (time: number): string => new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

// An answer, held to three lines until clicked. The fade says "there is more", so it is drawn only
// when the three lines really cut something off (`cut`, measured after layout and again when the
// width changes): a short answer is shown whole and plain. The look recon found every answer faded,
// a one-line "Filed as …" included.
function Answer({ text, isOpen, onToggle }: { text: string; isOpen: boolean; onToggle: () => void }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null || isOpen) return;
    const measure = (): void => setCut(box.scrollHeight > box.clientHeight + 1);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(box);
    return () => observer?.disconnect();
  }, [isOpen, text]);
  const className = isOpen ? "entry-answer open" : cut ? "entry-answer clamped cut" : "entry-answer clamped";
  return (
    <div
      ref={ref}
      className={className}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("a") === null) onToggle();
      }}
    >
      <ResultText text={text} openLink={(url) => void window.settings.openLink(url)} />
    </div>
  );
}

export function History({ now = Date.now }: { now?: () => number }): JSX.Element {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // A reply to an earlier read must not overwrite a later one.
  const readRef = useRef(0);

  const read = useCallback(async (text: string): Promise<void> => {
    const read = ++readRef.current;
    const page = await window.settings.historyPage(text);
    if (read !== readRef.current) return;
    setItems(page ?? []);
    setHasMore((page ?? []).length >= HISTORY_PAGE_SIZE);
  }, []);

  // The search reads after a short pause in typing; the first read is at once.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      void read(query);
      return;
    }
    const timer = setTimeout(() => void read(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, read]);

  // Ctrl+F focuses the search, wherever the keyboard is on this page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(() => setToast(null), HISTORY_UNDO_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const more = async (): Promise<void> => {
    const oldest = items?.at(-1);
    if (oldest === undefined) return;
    const read = readRef.current;
    const page = await window.settings.historyPage(query, oldest.createdAt);
    if (read !== readRef.current || page === null) return;
    setItems((now) => [...(now ?? []), ...page]);
    setHasMore(page.length >= HISTORY_PAGE_SIZE);
  };

  const onCopy = async (id: string): Promise<void> => {
    const reply = await window.settings.historyCopy(id);
    if (reply?.copied === true) setCopied(id);
  };

  const onDelete = async (id: string): Promise<void> => {
    const reply = await window.settings.historyDelete(id);
    if (reply === null) return;
    if (!reply.deleted) {
      setToast({ kind: "note", sentence: reply.sentence });
      return;
    }
    setItems((now) => (now ?? []).filter((item) => item.id !== id));
    setToast({ kind: "undo", id });
  };

  const onUndo = async (id: string): Promise<void> => {
    setToast(null);
    const reply = await window.settings.historyUndo(id);
    if (reply?.restored === true) await read(query);
  };

  const toggle = (id: string): void =>
    setOpen((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const today = now();
  const groups: { heading: string; entries: HistoryItem[] }[] = [];
  for (const item of items ?? []) {
    const heading = dayHeading(item.createdAt, today);
    const last = groups.at(-1);
    if (last !== undefined && last.heading === heading) last.entries.push(item);
    else groups.push({ heading, entries: [item] });
  }

  const entry = (item: HistoryItem): JSX.Element => {
    const tag = (HISTORY_TAGS as Partial<Record<string, string>>)[item.state];
    const isOpen = open.has(item.id);
    return (
      <li key={item.id} className="entry" data-id={item.id}>
        <div className="entry-rail" aria-hidden="true" />
        <div className="entry-main">
          <div className="entry-ask">
            <span className="entry-time">{timeOf(item.createdAt)}</span>
            <span className="entry-input">{item.input === "spoken" ? "said" : item.input === "typed" ? "typed" : "asked"}</span>
            <span className="entry-instruction">{item.instruction}</span>
          </div>
          {item.result !== null && <Answer text={item.result} isOpen={isOpen} onToggle={() => toggle(item.id)} />}
          {(tag !== undefined || item.followUp) && (
            <div className="entry-meta">
              {tag !== undefined && (
                <span className={`tag tag-${item.state as HistoryTagState}`}>{tag}</span>
              )}
              {item.followUp && <span className="followup">follow-ups can use this</span>}
            </div>
          )}
        </div>
        <div className="entry-actions">
          {item.result !== null && (
            <button
              type="button"
              className={copied === item.id ? "icon-button copied" : "icon-button"}
              aria-label={copied === item.id ? "Copied" : "Copy the answer"}
              onClick={() => void onCopy(item.id)}
            >
              {copied === item.id ? <CheckIcon /> : <CopyIcon />}
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label="Ask again"
            onClick={() => void window.settings.historyAskAgain(item.id)}
          >
            <AskAgainIcon />
          </button>
          <button type="button" className="icon-button" aria-label="Delete" onClick={() => void onDelete(item.id)}>
            <TrashIcon />
          </button>
        </div>
      </li>
    );
  };

  const searching = query.trim() !== "";
  return (
    <>
      <header className="page-head">
        <h1>History</h1>
        <div className="history-search">
          <SearchIcon />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search history"
            placeholder="Search, or type a status (cancelled, didn't work)"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setQuery("");
              }
            }}
          />
        </div>
      </header>
      {items !== null && items.length === 0 && (
        <p className="empty" role="status">
          {searching ? `Nothing matches “${query.trim()}”.` : "Nothing here yet. What you ask the notch appears here."}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.heading} className="day">
          <h3 className="day-heading">{group.heading}</h3>
          <ol className="entries">{group.entries.map(entry)}</ol>
        </section>
      ))}
      {hasMore && (
        <button type="button" className="btn more" onClick={() => void more()}>
          Show older
        </button>
      )}
      {toast !== null && (
        <div className="toast" role="status">
          {toast.kind === "undo" ? (
            <>
              <span>Deleted.</span>
              <button type="button" className="link" onClick={() => void onUndo(toast.id)}>
                Undo
              </button>
            </>
          ) : (
            <span>{toast.sentence}</span>
          )}
        </div>
      )}
    </>
  );
}
