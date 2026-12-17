import { describe, expect, it } from "vitest";
import { JobManager } from "../src/core/jobs/JobManager.ts";
import type { JobView } from "../src/core/jobs/JobManager.ts";
import { InMemoryJobStore } from "../src/core/jobs/JobStore.ts";
import { FOREGROUND_BUSY } from "../src/core/jobs/messages.ts";
import {
  initialPillState,
  JOBS_LIST_WIDTH,
  JOBS_NOTCH_DOT_WIDTH,
  JOBS_NOTCH_FULL_WIDTH,
  JOBS_NOTCH_HEIGHT,
  jobsNotchBounds,
  jobsNotchSize,
  jobsNotchWindow,
  LABEL_MS,
  pillView,
  PULSE_MS,
  reducePill,
} from "../src/core/jobs/pill.ts";
import { SHOULDER } from "../src/core/notch/shape.ts";
import type { PillState, PillView, Rect } from "../src/core/jobs/pill.ts";
import { CHIME_MUTED, InMemorySettings, readFlag } from "../src/core/settings.ts";
import { PillController } from "../src/main/pill/PillController.ts";
import { PILL_WINDOW_OPTIONS, PillWindow } from "../src/main/pill/PillWindow.ts";
import type { PillBrowserWindow, PillWindowOptions } from "../src/main/pill/PillWindow.ts";

// The status pill (M23): what it shows, where it goes, how its window is built, and what its
// buttons may do. Everything here is decided in code that imports no electron, so all of it is
// asserted against plain data and a fake window.

const T0 = 1_000_000;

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

const withJobs = (jobs: JobView[], now = T0, from: PillState = initialPillState(false, T0)): PillState =>
  reducePill(from, { type: "jobs", jobs, now });

