import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { HISTORY_PAGE_SIZE, historyPage } from "../src/core/history.ts";
import { HISTORY_QUERY_MAX, likePattern, readHistoryQuery } from "../src/core/historySearch.ts";
import { InMemoryJobStore, SqliteJobStore } from "../src/core/jobs/JobStore.ts";
import type { JobRecord, JobStore } from "../src/core/jobs/JobStore.ts";
import { clearHistory, deleteHistoryEntry, historyDeleteCheck } from "../src/core/memory/clearHistory.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";

// M39g. The History page's search (core/historySearch.ts, JobStore.searchHistory) and deleting
// one entry (core/memory/clearHistory.ts deleteHistoryEntry).
//
// The search runs against BOTH stores with the same cases. The in-memory store is the fake the
// rest of the suite uses, and its matching is written from what SQLite's LIKE does, not from the
// code under test: the cases that tell a lenient fake from the real thing are "É" against "é"
// (LIKE folds ASCII only) and a literal % or _ (wildcards unless escaped).

const scratch: string[] = [];
const open: { close(): void; open: boolean }[] = [];
afterEach(() => {
  for (const db of open.splice(0)) if (db.open) db.close();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), "va-search-"));
  scratch.push(dir);
  return join(dir, "memory.db");
}
function opened(path: string) {
  const db = createDatabase(path);
  open.push(db);
  return db;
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
  input: "typed",
  ...over,
});

const NOW = 10_000_000_000;
const MINUTE = 60_000;

describe("readHistoryQuery — what the box holds, read once", () => {
  it("nothing, blank, or not a string: every entry", () => {
    for (const value of [undefined, null, 3, {}, "", "   "]) expect(readHistoryQuery(value)).toEqual({ kind: "all" });
  });

  it("a tag's word, the whole box, in any case and with a curly apostrophe: that state", () => {
    expect(readHistoryQuery("cancelled")).toEqual({ kind: "state", state: "cancelled" });
    expect(readHistoryQuery("Canceled")).toEqual({ kind: "state", state: "cancelled" });
    expect(readHistoryQuery("  DIDN\u2019T   work ")).toEqual({ kind: "state", state: "failed" });
    expect(readHistoryQuery("failed")).toEqual({ kind: "state", state: "failed" });
    expect(readHistoryQuery("timed out")).toEqual({ kind: "state", state: "expired" });
    expect(readHistoryQuery("interrupted")).toEqual({ kind: "state", state: "interrupted" });
  });

  it("a status word INSIDE other text, or 'done' (no tag), is a text search", () => {
    expect(readHistoryQuery("cancelled meeting")).toEqual({ kind: "text", text: "cancelled meeting" });
    expect(readHistoryQuery("done")).toEqual({ kind: "text", text: "done" });
  });

  it("text is trimmed and cut at the cap, never refused", () => {
    expect(readHistoryQuery("  slack  ")).toEqual({ kind: "text", text: "slack" });
    const long = readHistoryQuery("x".repeat(HISTORY_QUERY_MAX + 50));
    expect(long).toEqual({ kind: "text", text: "x".repeat(HISTORY_QUERY_MAX) });
  });

  it("likePattern takes %, _ and \\ literally", () => {
    expect(likePattern("50%_a\\b")).toBe("%50\\%\\_a\\\\b%");
  });
});

const stores: [string, () => JobStore][] = [
  ["in memory (the fake)", () => new InMemoryJobStore()],
  ["sqlite", () => new SqliteJobStore(createDatabase(":memory:"))],
];

