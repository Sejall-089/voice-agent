import { describe, expect, it } from "vitest";
import { JobManager } from "../src/core/jobs/JobManager.ts";
import type { JobView } from "../src/core/jobs/JobManager.ts";
import { InMemoryJobStore } from "../src/core/jobs/JobStore.ts";
import { interruptedText, EXPIRED } from "../src/core/jobs/messages.ts";
import {
  clip,
  DONE_SEEN_CLEAR_MS,
  HOVER_CLOSE_MS,
  initialPillState,
  isPointInRect,
  JOBS_LIST_WIDTH,
  JOBS_NOTCH_HEIGHT,
  jobsNotchBounds,
  jobsNotchSize,
  NOTICE_MS,
  pillView,
  reducePill,
} from "../src/core/jobs/pill.ts";
import type { PillEvent, PillState, PillView } from "../src/core/jobs/pill.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import { createOnDictateHotkey } from "../src/main/dictate.ts";
import { createOnInstructionHotkey } from "../src/main/instructionHotkey.ts";
import { createStartingSomethingElse } from "../src/main/jobs/startingSomethingElse.ts";
import { PillController } from "../src/main/pill/PillController.ts";
import { PillWindow } from "../src/main/pill/PillWindow.ts";
import type { PillBrowserWindow } from "../src/main/pill/PillWindow.ts";

// THE LIST ALWAYS STARTS COLLAPSED.
//
// Found live: after one click on the pill, the job list stayed open for that instruction and
// every later one, as if the app had remembered a choice. The cause: whether the list is open
// was one flag in the pill's state, set by the click and cleared by nothing but another click.
// The view hid it while there was nothing to show, but the flag stayed set — so the pill came
// back already open for the next job.
//
// The rule now: it opens on a click of the jobs notch or (M39d) the pointer resting on it, and
// NEVER because of anything a job did; it closes on anything that means the user has moved on.
// Each of those is a test below, first on the pure reducer, then through the controller and the
// real hotkey handlers.

const T0 = 2_000_000;
let seq = 0;
const job = (state: JobView["state"], over: Partial<JobView> = {}): JobView => ({
  id: `j${(seq += 1)}`,
  instruction: "send these notes to the team",
  kind: "work",
  state,
  attached: false,
  background: true,
  acknowledged: false,
  waitingFor: state === "needs-you" ? "confirm" : null,
  waitingSince: state === "needs-you" ? T0 : null,
  tool: "sendMessage",
  step: 1,
  total: 1,
  says: null,
  task: false,
  result: null,
  lines: [],
  updatedAt: T0,
  seenAt: null,
  cancelRequested: false,
  stepsRun: 0,
  ...over,
});

const apply = (state: PillState, ...events: PillEvent[]): PillState => events.reduce(reducePill, state);
const withJobs = (jobs: JobView[], now = T0): PillState =>
  reducePill(initialPillState(false, T0), { type: "jobs", jobs, now });
// An open list, with the pointer on it — where a click leaves things.
const opened = (jobs: JobView[]): PillState =>
  apply(withJobs(jobs), { type: "hover", inside: true, now: T0 }, { type: "expand", expanded: true, now: T0 });