describe("the pill's state reducer", () => {
  it("nothing to show: hidden", () => {
    expect(pillView(initialPillState(false, T0))).toMatchObject({ mode: "hidden", items: [], pulse: false });
  });

  // RE-JUSTIFIED AT M39d. Was "3 running" (M27's counted label). The compact notch names ONE
  // job, by a verb for its tool with a spinner, and counts the rest as "+N".
  it("running: a spinner and the top job's verb, and +N for the others", () => {
    const view = pillView(withJobs([job("running"), job("running"), job("queued")]));
    expect(view).toMatchObject({ mode: "running", compact: { word: "Sending", spinner: true, more: 2, tone: "working" } });
  });

  // RE-JUSTIFIED AT M39d. Was the M27 label "1 needs you · 1 didn't finish · 1 running · 1 done".
  // "Outranks" now means the waiting job is the ONE the compact notch names, in amber, whatever
  // order the jobs arrive in; every other job is in "+N".
  it("needs-you is amber and outranks everything else: it is the job the notch names", () => {
    const view = pillView(withJobs([job("running"), job("failed"), job("needs-you"), job("done")]));
    expect(view).toMatchObject({ mode: "needs-you", compact: { word: "Needs your OK", tone: "amber", spinner: false, more: 3 } });
    expect(pillView(withJobs([job("needs-you"), job("needs-you")])).compact?.more).toBe(1);
    // At the screen: its own word.
    const atScreen = job("needs-you", { waitingFor: "foreground-only" });
    expect(pillView(withJobs([atScreen])).compact?.word).toBe("Needs you");
  });

  // Title corrected when the rule changed: it stays while UNSEEN (this job never is), not
  // "until acknowledged" — once seen it also clears after an hour (tests/pill.lifecycle.test.ts).
  // RE-JUSTIFIED AT M27: it pinned "1 didn't finish" with a job running beside it; the running
  // job is now counted too, after the failure, and the colour is still the failure's.
  // RE-JUSTIFIED AT M39d: the label is now the failed job's red word and "+1" for the running one.
  it("failed outranks running, and an unseen one stays however long that takes; a dismissed one is gone", () => {
    const failed = job("failed", { result: "Slack said no." });
    const state = withJobs([job("running"), failed]);
    expect(pillView(state)).toMatchObject({ mode: "failed", compact: { word: "Didn't work", tone: "red", more: 1 } });
    const muchLater = reducePill(state, { type: "tick", now: T0 + 6 * 60 * 60 * 1000 });
    expect(pillView(muchLater).mode).toBe("failed");
    // Acknowledged: gone.
    expect(pillView(withJobs([{ ...failed, acknowledged: true }])).mode).toBe("hidden");
  });

  // RE-JUSTIFIED AT M39d: each now has its own red word, so the two are told apart.
  it("interrupted and expired are shown like failures: each is something that did not happen", () => {
    expect(pillView(withJobs([job("interrupted")]))).toMatchObject({ mode: "failed", compact: { word: "Interrupted", tone: "red" } });
    expect(pillView(withJobs([job("expired")]))).toMatchObject({ mode: "failed", compact: { word: "Expired", tone: "red" } });
    expect(pillView(withJobs([job("expired"), job("interrupted")])).compact?.more).toBe(1);
  });

  // RE-JUSTIFIED AT M26. Was "done fades: shown, then gone, with no click" (8 s). A done job now
  // waits to be seen: with no click it stays, labelled with how many there are.
  // RE-JUSTIFIED AT M39d. The design's "a finished job peeks for 4 s, then folds away" is the
  // LABEL's fold: "Answer ready" in full for LABEL_MS, then the icon and a dot. The notch itself
  // stays until the job is seen (M26's live finding), which is what the second half pins.
  it("done stays until seen: 'Answer ready' peeks for 4 s, then folds to a dot, and is still there long after", () => {
    const state = withJobs([job("done", { result: "Sent." })]);
    expect(pillView(state)).toMatchObject({ mode: "done", compact: { word: "Answer ready", tone: "blue", full: true } });
    const peekOver = reducePill(state, { type: "tick", now: T0 + LABEL_MS });
    expect(pillView(peekOver)).toMatchObject({ mode: "done", compact: { full: false } });
    const later = reducePill(state, { type: "tick", now: T0 + 24 * 60 * 60 * 1000 });
    expect(pillView(later)).toMatchObject({ mode: "done", compact: { word: "Answer ready", full: false } });
  });

  // The rule changed (it used to fade like a finished job): the user cancelled it themselves,
  // so there is nothing to tell them. tests/pill.lifecycle.test.ts has every state's rule.
  // RE-JUSTIFIED AT M27: only BEFORE ANY STEP RAN. One cancelled after a step ran is shown.
  it("a job cancelled before any step ran is not shown at all, not even for the done-fade", () => {
    expect(pillView(withJobs([job("cancelled", { stepsRun: 0 })])).mode).toBe("hidden");
    // The contrast, so "hidden" above is the rule and not an empty harness: done IS shown...
    expect(pillView(withJobs([job("done")])).mode).toBe("done");
    // ...and so is a job cancelled after a step ran.
    expect(pillView(withJobs([job("cancelled", { stepsRun: 1 })])).mode).toBe("failed");
  });

  it("never shows a status question, an attached-only job, or a dismissed one", () => {
    const view = pillView(
      withJobs([
        job("running", { kind: "status" }),
        job("running", { background: false, attached: true }),
        job("failed", { acknowledged: true }),
      ]),
    );
    expect(view.mode).toBe("hidden");
  });

  it("PULSES when a job starts waiting, then holds steady amber", () => {
    const waiting = job("needs-you");
    const state = withJobs([waiting]);
    expect(pillView(state)).toMatchObject({ mode: "needs-you", pulse: true });

    const during = reducePill(state, { type: "tick", now: T0 + PULSE_MS - 1 });
    expect(pillView(during).pulse).toBe(true);
    const after = reducePill(state, { type: "tick", now: T0 + PULSE_MS });
    expect(pillView(after)).toMatchObject({ mode: "needs-you", pulse: false });
  });

  it("does not pulse again because the same waiting job was re-sent", () => {
    const waiting = job("needs-you");
    let state = withJobs([waiting]);
    state = reducePill(state, { type: "tick", now: T0 + PULSE_MS });
    state = reducePill(state, { type: "jobs", jobs: [{ ...waiting, lines: ["a new line"] }], now: T0 + PULSE_MS + 50 });
    expect(pillView(state).pulse).toBe(false);
  });

  it("pulses again when a SECOND job starts waiting", () => {
    const first = job("needs-you");
    let state = withJobs([first]);
    state = reducePill(state, { type: "tick", now: T0 + 10_000 });
    expect(pillView(state).pulse).toBe(false);
    state = reducePill(state, { type: "jobs", jobs: [first, job("needs-you")], now: T0 + 10_000 });
    expect(pillView(state).pulse).toBe(true);
  });

  it("a pulse does not outlive the wait it was for", () => {
    const waiting = job("needs-you");
    let state = withJobs([waiting]);
    state = reducePill(state, { type: "jobs", jobs: [{ ...waiting, state: "running", waitingFor: null }], now: T0 + 100 });
    expect(pillView(state)).toMatchObject({ mode: "running", pulse: false });
  });

  it("rows: waiting first, then what did not finish, then the rest — each with only its own buttons", () => {
    const view = pillView(
      withJobs([
        job("running", { id: "run", tool: "summarize", step: 1, total: 2 }),
        job("failed", { id: "fail", result: "Slack said no." }),
        job("needs-you", { id: "ok", waitingFor: "confirm", step: 2, total: 3 }),
        job("needs-you", { id: "screen", waitingFor: "foreground-only", tool: "addToPage" }),
        job("queued", { id: "q" }),
        job("done", { id: "done", result: "Sent." }),
      ]),
    );
    // RE-JUSTIFIED AT M39d: an ended row now offers Open before its × (dismiss). The waiting and
    // running rows are unchanged: their × is cancel, drawn as a × by the page.
    expect(view.items.map((item) => [item.id, item.actions])).toEqual([
      ["ok", ["review", "cancel"]],
      ["screen", ["resume", "cancel"]],
      ["fail", ["open", "dismiss"]],
      ["run", ["cancel"]],
      ["q", ["cancel"]],
      ["done", ["open", "dismiss"]],
    ]);
    // And each row names its app, for its icon.
    expect(Object.fromEntries(view.items.map((item) => [item.id, item.service]))).toMatchObject({
      ok: "slack",
      screen: "notion",
      run: "app",
    });
    const detail = Object.fromEntries(view.items.map((item) => [item.id, item.detail]));
    expect(detail["ok"]).toBe("Needs your OK — Step 2 of 3 · sendMessage");
    expect(detail["screen"]).toBe("Needs you at the screen — addToPage");
    expect(detail["fail"]).toBe("Slack said no.");
    expect(detail["run"]).toBe("Running — Step 1 of 2 · summarize");
    expect(detail["q"]).toBe("Queued — starts when a running job finishes");
  });

  it("no row ever offers an 'approve': the only way to a yes is the dialog 'review' opens", () => {
    const view = pillView(withJobs([job("needs-you"), job("running"), job("failed"), job("done"), job("queued")]));
    const offered = new Set(view.items.flatMap((item) => item.actions));
    expect([...offered].sort()).toEqual(["cancel", "dismiss", "open", "review"]);
  });

  // RE-JUSTIFIED when the rule changed (the list must always start collapsed). This test used
  // to be titled "expand and mute are remembered", and it stopped at "a hidden pill is not
  // drawn expanded" — which was true while the flag underneath stayed set, so the pill came
  // back OPEN for the next job. It now asserts the flag itself is gone. Mute IS remembered;
  // the list being open is not. The full set of rules is in tests/pill.collapse.test.ts.
  it("mute is remembered; the open list is not — when the pill empties, it is closed for good", () => {
    let state = withJobs([job("running")]);
    state = reducePill(state, { type: "expand", expanded: true, now: T0 });
    state = reducePill(state, { type: "mute", muted: true });
    expect(pillView(state)).toMatchObject({ expanded: true, muted: true });
    state = reducePill(state, { type: "jobs", jobs: [], now: T0 });
    expect(pillView(state)).toMatchObject({ mode: "hidden", expanded: false, muted: true });
    expect(state.expanded).toBe(false);
    // The next job arrives: the pill is back, and it is collapsed.
    state = reducePill(state, { type: "jobs", jobs: [job("running")], now: T0 + 1000 });
    expect(pillView(state)).toMatchObject({ mode: "running", expanded: false });
  });

  it("titles are one short line; details are one line of up to 420 characters", () => {
    const view = pillView(
      withJobs([job("failed", { instruction: `a\nvery ${"long ".repeat(40)}instruction`, result: "x".repeat(900) })]),
    );
    expect(view.items[0]?.title.length).toBeLessThanOrEqual(64);
    expect(view.items[0]?.title).not.toContain("\n");
    expect(view.items[0]?.detail.length).toBeLessThanOrEqual(420);
  });
});

