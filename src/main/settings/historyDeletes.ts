import type { HistoryDeleted } from "../../core/memory/clearHistory.ts";
import { HISTORY_UNDO_MS } from "../../core/historySearch.ts";

// M39g. Deleting one History entry, with Undo.
//
// The page drops the entry at once and offers Undo for UNDO_MS. The delete itself waits here, in
// MAIN, for those seconds, and then commits; Undo inside them means nothing was ever deleted. It
// is held in main, not in the page, so closing the window or quitting the app cannot lose a
// delete the person asked for: both commit every waiting one at once (`commitAll`), and then
// nothing is left to undo. Nothing here decides WHAT may be deleted: the commit calls
// core/memory/clearHistory.ts deleteHistoryEntry, which checks Clear history's own rule again.

export const UNDO_MS = HISTORY_UNDO_MS;

export interface HistoryDeletesDeps {
  // Deletes it from the database (deleteHistoryEntry). May throw: a database another program
  // has locked. Logged, never thrown on.
  commit(id: string): HistoryDeleted;
  log(line: string): void;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class HistoryDeletes {
  private readonly waiting = new Map<string, unknown>();

  constructor(private readonly deps: HistoryDeletesDeps) {}

  // Starts the wait. A second request for the same entry keeps the first wait.
  schedule(id: string): void {
    if (this.waiting.has(id)) return;
    const setTimer = this.deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
    this.waiting.set(
      id,
      setTimer(() => this.commit(id), UNDO_MS),
    );
  }

  // True when the entry was still waiting: nothing has been deleted, and nothing will be.
  undo(id: string): boolean {
    const handle = this.waiting.get(id);
    if (handle === undefined) return false;
    (this.deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)))(handle);
    this.waiting.delete(id);
    this.deps.log("[settings] history entry delete undone");
    return true;
  }

  // The window closed, or the app is quitting: every waiting delete goes now.
  commitAll(): void {
    for (const id of [...this.waiting.keys()]) {
      const handle = this.waiting.get(id);
      (this.deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)))(handle);
      this.commit(id);
    }
  }

  // The entries a page must not show: they are as good as gone.
  hidden(): ReadonlySet<string> {
    return new Set(this.waiting.keys());
  }

  private commit(id: string): void {
    if (!this.waiting.delete(id)) return;
    try {
      const outcome = this.deps.commit(id);
      // Counts and the reason only: never the instruction or the answer.
      this.deps.log(
        outcome.deleted
          ? `[settings] deleted a history entry (${outcome.rows} log rows${outcome.compacted ? "" : "; the file was not compacted"})`
          : `[settings] history entry not deleted: ${outcome.reason === "kept" ? "still running or in the notch" : "already gone"}`,
      );
    } catch {
      this.deps.log("[settings] deleting a history entry failed: the database refused");
    }
  }
}