describe("the reducer: collapsed by default, opened by a click or the pointer, never by a job", () => {
  it("is collapsed initially", () => {
    expect(initialPillState(false, T0).expanded).toBe(false);
    expect(pillView(withJobs([job("running")])).expanded).toBe(false);
  });

  it("a click on the pill expands it; a second click collapses it", () => {
    let state = withJobs([job("running")]);
    state = reducePill(state, { type: "expand", expanded: true, now: T0 });
    expect(pillView(state).expanded).toBe(true);
    state = reducePill(state, { type: "expand", expanded: false, now: T0 + 500 });
    expect(pillView(state).expanded).toBe(false);
    expect(state.collapseAt).toBeNull();
  });

  it("NOTHING ABOUT A JOB OPENS IT: a new job, one that starts waiting, one that fails — all stay collapsed", () => {
    const running = job("running");
    let state = withJobs([running]);
    const arrivals: JobView[][] = [
      [running, job("running")], // a new job
      [running, job("needs-you")], // one starts waiting
      [running, job("failed", { result: "It broke." })], // one fails
      [running, job("interrupted")],
      [running, job("expired")],
      [running, job("queued")],
      [{ ...running, state: "needs-you", waitingFor: "confirm" }], // an existing one starts waiting
    ];
    for (const jobs of arrivals) {
      state = reducePill(state, { type: "jobs", jobs, now: T0 + 100 });
      expect(state.expanded, jobs.map((j) => j.state).join(",")).toBe(false);
      expect(pillView(state).expanded).toBe(false);
    }
    // ...while the pulse, which IS how a waiting job asks for attention, did fire.
    expect(pillView(reducePill(withJobs([running]), { type: "jobs", jobs: [running, job("needs-you")], now: T0 })).pulse).toBe(true);
  });

  it("and none of them CLOSES an open list either: a job changing under an open list leaves it open", () => {
    const running = job("running");
    let state = opened([running]);
    state = reducePill(state, { type: "jobs", jobs: [running, job("needs-you")], now: T0 + 100 });
    expect(state.expanded).toBe(true);
  });

  it("the `collapse` event closes it — the hotkey, a new instruction, a row's button — and is a no-op when closed", () => {
    const state = reducePill(opened([job("running")]), { type: "collapse" });
    expect(state.expanded).toBe(false);
    expect(state.collapseAt).toBeNull();
    const closedAlready = withJobs([job("running")]);
    expect(reducePill(closedAlready, { type: "collapse" })).toBe(closedAlready);
  });

  it("THE BUG: opened once, emptied, and the next job comes — the pill returns COLLAPSED", () => {
    // M26: a done job no longer fades unseen — this one was seen at T0, so it clears a minute
    // later on its own, which is the case this test is about (emptied with the list open).
    let state = opened([job("done", { result: "Sent.", seenAt: T0 })]);
    // The job clears and the pill goes away with its list still open...
    state = reducePill(state, { type: "tick", now: T0 + DONE_SEEN_CLEAR_MS + 1_000 });
    expect(pillView(state).mode).toBe("hidden");
    // ...and this is the assertion the old code failed: the flag is cleared, not just hidden.
    expect(state.expanded).toBe(false);
    state = reducePill(state, { type: "jobs", jobs: [job("running", { updatedAt: T0 + 60_000 })], now: T0 + 60_000 });
    expect(pillView(state)).toMatchObject({ mode: "running", expanded: false });
  });

  it("the same when the last job is dismissed rather than fading", () => {
    let state = opened([job("failed")]);
    state = reducePill(state, { type: "jobs", jobs: [], now: T0 + 1_000 });
    expect(state.expanded).toBe(false);
    state = reducePill(state, { type: "jobs", jobs: [job("needs-you")], now: T0 + 2_000 });
    expect(pillView(state).expanded).toBe(false);
  });

  it("'expanded' is not a setting: the state a restart builds is collapsed whatever came before, and only mute is carried", () => {
    const settings = new InMemorySettings();
    const before = apply(initialPillState(false, T0), { type: "jobs", jobs: [job("running")], now: T0 }, { type: "expand", expanded: true, now: T0 }, { type: "mute", muted: true });
    expect(before.expanded).toBe(true);
    // What a restart has to go on is the settings store and nothing else.
    const after = initialPillState(settings.get("chime.muted") === "1", T0);
    expect(after.expanded).toBe(false);
    expect(initialPillState.length).toBe(2); // (muted, now): there is nowhere to pass "expanded"
  });
});

