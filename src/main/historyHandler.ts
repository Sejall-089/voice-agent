import { historyPage, readHistoryBefore, type HistoryItem } from "../core/history.ts";
import type { JobStore } from "../core/jobs/JobStore.ts";
import type { ActionLog } from "../core/types.ts";

// M38b. `history:page`, handled here rather than in main.ts so a test can reach it.
//
// Only the bar's own page may read the history, and only with a `before` that is undefined (the
// first page) or a finite time. Anything else gets an empty page and reads nothing: the thread
// holds what was asked and answered, which can include text the app read (an email's summary).

export function onHistoryPage(
  fromBar: boolean,
  before: unknown,
  deps: { jobs: Pick<JobStore, "listHistory">; log: Pick<ActionLog, "getRecent">; now: () => number },
): HistoryItem[] {
  if (!fromBar) return [];
  const asked = readHistoryBefore(before);
  if (!asked.ok) return [];
  return historyPage({ jobs: deps.jobs, log: deps.log, now: deps.now() }, asked.before);
}
