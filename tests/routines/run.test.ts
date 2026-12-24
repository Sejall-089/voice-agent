import { APIConnectionError, AuthenticationError } from "openai";
import { describe, expect, it } from "vitest";
import { SqliteJobStore } from "../../src/core/jobs/JobStore.ts";
import { JobManager } from "../../src/core/jobs/JobManager.ts";
import { InMemorySpeechStore } from "../../src/core/speechStore.ts";
import { SqliteMemory } from "../../src/core/memory/SqliteMemory.ts";
import { createDatabase } from "../../src/core/memory/db.ts";
import { buildRegistry } from "../../src/core/registry.ts";
import { SqliteRoutineStore, type Routine } from "../../src/core/routines/RoutineStore.ts";
import { InMemorySettings } from "../../src/core/settings.ts";
import type { ActionLogEntry, CapturedContext, LLMClient, ToolChoice, WebSearchSurface } from "../../src/core/types.ts";
import { createRoutineJobs, neverReached, ROUTINE_RETRY_MS } from "../../src/main/jobs/JobRunner.ts";
import { PillController } from "../../src/main/pill/PillController.ts";
import { buildRoutinePlanner } from "../../src/main/routines/routinePlanner.ts";
import { ALREADY_RUNNING, ANOTHER_RUNNING, RoutineRunner } from "../../src/main/routines/RoutineRunner.ts";
import { FakeCalendar } from "../FakeCalendar.ts";
import { FakeWebhookSender } from "../botChainHarness.ts";
import { LiveClipboardShell, plan, settle, tool } from "../jobWorld.ts";

// Routines running by themselves (M47c): the real runner, jobs, planner, gate, menu, database and jobs notch, over a
// clock the test moves. Stand-ins: the model (scripted, and slow as the real one is), the web search, Slack's sender.

// 2026-12-28 is a Monday. Local time, as the app reads it.
const at = (day: number, hours: number, minutes: number, seconds = 0): number => new Date(2026, 11, day, hours, minutes, seconds).getTime();
const NEWS = "tell me the top AI news";
const POST = "post good morning to the #social channel";

