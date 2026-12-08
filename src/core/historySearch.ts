import type { JobState } from "./types.ts";

// M39g. The search box on the Voice Agent window's History page.
//
// What the box holds is read HERE, once, into one of three questions, so both job stores answer
// the same question and the page never builds a query of its own:
//   - nothing typed: every entry, newest first, as the page lists it with no search;
//   - a status word, the whole box ("cancelled", "didn't work"): the entries carrying that tag.
//     Only the tags the page shows are words here, plus the obvious spellings of each, so a
//     search for "done" is a search for the text "done", not for every untagged entry;
//   - anything else: the entries whose instruction or answer contains that text, ignoring case
//     the way SQLite's LIKE ignores it (ASCII letters only: "É" does not match "é"). The fake
//     store follows the same rule, written separately (CLAUDE.md: a fake must never be more
//     lenient than the real thing).

export type HistoryQuery =
  | { kind: "all" }
  | { kind: "state"; state: HistoryTagState }
  | { kind: "text"; text: string };

// The states the page tags, and the words it shows for each (src/renderer/settings/pages/History.tsx).
export type HistoryTagState = Extract<JobState, "failed" | "cancelled" | "expired" | "interrupted">;

export const HISTORY_TAGS: Readonly<Record<HistoryTagState, string>> = {
  failed: "didn't work",
  cancelled: "cancelled",
  expired: "timed out",
  interrupted: "interrupted",
};

// Every word that means a tag: the tag itself, and the spellings a person would type for it.
const STATUS_WORDS: Readonly<Record<string, HistoryTagState>> = {
  "didn't work": "failed",
  "didnt work": "failed",
  failed: "failed",
  cancelled: "cancelled",
  canceled: "cancelled",
  "timed out": "expired",
  expired: "expired",
  interrupted: "interrupted",
};

// Longer than anyone types into a search box; past it the text is cut, not refused.
export const HISTORY_QUERY_MAX = 200;

// What the page sent, checked. Anything that is not a string is the empty search.
export function readHistoryQuery(value: unknown): HistoryQuery {
  if (typeof value !== "string") return { kind: "all" };
  const text = value.slice(0, HISTORY_QUERY_MAX).trim();
  if (text === "") return { kind: "all" };
  const word = text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ");
  const state = Object.hasOwn(STATUS_WORDS, word) ? STATUS_WORDS[word] : undefined;
  return state !== undefined ? { kind: "state", state } : { kind: "text", text };
}

// The text as a LIKE pattern: its own %, _ and \ taken literally (with ESCAPE '\'), wrapped in %.
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// M39g. How long a deleted entry can be brought back. Main waits this long before deleting it
// (src/main/settings/historyDeletes.ts); the page shows Undo for the same time.
export const HISTORY_UNDO_MS = 5_000;