// RE-JUSTIFIED AT M39d. Was ten seconds (IDLE_COLLAPSE_MS) while only a click opened the list.
// Hover opens it now, so leaving is the closing gesture: HOVER_CLOSE_MS (1 s). Each case below is
// the same rule at the new length, with the boundary at exactly that length.
describe("the idle timer, on a fake clock: HOVER_CLOSE_MS with the pointer off the list", () => {
  const leave = (state: PillState, at: number): PillState => reducePill(state, { type: "hover", inside: false, now: at });
  const enter = (state: PillState, at: number): PillState => reducePill(state, { type: "hover", inside: true, now: at });
  const tick = (state: PillState, at: number): PillState => reducePill(state, { type: "tick", now: at });

  it("does not run while the pointer is on the list, however long that is", () => {
    let state = opened([job("needs-you")]);
    expect(state.collapseAt).toBeNull();
    state = tick(state, T0 + 10 * 60_000);
    expect(state.expanded).toBe(true);
  });

  it("collapses HOVER_CLOSE_MS after the pointer leaves — and not a tick before", () => {
    expect(HOVER_CLOSE_MS).toBe(1_000);
    let state = leave(opened([job("needs-you")]), T0 + 1_000);
    expect(state.collapseAt).toBe(T0 + 1_000 + HOVER_CLOSE_MS);
    state = tick(state, T0 + 1_000 + HOVER_CLOSE_MS - 1);
    expect(state.expanded).toBe(true);
    state = tick(state, T0 + 1_000 + HOVER_CLOSE_MS);
    expect(state.expanded).toBe(false);
    expect(state.collapseAt).toBeNull();
  });

  it("A RE-ENTER CANCELS IT: back on the list just before the mark, it is still open long after it", () => {
    let state = leave(opened([job("needs-you")]), T0);
    state = enter(state, T0 + HOVER_CLOSE_MS - 1);
    expect(state.collapseAt).toBeNull();
    state = tick(state, T0 + 30_000);
    expect(state.expanded).toBe(true);
  });

  it("leaving again starts a FRESH countdown, not the remainder of the last", () => {
    let state = leave(opened([job("needs-you")]), T0);
    state = enter(state, T0 + HOVER_CLOSE_MS - 1);
    state = leave(state, T0 + 20_000);
    state = tick(state, T0 + 20_000 + HOVER_CLOSE_MS - 1);
    expect(state.expanded).toBe(true);
    state = tick(state, T0 + 20_000 + HOVER_CLOSE_MS);
    expect(state.expanded).toBe(false);
  });

  it("opened with the pointer already elsewhere (a click with no hover): the countdown starts at the click", () => {
    let state = reducePill(withJobs([job("needs-you")]), { type: "expand", expanded: true, now: T0 });
    expect(state.collapseAt).toBe(T0 + HOVER_CLOSE_MS);
    state = tick(state, T0 + HOVER_CLOSE_MS);
    expect(state.expanded).toBe(false);
  });

  // RE-JUSTIFIED AT M39d: the rule is REVERSED. Was "hovering a COLLAPSED pill starts nothing and
  // opens nothing"; that test would fail under the new rule, which is the point of keeping it.
  it("RESTING THE POINTER on the collapsed jobs notch opens its list; leaving starts the countdown", () => {
    let state = withJobs([job("needs-you")]);
    state = enter(state, T0);
    expect(state.expanded).toBe(true);
    expect(state.collapseAt).toBeNull();
    state = leave(state, T0 + 5_000);
    expect(state.collapseAt).toBe(T0 + 5_000 + HOVER_CLOSE_MS);
    state = tick(state, T0 + 5_000 + HOVER_CLOSE_MS);
    expect(state.expanded).toBe(false);
  });

  it("the pointer on a notch with no rows (a notice alone) opens nothing", () => {
    let state = reducePill(initialPillState(false, T0), { type: "notice", text: "Cancelled. Nothing was sent.", now: T0 });
    expect(pillView(state).mode).toBe("notice");
    state = enter(state, T0 + 100);
    expect(state.expanded).toBe(false);
    // And a click on it does not either.
    state = reducePill(state, { type: "expand", expanded: true, now: T0 + 200 });
    expect(state.expanded).toBe(false);
    // The notice goes on its own.
    state = tick(state, T0 + NOTICE_MS);
    expect(pillView(state).mode).toBe("hidden");
  });

  // RE-JUSTIFIED AT M39d: REVERSED with the rule above. Was "a list closed by the timer does not
  // reopen when the pointer comes back"; now coming back is asking for it.
  it("a list closed by the timer reopens when the pointer comes back", () => {
    let state = leave(opened([job("needs-you")]), T0);
    state = tick(state, T0 + HOVER_CLOSE_MS);
    expect(state.expanded).toBe(false);
    state = enter(state, T0 + HOVER_CLOSE_MS + 500);
    expect(state.expanded).toBe(true);
  });
});