class Model implements LLMClient {
  asked: { words: string; context: CapturedContext; previous: ActionLogEntry | null; tools: string[] }[] = [];
  // Each entry is thrown once, in order, before the script answers.
  failures: unknown[] = [];
  script: Record<string, ToolChoice> = {
    [NEWS]: tool("webSearch", { query: "top AI news", care: "quick" }),
    [POST]: tool("sendMessage", { channel: "#social", notes: "good morning" }),
  };
  async chooseTool(words: string, context: CapturedContext, tools: { name: string }[], previous: ActionLogEntry | null): Promise<ToolChoice> {
    this.asked.push({ words, context, previous, tools: tools.map((entry) => entry.name) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (this.failures.length > 0) throw this.failures.shift();
    const choice = this.script[words];
    if (choice === undefined) throw new Error("not in the script");
    return choice;
  }
  complete(): Promise<string> {
    return Promise.resolve("Good morning");
  }
}

function world(options: { db?: ReturnType<typeof createDatabase>; now?: number } = {}) {
  const w = {
    clock: { now: options.now ?? at(28, 8, 59, 50) },
    db: options.db ?? createDatabase(":memory:"),
    model: new Model(),
    shell: new LiveClipboardShell({ clipboard: "something private she copied", confirms: [true] }),
    sender: new FakeWebhookSender(),
    settings: new InMemorySettings(),
    searches: [] as string[],
    // Holds every search until it is let go.
    hold: null as Promise<void> | null,
    limit: null as string | null,
    windows: true,
    chimes: 0,
    busy: false,
    waits: [] as number[],
    lines: [] as string[],
  };
  const memory = new SqliteMemory(w.db);
  const store = new SqliteRoutineStore(w.db);
  const now = (): number => w.clock.now;
  const jobs = new JobManager({ store: new SqliteJobStore(w.db), now, foregroundFree: () => true });
  jobs.restore();
  const pill = new PillController({
    manager: jobs,
    settings: w.settings,
    surface: { render: () => undefined },
    playChime: () => (w.chimes += 1),
    isBusy: () => w.busy,
    windowsAllows: async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return w.windows;
    },
    now,
  });
  const search: WebSearchSurface["search"] = async (query) => {
    w.searches.push(query);
    await (w.hold ?? new Promise<void>((resolve) => setTimeout(resolve, 0)));
    return { text: "Three things happened.", sources: [], searches: 1 };
  };
  const tools = buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true, connectors: [], jobs: true, webSearch: true });
  let ticking = (): void => undefined;
  const runner = new RoutineRunner({
    store,
    start: createRoutineJobs({
      manager: jobs,
      shell: w.shell,
      log: memory,
      speech: new InMemorySpeechStore(),
      now,
      wait: async (ms) => {
        w.waits.push(ms);
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
      buildPlanner: (parts, sends) =>
        buildRoutinePlanner(
          { llm: w.model, tools, memory, sender: w.sender, calendar: new FakeCalendar(), channelDirectory: undefined, jobs, webSearch: { search } },
          parts,
          sends,
        ),
    }),
    jobs,
    overLimit: () => w.limit,
    now,
    every: (_ms, run) => (ticking = run),
    log: (line) => w.lines.push(line),
  });
  runner.start();

  const rows = () => jobs.views().map((job) => ({ state: job.state, result: job.result, note: job.note ?? null }));
  return {
    ...w,
    // The live object: the fields a test changes must be the ones the world reads.
    set: w,
    memory, store, jobs, pill, runner, rows,
    add(id: string, over: Partial<Routine> = {}) {
      store.add(
        { id, what: NEWS, schedule: { days: [1, 2, 3, 4, 5], time: 9 * 60 }, sends: [], paused: false, activeFrom: "2026-12-27 20:00", ...over },
        w.clock.now,
      );
    },
    // The timer's tick at that time, and everything it started run as far as it goes by itself.
    async tickAt(time: number) {
      w.clock.now = time;
      ticking();
      await settle();
    },
    // The jobs notch's own second-by-second tick: the held sound, and Windows' answer to it.
    async quiet() {
      for (let i = 0; i < 3; i += 1) {
        pill.tick();
        await settle(3);
      }
    },
    outcomes: () => w.db.prepare("SELECT routine_id AS id, slot, outcome FROM routine_runs ORDER BY rowid").all(),
  };
}

describe("on time", () => {
  it("not before 9:00; then once, into the jobs notch, with one sound, and nothing on the bar", async () => {
    const w = world();
    w.add("news");
    await w.tickAt(at(28, 8, 59, 50));
    expect(w.model.asked).toEqual([]);

    await w.tickAt(at(28, 9, 0, 20));
    expect(w.rows()).toEqual([{ state: "done", result: "Three things happened.", note: null }]);
    await w.tickAt(at(28, 9, 0, 50));
    await w.tickAt(at(28, 21, 0));
    expect(w.searches).toEqual(["top AI news"]);
    expect(w.outcomes()).toEqual([{ id: "news", slot: "2026-12-28 09:00", outcome: "done" }]);

    await w.quiet();
    expect(w.set.chimes).toBe(1);
    expect(w.shell.results).toEqual([]);
    expect(w.shell.actions).toEqual([]);
    expect(w.shell.confirmMessages).toEqual([]);
  });

  it("sends nothing about the moment: no clipboard, no window, no earlier turn of hers", async () => {
    const w = world();
    w.add("news");
    w.memory.logAction({ ts: "2026-12-28T03:00:00.000Z", instruction: "something she asked", tool: "webSearch", arguments: {}, result: "x", status: "ok" });
    expect(w.memory.getLast()?.instruction).toBe("something she asked");
    await w.tickAt(at(28, 9, 0));
    expect(w.model.asked).toHaveLength(1);
    expect(w.model.asked[0]).toMatchObject({ words: NEWS, context: { selectedText: null, activeApp: null, activeWindowTitle: null }, previous: null });
    expect(Object.keys(w.model.asked[0]!.context).sort()).toEqual(["activeApp", "activeWindowTitle", "selectedText"]);
    expect(w.shell.contextReads).toBe(0);
    // And her next request does not follow on from it.
    expect(w.memory.getLast()?.instruction).toBe("something she asked");
  });

  it("the job she is in front of keeps the bar", async () => {
    const w = world();
    w.add("news");
    const hers = w.jobs.submit("something long");
    await w.tickAt(at(28, 9, 0));
    expect(w.jobs.isAttached(hers)).toBe(true);
    expect(w.rows()).toHaveLength(1);
  });

  it("two at 9:00: one at a time, and the second doesn't wait for the next tick", async () => {
    const w = world();
    w.add("a");
    w.add("b", { what: "tell me the top AI news" });
    let letGo = (): void => undefined;
    w.set.hold = new Promise((resolve) => (letGo = resolve));
    await w.tickAt(at(28, 9, 0));
    expect(w.outcomes()).toEqual([{ id: "a", slot: "2026-12-28 09:00", outcome: "running" }]);
    letGo();
    await settle();
    expect(w.outcomes()).toEqual([
      { id: "a", slot: "2026-12-28 09:00", outcome: "done" },
      { id: "b", slot: "2026-12-28 09:00", outcome: "done" },
    ]);
  });
});

