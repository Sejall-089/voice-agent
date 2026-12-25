import { APIConnectionError, AuthenticationError } from "openai";
import { describe, expect, it } from "vitest";
import { createRoutineJobs, neverReached, ROUTINE_RETRY_MS } from "../../src/main/jobs/JobRunner.ts";
import { ALREADY_RUNNING, ANOTHER_RUNNING } from "../../src/main/routines/RoutineRunner.ts";
import { InMemorySpeechStore } from "../../src/core/speechStore.ts";
import { plan, settle, tool } from "../jobWorld.ts";
import { at, NEWS, POST, world } from "./runWorld.ts";

// Routines running by themselves (M47c), in the world of runWorld.ts: over a clock the test moves.

describe("on time", () => {
  it("not before 9:00; then once, into the jobs notch, with one sound, and nothing on the bar", async () => {
    const w = world();
    w.add("news");
    await w.tickAt(at(28, 8, 59, 50));
    expect(w.model.asked).toEqual([]);

    await w.tickAt(at(28, 9, 0, 20));
    expect(w.rows()).toEqual([{ state: "done", result: "Three things happened.", note: null }]);
    expect(w.pill.view().compact?.word).toBe("Routine: tell me the top AI news");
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

describe("never twice", () => {
  // Someone else claimed it between the look and the claim. The look is only what saves the trouble; the claim decides.
  it("a time already claimed starts nothing, even when the look before it said it hadn't run", async () => {
    const w = world();
    w.add("news");
    expect(w.store.claim("news", "2026-12-28 09:00", "done", 1)).not.toBeNull();
    w.store.hasRun = () => false;
    await w.tickAt(at(28, 9, 0));
    expect([w.rows(), w.model.asked, w.searches]).toEqual([[], [], []]);
  });

  it("while its own run is going, the ticks after it say nothing about it", async () => {
    const w = world();
    w.add("news");
    let letGo = (): void => undefined;
    w.set.hold = new Promise((resolve) => (letGo = resolve));
    await w.tickAt(at(28, 9, 0));
    const lines = [...w.lines];
    await w.tickAt(at(28, 9, 0, 30));
    await w.tickAt(at(28, 9, 1));
    expect(w.lines).toEqual(lines);
    letGo();
    await settle();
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

  // The planner reports a failed step instead of throwing it, so the test above never throws here. This one does.
  it("nor when the run itself breaks after a step", async () => {
    const w = world();
    let runs = 0;
    const entered: string[] = [];
    const start = createRoutineJobs({
      manager: w.jobs, shell: w.shell, log: w.memory, speech: new InMemorySpeechStore(),
      wait: (ms) => Promise.resolve(void w.set.waits.push(ms)),
      buildPlanner: ({ gate }) => ({
        run: async () => {
          runs += 1;
          entered.push(await gate.admit({ tools: ["sendMessage"], statusOnly: false }));
          entered.push(await gate.enterStep({ tool: "sendMessage", index: 1, total: 1, foregroundOnly: false }));
          throw offline();
        },
      }),
    });
    expect(await start({ routineId: "news", what: NEWS, sends: [], note: null }).ended).toBe("failed");
    expect([entered, runs, w.set.waits]).toEqual([["go", "go"], 1, []]);
  });

  it("an answer with a connection fault behind it is still an answer", () => {
    const cause = Object.assign(new Error("x"), { code: "ECONNRESET" });
    expect(neverReached(new Error("x", { cause }))).toBe(true);
    expect(neverReached(Object.assign(new Error("x", { cause }), { status: 500 }))).toBe(false);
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
