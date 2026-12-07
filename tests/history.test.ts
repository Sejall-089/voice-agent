import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { HISTORY_PAGE_SIZE, historyPage, readHistoryBefore } from "../src/core/history.ts";
import { JobLog } from "../src/core/jobs/JobShell.ts";
import { InMemoryJobStore, SqliteJobStore } from "../src/core/jobs/JobStore.ts";
import type { JobRecord, JobStore } from "../src/core/jobs/JobStore.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { SCREEN_QUESTION_NOT_REWRITE } from "../src/core/screenQuestion.ts";
import type { ActionLogEntry, JobState } from "../src/core/types.ts";

// M38b. The island's history thread: what it reads (every past instruction since M23 is a jobs
// row) and the two marks that go with each item, decided by the app's own rules.

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), "va-history-"));
  scratch.push(dir);
  return join(dir, "memory.db");
}

const job = (id: string, createdAt: number, over: Partial<JobRecord> = {}): JobRecord => ({
  id,
  instruction: `instruction ${id}`,
  kind: "work",
  state: "done",
  background: false,
  acknowledged: false,
  createdAt,
  updatedAt: createdAt,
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
  input: "spoken",
  ...over,
});

const stores: [string, () => JobStore][] = [
  ["in memory", () => new InMemoryJobStore()],
  ["sqlite", () => new SqliteJobStore(createDatabase(":memory:"))],
];

describe.each(stores)("listHistory (%s)", (_name, make) => {
  // M38 F4 (live box 3.4): re-justified. This asserted that a status question is NOT listed; it
  // now asserts that it IS, between two work turns, so the old work-only rule fails it, and that a
  // LIVE status question still is not (the ended-only rule applies to both kinds).
  it("newest first, work and status questions, ended only — a live job is not a turn yet", () => {
    const store = make();
    store.save(job("a", 1000));
    store.save(job("b", 2000, { state: "failed", result: "Something went wrong: x" }));
    store.save(job("c", 3000, { kind: "status", instruction: "what's running?" }));
    store.save(job("d", 4000, { state: "running", result: null }));
    store.save(job("e", 5000, { state: "needs-you", result: null }));
    store.save(job("f", 6000, { state: "queued", result: null }));
    store.save(job("g", 7000, { state: "cancelled", result: null, input: "typed" }));
    store.save(job("h", 8000, { state: "interrupted", result: "interrupted text" }));
    store.save(job("i", 9000, { kind: "status", instruction: "what time is it?", state: "running", result: null }));
    expect(store.listHistory({ limit: 20 }).map((entry) => entry.id)).toEqual(["h", "g", "c", "b", "a"]);
  });

  it("carries what the thread shows, and nothing else", () => {
    const store = make();
    store.save(job("g", 7000, { state: "cancelled", result: null, input: "typed" }));
    expect(store.listHistory({ limit: 20 })).toEqual([
      { id: "g", instruction: "instruction g", result: null, state: "cancelled", input: "typed", createdAt: 7000 },
    ]);
  });

  it("pages: `before` is exclusive, `limit` caps the page", () => {
    const store = make();
    for (let i = 1; i <= 5; i += 1) store.save(job(`j${i}`, i * 1000));
    expect(store.listHistory({ limit: 2 }).map((entry) => entry.id)).toEqual(["j5", "j4"]);
    expect(store.listHistory({ before: 4000, limit: 2 }).map((entry) => entry.id)).toEqual(["j3", "j2"]);
    expect(store.listHistory({ before: 2000, limit: 2 }).map((entry) => entry.id)).toEqual(["j1"]);
    expect(store.listHistory({ before: 1000, limit: 2 })).toEqual([]);
  });
});

describe("the database", () => {
  it("has an index for paging jobs by time, on a new database and on an existing one reopened", () => {
    const path = tempDb();
    const first = createDatabase(path);
    first.close();
    const again = createDatabase(path);
    const indexes = again.prepare<[], { name: string }>("PRAGMA index_list(jobs)").all().map((row) => row.name);
    expect(indexes).toContain("idx_jobs_created_at");
    again.close();
  });
});

describe("the action log says which job wrote each row the user was in front of", () => {
  it("getRecent returns the job's id, and leaves it off a row no job wrote", () => {
    const memory = new SqliteMemory(createDatabase(":memory:"));
    memory.logAction({ ts: "2026-12-07T10:00:00.000Z", instruction: "old", tool: null, arguments: null, result: null, status: "no_tool" });
    memory.logAction({ ts: "2026-12-07T10:01:00.000Z", instruction: "new", tool: null, arguments: null, result: "hi", status: "answered", jobId: "job-1", detached: false });
    const rows = memory.getRecent(10);
    expect(rows[0]).not.toHaveProperty("jobId");
    expect(rows[1]?.jobId).toBe("job-1");
  });

  it("an ATTACHED job's miss is stamped with the job too (it is the turn a follow-up is sent with)", () => {
    for (const real of [new InMemoryActionLog(), new SqliteMemory(createDatabase(":memory:"))]) {
      const log = new JobLog(real, { id: "job-7", isAttached: () => true });
      log.logMiss("do the impossible");
      const row = real.getRecent(1)[0];
      expect(row?.status).toBe("no_tool");
      expect(row?.jobId).toBe("job-7");
    }
    // ...and the miss is still a miss in the in-memory backlog, as it always was.
    const backlog = new InMemoryActionLog();
    new JobLog(backlog, { id: "job-8", isAttached: () => true }).logMiss("fly");
    expect(backlog.misses).toEqual(["fly"]);
  });
});

// --- historyPage: the two marks ---

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const MIN = 60 * 1000;
const at = (minutesAgo: number): number => NOW - minutesAgo * MIN;
const iso = (ms: number): string => new Date(ms).toISOString();