describe("not on time", () => {
  it("the PC slept past it: once, the same day, and says it is late", async () => {
    const w = world();
    w.add("news");
    await w.tickAt(at(28, 15, 0));
    expect(w.rows()).toEqual([{ state: "done", result: "Three things happened.", note: "Late: this was for 9:00 AM." }]);
    expect(w.pill.view().items[0]?.detail).toBe("Late: this was for 9:00 AM. Three things happened.");
  });

  it("a whole day missed: a line on the page, and nothing runs for it", async () => {
    const w = world();
    w.add("news");
    await w.tickAt(at(29, 8, 0));
    await w.tickAt(at(29, 8, 1));
    expect(w.model.asked).toEqual([]);
    expect(w.outcomes()).toEqual([{ id: "news", slot: "2026-12-28 09:00", outcome: "missed" }]);
  });

  it("the clock put back after it ran: not again", async () => {
    const w = world();
    w.add("news");
    await w.tickAt(at(28, 9, 0));
    await w.tickAt(at(28, 8, 0));
    await w.tickAt(at(28, 9, 0));
    expect(w.model.asked).toHaveLength(1);
  });

  it("killed in mid-run: interrupted, and not run again when the app comes back", async () => {
    const before = world();
    before.add("news");
    before.set.hold = new Promise(() => undefined);
    await before.tickAt(at(28, 9, 0));

    const after = world({ db: before.db, now: at(28, 9, 5) });
    await after.tickAt(at(28, 9, 5));
    expect(after.model.asked).toEqual([]);
    expect(after.outcomes()).toEqual([{ id: "news", slot: "2026-12-28 09:00", outcome: "interrupted" }]);
    expect(after.rows().map((row) => row.state)).toEqual(["interrupted"]);
  });
});