// RE-WRITTEN AT M39d. Was "pillBounds — bottom-right of the work area". The jobs notch sits at the
// TOP CENTRE of the work area, against its top edge, exactly where the island goes, so the
// island covers it (M39a change 4). The DIP, scale and second-monitor cases are kept: they are
// the same hazards at a new place.
describe("jobsNotchBounds — top centre of the work area, in DIP", () => {
  const size = { width: 308, height: 34 };

  it("sits centred against the work area's top edge", () => {
    expect(jobsNotchBounds({ x: 0, y: 0, width: 1920, height: 1032 }, size)).toEqual({
      x: (1920 - 308) / 2,
      y: 0,
      width: 308,
      height: 34,
    });
  });

  it("is centred exactly as the island is, so the island covers it", async () => {
    const { islandBounds } = await import("../src/core/island.ts");
    for (const workArea of [
      { x: 0, y: 0, width: 1280, height: 672 },
      { x: 0, y: 0, width: 1281, height: 672 },
      { x: -1919, y: 48, width: 1919, height: 1000 },
    ]) {
      const jobs = jobsNotchBounds(workArea, size);
      const island = islandBounds(workArea, { width: 448, height: 44 });
      expect(jobs.x).toBeGreaterThanOrEqual(island.x);
      expect(jobs.x + jobs.width).toBeLessThanOrEqual(island.x + island.width);
      expect(jobs.y).toBe(island.y);
    }
  });

  it("ACROSS SCALE FACTORS: the same panel at 100%, 125%, 150% and 200% is four different work areas, and each is answered in its own DIP", () => {
    const panels = [
      { scale: 1, workArea: { x: 0, y: 0, width: 1920, height: 1032 } },
      { scale: 1.25, workArea: { x: 0, y: 0, width: 1536, height: 816 } },
      { scale: 1.5, workArea: { x: 0, y: 0, width: 1280, height: 672 } },
      { scale: 2, workArea: { x: 0, y: 0, width: 960, height: 492 } },
    ];
    for (const { scale, workArea } of panels) {
      const bounds = jobsNotchBounds(workArea, size);
      expect(bounds.x * 2 + bounds.width, `scale ${scale}`).toBe(workArea.width);
      expect(bounds.y, `scale ${scale}`).toBe(0);
      // The same DIP size at every scale: nothing multiplied it.
      expect(bounds.width).toBe(308);
      expect(bounds.height).toBe(34);
    }
  });

  it("takes no scale factor at all — there is no parameter to pass one in", () => {
    expect(jobsNotchBounds.length).toBe(2); // workArea, size
  });

  it("a second monitor to the LEFT and ABOVE, or a taskbar at the top: the work area's origin is carried through", () => {
    expect(jobsNotchBounds({ x: -1920, y: -200, width: 1920, height: 1040 }, size)).toEqual({
      x: -1920 + (1920 - 308) / 2,
      y: -200,
      width: 308,
      height: 34,
    });
    expect(jobsNotchBounds({ x: 0, y: 48, width: 1280, height: 672 }, size).y).toBe(48);
  });

  it("a window larger than the work area is shrunk to fit, not hung over the edge", () => {
    expect(jobsNotchBounds({ x: 100, y: 100, width: 300, height: 200 }, { width: 360, height: 440 })).toEqual({
      x: 100,
      y: 100,
      width: 300,
      height: 200,
    });
  });

  it("fractional work areas and sizes come out as whole pixels", () => {
    const bounds = jobsNotchBounds({ x: 0.5, y: 0.25, width: 1279.6, height: 671.7 }, { width: 308.4, height: 34.2 });
    for (const value of Object.values(bounds)) expect(Number.isInteger(value)).toBe(true);
  });

  it("jobsNotchSize: the full label, then the dot; open grows with the rows and stops at a ceiling", () => {
    const row = { id: "a", title: "", state: "running", detail: "", actions: [], service: "app" as const };
    const compact = { service: "app" as const, word: "Working", tone: "working" as const, spinner: true, more: 0 };
    // The window is exactly the shape: the body and its two shoulders.
    expect(jobsNotchSize({ expanded: false, items: [row], compact: { ...compact, full: true } })).toEqual({
      width: JOBS_NOTCH_FULL_WIDTH + 2 * SHOULDER,
      height: JOBS_NOTCH_HEIGHT,
    });
    expect(jobsNotchSize({ expanded: false, items: [row], compact: { ...compact, full: false } })).toEqual({
      width: JOBS_NOTCH_DOT_WIDTH + 2 * SHOULDER,
      height: JOBS_NOTCH_HEIGHT,
    });
    const one = jobsNotchSize({ expanded: true, items: [row], compact: { ...compact, full: false } });
    const three = jobsNotchSize({ expanded: true, items: [row, row, row], compact: { ...compact, full: false } });
    expect(one.width).toBe(JOBS_LIST_WIDTH);
    expect(three.height).toBeGreaterThan(one.height);
    expect(jobsNotchSize({ expanded: true, items: Array(40).fill(row), compact: null }).height).toBe(440);
    // A measured height wins over the estimate.
    expect(jobsNotchSize({ expanded: true, items: [row], compact: null, contentHeight: 222 }).height).toBe(222);
  });
});

