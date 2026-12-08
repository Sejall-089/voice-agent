import { HISTORY_PAGE_SIZE } from "./historyPageSize.ts";
import type { HistoryQuery } from "./historySearch.ts";
import type { HistoryEntry, JobStore } from "./jobs/JobStore.ts";
import { PREVIOUS_TURN_MAX_AGE_MS, withheldFromFollowUps } from "./planner.ts";
import { EARLIER_TURNS_FETCH, followUpTurns } from "./recentTurns.ts";
import type { ActionLog } from "./types.ts";

// M38b. One page of the island's history thread. Since M39g, of the Voice Agent window's History
// page: the same list, searched (core/historySearch.ts), and without the entries whose delete is
// waiting out its Undo (`hidden`, held in main), so a reload never shows one coming back.
//
// The thread shows past instructions and the text shown as their answers, newest first, from
// the `jobs` table: every instruction since M23 has a row there. Nothing new is stored for it.
// Rows from before M23, which exist only in the action log, are not shown.
//
// Two marks go with each item, both decided HERE, by the app's own rules and its own clock, so
// the page never works either out for itself:
//   - `followUp`: this turn is one a follow-up question would be sent with right now — chosen
//     by `followUpTurns` with the planner's own exclusions, the very call the planner makes
//     (core/planner.ts `decide`). A turn not marked was not, and would not be, sent to the model.
//     (M36's lesson: the words come from the step that knows.)
//   - `recent`: asked within the follow-up window (10 minutes), so the thread shows it when the
//     island opens; older ones wait behind "Earlier".
//
// What is never here: the clipboard or a screenshot. Neither is stored (the jobs table has no
// column that could hold captured context; tests/jobStore.test.ts pins its columns).

export { HISTORY_PAGE_SIZE };

export interface HistoryItem extends HistoryEntry {
  followUp: boolean;
  recent: boolean;
}

export function historyPage(
  deps: {
    jobs: Pick<JobStore, "searchHistory">;
    log: Pick<ActionLog, "getRecent">;
    now: number;
  },
  before?: number,
  options: { query?: HistoryQuery; hidden?: ReadonlySet<string> } = {},
): HistoryItem[] {
  const hidden = options.hidden ?? new Set<string>();
  const { previous, earlier } = followUpTurns(
    deps.log.getRecent(EARLIER_TURNS_FETCH),
    deps.now,
    PREVIOUS_TURN_MAX_AGE_MS,
    withheldFromFollowUps,
  );
  const sent = new Set<string>();
  for (const turn of previous === null ? earlier : [...earlier, previous]) {
    if (turn.jobId !== undefined) sent.add(turn.jobId);
  }
  // Read past the hidden ones, so a full page stays full and "more" is not wrongly ruled out.
  return deps.jobs
    .searchHistory({ query: options.query ?? { kind: "all" }, before, limit: HISTORY_PAGE_SIZE + hidden.size })
    .filter((entry) => !hidden.has(entry.id))
    .slice(0, HISTORY_PAGE_SIZE)
    .map((entry) => ({
      ...entry,
      followUp: sent.has(entry.id),
      recent: deps.now - entry.createdAt <= PREVIOUS_TURN_MAX_AGE_MS,
    }));
}

// What `before` the page asked for, checked: undefined (the first page) or a finite number.
// Anything else is not a page this answers.
export function readHistoryBefore(value: unknown): { ok: true; before: number | undefined } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, before: undefined };
  if (typeof value === "number" && Number.isFinite(value)) return { ok: true, before: value };
  return { ok: false };
}