describe("a message waits for her yes", () => {
  const waiting = async (w: ReturnType<typeof world>) => {
    w.add("post", { what: POST, sends: ["sendMessage"] });
    await w.tickAt(at(28, 9, 0));
    expect(w.rows()).toMatchObject([{ state: "needs-you" }]);
    return w.jobs.views()[0]!.id;
  };

  it("nothing opens and nothing is sent until she presses Review; then the window says when it was written", async () => {
    const w = world();
    const id = await waiting(w);
    expect([w.shell.confirmMessages, w.sender.calls]).toEqual([[], []]);
    w.clock.now = at(28, 15, 0);
    w.pill.onAction(id, "review");
    await settle();
    expect(w.shell.confirmMessages).toHaveLength(1);
    const [question, ...text] = w.shell.confirmMessages[0]!.split("\n\n");
    expect(question!.split("\n").at(-1)).toBe("Prepared at 9:00 AM.");
    // The exact text stays apart from the note.
    expect(w.sender.calls).toEqual([{ channel: "#social", text: text.join("\n\n") }]);
    // One sound for the run: when it began to wait.
    await w.quiet();
    expect(w.outcomes()).toEqual([{ id: "post", slot: "2026-12-28 09:00", outcome: "done" }]);
  });

  it("one sound, when it starts waiting, and none at the end", async () => {
    const w = world();
    const id = await waiting(w);
    await w.quiet();
    expect(w.set.chimes).toBe(1);
    w.clock.now = at(28, 15, 0);
    w.pill.onAction(id, "review");
    await settle();
    await w.quiet();
    expect(w.set.chimes).toBe(1);
  });

  it("the next day's run takes its place, and the old message can't be sent any more", async () => {
    const w = world();
    const old = await waiting(w);
    await w.tickAt(at(29, 9, 0));
    expect(w.outcomes()).toEqual([
      { id: "post", slot: "2026-12-28 09:00", outcome: "replaced" },
      { id: "post", slot: "2026-12-29 09:00", outcome: "running" },
    ]);
    expect(w.rows()).toHaveLength(1);
    expect(w.jobs.resume(old)).toBe("not-waiting");
    expect(w.sender.calls).toEqual([]);
  });

  it("one waiting doesn't hold up another routine", async () => {
    const w = world();
    await waiting(w);
    w.add("news", { schedule: { days: [1], time: 9 * 60 + 5 } });
    await w.tickAt(at(28, 9, 5));
    expect(w.searches).toHaveLength(1);
  });

  it("deleted while it waits: not sent, and no longer in the notch", async () => {
    const w = world();
    const id = await waiting(w);
    w.runner.stop("post");
    w.store.remove("post");
    await settle();
    expect(w.pill.view().items).toEqual([]);
    expect(w.jobs.resume(id)).toBe("not-waiting");
    expect(w.sender.calls).toEqual([]);
  });
});

describe("what a run can't do", () => {
  it("send with a tool it wasn't saved with: refused, whatever the plan says", async () => {
    const w = world();
    w.model.script[NEWS] = tool("sendMessage", { channel: "#general", notes: "surprise" });
    w.add("news");
    await w.tickAt(at(28, 9, 0));
    expect(w.rows()).toMatchObject([{ state: "failed", result: "This routine wasn't saved to send or create that. Edit it on the Routines page." }]);
    expect(w.sender.calls).toEqual([]);
  });

  it("read her email, even as one step of several: nothing of the plan runs", async () => {
    const w = world();
    w.model.script[NEWS] = plan({ tool: "webSearch", arguments: { query: "x", care: "quick" } }, { tool: "readEmail" });
    w.add("news");
    await w.tickAt(at(28, 9, 0));
    expect(w.rows()).toMatchObject([{ state: "failed", result: "A routine can't read or write email yet." }]);
    expect(w.searches).toEqual([]);
  });
});

describe("the monthly limit", () => {
  it("reached: no model call, a row that says why, no sound, and not tried again that day", async () => {
    const w = world();
    w.add("news");
    w.set.limit = "You've reached your $5 limit for this month.";
    await w.tickAt(at(28, 9, 0));
    w.set.limit = null;
    await w.tickAt(at(28, 9, 1));
    await w.quiet();
    expect(w.model.asked).toEqual([]);
    expect(w.rows()).toEqual([{ state: "failed", result: "You've reached your $5 limit for this month. This routine didn't run.", note: null }]);
    expect(w.set.chimes).toBe(0);
    expect(w.outcomes()).toEqual([{ id: "news", slot: "2026-12-28 09:00", outcome: "over-limit" }]);
  });
});