// A fake BrowserWindow that records everything done to it, in order.
function fakeWindow() {
  const calls: string[] = [];
  const sent: { channel: string; args: unknown[] }[] = [];
  let visible = false;
  let destroyed = false;
  // A real BrowserWindow emits "show" when it is shown (showInactive included); so does this.
  const onShow: (() => void)[] = [];
  const win: PillBrowserWindow & { calls: string[]; sent: typeof sent; bounds: Rect[]; shapes: Rect[][] } = {
    calls,
    sent,
    bounds: [],
    shapes: [],
    setContentProtection: (enable) => void calls.push(`setContentProtection(${enable})`),
    on: (_event, listener) => void onShow.push(listener),
    setBounds: (bounds) => {
      calls.push("setBounds");
      win.bounds.push(bounds);
    },
    setShape: (rects) => {
      calls.push("setShape");
      win.shapes.push(rects);
    },
    showInactive: () => {
      calls.push("showInactive");
      visible = true;
      for (const listener of onShow) listener();
    },
    hide: () => {
      calls.push("hide");
      visible = false;
    },
    isVisible: () => visible,
    isDestroyed: () => destroyed,
    destroy: () => {
      calls.push("destroy");
      destroyed = true;
    },
    webContents: { send: (channel, ...args) => void sent.push({ channel, args }) },
  };
  return win;
}

