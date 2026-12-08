import type { Database } from "better-sqlite3";
import { fromRow, type JobRecord, type Row } from "../jobs/JobStore.ts";
import { isShown } from "../jobs/pill.ts";

// M38c. "Clear history" (Settings → Your data): deletes past instructions and answers from
// memory.db, so the island's thread is empty and a follow-up question cannot refer to anything
// before it. Remembered facts and settings are not touched.
//
// DELETED
//   - every job that has ended, unless the status pill still holds it;
//   - the action-log rows of every job deleted, and every row with no job (written before M23).
// KEPT
//   - a live job (queued, running, waiting on you) and its rows: it is still being worked on, and
//     the job manager writes its row again at the next step;
//   - an ended job the status pill still shows, decided by the pill's OWN rule (`isShown`,
//     core/jobs/pill.ts) at the moment of the clear: the job manager still holds it and writes
//     its row again when it is seen or dismissed, so deleting it would bring it back
//     half-deleted. It goes at the next Clear after it has left the pill. The dialog says so.
//     A job the pill no longer shows cannot be written again: the pill is the only way to mark a
//     job seen or dismissed.
//
// LIVE FINDING F1 (Sejal, 2026-12-07): this first kept every background job not yet dismissed
// (`background AND NOT acknowledged`), a second rule beside the pill's and a broader one. A job
// cancelled before any step ran, or done and seen weeks ago, is never shown and never dismissed,
// so 24 of them survived a clear and appeared behind "Earlier".
//
// Deleting a row only marks its page free: the text stays in the file until something
// overwrites it, and in WAL mode it is also in the -wal file. So after the delete the file is
// rebuilt (VACUUM) and the WAL is checkpointed and truncated. tests/clearHistory.test.ts reads
// the file's bytes back for a marker string.

export interface Cleared {
  jobs: number;
  rows: number;
  // False when the file could not be rebuilt or its WAL emptied — another program had the
  // database open. The rows are gone either way; their text may still be in the file, and the
  // person is told so.
  compacted: boolean;
}

// THE RULE, in one place: what Clear history keeps, and so what deleting one entry refuses
// (M39g). A live job, or an ended one the jobs notch still shows by its own rule. Both callers
// use this function, never a copy of it (M38 finding F1: a second rule written beside the first
// drifted from it).
const LIVE_STATES: readonly JobRecord["state"][] = ["queued", "running", "needs-you"];
export function keptFromDeletion(record: JobRecord, now: number): boolean {
  return LIVE_STATES.includes(record.state) || isShown(record, now);
}

// `now` is the clear's own clock: the pill's rule depends on how long ago a job was seen.
export function clearHistory(db: Database, now: number): Cleared {
  // One transaction: if it throws, nothing was deleted.
  const { jobs, rows } = db.transaction(() => {
    const all = db.prepare<[], Row>(`SELECT * FROM jobs`).all();
    const remove = db.prepare(`DELETE FROM jobs WHERE id = ?`);
    let jobs = 0;
    for (const row of all) {
      if (keptFromDeletion(fromRow(row), now)) continue;
      jobs += remove.run(row.id).changes;
    }
    const rows = db
      .prepare(`DELETE FROM action_log WHERE job_id IS NULL OR job_id NOT IN (SELECT id FROM jobs)`)
      .run().changes;
    return { jobs, rows };
  })();
  return { jobs, rows, compacted: compact(db) };
}

// Rebuilds the file and empties its WAL, so deleted text is gone from the disk and not only from
// what a query returns. Outside any transaction: VACUUM cannot run inside one. By the time this
// runs the rows ARE deleted, so a failure is reported (false), not thrown.
function compact(db: Database): boolean {
  try {
    db.exec("VACUUM");
    const [checkpoint] = db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
    return checkpoint?.busy === 0;
  } catch {
    return false;
  }
}

// M39g. Deleting ONE entry from the History page: the job and its action-log rows, so a
// follow-up question can no longer reach it either. Refused, with nothing deleted, when Clear
// history would keep it (`keptFromDeletion`), and for any job the History page does not list
// (another kind): the id came from a page, so it is checked here, not trusted.
export type HistoryDeleteCheck = "ok" | "missing" | "kept";

export type HistoryDeleted =
  | { deleted: true; rows: number; compacted: boolean }
  | { deleted: false; reason: Exclude<HistoryDeleteCheck, "ok"> };

// Read-only: what deleting it now would do. The page is told at once when an entry is kept,
// rather than five seconds later when the Undo has gone.
export function historyDeleteCheck(db: Database, id: string, now: number): HistoryDeleteCheck {
  const row = db.prepare<[string], Row>(`SELECT * FROM jobs WHERE id = ?`).get(id);
  if (row === undefined || (row.kind !== "work" && row.kind !== "status")) return "missing";
  return keptFromDeletion(fromRow(row), now) ? "kept" : "ok";
}

export function deleteHistoryEntry(db: Database, id: string, now: number): HistoryDeleted {
  // Checked again INSIDE the transaction that deletes: the job may have been shown in the notch
  // since the page asked.
  const outcome = db.transaction((): HistoryDeleted => {
    const verdict = historyDeleteCheck(db, id, now);
    if (verdict !== "ok") return { deleted: false, reason: verdict };
    db.prepare(`DELETE FROM jobs WHERE id = ?`).run(id);
    const rows = db.prepare(`DELETE FROM action_log WHERE job_id = ?`).run(id).changes;
    return { deleted: true, rows, compacted: false };
  })();
  return outcome.deleted ? { ...outcome, compacted: compact(db) } : outcome;
}