describe("sizing the open list to its content", () => {
  const row = { id: "a", title: "t", state: "failed", detail: "d", actions: [], service: "app" as const };
  const compact = null;
  const closedSize = jobsNotchSize({ expanded: false, items: [row], compact });

  it("uses the page's measurement when there is one, and an estimate until then", () => {
    const estimate = jobsNotchSize({ expanded: true, items: [row], compact });
    expect(estimate.height).toBe(JOBS_NOTCH_HEIGHT + 6 + 48 + 72);
    expect(jobsNotchSize({ expanded: true, items: [row], compact, contentHeight: 236 })).toEqual({ width: JOBS_LIST_WIDTH, height: 236 });
    // One job with a long message is simply a taller panel — not a scrollbar.
    expect(jobsNotchSize({ expanded: true, items: [row], compact, contentHeight: 310 }).height).toBe(310);
  });

  it("never taller than the ceiling (then the list scrolls), never shorter than the notch itself", () => {
    expect(jobsNotchSize({ expanded: true, items: [row], compact, contentHeight: 5_000 }).height).toBe(440);
    expect(jobsNotchSize({ expanded: true, items: [row], compact, contentHeight: 3 }).height).toBe(JOBS_NOTCH_HEIGHT);
  });

  it("collapsed ignores any measurement", () => {
    expect(jobsNotchSize({ expanded: false, items: [row], compact, contentHeight: 400 })).toEqual(closedSize);
  });

  it("the measurement is kept only while open, and thrown away on close and on the next open", () => {
    let state = opened([job("failed")]);
    state = reducePill(state, { type: "measured", height: 236.4 });
    expect(pillView(state).contentHeight).toBe(237);
    state = reducePill(state, { type: "collapse" });
    expect(pillView(state).contentHeight).toBeUndefined();
    state = reducePill(state, { type: "measured", height: 300 }); // a late report for a closed list
    expect(state.contentHeight).toBeNull();
    state = reducePill(state, { type: "expand", expanded: true, now: T0 });
    expect(pillView(state).contentHeight).toBeUndefined();
  });

  it("rejects a measurement that is not a real height", () => {
    const state = opened([job("failed")]);
    for (const height of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(reducePill(state, { type: "measured", height }).contentHeight, String(height)).toBeNull();
    }
  });

  // RE-JUSTIFIED AT M39d: the anchor is the top centre now, not the bottom-right corner.
  it("THE ANCHOR DOES NOT MOVE: collapsed, open, and open-and-measured all share one top centre", () => {
    const workArea = { x: 0, y: 0, width: 1280, height: 672 };
    const anchors = [
      jobsNotchSize({ expanded: false, items: [row], compact }),
      jobsNotchSize({ expanded: true, items: [row], compact }),
      jobsNotchSize({ expanded: true, items: [row], compact, contentHeight: 301 }),
      jobsNotchSize({ expanded: true, items: [row], compact, contentHeight: 9_999 }),
    ].map((size) => {
      const bounds = jobsNotchBounds(workArea, size);
      return [bounds.x + bounds.width / 2, bounds.y];
    });
    expect(anchors).toEqual([[640, 0], [640, 0], [640, 0], [640, 0]]);
  });

  it("isPointInRect: inside, on each edge, and outside", () => {
    const rect = { x: 100, y: 200, width: 50, height: 20 };
    expect(isPointInRect({ x: 100, y: 200 }, rect)).toBe(true);
    expect(isPointInRect({ x: 149, y: 219 }, rect)).toBe(true);
    expect(isPointInRect({ x: 150, y: 210 }, rect)).toBe(false);
    expect(isPointInRect({ x: 120, y: 220 }, rect)).toBe(false);
    expect(isPointInRect({ x: 99, y: 210 }, rect)).toBe(false);
  });
});

