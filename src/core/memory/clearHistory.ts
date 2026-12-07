import type { Database } from "better-sqlite3";
import { fromRow, type Row } from "../jobs/JobStore.ts";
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

// `now` is the clear's own clock: the pill's rule depends on how long ago a job was seen.
export function clearHistory(db: Database, now: number): Cleared {
  // One transaction: if it throws, nothing was deleted.
  const { jobs, rows } = db.transaction(() => {
    const ended = db
      .prepare<[], Row>(`SELECT * FROM jobs WHERE state NOT IN ('queued', 'running', 'needs-you')`)
      .all();
    const remove = db.prepare(`DELETE FROM jobs WHERE id = ?`);
    let jobs = 0;
    for (const row of ended) {
      if (isShown(fromRow(row), now)) continue;
      jobs += remove.run(row.id).changes;
    }
    const rows = db
      .prepare(`DELETE FROM action_log WHERE job_id IS NULL OR job_id NOT IN (SELECT id FROM jobs)`)
      .run().changes;
    return { jobs, rows };
  })();
  // Outside the transaction: VACUUM cannot run inside one. From here the rows ARE deleted, so a
  // failure is reported, not thrown.
  let compacted: boolean;
  try {
    db.exec("VACUUM");
    const [checkpoint] = db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
    compacted = checkpoint?.busy === 0;
  } catch {
    compacted = false;
  }
  return { jobs, rows, compacted };
}
