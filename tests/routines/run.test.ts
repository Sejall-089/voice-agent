import { STRANGERS_WORDS } from "../../src/core/chain.ts";
import { APIConnectionError, AuthenticationError } from "openai";
import { describe, expect, it } from "vitest";
import { createRoutineJobs, neverReached, ROUTINE_RETRY_MS } from "../../src/main/jobs/JobRunner.ts";
import { ALREADY_RUNNING, ANOTHER_RUNNING } from "../../src/main/routines/RoutineRunner.ts";
import { weekly } from "../../src/core/routines/schedule.ts";
import { InMemorySpeechStore } from "../../src/core/speechStore.ts";
import { plan, settle, tool } from "../jobWorld.ts";
import { JobShell, KEY_REFUSED, NEEDS_YOU_HERE } from "../../src/core/jobs/JobShell.ts";
import type { Routine } from "../../src/core/routines/RoutineStore.ts";
import type { ToolChoice } from "../../src/core/types.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import { OTHER } from "../fakes/follow.ts";
import { at, NEWS, POST, world } from "./runWorld.ts";

// Routines running by themselves (M47c), in the world of runWorld.ts: over a clock the test moves.

const offline = (): Error => new APIConnectionError({ message: "Connection error.", cause: new TypeError("fetch failed") });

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
    // Said on the page only: it runs again.
    expect(w.rows()).toEqual([]);
  });

  it("by the hour, asleep over three of them: the latest once, and the others are only written down", async () => {
    const w = world();
    w.add("news", { schedule: weekly([1], 540, 600, 660, 720) });
    await w.tickAt(at(28, 11, 20));
    expect(w.rows()).toMatchObject([{ state: "done", note: "Late: this was for 11:00 AM." }]);
    await w.tickAt(at(28, 11, 21));
    await w.tickAt(at(28, 12, 0));
    expect(w.model.asked).toHaveLength(2);
    expect(w.outcomes()).toEqual([
      { id: "news", slot: "2026-12-28 09:00", outcome: "missed" },
      { id: "news", slot: "2026-12-28 10:00", outcome: "missed" },
      { id: "news", slot: "2026-12-28 11:00", outcome: "done" },
      { id: "news", slot: "2026-12-28 12:00", outcome: "done" },
    ]);
  });

  it("a message still waiting when the next hour comes: the new one takes its place", async () => {
    const w = world();
    w.add("post", { what: POST, sends: ["sendMessage"], schedule: weekly([1], 540, 600) });
    await w.tickAt(at(28, 9, 0));
    await w.tickAt(at(28, 10, 0));
    expect(w.outcomes()).toMatchObject([{ outcome: "replaced" }, { slot: "2026-12-28 10:00", outcome: "running" }]);
    expect(w.rows()).toHaveLength(1);
  });

  it("another routine's turn: nothing is written yet, so all of its times are still to be dealt with", async () => {
    const w = world();
    w.add("first");
    w.add("hourly", { schedule: weekly([1], 540, 600) });
    let letGo = (): void => undefined;
    w.set.hold = new Promise((resolve) => (letGo = resolve));
    await w.tickAt(at(28, 10, 0));
    expect(w.outcomes()).toEqual([{ id: "first", slot: "2026-12-28 09:00", outcome: "running" }]);
    letGo();
    await settle();
    expect(w.outcomes().slice(1)).toMatchObject([{ slot: "2026-12-28 09:00", outcome: "missed" }, { slot: "2026-12-28 10:00", outcome: "done" }]);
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

describe("once only", () => {
  const ONCE = { schedule: { rule: { kind: "once", date: "2026-12-28" }, times: [540] } } as const;

  it("runs once, stays on the page for a day, and is then gone", async () => {
    const w = world();
    w.add("news", ONCE);
    await w.tickAt(at(28, 9, 0));
    expect(w.page.list()).toMatchObject([{ next: null, last: { text: "Last run: today at 9:00 AM, done" } }]);
    await w.tickAt(at(29, 9, 0));
    expect(w.page.list()).toHaveLength(1);
    await w.tickAt(at(29, 9, 1));
    expect(w.page.list()).toEqual([]);
    expect(w.model.asked).toHaveLength(1);
    expect(w.lines.at(-1)).toBe("[routines] news: over, and taken off the list");
  });

  it("its whole day missed: not run, the notch says so once, and it stays a day from then", async () => {
    const w = world();
    w.add("news", ONCE);
    await w.tickAt(at(31, 8, 0));
    await w.tickAt(at(31, 8, 1));
    expect(w.model.asked).toEqual([]);
    expect(w.rows()).toEqual([{ state: "failed", result: "This was for Monday at 9:00 AM, and the app wasn't running. It didn't run.", note: null }]);
    expect(w.page.list()).toHaveLength(1);
    await w.tickAt(at(32, 8, 1));
    expect(w.page.list()).toEqual([]);
  });

  it("a message of one waits for her as long as any other, and its routine with it", async () => {
    const w = world();
    w.add("post", { what: POST, sends: ["sendMessage"], ...ONCE });
    await w.tickAt(at(28, 9, 0));
    await w.tickAt(at(29, 9, 30));
    expect([w.rows(), w.store.list()]).toMatchObject([[{ state: "needs-you" }], [{ id: "post" }]]);
  });

  it("paused over its day: not run, nothing said, and gone a day later", async () => {
    const w = world();
    w.add("news", { ...ONCE, paused: true });
    await w.tickAt(at(29, 12, 0));
    expect([w.rows(), w.store.list().length]).toEqual([[], 1]);
    await w.tickAt(at(30, 0, 0));
    expect([w.rows(), w.store.list().length]).toEqual([[], 0]);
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
    w.add("news", { schedule: weekly([1], 9 * 60 + 5) });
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

describe("one that needs her screen waits for Start", () => {
  const OPEN = "open Spotify";
  const WRAP = "turn on word wrap";
  const ready = async (what: string, choice: ToolChoice, over: Partial<Routine> = {}) => {
    const w = world();
    w.model.script[what] = choice;
    w.add("open", { what, needsYou: true, ...over });
    await w.tickAt(at(28, 9, 0));
    return { w, id: w.jobs.views()[0]!.id };
  };
  const app = tool("openApp", { app: "Spotify" });

  it("at its time nothing is planned, paid for or opened: one sound, and a row with Start", async () => {
    const { w } = await ready(OPEN, app);
    await w.quiet();
    expect([w.model.asked, w.shell.actions, w.set.chimes]).toEqual([[], [], 1]);
    expect(w.pill.view()).toMatchObject({
      mode: "needs-you",
      compact: { word: "Ready: open Spotify", tone: "amber" },
      items: [{ title: OPEN, detail: "Ready. Press Start when you're at the screen.", actions: ["start", "cancel"] }],
    });
  });

  it("Start opens it, in front of her, planned with the app in front named and nothing she copied or asked before", async () => {
    const { w, id } = await ready(OPEN, app);
    w.memory.logAction({ ts: new Date(w.clock.now).toISOString(), instruction: "something she asked", tool: "webSearch", arguments: {}, result: "x", status: "ok" });
    await w.quiet();
    w.clock.now = at(28, 15, 0);
    w.pill.onAction(id, "start");
    await settle(30);
    expect(w.shell.actions).toEqual([{ kind: "openApp", payload: "Spotify" }]);
    expect(w.shell.results).toHaveLength(1);
    expect(w.model.asked).toMatchObject([{ context: { selectedText: null, activeApp: "Notepad" }, previous: null }]);
    expect(w.outcomes()).toEqual([{ id: "open", slot: "2026-12-28 09:00", outcome: "done" }]);
    await w.quiet();
    expect(w.set.chimes).toBe(1);
  });

  it("a task runs in the window she is in when she presses Start, and no picture of her screen goes with it", async () => {
    const { w, id } = await ready(WRAP, { kind: "task", goal: WRAP, mode: "do" });
    w.set.front = OTHER;
    w.pill.onAction(id, "start");
    for (let i = 0; i < 100 && w.outcomes().some((run) => (run as { outcome: string }).outcome === "running"); i += 1) await settle();
    expect(w.outcomes()).toEqual([{ id: "open", slot: "2026-12-28 09:00", outcome: "done" }]);
    expect(w.acts).toHaveLength(1);
    expect(w.host.calls.filter((entry) => entry.startsWith("read")).every((entry) => entry.includes(String(OTHER)))).toBe(true);
    expect(w.set.pictures).toBe(0);
  });

  it("she is in the middle of something: not started, and still there", async () => {
    const { w, id } = await ready(OPEN, app);
    w.jobs.submit("something long");
    w.pill.onAction(id, "start");
    await settle();
    expect([w.model.asked, w.jobs.get(id)?.state]).toEqual([[], "needs-you"]);
  });

  it("no Start for a day, the next run, or the ×: nothing ran, and History has it", async () => {
    const { w, id } = await ready(OPEN, app, { schedule: weekly([1], 9 * 60) });
    w.clock.now = at(29, 9, 0);
    w.pill.tick();
    await settle();
    expect(w.jobs.get(id)).toMatchObject({ state: "expired", result: "That waited 24 hours for you and nobody answered, so it expired. It was not run." });
    expect(w.db.prepare("SELECT instruction, tool, status FROM action_log").all()).toEqual([{ instruction: OPEN, tool: null, status: "expired" }]);

    const next = await ready(OPEN, app);
    await next.w.tickAt(at(29, 9, 0));
    expect(next.w.outcomes()).toMatchObject([{ outcome: "replaced" }, { outcome: "running" }]);
    expect(next.w.jobs.resume(next.id)).toBe("not-waiting");

    const cancelled = await ready(OPEN, app);
    cancelled.w.pill.onAction(cancelled.id, "cancel");
    await settle();
    expect(cancelled.w.jobs.get(cancelled.id)).toMatchObject({ state: "cancelled", result: "Cancelled before it started. Nothing was run." });
    for (const { w: each } of [{ w }, next, cancelled]) expect([each.model.asked, each.shell.actions]).toEqual([[], []]);
  });

  it("waiting, it doesn't hold up another; started, the other waits its turn", async () => {
    const { w, id } = await ready(OPEN, app);
    w.add("news", { schedule: weekly([1], 9 * 60 + 5) });
    await w.tickAt(at(28, 9, 5));
    expect(w.searches).toHaveLength(1);
    expect(w.jobs.get(id)?.state).toBe("needs-you");
  });

  it("no connection when she starts it: told at once, not tried again behind her", async () => {
    const { w, id } = await ready(OPEN, app);
    w.model.failures = [offline()];
    w.pill.onAction(id, "start");
    await settle(30);
    expect(w.set.waits).toEqual([]);
    expect(w.shell.results).toHaveLength(1);
  });

  it("its message opens for her yes at once, with no line about when it was written", async () => {
    const { w, id } = await ready(POST, tool("sendMessage", { channel: "#social", notes: "good morning" }), { sends: ["sendMessage"] });
    w.pill.onAction(id, "start");
    await settle(30);
    expect(w.shell.confirmMessages).toHaveLength(1);
    expect(w.shell.confirmMessages[0]).not.toContain("Prepared");
    expect(w.sender.calls).toHaveLength(1);
  });

  it("one not saved for it: an app or a task in its plan is refused, and nothing opens", async () => {
    for (const choice of [app, { kind: "task", goal: "x", mode: "do" }] as ToolChoice[]) {
      const w = world();
      w.model.script[NEWS] = choice;
      w.add("news");
      await w.tickAt(at(28, 9, 0));
      expect(w.rows()).toMatchObject([{ state: "failed", result: "This routine wasn't saved to use your screen. Edit it on the Routines page." }]);
      expect([w.shell.actions, w.acts, w.model.asked[0]!.context.activeApp]).toEqual([[], [], null]);
    }
  });
});

describe("volume and play or pause", () => {
  it("pressed with nobody there, once, and said in the notch", async () => {
    const w = world();
    w.model.script[NEWS] = tool("systemVolume", { direction: "down", percent: 10 });
    w.add("quiet");
    await w.tickAt(at(28, 9, 0));
    expect(w.shell.actions).toEqual([{ kind: "mediaKey", payload: "volumeDown", count: 5 }]);
    expect(w.rows()).toMatchObject([{ state: "done", result: expect.stringContaining("Volume down") }]);
  });

  it("Windows refused the key: it says so, and not that it was done", async () => {
    const w = world();
    w.shell.executeAction = () => new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: "Win32 error 5" }), 1));
    w.model.script[NEWS] = tool("mediaControl", { action: "playPause" });
    w.add("play");
    await w.tickAt(at(28, 9, 0));
    expect(w.rows()).toMatchObject([{ state: "failed", result: KEY_REFUSED }]);
  });

  it("a job of hers in the background still can't", async () => {
    const shell = new JobShell(
      Object.assign(new MockShell({ context: { selectedText: null, activeApp: null, activeWindowTitle: null } }), { showThinking: () => undefined }),
      { id: "j", isAttached: () => false, record: () => undefined, takeConfirmPermit: () => "none", isCancelled: () => false, inTask: () => false },
      Promise.resolve({ selectedText: null, activeApp: null, activeWindowTitle: null }),
    );
    expect(await shell.executeAction({ kind: "mediaKey", payload: "mute", count: 1 })).toEqual({ ok: false, error: NEEDS_YOU_HERE });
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

  it("read her inbox alone, and never put its words anywhere but the answer or a message she says yes to", async () => {
    const w = world();
    w.gmail.mails = [{ id: "a", from: "Priya <priya@example.com>", subject: "Lunch", at: at(28, 8, 0), text: "Lunch at one?", labels: ["UNREAD"] }];
    w.model.script[NEWS] = tool("readInbox", { ask: "summarize it", unread: true });
    w.add("news");
    await w.tickAt(at(28, 9, 0));
    expect(w.rows()).toMatchObject([{ state: "done", result: "Good morning" }]);
    w.model.script[NEWS] = plan({ tool: "readInbox", arguments: { ask: "what is it" } }, { tool: "webSearch", arguments: { query: "{step1}", care: "quick" } });
    await w.tickAt(at(29, 9, 0));
    expect(w.rows()).toContainEqual(expect.objectContaining({ state: "failed", result: STRANGERS_WORDS }));
    expect(w.searches).toEqual([]);
  });

  it("read the email she has open, even as one step of several: nothing of the plan runs", async () => {
    const w = world();
    w.model.script[NEWS] = plan({ tool: "webSearch", arguments: { query: "x", care: "quick" } }, { tool: "readEmail" });
    w.add("news");
    await w.tickAt(at(28, 9, 0));
    expect(w.rows()).toMatchObject([{ state: "failed", result: "A routine can't read the email you have open. It can read your inbox: ask for your unread email, or for email from someone." }]);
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
      started: () => Promise.resolve(),
      buildPlanner: ({ gate }) => ({
        run: async () => {
          runs += 1;
          entered.push(await gate.admit({ tools: ["sendMessage"], statusOnly: false }));
          entered.push(await gate.enterStep({ tool: "sendMessage", index: 1, total: 1, foregroundOnly: false }));
          throw offline();
        },
      }),
    });
    expect(await start({ routineId: "news", what: NEWS, sends: [], needsYou: false, note: null }).ended).toBe("failed");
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
    w.add("other", { schedule: weekly([6], 60) });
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
