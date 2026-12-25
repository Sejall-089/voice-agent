import { describe, expect, it } from "vitest";
import { lastInWords } from "../../src/core/routines/page.ts";
import type { RoutineRun, RunOutcome } from "../../src/core/routines/RoutineStore.ts";
import { NO_TIME, NO_WORDS, PASSED } from "../../src/core/routines/draft.ts";
import { TOO_OFTEN } from "../../src/core/routines/request.ts";
import { weekly } from "../../src/core/routines/schedule.ts";
import { localNow, pastInWords } from "../../src/core/routines/schedule.ts";
import { NOT_CHECKED } from "../../src/main/routines/routineKeeper.ts";
import { NO_SUCH_ROUTINE } from "../../src/main/routines/RoutineRunner.ts";
import { tool } from "../jobWorld.ts";
import { at, NEWS, POST, world } from "./runWorld.ts";

// The Routines page's own side in main (M47e): what it is told, and what its buttons do, on the real runner, notch and database.

const GONE = { ok: false, sentence: NO_SUCH_ROUTINE };
const TUESDAY = { repeat: "weekly", days: ["tue"], everyWeeks: 1, monthDay: null, monthWeek: null, date: null, times: ["10:30"] };
const EDIT = { what: "tell me the weather", when: TUESDAY };

describe("a time that has been, in words", () => {
  const now = localNow(at(28, 8, 0));
  it.each([
    ["2026-12-28", "today at 9:00 AM"],
    ["2026-12-27", "yesterday at 9:00 AM"],
    ["2026-12-26", "Saturday at 9:00 AM"],
    ["2026-12-22", "Tuesday at 9:00 AM"],
    // A week back is this weekday again, so it takes its date.
    ["2026-12-21", "21 Dec at 9:00 AM"],
    ["2026-03-05", "5 Mar at 9:00 AM"],
  ])("%s is %s", (date, words) => expect(pastInWords(date, 540, now)).toBe(words));
});

describe("how the last run went", () => {
  const run = (outcome: RunOutcome, over: Partial<RoutineRun> = {}): RoutineRun => ({ id: 1, routineId: "r", slot: "2026-12-28 09:00", outcome, at: at(28, 9, 12), ...over });
  const now = localNow(at(28, 15, 0));
  it.each<[RunOutcome, string]>([
    ["done", "Last run: today at 9:12 AM, done"],
    ["failed", "Last run: today at 9:12 AM, it didn't work"],
    ["interrupted", "Last run: today at 9:12 AM, cut off when the app closed"],
    ["over-limit", "Last run: today at 9:12 AM, skipped, because this month's spending limit was reached"],
    ["running", "Running now"],
  ])("%s: %s", (outcome, text) => expect(lastInWords(run(outcome), now, null)).toEqual({ text, needsYou: false }));

  it("a missed day is named by its own day, not by when the app noticed", () => {
    expect(lastInWords(run("missed", { slot: "2026-12-26 22:05" }), now, null).text).toBe("Last run: Saturday at 10:05 PM, skipped, because the app wasn't running then");
  });
});

describe("the list", () => {
  it("words, times, what it asks and the fields of an edit", () => {
    const w = world({ now: at(28, 8, 0) });
    w.add("news");
    w.add("post", { what: POST, sends: ["sendMessage"], schedule: weekly([6, 0], 22 * 60 + 5), paused: true });
    expect(w.page.list()).toEqual([
      { id: "news", what: NEWS, schedule: "Every weekday at 9:00 AM", next: "today at 9:00 AM", asks: null, paused: false, last: null, when: { ...TUESDAY, days: ["mon", "tue", "wed", "thu", "fri"], times: ["09:00"] } },
      { id: "post", what: POST, schedule: "Every Saturday and Sunday at 10:05 PM", next: null, asks: "Asks you before each Slack message", paused: true, last: null, when: { ...TUESDAY, days: ["sat", "sun"], times: ["22:05"] } },
    ]);
  });

  it("after today's run, the next is tomorrow's", async () => {
    const w = world();
    w.add("news");
    await w.tickAt(at(28, 9, 0));
    expect(w.page.list()[0]).toMatchObject({ next: "tomorrow at 9:00 AM", last: { text: "Last run: today at 9:00 AM, done", needsYou: false } });
  });

  it("a message waiting for her yes says so, until it is dealt with", async () => {
    const w = world();
    w.add("post", { what: POST, sends: ["sendMessage"] });
    await w.tickAt(at(28, 9, 0));
    expect(w.page.list()[0]!.last).toEqual({ text: "Waiting for your yes in the notch", needsYou: true });
  });
});

