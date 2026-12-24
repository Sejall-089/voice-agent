import type { HistoryDeleted } from "../../core/memory/clearHistory.ts";
import { UNDO_MS, UndoDeletes, type UndoDeletesDeps } from "./undoDeletes.ts";

// M39g. Deleting one History entry, with Undo (undoDeletes.ts). Nothing here decides WHAT may be deleted: the commit calls
// core/memory/clearHistory.ts deleteHistoryEntry, which checks Clear history's own rule again.

export { UNDO_MS };

export interface HistoryDeletesDeps extends Omit<UndoDeletesDeps, "what" | "commit"> {
  // Deletes it from the database (deleteHistoryEntry).
  commit(id: string): HistoryDeleted;
}

export class HistoryDeletes extends UndoDeletes {
  constructor(deps: HistoryDeletesDeps) {
    super({
      ...deps,
      what: "history entry",
      // Counts and the reason only: never the instruction or the answer.
      commit: (id) => {
        const outcome = deps.commit(id);
        return outcome.deleted
          ? `[settings] deleted a history entry (${outcome.rows} log rows${outcome.compacted ? "" : "; the file was not compacted"})`
          : `[settings] history entry not deleted: ${outcome.reason === "kept" ? "still running or in the notch" : "already gone"}`;
      },
    });
  }
}
