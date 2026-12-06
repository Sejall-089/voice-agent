import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { InMemoryJobStore } from "../src/core/jobs/JobStore.ts";
import type { JobRecord } from "../src/core/jobs/JobStore.ts";
import { onHistoryPage } from "../src/main/historyHandler.ts";

// M38b. The bar's request for a page of its history thread.

const job = (id: string, createdAt: number): JobRecord => ({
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
});

function deps() {
  const jobs = new InMemoryJobStore();
  jobs.save(job("a", 1000));
  jobs.save(job("b", 2000));
  let reads = 0;
  return {
    reads: () => reads,
    deps: {
      jobs: { listHistory: (options: { before?: number; limit: number }) => (reads += 1, jobs.listHistory(options)) },
      log: new InMemoryActionLog(),
      now: () => 10_000,
    },
  };
}

describe("onHistoryPage", () => {
  it("the bar's own page gets the first page, newest first", () => {
    const { deps: d } = deps();
    expect(onHistoryPage(true, undefined, d).map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("and the page before a time", () => {
    const { deps: d } = deps();
    expect(onHistoryPage(true, 2000, d).map((item) => item.id)).toEqual(["a"]);
  });

  it("ANY OTHER page gets nothing, and nothing is read", () => {
    const fake = deps();
    expect(onHistoryPage(false, undefined, fake.deps)).toEqual([]);
    expect(fake.reads()).toBe(0);
  });

  it("a `before` that is not a finite time gets nothing, and nothing is read", () => {
    const fake = deps();
    for (const bad of ["2000", Number.NaN, { before: 2000 }]) {
      expect(onHistoryPage(true, bad, fake.deps), String(bad)).toEqual([]);
    }
    expect(fake.reads()).toBe(0);
  });
});