describe("one that waits for Start", () => {
  it("says it is ready in the notch, and Run now makes it ready too, not run", async () => {
    const w = world({ now: at(28, 8, 0) });
    w.add("open", { needsYou: true });
    expect(w.page.list()[0]!.asks).toBe("Waits for you to press Start");
    expect(w.page.runNow("open")).toEqual({ ok: true });
    expect(w.page.list()[0]!.last).toEqual({ text: "Ready in the notch, waiting for you to press Start", needsYou: true });
    expect(w.model.asked).toEqual([]);
  });
});

describe("before quitting", () => {
  it("the soonest of those that are on, and nothing when none is due", () => {
    const w = world({ now: at(28, 8, 0) });
    expect(w.page.quittingLoses()).toBeNull();
    w.add("evening", { schedule: weekly([0, 1, 2, 3, 4, 5, 6], 18 * 60) });
    w.add("paused", { schedule: weekly([1], 9 * 60), paused: true });
    w.add("deleted", { schedule: weekly([1], 10 * 60) });
    w.add("later", { schedule: weekly([2], 9 * 60) });
    w.page.delete("deleted");
    const said = (when: string) => `Your next routine is ${when}, and it won't run while Voice Agent is closed.`;
    expect(w.page.quittingLoses()).toBe(said("today at 6:00 PM"));
    w.store.claim("evening", "2026-12-28 18:00", "done", at(28, 18, 0));
    w.clock.now = at(28, 18, 0);
    expect(w.page.quittingLoses()).toBe(said("tomorrow at 9:00 AM"));
    for (const id of ["evening", "later"]) w.page.setPaused(id, true);
    expect(w.page.quittingLoses()).toBeNull();
    w.add("new year", { schedule: { rule: { kind: "month", day: 31 }, times: [540] }, activeFrom: "2026-12-31 20:00" });
    expect(w.page.quittingLoses()).toBe(said("on 31 Jan at 9:00 AM"));
  });
});

describe("Pause and Run now", () => {
  it("paused doesn't run; resumed after its time, it waits for the next day", async () => {
    const w = world({ now: at(28, 8, 0) });
    w.add("news");
    expect(w.page.setPaused("news", true)).toEqual({ ok: true });
    await w.tickAt(at(28, 9, 5));
    expect(w.page.setPaused("news", false)).toEqual({ ok: true });
    await w.tickAt(at(28, 9, 6));
    expect(w.outcomes()).toEqual([]);
    expect(w.page.list()[0]!.next).toBe("tomorrow at 9:00 AM");
  });

  it("Run now runs it, and a refusal comes back in words", async () => {
    const w = world({ now: at(28, 8, 0) });
    w.add("news");
    expect(w.page.runNow("news")).toEqual({ ok: true });
    await w.tickAt(at(28, 8, 1));
    expect(w.searches).toHaveLength(1);
    w.set.limit = "You've reached your $5.00 limit for this month.";
    expect(w.page.runNow("news")).toEqual({ ok: false, sentence: "You've reached your $5.00 limit for this month." });
  });
});

