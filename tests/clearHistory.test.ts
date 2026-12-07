import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteJobStore } from "../src/core/jobs/JobStore.ts";
import type { JobRecord } from "../src/core/jobs/JobStore.ts";
import { clearHistory } from "../src/core/memory/clearHistory.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { SqliteSettings } from "../src/core/settings.ts";

// M38c. "Clear history" (Settings → Your data): what it deletes from memory.db, what it keeps,
// and that the deleted text is really gone from the FILE — not just from what a query returns
// (CLAUDE.md: an operation reporting success is not proof it did anything; read it back).
//
// Against real SQLite in a real file, in WAL mode as the app runs it: a deleted row's text can
// survive in the database file's free pages or in the -wal file, and only bytes read from disk
// can say it did not.

const scratch: string[] = [];
// Windows will not delete a database file that is still open.
const open: { close(): void; open: boolean }[] = [];
function tempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), "va-clear-"));
  scratch.push(dir);
  return join(dir, "memory.db");
}
afterEach(() => {
  for (const db of open.splice(0)) if (db.open) db.close();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const job = (id: string, over: Partial<JobRecord>): JobRecord => ({
  id,
  instruction: `instruction ${id}`,
  kind: "work",
  state: "done",
  background: false,
  acknowledged: false,
  createdAt: 1000,
  updatedAt: 1000,
  step: 1,
  total: 1,
  tool: null,
  pauseReason: null,
  pauseSince: null,
  inFlightTool: null,
  inFlightStep: null,
  result: `answer ${id}`,
  seenAt: null,
  stepsRun: 1,
  input: "typed",
  ...over,
});

const row = (instruction: string, jobId?: string) => ({
  ts: new Date(0).toISOString(),
  instruction,
  tool: "summarize",
  arguments: null,
  result: `result of ${instruction}`,
  status: "ok" as const,
  ...(jobId === undefined ? {} : { jobId, detached: false }),
});

// The time the clear runs. Seen times below are counted back from it.
const NOW = 10_000_000_000;
const MINUTE = 60_000;

// Every kind of row the app holds, one of each.
function opened(path: string) {
  const db = createDatabase(path);
  open.push(db);
  return db;
}

function seeded(path: string) {
  const db = opened(path);
  const jobs = new SqliteJobStore(db);
  const memory = new SqliteMemory(db);
  const settings = new SqliteSettings(db);

  jobs.save(job("asked", { state: "done" })); // an ordinary past turn: GOES
  jobs.save(job("failed", { state: "failed" })); // GOES
  jobs.save(job("dismissed", { state: "done", background: true, acknowledged: true })); // left the pill: GOES
  jobs.save(job("status", { kind: "status", state: "done", background: true })); // not a turn the pill shows: GOES
  jobs.save(job("running", { state: "running", result: null })); // live: STAYS
  jobs.save(job("waiting", { state: "needs-you", result: null, background: true })); // live: STAYS
  jobs.save(job("in-pill", { state: "done", background: true, acknowledged: false })); // still in the pill: STAYS

  for (const id of ["asked", "failed", "dismissed", "status", "running", "waiting", "in-pill"]) {
    memory.logAction(row(`step of ${id}`, id));
  }
  memory.logAction(row("a row from before M23")); // no job: GOES
  memory.logMiss("a miss from before M23"); // no job: GOES

  memory.write("team channel", "#bugs");
  settings.set("chime-muted", "1");
  return { db, jobs, memory, settings };
}

describe("clearHistory", () => {
  it("deletes every ended turn the pill no longer holds, and every row with no job", () => {
    const { db, jobs, memory } = seeded(tempDb());

    const cleared = clearHistory(db, NOW);

    const ids = db.prepare<[], { id: string }>(`SELECT id FROM jobs ORDER BY id`).all().map((r) => r.id);
    expect(ids).toEqual(["in-pill", "running", "waiting"]);
    const instructions = db
      .prepare<[], { instruction: string }>(`SELECT instruction FROM action_log ORDER BY instruction`)
      .all()
      .map((r) => r.instruction);
    expect(instructions).toEqual(["step of in-pill", "step of running", "step of waiting"]);
    expect(cleared).toEqual({ jobs: 4, rows: 6, compacted: true });

    // What a follow-up and the thread read afterwards.
    expect(memory.getRecent(50).map((entry) => entry.jobId)).not.toContain("asked");
    expect(jobs.listHistory({ limit: 20 }).map((entry) => entry.id)).toEqual(["in-pill"]);
  });

  // Live finding F1 (Sejal, 2026-12-07): 24 background jobs from weeks before, never dismissed,
  // survived a clear and showed behind "Earlier". The pill had stopped showing them long ago:
  // never dismissed is not the same as still in the pill. What is kept must be decided by the
  // pill's OWN rule, so each case below is one branch of that rule, kept or gone.
  it("keeps a background job only while the PILL shows it: never-dismissed is not enough (F1)", () => {
    const db = opened(tempDb());
    const jobs = new SqliteJobStore(db);
    const memory = new SqliteMemory(db);
    const bg = { background: true, acknowledged: false };
    const cases: [string, Partial<JobRecord>, "kept" | "gone"][] = [
      // GONE: the pill no longer shows these.
      ["cancelled before any step", { ...bg, state: "cancelled", stepsRun: 0, seenAt: null }, "gone"],
      ["done, seen two hours ago", { ...bg, state: "done", seenAt: NOW - 120 * MINUTE }, "gone"],
      ["failed, seen two hours ago", { ...bg, state: "failed", seenAt: NOW - 120 * MINUTE }, "gone"],
      ["cancelled after a step, seen long ago", { ...bg, state: "cancelled", stepsRun: 1, seenAt: NOW - 120 * MINUTE }, "gone"],
      // KEPT: the pill still shows these.
      ["done, never seen", { ...bg, state: "done", seenAt: null }, "kept"],
      ["done, seen 20 s ago", { ...bg, state: "done", seenAt: NOW - 20_000 }, "kept"],
      ["failed, never seen", { ...bg, state: "failed", seenAt: null }, "kept"],
      ["failed, seen 30 min ago", { ...bg, state: "failed", seenAt: NOW - 30 * MINUTE }, "kept"],
      ["cancelled after a step, never seen", { ...bg, state: "cancelled", stepsRun: 1, seenAt: null }, "kept"],
      ["interrupted, however old", { ...bg, state: "interrupted", seenAt: NOW - 1000 * MINUTE }, "kept"],
    ];
    cases.forEach(([name, over], index) => {
      jobs.save(job(name, { createdAt: 1000 + index, ...over }));
      memory.logAction(row(`step of ${name}`, name));
    });

    const cleared = clearHistory(db, NOW);

    const left = new Set(db.prepare<[], { id: string }>(`SELECT id FROM jobs`).all().map((r) => r.id));
    const rows = new Set(db.prepare<[], { job_id: string }>(`SELECT job_id FROM action_log`).all().map((r) => r.job_id));
    for (const [name, , expected] of cases) {
      expect(left.has(name) ? "kept" : "gone", name).toBe(expected);
      expect(rows.has(name) ? "kept" : "gone", `${name}: its row`).toBe(expected);
    }
    expect(cleared.jobs).toBe(4);
  });

  it("keeps remembered facts and settings", () => {
    const { db, memory, settings } = seeded(tempDb());
    clearHistory(db, NOW);
    expect(memory.query("team channel")).toMatchObject([{ value: "#bugs" }]);
    expect(settings.get("chime-muted")).toBe("1");
  });

  it("with nothing to clear, deletes nothing and does not fail", () => {
    const db = opened(tempDb());
    expect(clearHistory(db, NOW)).toEqual({ jobs: 0, rows: 0, compacted: true });
  });

  it("READ BACK: a deleted instruction and answer are not in the database file or its WAL afterwards", () => {
    const path = tempDb();
    const { db, jobs, memory } = seeded(path);
    const MARKER = "zebra-umbrella-4417";
    jobs.save(job("secret", { instruction: `summarize ${MARKER}`, result: `the ${MARKER} summary` }));
    memory.logAction(row(`summarize ${MARKER}`, "secret"));
    // Flush the WAL so the marker is in the main file's pages too, as it is after the app has
    // run for a while (SQLite checkpoints on its own).
    db.pragma("wal_checkpoint(TRUNCATE)");
    const bytes = (): string =>
      [path, `${path}-wal`]
        .filter((file) => existsSync(file))
        .map((file) => readFileSync(file).toString("latin1"))
        .join("");
    // The check can see the marker when it is there. (Booleans, so a failure does not print the
    // file.)
    expect(bytes().includes(MARKER)).toBe(true);

    clearHistory(db, NOW);

    expect(bytes().includes(MARKER)).toBe(false);
    // And what was kept is still in the file.
    expect(bytes().includes("step of in-pill")).toBe(true);
  });

  it("ANOTHER PROGRAM READING THE FILE: the rows still go, and it says the file may still hold their text", () => {
    const path = tempDb();
    const { db } = seeded(path);
    // A second connection in the middle of a read (DB Browser, a backup tool) holds a snapshot:
    // the WAL cannot be truncated while it does.
    const reader = opened(path);
    reader.prepare("BEGIN").run();
    reader.prepare("SELECT count(*) FROM jobs").get();

    const cleared = clearHistory(db, NOW);

    expect(cleared.compacted).toBe(false);
    expect(cleared.jobs).toBe(4);
    expect(db.prepare<[], { n: number }>(`SELECT count(*) AS n FROM jobs`).get()?.n).toBe(3);
    reader.prepare("COMMIT").run();
  });

  it("A VACUUM THAT FAILS (the real SqliteError): the rows are still gone, nothing is thrown, and it says the file may hold their text", () => {
    const { db } = seeded(tempDb());
    // Everything is the real connection except VACUUM, which fails the way SQLite reports a
    // locked file — better-sqlite3's own error type, not a bare Error.
    const failingVacuum = new Proxy(db, {
      get(target, key) {
        if (key === "exec") {
          return (sql: string) => {
            if (sql.trim().toUpperCase() === "VACUUM") throw new Database.SqliteError("database is locked", "SQLITE_BUSY");
            return target.exec(sql);
          };
        }
        const value = Reflect.get(target, key) as unknown;
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });

    const cleared = clearHistory(failingVacuum, NOW);

    expect(cleared).toEqual({ jobs: 4, rows: 6, compacted: false });
    expect(db.prepare<[], { n: number }>(`SELECT count(*) AS n FROM jobs`).get()?.n).toBe(3);
  });
});
