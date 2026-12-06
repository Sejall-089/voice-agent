import type { Database } from "better-sqlite3";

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
//   - an ended background job not yet dismissed (`background AND NOT acknowledged`, the jobs the
//     pill can show, core/jobs/pill.ts): the job manager still holds it and writes its row again
//     when it is seen or dismissed, so deleting it would bring it back half-deleted. It goes at
//     the next Clear after it has been dismissed. The dialog says so.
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

const KEEP = `state IN ('queued', 'running', 'needs-you')
           OR (kind = 'work' AND background = 1 AND acknowledged = 0)`;

export function clearHistory(db: Database): Cleared {
  // One transaction: if it throws, nothing was deleted.
  const { jobs, rows } = db.transaction(() => {
    const jobs = db.prepare(`DELETE FROM jobs WHERE NOT (${KEEP})`).run().changes;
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