describe("an edit", () => {
  it("is checked with the new words, then saved with what the check found it sends", async () => {
    const w = world({ now: at(28, 8, 0) });
    w.add("news");
    w.set.checked = { ok: true, sends: ["sendMessage"], needsYou: true, onlyWords: false };
    expect(await w.page.edit("news", { ...EDIT, what: "  tell me\n the weather " })).toEqual({ ok: true });
    expect(w.checks).toEqual(["tell me the weather"]);
    expect(w.store.get("news")).toMatchObject({ what: "tell me the weather", schedule: weekly([2], 630), sends: ["sendMessage"], needsYou: true, activeFrom: "2026-12-28 08:00" });
    expect(w.page.list()[0]!.asks).toBe("Waits for you to press Start, and asks you before each Slack message");
  });

  it.each([
    [{ ...EDIT, when: { ...TUESDAY, days: [] } }, NO_TIME],
    [{ ...EDIT, when: { ...TUESDAY, days: ["tue", "someday"] } }, NO_TIME],
    [{ ...EDIT, when: { ...TUESDAY, times: ["25:00"] } }, NO_TIME],
    [{ ...EDIT, when: "tomorrow" }, NO_TIME],
    [{ ...EDIT, when: { ...TUESDAY, times: ["09:00", "09:30"] } }, TOO_OFTEN],
    [{ ...EDIT, when: { ...TUESDAY, repeat: "once", date: "2026-12-27" } }, PASSED],
    [{ ...EDIT, what: "  " }, NO_WORDS],
    [{ ...EDIT, what: 7 }, NO_WORDS],
  ])("what the page can't send: %j", async (given, sentence) => {
    const w = world();
    w.add("news");
    expect(await w.page.edit("news", given)).toEqual({ ok: false, sentence });
    expect(w.checks).toEqual([]);
    expect(w.store.get("news")!.what).toBe(NEWS);
  });

  it("a new time for one every other week leaves its weeks as they were", async () => {
    const w = world({ now: at(28, 8, 0) });
    const rule = { kind: "week", days: [2], every: 2, from: "2026-12-21" } as const;
    w.add("news", { schedule: { rule, times: [540] } });
    expect(await w.page.edit("news", { ...EDIT, when: { ...TUESDAY, everyWeeks: 2 } })).toEqual({ ok: true });
    expect(w.store.get("news")!.schedule).toEqual({ rule, times: [630] });
  });

  it("refused by the check, over the limit, or failing: nothing is saved, and it says why", async () => {
    const w = world();
    w.add("news");
    w.set.checked = { ok: false, sentence: "A routine can't read your email." };
    expect(await w.page.edit("news", EDIT)).toEqual({ ok: false, sentence: "A routine can't read your email." });
    w.set.checked = new Error("with her words in it");
    expect(await w.page.edit("news", EDIT)).toEqual({ ok: false, sentence: NOT_CHECKED });
    w.set.limit = "You've reached your $5.00 limit for this month.";
    expect(await w.page.edit("news", EDIT)).toEqual({ ok: false, sentence: "You've reached your $5.00 limit for this month." });
    expect(w.checks).toHaveLength(2);
    expect(w.store.get("news")!.what).toBe(NEWS);
    expect(w.lines.join("\n")).not.toContain("her words");
  });

  it("deleted while the check was going: not saved", async () => {
    const w = world();
    w.add("news");
    const saving = w.page.edit("news", EDIT);
    w.page.delete("news");
    expect(await saving).toEqual(GONE);
    expect(w.store.get("news")!.what).toBe(NEWS);
  });
});

describe("Delete, with Undo", () => {
  it("gone from the list at once, not run and not usable; then really deleted", async () => {
    const w = world();
    w.add("news");
    expect(w.page.delete("news")).toEqual({ ok: true });
    expect(w.page.list()).toEqual([]);
    await w.tickAt(at(28, 9, 0));
    expect(w.outcomes()).toEqual([]);
    expect(w.page.runNow("news")).toEqual(GONE);
    expect(w.page.setPaused("news", true)).toEqual(GONE);
    expect(w.page.delete("news")).toEqual(GONE);
    expect(w.store.get("news")).not.toBeNull();
    w.undoIsOver();
    expect(w.store.get("news")).toBeNull();
    expect(w.lines.at(-1)).toBe("[routines] news: deleted");
  });

  it("undone: it is back, and what came due meanwhile still runs", async () => {
    const w = world();
    w.add("news");
    w.page.delete("news");
    await w.tickAt(at(28, 9, 0));
    expect(w.page.undo("news")).toBe(true);
    w.undoIsOver();
    await w.tickAt(at(28, 9, 1));
    expect(w.outcomes()).toEqual([{ id: "news", slot: "2026-12-28 09:00", outcome: "done" }]);
    expect(w.page.undo("news")).toBe(false);
  });

  it("a message waiting for her yes survives an Undo, and goes with the routine", async () => {
    const w = world();
    w.model.script[POST] = tool("sendMessage", { channel: "#social", notes: "good morning" });
    w.add("post", { what: POST, sends: ["sendMessage"] });
    await w.tickAt(at(28, 9, 0));
    w.page.delete("post");
    w.page.undo("post");
    expect(w.rows().map((row) => row.state)).toEqual(["needs-you"]);
    w.page.delete("post");
    // The window closing, or the app quitting, ends the wait.
    w.deletes.commitAll();
    await w.tickAt(at(28, 9, 1));
    expect(w.rows().filter((row) => row.state === "needs-you")).toEqual([]);
    expect(w.sender.calls).toEqual([]);
    expect(w.store.get("post")).toBeNull();
  });
});