describe("a long message: whole, or cut BETWEEN words with an ellipsis", () => {
  it("every sentence this app writes about a job is short enough to be shown whole", () => {
    const ours = [
      EXPIRED,
      interruptedText({ step: 2, total: 3, tool: "github__create_issue", inFlightTool: "github__create_issue", inFlightStep: 2 }),
      interruptedText({ step: 3, total: 3, tool: "linear__search_issues", inFlightTool: null, inFlightStep: null }),
    ];
    for (const text of ours) {
      const view = pillView(withJobs([job("failed", { result: text })]));
      expect(view.items[0]?.detail).toBe(text);
    }
  });

  it("the live case — a stopped-chain message of a few hundred characters — is not cut at all", () => {
    const message =
      "Could not confirm the message to #fun. It may have been sent. Check Slack before trying again. " +
      "I'd already done step 1 of 2 (create the GitHub issue), but step 2 didn't finish.";
    expect(pillView(withJobs([job("failed", { result: message })])).items[0]?.detail).toBe(message);
  });

  it("something longer is cut at a word and ends with an ellipsis — never mid-word", () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`);
    const cut = clip(words.join(" "), 420);
    expect(cut.length).toBeLessThanOrEqual(420);
    expect(cut.endsWith("…")).toBe(true);
    // Everything before the ellipsis is a run of WHOLE words from the original.
    const kept = cut.slice(0, -1).split(" ");
    expect(kept).toEqual(words.slice(0, kept.length));
  });

  it("at every limit from 6 to 80, the last word kept is a whole word", () => {
    // From 6: the first word is five letters, and below that there is no whole word to keep.
    const text = "Could not confirm the message to the channel. It may have been sent already.";
    const whole = new Set(text.split(" ").map((word) => word.replace(/[.,]+$/, "")));
    for (let max = 6; max <= 80; max += 1) {
      const cut = clip(text, max);
      expect(cut.length, `max ${max}`).toBeLessThanOrEqual(max);
      if (cut === text) continue;
      expect(cut.endsWith("…"), `max ${max}`).toBe(true);
      const last = cut.slice(0, -1).split(" ").at(-1) ?? "";
      expect(whole.has(last), `max ${max}: "${cut}"`).toBe(true);
    }
  });

  it("no dangling punctuation or space before the ellipsis", () => {
    expect(clip("It may have been sent. Check Slack before trying again.", 24)).toBe("It may have been sent…");
    expect(clip("one two, three four five six", 9)).toBe("one two…");
  });

  it("one word longer than the limit has no boundary: it is cut where it must be, still with an ellipsis", () => {
    const cut = clip("https://example.com/" + "a".repeat(600), 420);
    expect(cut.length).toBe(420);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("short text and exact-length text are untouched", () => {
    expect(clip("Slack said no.", 420)).toBe("Slack said no.");
    expect(clip("abcde", 5)).toBe("abcde");
  });
});

// --- Through the controller, and through the real hotkey handlers ---

function fakeWindow() {
  const bounds: { x: number; y: number; width: number; height: number }[] = [];
  const shapes: { x: number; y: number; width: number; height: number }[][] = [];
  const sent: PillView[] = [];
  let visible = false;
  const win: PillBrowserWindow = {
    setContentProtection: () => undefined,
    on: () => undefined,
    setBounds: (rect) => void bounds.push(rect),
    setShape: (rects) => void shapes.push(rects),
    showInactive: () => void (visible = true),
    hide: () => void (visible = false),
    isVisible: () => visible,
    isDestroyed: () => false,
    destroy: () => undefined,
    webContents: { send: (_channel, view) => void sent.push(view as PillView) },
  };
  return { win, bounds, shapes, sent };
}

async function world(options: { pointerOver?: () => boolean | null } = {}) {
  const clock = { now: T0 };
  let n = 0;
  const manager = new JobManager({ store: new InMemoryJobStore(), now: () => clock.now, newId: () => `job${(n += 1)}` });
  const settings = new InMemorySettings();
  const fake = fakeWindow();
  const workArea = { x: 0, y: 0, width: 1280, height: 672 };
  let loaded: () => void = () => undefined;
  const pillWindow = new PillWindow({
    create: () => fake.win,
    // Async, as loading a page is.
    load: () => new Promise<void>((resolve) => (loaded = resolve)),
    workArea: () => workArea,
  });
  const controller = new PillController({
    manager,
    settings,
    surface: pillWindow,
    playChime: () => undefined,
    isBusy: () => false,
    now: () => clock.now,
    ...(options.pointerOver === undefined ? {} : { pointerOver: options.pointerOver }),
  });
  const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  // A background job waiting on a confirm, parked the way the planner parks one.
  const waitingJob = async (instruction = "send these notes"): Promise<string> => {
    const id = manager.submit(instruction);
    const gate = manager.gateFor(id);
    await gate.admit({ tools: ["sendMessage"], statusOnly: false });
    manager.detachAttached("hotkey");
    await gate.enterStep({ tool: "sendMessage", index: 1, total: 1, foregroundOnly: false });
    void gate.beforeConfirm();
    await flush();
    return id;
  };
  const failedJob = (result: string): string => {
    const id = manager.submit("file this bug");
    manager.detachAttached("hotkey");
    manager.finish(id, "failed", result);
    return id;
  };
  await flush();
  return {
    clock, manager, settings, controller, pillWindow, fake, workArea, waitingJob, failedJob, flush,
    pageLoaded: async () => { loaded(); await flush(); },
    last: () => fake.sent.at(-1),
    anchor: () => { const b = fake.bounds.at(-1); return b === undefined ? null : [b.x + b.width / 2, b.y]; },
  };
}

describe("PillController: what closes an open list", () => {
  it("starts collapsed, a click opens it, a second click closes it", async () => {
    const w = await world();
    await w.waitingJob();
    await w.pageLoaded();
    expect(w.last()?.expanded).toBe(false);
    w.controller.onExpand(true);
    expect(w.last()?.expanded).toBe(true);
    w.controller.onExpand(false);
    expect(w.last()?.expanded).toBe(false);
  });

  // RE-JUSTIFIED AT M27. Was it.each(["review", "cancel"]) "a row's button closes it", with one
  // job — so for Cancel it could not tell "the button closes the list" from "the only row went".
  // Review… still closes it on purpose: asserted with the waiting job still listed afterwards
  // (resumed, running), so only the rule can have closed it. Cancel's cases are in
  // tests/pill.dismiss.test.ts, with the precondition that says which row it was.
  it("a row's Review… button closes it, with the row still listed", async () => {
    const w = await world();
    const id = await w.waitingJob();
    await w.pageLoaded();
    w.controller.onExpand(true);
    expect(w.controller.view().expanded).toBe(true);
    w.controller.onAction(id, "review");
    expect(w.controller.view().items.map((item) => item.id)).toEqual([id]);
    expect(w.controller.view().expanded).toBe(false);
  });

  // RE-JUSTIFIED AT M27. Was "Dismiss closes it (with another job still listed, so the pill
  // stays)" — M26's first live finding, pinned. The rule is reversed: with another job still
  // listed, the list STAYS OPEN, and is sent to the page open.
  it("Dismiss with another job still listed leaves it open (M27)", async () => {
    const w = await world();
    await w.waitingJob();
    const failed = w.failedJob("It broke.");
    await w.pageLoaded();
    w.controller.onExpand(true);
    w.controller.onAction(failed, "dismiss");
    expect(w.last()).toMatchObject({ mode: "needs-you", expanded: true });
    expect(w.last()?.items).toHaveLength(1);
  });

  it("Resume closes it", async () => {
    const w = await world();
    const id = w.manager.submit("add to my page");
    const gate = w.manager.gateFor(id);
    await gate.admit({ tools: ["addToPage"], statusOnly: false });
    w.manager.detachAttached("hotkey");
    void gate.enterStep({ tool: "addToPage", index: 1, total: 1, foregroundOnly: true });
    await w.flush();
    await w.pageLoaded();
    w.controller.onExpand(true);
    w.controller.onAction(id, "resume");
    // Resumed and back in front of the user — and the list is out of the way.
    expect(w.manager.isAttached(id)).toBe(true);
    expect(w.last()).toMatchObject({ mode: "running", expanded: false });
  });

  it("an action that was REFUSED or DROPPED does not close it", async () => {
    const w = await world();
    const id = await w.waitingJob();
    await w.pageLoaded();
    w.controller.onExpand(true);
    w.controller.onAction(id, "approve"); // no such action
    w.controller.onAction("nope", "cancel"); // no such job
    w.controller.onAction(id, "dismiss"); // not offered while waiting
    expect(w.last()?.expanded).toBe(true);
  });

  it("a job entering needs-you or failing while collapsed leaves it collapsed", async () => {
    const w = await world();
    await w.waitingJob("first");
    await w.pageLoaded();
    await w.waitingJob("second");
    w.failedJob("It broke.");
    // RE-JUSTIFIED AT M39d (was M27's counted label): "+2" shows the second waiting job and the
    // failure both ARRIVED while collapsed, and the notch still names a waiting one.
    expect(w.last()).toMatchObject({ expanded: false, compact: { word: "Needs your OK", more: 2 } });
  });

  it("the idle timer runs off the controller's tick: open, pointer leaves, HOVER_CLOSE_MS, closed", async () => {
    const w = await world();
    await w.waitingJob();
    await w.pageLoaded();
    w.controller.onHover(true);
    w.controller.onExpand(true);
    w.controller.onHover(false);
    w.clock.now += HOVER_CLOSE_MS - 1;
    w.controller.tick();
    expect(w.last()?.expanded).toBe(true);
    w.clock.now += 1;
    w.controller.tick();
    expect(w.last()?.expanded).toBe(false);
  });

  it("a re-enter through the controller cancels it", async () => {
    const w = await world();
    await w.waitingJob();
    await w.pageLoaded();
    w.controller.onHover(true);
    w.controller.onExpand(true);
    w.controller.onHover(false);
    w.clock.now += HOVER_CLOSE_MS - 1;
    w.controller.onHover(true);
    w.clock.now += 60_000;
    w.controller.tick();
    expect(w.last()?.expanded).toBe(true);
  });

  it("THE OS POINTER CORRECTS A MISSED mouseleave: the page said 'inside' and never said otherwise", async () => {
    let over = true;
    const w = await world({ pointerOver: () => over });
    await w.waitingJob();
    await w.pageLoaded();
    w.controller.onHover(true);
    w.controller.onExpand(true);
    over = false; // the pointer left; the window was resizing and no mouseleave arrived
    w.controller.tick(); // the tick notices, and the countdown starts
    w.clock.now += HOVER_CLOSE_MS;
    w.controller.tick();
    expect(w.last()?.expanded).toBe(false);
  });

  it("drops a hover or a height that is not what it should be", async () => {
    const w = await world();
    await w.waitingJob();
    await w.pageLoaded();
    w.controller.onExpand(true);
    const before = JSON.stringify(w.last());
    for (const bad of ["yes", 1, null, undefined, {}]) w.controller.onHover(bad);
    for (const bad of ["300", -1, 0, Number.NaN, 1e9, null]) w.controller.onContentHeight(bad);
    expect(JSON.stringify(w.last())).toBe(before);
  });

  // RE-JUSTIFIED AT M39d: the anchor is the work area's top centre, not its bottom-right corner.
  it("the window is resized to the measured content and its top centre never moves", async () => {
    const w = await world();
    await w.waitingJob();
    await w.pageLoaded();
    const anchor = [w.workArea.width / 2, 0];
    expect(w.anchor()).toEqual(anchor);
    const compactBounds = w.fake.bounds.at(-1);
    expect(compactBounds?.height).toBe(JOBS_NOTCH_HEIGHT);

    w.controller.onExpand(true);
    expect(w.anchor()).toEqual(anchor);
    const estimated = w.fake.bounds.at(-1)?.height;

    w.controller.onContentHeight(263); // the page measured a long, wrapped message
    expect(w.fake.bounds.at(-1)).toMatchObject({ width: JOBS_LIST_WIDTH, height: 263 });
    expect(w.fake.bounds.at(-1)?.height).not.toBe(estimated);
    expect(w.anchor()).toEqual(anchor);
    // The page is sent the height main used, so it does not report the same one again.
    expect(w.last()?.contentHeight).toBe(263);

    w.controller.collapse();
    expect(w.fake.bounds.at(-1)?.height).toBe(JOBS_NOTCH_HEIGHT);
    expect(w.anchor()).toEqual(anchor);
  });

  it("NOT PERSISTED: opening the list writes nothing to settings, and a new controller over the same settings starts collapsed", async () => {
    const w = await world();
    await w.waitingJob();
    await w.pageLoaded();
    const writes: string[] = [];
    const set = w.settings.set.bind(w.settings);
    w.settings.set = (key: string, value: string): void => {
      writes.push(key);
      set(key, value);
    };
    w.controller.onExpand(true);
    w.controller.onHover(false);
    w.controller.onContentHeight(250);
    expect(writes).toEqual([]);

    // "Restart": a second controller, same settings store, same job records.
    const views: PillView[] = [];
    new PillController({
      manager: w.manager,
      settings: w.settings,
      surface: { render: (view) => void views.push(view) },
      playChime: () => undefined,
      isBusy: () => false,
      now: () => w.clock.now,
    });
    expect(views.at(-1)).toMatchObject({ mode: "needs-you", expanded: false });
  });
});

describe("THE REAL WIRING: an accepted hotkey press collapses an open pill", () => {
  // main.ts's own composition: the hotkey handlers' `detach` hook is `startingSomethingElse`,
  // which detaches the attached job AND collapses the pill.
  async function wired(options: { confirmPending?: boolean } = {}) {
    const w = await world();
    const startingSomethingElse = createStartingSomethingElse({ jobs: w.manager, pill: () => w.controller });
    const events: string[] = [];
    const press = createOnInstructionHotkey({
      shell: {
        isConfirmPending: () => options.confirmPending === true,
        isAskPending: () => false,
        focusAsk: () => undefined,
        refocusCapture: () => false,
        narrate: (text) => void events.push(`narrate:${text}`),
        showInput: () => {
          events.push("showInput");
          return Promise.resolve("");
        },
        clearPointer: () => undefined,
        beginScreenCapture: () => {},
        submitSpoken: () => false,
        snapshotPointTarget: () => Promise.resolve(),
      },
      dictation: null,
      voice: null,
      speech: null,
      chain: { isRunning: () => w.manager.attachedBlocks() },
      detach: startingSomethingElse,
      runInstruction: () => Promise.resolve(),
    });
    return { w, press, events, startingSomethingElse };
  }

  it("the instruction hotkey: list open -> press -> list closed, and the bar opens", async () => {
    const { w, press, events } = await wired();
    await w.waitingJob();
    await w.pageLoaded();
    w.controller.onExpand(true);
    expect(w.last()?.expanded).toBe(true);

    press();
    await w.flush();
    expect(w.last()?.expanded).toBe(false);
    expect(events).toContain("showInput");
    // And it stays closed for the instruction that follows and the job it becomes.
    await w.waitingJob("the next instruction");
    expect(w.last()).toMatchObject({ expanded: false, compact: { word: "Needs your OK", more: 1 } });
  });

  it("a BLOCKED press changes nothing: with a confirm waiting, the list stays as it was", async () => {
    const { w, press, events } = await wired({ confirmPending: true });
    await w.waitingJob();
    await w.pageLoaded();
    w.controller.onExpand(true);
    press();
    await w.flush();
    expect(events.some((event) => event.startsWith("narrate:"))).toBe(true);
    expect(w.last()?.expanded).toBe(true);
  });

  it("the dictation hotkey collapses it too, and a blocked one does not", async () => {
    const { w, startingSomethingElse } = await wired();
    await w.waitingJob();
    await w.pageLoaded();
    let busy = "capturing";
    const dictate = createOnDictateHotkey({ begin: () => Promise.resolve() }, { getState: () => busy }, startingSomethingElse);

    w.controller.onExpand(true);
    dictate(); // blocked: the bar is mid-capture
    expect(w.last()?.expanded).toBe(true);

    busy = "idle";
    dictate();
    expect(w.last()?.expanded).toBe(false);
  });

  // M32. What Escape does to an open list. With the bar HIDDEN the app holds no Escape at all
  // (WindowsShell registers it only while the bar is visible — tests/WindowsShell.capture.test.ts),
  // so the key goes to the app in front and nothing here can see it. With the bar visible, the one
  // thing Escape does to jobs is `escapeAttached()` (main.ts) — and that leaves the list as it was.
  // Whether the real OS hands Escape to the front app is for a person (M32 checklist, H4).
  it.each([
    ["before its first step (cancelled)", false],
    ["after it started (sent to the background)", true],
  ])("Escape on the attached job %s leaves an open list open", async (_name, started) => {
    const { w } = await wired();
    await w.waitingJob();
    await w.pageLoaded();
    const attached = w.manager.submit("summarize this");
    if (started) {
      // Started = entered its first step (JobManager.enterStep), not merely admitted.
      const gate = w.manager.gateFor(attached);
      await gate.admit({ tools: ["summarize"], statusOnly: false });
      await gate.enterStep({ tool: "summarize", index: 1, total: 1, foregroundOnly: false });
    }
    w.controller.onExpand(true);
    expect(w.last()?.expanded).toBe(true);

    const did = w.manager.escapeAttached();
    await w.flush();
    // The precondition: Escape really did something to a job.
    expect(did).toBe(started ? "detached" : "cancelled");
    expect(w.last()?.expanded).toBe(true);
  });

  it("the same press still detaches the job that had the bar", async () => {
    const { w, press } = await wired();
    const attached = w.manager.submit("summarize this");
    await w.manager.gateFor(attached).admit({ tools: ["summarize"], statusOnly: false });
    press();
    await w.flush();
    expect(w.manager.get(attached)).toMatchObject({ attached: false, background: true });
  });

  it("before the pill exists there is nothing to collapse, and the press is unharmed", () => {
    const manager = new JobManager({ store: new InMemoryJobStore() });
    const starting = createStartingSomethingElse({ jobs: manager, pill: () => null });
    expect(() => starting("hotkey")).not.toThrow();
  });
});