// A turn: one job, and the row(s) it wrote to the action log.
function world(turns: { id: string; minutesAgo: number; state?: JobState; detached?: boolean; kind?: "work" | "status"; rows?: Partial<ActionLogEntry>[] }[]) {
  const jobs = new InMemoryJobStore();
  const log = new InMemoryActionLog();
  for (const turn of turns) {
    const createdAt = at(turn.minutesAgo);
    jobs.save(job(turn.id, createdAt, { state: turn.state ?? "done", kind: turn.kind ?? "work" }));
    for (const row of turn.rows ?? [{}]) {
      log.logAction({
        ts: iso(createdAt + 1000),
        instruction: `instruction ${turn.id}`,
        tool: null,
        arguments: null,
        result: `answer ${turn.id}`,
        status: "answered",
        jobId: turn.id,
        detached: turn.detached ?? false,
        ...row,
      });
    }
  }
  return { jobs, log };
}
const marked = (items: { id: string; followUp: boolean }[]): string[] =>
  items.filter((item) => item.followUp).map((item) => item.id);

describe("historyPage — which turns a follow-up would be sent with", () => {
  // M38 F4. A status question is in the thread now, and it is marked by the same rule as any
  // turn: its action-log row is a turn the planner sends, so the mark says so. Nothing about what
  // a follow-up reads changed; the thread only stopped hiding it.
  it("a status question is listed and marked like any turn: the planner sends its row too", () => {
    const { jobs, log } = world([
      { id: "t1", minutesAgo: 3 },
      { id: "time", minutesAgo: 1, kind: "status", rows: [{ tool: "tellTime", status: "ok", result: "It's 2:51 PM." }] },
    ]);
    const items = historyPage({ jobs, log, now: NOW });
    expect(items.map((item) => item.id)).toEqual(["time", "t1"]);
    expect(marked(items)).toEqual(["time", "t1"]);
  });

  it("the previous turn and up to two before it — and NOT a fourth, though it is just as recent", () => {
    const { jobs, log } = world([
      { id: "t1", minutesAgo: 4 },
      { id: "t2", minutesAgo: 3 },
      { id: "t3", minutesAgo: 2 },
      { id: "t4", minutesAgo: 1 },
    ]);
    const items = historyPage({ jobs, log, now: NOW });
    expect(items.map((item) => item.id)).toEqual(["t4", "t3", "t2", "t1"]);
    // The precondition a looser rule would pass on: all four are inside the 10-minute window.
    expect(items.every((item) => item.recent)).toBe(true);
    expect(marked(items)).toEqual(["t4", "t3", "t2"]);
  });

  it("a turn a DETACHED job ran is never one (the planner skips it), even the newest", () => {
    const { jobs, log } = world([
      { id: "t1", minutesAgo: 3 },
      { id: "bg", minutesAgo: 1, detached: true },
    ]);
    const items = historyPage({ jobs, log, now: NOW });
    expect(items.find((item) => item.id === "bg")?.recent).toBe(true);
    expect(marked(items)).toEqual(["t1"]);
  });

  it("nothing is marked once the last turn is older than 10 minutes — a follow-up to nothing is not one", () => {
    const { jobs, log } = world([
      { id: "t1", minutesAgo: 13 },
      { id: "t2", minutesAgo: 11 },
    ]);
    const items = historyPage({ jobs, log, now: NOW });
    expect(marked(items)).toEqual([]);
    expect(items.map((item) => item.recent)).toEqual([false, false]);
  });

  it("a turn the planner withholds from the model (a refused screen question) is not marked, and neither is anything before it", () => {
    const { jobs, log } = world([
      { id: "t1", minutesAgo: 3 },
      { id: "t2", minutesAgo: 1, rows: [{ status: "refused", result: SCREEN_QUESTION_NOT_REWRITE }] },
    ]);
    const items = historyPage({ jobs, log, now: NOW });
    expect(items.every((item) => item.recent)).toBe(true);
    expect(marked(items)).toEqual([]);
  });

  it("a chain's steps are one turn: its job is marked once, and the turns before it still count", () => {
    const { jobs, log } = world([
      { id: "t1", minutesAgo: 5 },
      { id: "t2", minutesAgo: 4 },
      { id: "chain", minutesAgo: 1, rows: [{ tool: "readEmail" }, { tool: "summarize" }, { tool: "sendMessage" }] },
    ]);
    expect(marked(historyPage({ jobs, log, now: NOW }))).toEqual(["chain", "t2", "t1"]);
  });

  it("asks for the page after `before`, a page at a time", () => {
    const { jobs, log } = world(Array.from({ length: 25 }, (_, i) => ({ id: `t${i}`, minutesAgo: 100 - i })));
    const first = historyPage({ jobs, log, now: NOW });
    expect(first).toHaveLength(HISTORY_PAGE_SIZE);
    const second = historyPage({ jobs, log, now: NOW }, first.at(-1)!.createdAt);
    expect(second.map((item) => item.id)).toEqual(["t4", "t3", "t2", "t1", "t0"]);
  });
});

describe("readHistoryBefore — what the page asked for, checked", () => {
  it("the first page, or a finite time", () => {
    expect(readHistoryBefore(undefined)).toEqual({ ok: true, before: undefined });
    expect(readHistoryBefore(null)).toEqual({ ok: true, before: undefined });
    expect(readHistoryBefore(1234)).toEqual({ ok: true, before: 1234 });
  });

  it("refuses anything else", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "1234", {}, [1]]) {
      expect(readHistoryBefore(bad).ok, String(bad)).toBe(false);
    }
  });
});