const VIEW: PillView = {
  mode: "running",
  compact: { service: "app", word: "Working", tone: "working", spinner: true, more: 0, full: true },
  pulse: false,
  expanded: false,
  muted: false,
  items: [],
};
const WORK_AREA = { x: 0, y: 0, width: 1280, height: 672 };

function windowHarness() {
  const created: { options: PillWindowOptions; win: ReturnType<typeof fakeWindow> }[] = [];
  // M39e: each time the window is SHOWN, main raises an open confirm back over it.
  const raised: string[] = [];
  // ASYNC, like the real thing: `loadFile` resolves when the page has loaded, never in the
  // same tick. A synchronous fake could not tell "sent before the page existed" from "sent".
  let finishLoad: () => void = () => undefined;
  const pill = new PillWindow({
    create: (options) => {
      const win = fakeWindow();
      created.push({ options, win });
      return win;
    },
    load: () =>
      new Promise<void>((resolve) => {
        finishLoad = resolve;
      }),
    workArea: () => WORK_AREA,
    afterShow: () => {
      raised.push(`after ${created.at(-1)?.win.calls.filter((call) => call === "showInactive").length ?? 0} shows`);
    },
  });
  const loaded = async (): Promise<void> => {
    finishLoad();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { pill, created, loaded, raised };
}

describe("the pill's window (a fake BrowserWindow)", () => {
  it("creates no window at all until there is something to show", () => {
    const { pill, created } = windowHarness();
    pill.render({ ...VIEW, mode: "hidden" });
    expect(created).toEqual([]);
    expect(pill.window()).toBeNull();
  });

  it("is created NON-FOCUSABLE, hidden, frameless, on top and off the taskbar", () => {
    const { pill, created } = windowHarness();
    pill.render(VIEW);
    expect(created[0]?.options).toEqual(PILL_WINDOW_OPTIONS);
    // Spelled out, so loosening any one of them fails here by name.
    expect(created[0]?.options.focusable).toBe(false);
    expect(created[0]?.options.show).toBe(false);
    expect(created[0]?.options.frame).toBe(false);
    expect(created[0]?.options.alwaysOnTop).toBe(true);
    expect(created[0]?.options.skipTaskbar).toBe(true);
    expect(created[0]?.options.resizable).toBe(false);
    expect(created[0]?.options.movable).toBe(false);
  });

  // RE-JUSTIFIED AT M36. This test used to assert only that protection was set BEFORE the first
  // show — and on Electron 33 that call is silently lost (scripts/screen-talk-recon.cjs: a window
  // protected that way is 97% captured). The test pinned the very order that did nothing. Now:
  // set at creation AND again right after every show, which is the call that takes effect.
  it("turns CONTENT PROTECTION on at creation, and again every time it is shown", () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    const win = created[0]?.win;
    expect(win?.calls[0]).toBe("setContentProtection(true)");
    return loaded().then(() => {
      const calls = win?.calls ?? [];
      const shows = calls.flatMap((call, i) => (call === "showInactive" ? [i] : []));
      expect(shows.length).toBeGreaterThan(0);
      for (const at of shows) expect(calls[at + 1]).toBe("setContentProtection(true)");
    });
  });

  // M42b. What is sent to a page that has not loaded is lost (scripts/crash-recon.cjs).
  it("its page crashes: nothing is sent until it is back, then the view as it is NOW, in the same window", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    await loaded();
    const win = created[0]!.win;
    const before = win.sent.length;
    pill.pageGone();
    pill.render({ ...VIEW, muted: true });
    expect(win.sent.length).toBe(before);
    pill.pageBack();
    expect(win.sent.slice(before)).toEqual([{ channel: "pill:view", args: [{ ...VIEW, muted: true }] }]);
    expect(created).toHaveLength(1);
  });

  it("is shown with showInactive and by no other means — the fake has no show() or focus() to call", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    await loaded();
    const win = created[0]?.win;
    expect(win?.calls.filter((call) => call === "showInactive")).toEqual(["showInactive"]);
    expect(win).not.toHaveProperty("show");
    expect(win).not.toHaveProperty("focus");
  });

  it("is not shown, and is sent nothing, until its page has loaded — then gets the LATEST view", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    const later: PillView = { ...VIEW, compact: { ...VIEW.compact!, more: 1 } };
    pill.render(later);
    const win = created[0]?.win;
    expect(win?.sent).toEqual([]);
    expect(win?.isVisible()).toBe(false);

    await loaded();
    expect(win?.sent).toEqual([{ channel: "pill:view", args: [later] }]);
    expect(win?.isVisible()).toBe(true);
  });

  it("a view that went hidden while the page was loading never flashes up", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    pill.render({ ...VIEW, mode: "hidden" });
    await loaded();
    expect(created[0]?.win.calls).not.toContain("showInactive");
  });

  // RE-JUSTIFIED AT M41 F2. Was "is placed with the pure position function": the window took each
  // width, so its left edge moved and the old picture flashed up to 118 off centre.
  const ROW: PillView["items"] = [{ id: "a", title: "t", state: "running", detail: "", actions: ["cancel"], service: "app" }];
  const DOT: PillView = { ...VIEW, compact: { ...VIEW.compact!, full: false } };
  const LIST: PillView = { ...VIEW, expanded: true, items: ROW, contentHeight: 200 };

  it("NEVER MOVES SIDEWAYS: label, dot and list are outlines inside one 360-wide place", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    await loaded();
    const win = created[0]?.win;
    win?.bounds.splice(0);
    win?.shapes.splice(0);
    for (const view of [VIEW, DOT, LIST]) pill.render(view);
    expect(win?.bounds).toEqual([
      { x: 460, y: 0, width: 360, height: 34 },
      { x: 460, y: 0, width: 360, height: 34 },
      { x: 460, y: 0, width: 360, height: 200 },
    ]);
    expect(win?.shapes).toEqual([
      [{ x: 26, y: 0, width: 308, height: 34 }],
      [{ x: 118, y: 0, width: 124, height: 34 }],
      [{ x: 0, y: 0, width: 360, height: 200 }],
    ]);
  });

  it("is outlined before it is shown, so it never appears at the last size", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    await loaded();
    const calls = created[0]?.win.calls ?? [];
    expect(calls.lastIndexOf("setShape")).toBeGreaterThan(-1);
    expect(calls.lastIndexOf("setShape")).toBeLessThan(calls.indexOf("showInactive"));
  });

  it("drawnBounds is what is drawn, not the wider window: what hovering and an outside press are judged by", async () => {
    const { pill, created, loaded } = windowHarness();
    expect(pill.drawnBounds()).toBeNull();
    pill.render(DOT);
    expect(pill.drawnBounds()).toBeNull(); // the page is still loading: nothing is on screen
    await loaded();
    expect(pill.drawnBounds()).toEqual({ x: 578, y: 0, width: 124, height: 34 });
    expect(created[0]?.win.bounds.at(-1)).toMatchObject({ x: 460, width: 360 }); // the window is wider
    pill.render(LIST);
    expect(pill.drawnBounds()).toEqual({ x: 460, y: 0, width: 360, height: 200 });
    pill.render({ ...VIEW, mode: "hidden" });
    expect(pill.drawnBounds()).toBeNull();
  });

  it("a display change sets the window and the outline again; hidden, it touches neither", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(DOT);
    await loaded();
    const win = created[0]?.win;
    const before = win?.calls.length ?? 0;
    pill.reposition();
    expect(win?.calls.slice(before)).toEqual(["setBounds", "setShape"]);
    expect(win?.shapes.at(-1)).toEqual([{ x: 118, y: 0, width: 124, height: 34 }]);
    pill.render({ ...VIEW, mode: "hidden" });
    const hidden = win?.calls.length ?? 0;
    pill.reposition();
    expect(win?.calls.length).toBe(hidden);
  });

  it("the window is as wide as the widest thing drawn in it, on a small display too", () => {
    for (const view of [VIEW, DOT, LIST]) {
      expect(jobsNotchSize(view).width).toBeLessThanOrEqual(jobsNotchWindow(WORK_AREA, jobsNotchSize(view)).width);
    }
    expect(jobsNotchWindow({ x: 10, y: 5, width: 300, height: 200 }, { width: 360, height: 440 })).toEqual({ x: 10, y: 5, width: 300, height: 200 });
  });

  it("hides when there is nothing to show, reuses the same window afterwards, and shows it inactive again", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    await loaded();
    pill.render({ ...VIEW, mode: "hidden" });
    expect(created[0]?.win.isVisible()).toBe(false);
    pill.render(VIEW);
    expect(created.length).toBe(1);
    expect(created[0]?.win.calls.filter((call) => call === "showInactive").length).toBe(2);
  });

  // M39e. Every always-on-top window shares one band on Windows, and the last shown wins: a jobs
  // notch shown while a question is up covered it at 6 of 9 points (scripts/own-confirm-recon.cjs).
  // So main is told after EACH show — and only a show, not a redraw of a window already up, which
  // does not change the order.
  it("tells main after every show, and only a show, so an open confirm is put back in front", async () => {
    const { pill, loaded, raised } = windowHarness();
    pill.render(VIEW);
    expect(raised).toEqual([]); // not shown yet: the page is loading
    await loaded();
    expect(raised).toEqual(["after 1 shows"]);
    pill.render({ ...VIEW, compact: { ...VIEW.compact!, more: 2 } });
    expect(raised).toEqual(["after 1 shows"]); // a redraw, not a show
    pill.render({ ...VIEW, mode: "hidden" });
    pill.render(VIEW);
    expect(raised).toEqual(["after 1 shows", "after 2 shows"]);
  });

  it("gives main its window, and is destroyed on dispose", async () => {
    const { pill, created, loaded } = windowHarness();
    pill.render(VIEW);
    await loaded();
    expect(pill.window()).toBe(created[0]?.win);
    pill.dispose();
    expect(created[0]?.win.calls).toContain("destroy");
    expect(pill.window()).toBeNull();
  });
});