describe.each(stores)("searchHistory (%s)", (_name, make) => {
  function seeded(): JobStore {
    const store = make();
    store.save(job("slack", 1000, { instruction: "send the notes to Slack", result: "Sent to #standup." }));
    store.save(job("answer-only", 2000, { instruction: "what's on my screen?", result: "A SLACK window." }));
    store.save(job("cafe-upper", 3000, { instruction: "find CAFÉ", result: null, state: "cancelled" }));
    store.save(job("percent", 4000, { instruction: "is it 50% done", result: "Half." }));
    store.save(job("five-hundred", 5000, { instruction: "is it 500 done", result: "No." }));
    store.save(job("underscore", 6000, { instruction: "rename a_b", result: "Renamed.", state: "failed" }));
    store.save(job("axb", 7000, { instruction: "rename axb", result: "Renamed.", state: "expired" }));
    store.save(job("slash", 8000, { instruction: "open C:\\temp", result: "Opened.", state: "interrupted" }));
    store.save(job("live", 9000, { instruction: "send to slack again", state: "running", result: null }));
    store.save(job("waiting", 9100, { instruction: "send to slack, waiting", state: "needs-you", result: null }));
    store.save(job("chat", 9200, { kind: "chat" as JobRecord["kind"], instruction: "slack chat kind" }));
    store.save(job("status", 9300, { kind: "status", instruction: "what time is it", result: "It's 2:51 PM." }));
    return store;
  }
  const ids = (store: JobStore, query: Parameters<JobStore["searchHistory"]>[0]["query"], before?: number): string[] =>
    store.searchHistory({ query, before, limit: 50 }).map((entry) => entry.id);

  it("text found in the instruction OR the answer, ASCII case ignored; live jobs and other kinds never", () => {
    expect(ids(seeded(), { kind: "text", text: "slack" })).toEqual(["answer-only", "slack"]);
  });

  it("LIKE folds ASCII only: 'café' does not find 'CAFÉ', 'cafÉ' does", () => {
    const store = seeded();
    expect(ids(store, { kind: "text", text: "café" })).toEqual([]);
    expect(ids(store, { kind: "text", text: "cafÉ" })).toEqual(["cafe-upper"]);
  });

  it("% and _ are literal: '50%' does not find '500', 'a_b' does not find 'axb'", () => {
    const store = seeded();
    expect(ids(store, { kind: "text", text: "50%" })).toEqual(["percent"]);
    expect(ids(store, { kind: "text", text: "a_b" })).toEqual(["underscore"]);
    expect(ids(store, { kind: "text", text: "C:\\temp" })).toEqual(["slash"]);
  });

  it("a state lists that tag only", () => {
    const store = seeded();
    expect(ids(store, { kind: "state", state: "cancelled" })).toEqual(["cafe-upper"]);
    expect(ids(store, { kind: "state", state: "failed" })).toEqual(["underscore"]);
    expect(ids(store, { kind: "state", state: "expired" })).toEqual(["axb"]);
    expect(ids(store, { kind: "state", state: "interrupted" })).toEqual(["slash"]);
  });

  it("an answer that is null is searched as empty, not as the word 'null'", () => {
    expect(ids(seeded(), { kind: "text", text: "null" })).toEqual([]);
  });

  it("pages by `before` within a search, newest first", () => {
    const store = seeded();
    expect(ids(store, { kind: "text", text: "renamed" })).toEqual(["axb", "underscore"]);
    expect(ids(store, { kind: "text", text: "renamed" }, 7000)).toEqual(["underscore"]);
  });

  it("listHistory is the empty search", () => {
    const store = seeded();
    expect(store.listHistory({ limit: 50 }).map((entry) => entry.id)).toEqual(ids(store, { kind: "all" }));
  });
});

describe("historyPage — entries whose delete is waiting out its Undo", () => {
  it("are left out, and the page stays full", () => {
    const jobs = new InMemoryJobStore();
    for (let i = 0; i < HISTORY_PAGE_SIZE + 3; i++) jobs.save(job(`j${String(i).padStart(2, "0")}`, 1000 + i));
    const log = new InMemoryActionLog();
    const hidden = new Set([`j${HISTORY_PAGE_SIZE + 2}`, `j${HISTORY_PAGE_SIZE + 1}`]);
    const page = historyPage({ jobs, log, now: NOW }, undefined, { hidden });
    expect(page).toHaveLength(HISTORY_PAGE_SIZE);
    expect(page.map((item) => item.id).some((id) => hidden.has(id))).toBe(false);
    expect(page[0]?.id).toBe(`j${HISTORY_PAGE_SIZE}`);
  });

  it("carries the search to the store", () => {
    const jobs = new InMemoryJobStore();
    jobs.save(job("a", 1000, { instruction: "email Sam" }));
    jobs.save(job("b", 2000, { instruction: "post to slack" }));
    const page = historyPage({ jobs, log: new InMemoryActionLog(), now: NOW }, undefined, { query: { kind: "text", text: "sam" } });
    expect(page.map((item) => item.id)).toEqual(["a"]);
  });
});