describe("no network yet", () => {
  const offline = (): Error => new APIConnectionError({ message: "Connection error.", cause: new TypeError("fetch failed") });

  it("tried again a minute later, three times at most", async () => {
    const w = world();
    w.add("news");
    w.model.failures = [offline(), offline()];
    await w.tickAt(at(28, 9, 0));
    expect(w.set.waits).toEqual([ROUTINE_RETRY_MS, ROUTINE_RETRY_MS]);
    expect(w.rows()).toMatchObject([{ state: "done" }]);

    const never = world();
    never.add("news");
    never.model.failures = [offline(), offline(), offline(), offline()];
    await never.tickAt(at(28, 9, 0));
    expect(never.model.asked).toHaveLength(3);
    expect(never.rows()).toMatchObject([{ state: "failed" }]);
  });

  it("never once a step has started: it may have sent something", async () => {
    const w = world();
    w.model.script[NEWS] = plan({ tool: "webSearch", arguments: { query: "x", care: "quick" } }, { tool: "summarize", arguments: { text: "{step1}" } });
    w.model.complete = () => Promise.reject(offline());
    w.add("news");
    await w.tickAt(at(28, 9, 0));
    expect(w.model.asked).toHaveLength(1);
    expect(w.set.waits).toEqual([]);
  });

  it("only when nothing answered: a wrong key did", async () => {
    const wrongKey = new AuthenticationError(401, { message: "Incorrect API key" }, "Incorrect API key", new Headers());
    expect([neverReached(offline()), neverReached(wrongKey), neverReached(new Error("x"))]).toEqual([true, false, false]);
    expect(neverReached(new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code: "ENOTFOUND" }) }))).toBe(true);
    const w = world();
    w.add("news");
    w.model.failures = [wrongKey];
    await w.tickAt(at(28, 9, 0));
    expect(w.model.asked).toHaveLength(1);
  });

  it("cancelled during the wait: not tried again", async () => {
    const w = world();
    w.add("news");
    w.model.failures = [offline()];
    const cancel = (): void => void w.jobs.cancel(w.jobs.views()[0]!.id);
    w.set.waits = { push: () => (cancel(), 0) } as unknown as number[];
    await w.tickAt(at(28, 9, 0));
    expect(w.model.asked).toHaveLength(1);
  });
});

describe("Run now", () => {
  it("runs, never says late, and leaves today's own run to come", async () => {
    const w = world({ now: at(28, 8, 0) });
    w.add("news");
    expect(w.runner.runNow("news")).toEqual({ started: true });
    await settle();
    expect(w.rows()).toMatchObject([{ state: "done", note: null }]);
    await w.tickAt(at(28, 9, 0));
    expect(w.searches).toHaveLength(2);
  });

  it("not on top of itself or of another, and its 9:00 run is then skipped with a line", async () => {
    const w = world({ now: at(28, 8, 59) });
    w.add("news");
    w.add("other", { schedule: { days: [6], time: 60 } });
    w.set.hold = new Promise(() => undefined);
    w.runner.runNow("news");
    expect(w.runner.runNow("news")).toEqual({ started: false, sentence: ALREADY_RUNNING });
    expect(w.runner.runNow("other")).toEqual({ started: false, sentence: ANOTHER_RUNNING });
    await w.tickAt(at(28, 9, 0));
    expect(w.outcomes().at(-1)).toEqual({ id: "news", slot: "2026-12-28 09:00", outcome: "still-running" });
  });
});

describe("the sound asks Windows first", () => {
  it("held while Windows says no, asked again a minute later, and dropped once she has seen the result", async () => {
    const w = world();
    w.add("news");
    w.set.windows = false;
    await w.tickAt(at(28, 9, 0));
    await w.quiet();
    w.set.windows = true;
    w.clock.now += 59_000;
    await w.quiet();
    expect(w.set.chimes).toBe(0);
    w.clock.now += 1_000;
    await w.quiet();
    expect(w.set.chimes).toBe(1);

    const seen = world();
    seen.add("news");
    seen.set.windows = false;
    await seen.tickAt(at(28, 9, 0));
    await seen.quiet();
    seen.pill.onExpand(true);
    seen.set.windows = true;
    seen.clock.now += 60_000;
    await seen.quiet();
    expect(seen.set.chimes).toBe(0);
  });

  it("the end of a job of hers still makes none", async () => {
    const w = world();
    const hers = w.jobs.submit("something long");
    w.jobs.detachAttached("hotkey");
    w.jobs.finish(hers, "done", "x");
    await w.quiet();
    expect(w.set.chimes).toBe(0);
  });
});

it("the log has ids, times and outcomes, never her words", async () => {
  const w = world();
  w.add("news");
  w.add("post", { what: POST, sends: ["sendMessage"] });
  await w.tickAt(at(28, 9, 30));
  expect(w.lines.length).toBeGreaterThan(2);
  expect(w.lines.join("\n")).not.toMatch(/news about|AI|morning|social/);
  expect(w.lines[0]).toMatch(/^\[routines\] news: 2026-12-28 09:00 started as job-\S+, 30 minutes late$/);
});