function controllerHarness(options: { muted?: boolean; busy?: () => boolean; foregroundFree?: () => boolean } = {}) {
  const clock = { now: T0 };
  const settings = new InMemorySettings();
  if (options.muted === true) settings.set(CHIME_MUTED, "1");
  let n = 0;
  const manager = new JobManager({
    store: new InMemoryJobStore(),
    now: () => clock.now,
    newId: () => `job${(n += 1)}`,
    ...(options.foregroundFree === undefined ? {} : { foregroundFree: options.foregroundFree }),
  });
  const views: PillView[] = [];
  const world = { chimes: 0 };
  const controller = new PillController({
    manager,
    settings,
    surface: { render: (view) => void views.push(view) },
    playChime: () => (world.chimes += 1),
    isBusy: options.busy ?? (() => false),
    now: () => clock.now,
  });
  // A background job parked at a confirm, the way the planner would park it.
  const waitingJob = async (reason: "confirm" | "foreground-only" = "confirm"): Promise<{ id: string; answer: { value: unknown } }> => {
    const id = manager.submit("send these notes");
    const gate = manager.gateFor(id);
    await gate.admit({ tools: ["sendMessage"], statusOnly: false });
    manager.detachAttached("hotkey");
    const answer: { value: unknown } = { value: "PENDING" };
    if (reason === "confirm") {
      await gate.enterStep({ tool: "sendMessage", index: 1, total: 1, foregroundOnly: false });
      void gate.beforeConfirm().then((value) => (answer.value = value));
    } else {
      void gate.enterStep({ tool: "addToPage", index: 1, total: 1, foregroundOnly: true }).then((value) => (answer.value = value));
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { id, answer };
  };
  return { clock, settings, manager, views, world, controller, waitingJob, last: () => views[views.length - 1] };
}

describe("PillController — the pill's buttons, and the chime", () => {
  it("draws the job list as it changes, and nothing while nothing changes", async () => {
    const h = controllerHarness();
    await h.waitingJob();
    expect(h.last()).toMatchObject({ mode: "needs-you", compact: { word: "Needs your OK" } });
    const drawn = h.views.length;
    h.controller.tick();
    h.controller.tick();
    expect(h.views.length).toBe(drawn); // within the pulse: the view is identical, so no redraw
  });

  it("a job entering needs-you chimes once; the tick ends the pulse", async () => {
    const h = controllerHarness();
    await h.waitingJob();
    expect(h.world.chimes).toBe(1);
    expect(h.last()?.pulse).toBe(true);
    h.clock.now += PULSE_MS;
    h.controller.tick();
    expect(h.last()).toMatchObject({ mode: "needs-you", pulse: false });
    expect(h.world.chimes).toBe(1);
  });

  it("'review' lets the job go on to OPEN its dialog — it wakes the gate, and approves nothing", async () => {
    const h = controllerHarness();
    const { id, answer } = await h.waitingJob();
    h.controller.onAction(id, "review");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The planner is told "go, and you waited" — which makes it build the summary and ask the
    // shell for the dialog. Whether anything runs is still the dialog's answer.
    expect(answer.value).toEqual({ answer: "go", waited: true });
    expect(h.manager.takeConfirmPermit(id)).toBe("detached");
  });

  it("'cancel' stops a waiting job; 'dismiss' removes one that ended", async () => {
    const h = controllerHarness();
    const { id, answer } = await h.waitingJob();
    h.controller.onAction(id, "cancel");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answer.value).toEqual({ answer: "cancelled", waited: true });
    expect(h.manager.get(id)?.state).toBe("cancelled");
    // Cancelled by the user: it leaves the pill at once, with nothing to dismiss.
    expect(h.last()?.mode).toBe("hidden");

    // Dismiss is for a job that ended some other way.
    const failed = h.manager.submit("file this bug");
    h.manager.detachAttached("hotkey");
    h.manager.finish(failed, "failed", "It broke.");
    expect(h.last()?.mode).toBe("failed");
    h.controller.onAction(failed, "dismiss");
    expect(h.manager.get(failed)?.acknowledged).toBe(true);
    expect(h.last()?.mode).toBe("hidden");
  });

  it("drops anything the page should not be able to ask for", async () => {
    const h = controllerHarness();
    const { id, answer } = await h.waitingJob();
    const before = h.manager.get(id);
    for (const [rawId, rawAction] of [
      [id, "approve"], // there is no such action
      [id, "dismiss"], // not offered while it is waiting
      [id, "resume"], // this row offers "review", not "resume"
      ["no-such-job", "cancel"],
      [id, 42],
      [{ id }, "cancel"],
      [undefined, undefined],
    ] as const) {
      h.controller.onAction(rawId, rawAction);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.manager.get(id)).toEqual(before);
    expect(answer.value).toBe("PENDING");
    h.controller.onExpand("yes");
    h.controller.onMute(1);
    expect(h.last()).toMatchObject({ expanded: false, muted: false });
  });

  it("a stale click does nothing: the row no longer offers that action", async () => {
    const h = controllerHarness();
    const { id } = await h.waitingJob();
    h.controller.onAction(id, "review");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.manager.get(id)?.state).toBe("running");
    // A second click on "Review…" arriving late: the job is running now.
    h.controller.onAction(id, "review");
    expect(h.manager.get(id)?.state).toBe("running");
  });

  it("a foreground-only job cannot be resumed while the user is busy — and the pill says why, briefly", async () => {
    let free = false;
    const h = controllerHarness({ foregroundFree: () => free });
    const { id } = await h.waitingJob("foreground-only");
    h.controller.onAction(id, "resume");
    expect(h.manager.get(id)?.state).toBe("needs-you");
    expect(h.last()?.notice).toBe(FOREGROUND_BUSY);

    h.clock.now += 6_000;
    h.controller.tick();
    expect(h.last()?.notice ?? null).toBeNull();

    free = true;
    h.controller.onAction(id, "resume");
    expect(h.manager.get(id)).toMatchObject({ state: "running", attached: true });
  });

  it("the tick expires a wait that has gone on thirty minutes", async () => {
    const h = controllerHarness();
    const { id, answer } = await h.waitingJob();
    h.clock.now += 30 * 60 * 1000;
    h.controller.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.manager.get(id)?.state).toBe("expired");
    expect(answer.value).toEqual({ answer: "expired", waited: true });
    expect(h.last()).toMatchObject({ mode: "failed" });
  });

  it("MUTE is written to settings, starts from settings, and silences the chime", async () => {
    const h = controllerHarness();
    h.controller.onMute(true);
    expect(readFlag(h.settings, CHIME_MUTED)).toBe(true);
    await h.waitingJob();
    expect(h.world.chimes).toBe(0);
    expect(h.last()).toMatchObject({ muted: true, mode: "needs-you" }); // the pill still shows it

    // A new controller over the same settings — a restart — comes up muted.
    const restarted = controllerHarness({ muted: true });
    await restarted.waitingJob();
    expect(restarted.world.chimes).toBe(0);
    expect(restarted.last()?.muted).toBe(true);
  });

  it("the chime waits for the microphone, and the tick plays it once it is free", async () => {
    let busy = true;
    const h = controllerHarness({ busy: () => busy });
    await h.waitingJob();
    expect(h.world.chimes).toBe(0);
    h.controller.tick();
    expect(h.world.chimes).toBe(0);
    busy = false;
    h.controller.tick();
    expect(h.world.chimes).toBe(1);
    h.controller.tick();
    expect(h.world.chimes).toBe(1);
  });
});