describe("deleteHistoryEntry — one entry, by Clear history's own rule", () => {
  const row = (instruction: string, jobId: string) => ({
    ts: new Date(0).toISOString(),
    instruction,
    tool: "summarize",
    arguments: null,
    result: `result of ${instruction}`,
    status: "ok" as const,
    jobId,
    detached: false,
  });

  it("deletes the job and its action-log rows, and nothing else", () => {
    const db = opened(tempDb());
    const jobs = new SqliteJobStore(db);
    const memory = new SqliteMemory(db);
    jobs.save(job("gone", 1000));
    jobs.save(job("other", 2000));
    memory.logAction(row("step of gone", "gone"));
    memory.logAction(row("step of other", "other"));
    memory.write("team channel", "#bugs");

    expect(historyDeleteCheck(db, "gone", NOW)).toBe("ok");
    expect(deleteHistoryEntry(db, "gone", NOW)).toEqual({ deleted: true, rows: 1, compacted: true });

    expect(db.prepare<[], { id: string }>(`SELECT id FROM jobs`).all().map((r) => r.id)).toEqual(["other"]);
    expect(memory.getRecent(10).map((entry) => entry.jobId)).toEqual(["other"]);
    expect(memory.query("team channel")).toMatchObject([{ value: "#bugs" }]);
  });

  // The same branches Clear history's F1 test walks: what it keeps, this refuses. A case where
  // the two rules could disagree (a background job that is never dismissed but long gone from the
  // notch) is the one that matters.
  it("refuses exactly what Clear history keeps, and deletes exactly what it deletes", () => {
    const bg = { background: true, acknowledged: false };
    const cases: [string, Partial<JobRecord>][] = [
      ["ordinary", {}],
      ["running", { state: "running", result: null }],
      ["waiting", { ...bg, state: "needs-you", result: null }],
      ["done, never seen, in the notch", { ...bg, state: "done", seenAt: null }],
      ["done, seen two hours ago", { ...bg, state: "done", seenAt: NOW - 120 * MINUTE }],
      ["cancelled before any step", { ...bg, state: "cancelled", stepsRun: 0 }],
      ["failed, seen 30 min ago", { ...bg, state: "failed", seenAt: NOW - 30 * MINUTE }],
      ["interrupted, however old", { ...bg, state: "interrupted", seenAt: NOW - 1000 * MINUTE }],
    ];
    const one = opened(tempDb());
    const all = opened(tempDb());
    cases.forEach(([name, over], i) => {
      new SqliteJobStore(one).save(job(name, 1000 + i, over));
      new SqliteJobStore(all).save(job(name, 1000 + i, over));
    });
    clearHistory(all, NOW);
    const keptByClear = new Set(all.prepare<[], { id: string }>(`SELECT id FROM jobs`).all().map((r) => r.id));
    for (const [name] of cases) {
      const outcome = deleteHistoryEntry(one, name, NOW);
      expect(outcome.deleted, name).toBe(!keptByClear.has(name));
      if (!outcome.deleted) expect(outcome.reason, name).toBe("kept");
    }
    // The precondition: the cases include both outcomes, so the comparison could fail.
    expect(keptByClear.size).toBeGreaterThan(0);
    expect(keptByClear.size).toBeLessThan(cases.length);
    // And agreement alone cannot fail if the shared rule itself breaks (M39h's mutation pass: the
    // notch's `isShown` dropped from keptFromDeletion, and both sides agreed). So: a job the notch
    // still shows is kept by delete-one, whatever Clear history does.
    expect(keptByClear.has("done, never seen, in the notch")).toBe(true);
    expect(one.prepare<[string], { id: string }>(`SELECT id FROM jobs WHERE id = ?`).get("done, never seen, in the notch")).toBeDefined();
  });

  it("an id that is not a listed entry (unknown, or another kind of job) is 'missing', and nothing is deleted", () => {
    const db = opened(tempDb());
    const jobs = new SqliteJobStore(db);
    jobs.save(job("chat", 1000, { kind: "chat" as JobRecord["kind"] }));
    expect(deleteHistoryEntry(db, "nope", NOW)).toEqual({ deleted: false, reason: "missing" });
    expect(deleteHistoryEntry(db, "chat", NOW)).toEqual({ deleted: false, reason: "missing" });
    expect(db.prepare<[], { n: number }>(`SELECT count(*) AS n FROM jobs`).get()?.n).toBe(1);
  });

  it("READ BACK: the deleted instruction and answer are not in the database file or its WAL afterwards", () => {
    const path = tempDb();
    const db = opened(path);
    const jobs = new SqliteJobStore(db);
    const memory = new SqliteMemory(db);
    const MARKER = "walrus-lantern-9021";
    jobs.save(job("secret", 1000, { instruction: `summarize ${MARKER}`, result: `the ${MARKER} summary` }));
    memory.logAction(row(`summarize ${MARKER}`, "secret"));
    jobs.save(job("kept", 2000, { instruction: "kept instruction" }));
    db.pragma("wal_checkpoint(TRUNCATE)");
    const bytes = (): string =>
      [path, `${path}-wal`]
        .filter((file) => existsSync(file))
        .map((file) => readFileSync(file).toString("latin1"))
        .join("");
    expect(bytes().includes(MARKER)).toBe(true);

    deleteHistoryEntry(db, "secret", NOW);

    expect(bytes().includes(MARKER)).toBe(false);
    expect(bytes().includes("kept instruction")).toBe(true);
  });
});
