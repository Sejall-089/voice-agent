import { describe, expect, it } from "vitest";
import { JobManager } from "../src/core/jobs/JobManager.ts";
import type { JobView } from "../src/core/jobs/JobManager.ts";
import { InMemoryJobStore } from "../src/core/jobs/JobStore.ts";
import { CANCELLED_NOTHING_SENT } from "../src/core/jobs/messages.ts";
import {
  dismissAllTargets,
  initialPillState,
  JOBS_NOTCH_FULL_WIDTH,
  JOBS_NOTCH_HEIGHT,
  JOBS_NOTCH_START,
  JOBS_NOTCH_DOT_WIDTH,
  JOBS_NOTCH_UNDER_ISLAND,
  jobsNotchSize,
  jobsNotchFitsUnderIsland,
  LABEL_MS,
  NOTICE_MS,
  openedResult,
  pillView,
  reducePill,
  serviceOfTool,
  smallestIslandWindow,
} from "../src/core/jobs/pill.ts";
import type { PillState, PillView } from "../src/core/jobs/pill.ts";
import type { ResultLook } from "../src/core/notch/look.ts";
import { NOTCH_ROW, NOTCH_WIDTH_RANGE, SHOULDER } from "../src/core/notch/shape.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import { PillController } from "../src/main/pill/PillController.ts";

// M39d: the status pill becomes the jobs notch, a compact black notch at the top centre. It names
// ONE job — the most urgent — by its app's icon and a coloured word, and counts the rest as "+N".
// The full label shows for LABEL_MS after it changes, then folds to the icon and a dot. Hover
// opens the list (tests/pill.collapse.test.ts); a finished row's Open shows its result in the
// island; a row's × on a waiting job cancels it, and the sentence its run leaves is shown for a
// moment. M27's measured label (tests/pill.label.test.ts, deleted with its rule) is replaced by
// this; the cases of it that still apply are carried here.

const T0 = 6_000_000_000;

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
const tick = (state: PillState, now: number): PillState => reducePill(state, { type: "tick", now });

describe("the compact notch names the most urgent job", () => {
  // Carried from M27's "THE COLOUR IS THE TOP GROUP'S": every one of the fifteen ways the four
  // kinds can be present, handed over in REVERSE priority, so an answer that takes the first job
  // it is given is wrong here. Written from the design's order (Part A), not from the code's.
  it("for every combination present: the top kind's colour and word, and +N for the rest", () => {
    const order = [
      { mode: "needs-you", state: "needs-you" as const, word: "Needs your OK", tone: "amber" },
      { mode: "failed", state: "failed" as const, word: "Didn't work", tone: "red" },
      { mode: "running", state: "running" as const, word: "Sending", tone: "working" },
      { mode: "done", state: "done" as const, word: "Answer ready", tone: "blue" },
    ];
    for (let mask = 1; mask < 16; mask += 1) {
      const present = order.filter((_, index) => (mask & (1 << index)) !== 0);
      const view = pillView(withJobs([...present].reverse().map((kind) => job(kind.state))));
      const name = present.map((kind) => kind.mode).join("+");
      expect(view.mode, name).toBe(present[0]?.mode);
      expect(view.compact, name).toMatchObject({ word: present[0]?.word, tone: present[0]?.tone, more: present.length - 1 });
    }
  });

  it("a routine's finished run names the routine; waiting or failed, it says so as any job does", () => {
    const routine = { routineId: "r-1", instruction: "tell me the top AI news" };
    expect(pillView(withJobs([job("done", routine)])).compact).toMatchObject({ word: "Routine: tell me the top AI news", tone: "blue", full: true });
    expect(pillView(withJobs([job("done", { ...routine, instruction: "news ".repeat(60) })])).compact!.word.length).toBeLessThan(80);
    expect(pillView(withJobs([job("needs-you", routine)])).compact).toMatchObject({ word: "Needs your OK" });
    expect(pillView(withJobs([job("failed", routine)])).compact).toMatchObject({ word: "Didn't work" });
    expect(pillView(withJobs([job("done", { routineId: null })])).compact).toMatchObject({ word: "Answer ready" });
  });

  it("of two equally urgent, the one that changed most recently", () => {
    const older = job("running", { tool: "readEmail", updatedAt: T0 - 5_000 });
    const newer = job("running", { tool: "summarize", updatedAt: T0 });
    expect(pillView(withJobs([older, newer])).compact).toMatchObject({ word: "Summarizing", service: "app", more: 1 });
    expect(pillView(withJobs([newer, older])).compact).toMatchObject({ word: "Summarizing", service: "app", more: 1 });
  });

  // Carried from M27: a job cancelled before any step ran is in no count.
  it("CANCELLED BEFORE ANY STEP RAN IS NEVER COUNTED: not named, not in +N", () => {
    const cancelled = [job("cancelled"), job("cancelled"), job("cancelled")];
    expect(cancelled.every((one) => one.stepsRun === 0)).toBe(true);
    expect(pillView(withJobs([...cancelled, job("done")])).compact).toMatchObject({ word: "Answer ready", more: 0 });
    expect(pillView(withJobs(cancelled))).toMatchObject({ mode: "hidden", compact: null });
    // One cancelled AFTER a step ran is shown, red, as stopped partway.
    expect(pillView(withJobs([job("cancelled", { stepsRun: 1 })])).compact).toMatchObject({ word: "Stopped partway", tone: "red" });
  });

  it("a running job's verb comes from its tool, fixed in code; a cancelling one says so", () => {
    const words = (tool: string | null): string | undefined => pillView(withJobs([job("running", { tool })])).compact?.word;
    expect(words("sendReply")).toBe("Sending");
    expect(words("readEmail")).toBe("Reading");
    expect(words("draftReply")).toBe("Drafting");
    expect(words("createEvent")).toBe("Creating");
    expect(words("linear__create_issue")).toBe("Creating");
    expect(words("github__list_issues")).toBe("Reading");
    expect(words("tellTime")).toBe("Working");
    expect(words(null)).toBe("Working");
    expect(pillView(withJobs([job("running", { cancelRequested: true })])).compact).toMatchObject({ word: "Cancelling", spinner: true });
    expect(pillView(withJobs([job("queued")])).compact).toMatchObject({ word: "Queued", spinner: false });
  });

  it("which app a tool is about, for its icon: the registry's names and the connectors' prefixes", () => {
    expect(serviceOfTool("sendMessage")).toBe("slack");
    expect(serviceOfTool("sendReply")).toBe("gmail");
    expect(serviceOfTool("readEmail")).toBe("gmail");
    expect(serviceOfTool("moveEvent")).toBe("calendar");
    expect(serviceOfTool("addToPage")).toBe("notion");
    expect(serviceOfTool("pointAt")).toBe("pointing");
    expect(serviceOfTool("linear__create_issue")).toBe("linear");
    expect(serviceOfTool("github__get_issue")).toBe("github");
    expect(serviceOfTool("summarize")).toBe("app");
    expect(serviceOfTool(null)).toBe("app");
    // A name that only CONTAINS a connector's is not that connector.
    expect(serviceOfTool("notlinear__thing")).toBe("app");
  });
});

describe("the full label shows for 4 s after it changes, then folds to the icon and a dot", () => {
  it("a new job: full, then folded at exactly LABEL_MS", () => {
    expect(LABEL_MS).toBe(4_000);
    let state = withJobs([job("running")]);
    expect(pillView(state).compact?.full).toBe(true);
    state = tick(state, T0 + LABEL_MS - 1);
    expect(pillView(state).compact?.full).toBe(true);
    state = tick(state, T0 + LABEL_MS);
    expect(pillView(state).compact?.full).toBe(false);
  });

  it("A FINISHED JOB PEEKS: running → done shows 'Answer ready' in full for another 4 s", () => {
    const running = job("running", { id: "x" });
    let state = tick(withJobs([running]), T0 + 60_000);
    expect(pillView(state).compact?.full).toBe(false);
    state = withJobs([{ ...running, state: "done", result: "Sent." }], T0 + 60_000, state);
    expect(pillView(state).compact).toMatchObject({ word: "Answer ready", full: true });
    state = tick(state, T0 + 60_000 + LABEL_MS);
    expect(pillView(state)).toMatchObject({ mode: "done", compact: { full: false } });
  });

  it("a second job arriving changes '+N', and that is a change: full again", () => {
    const first = job("running");
    let state = tick(withJobs([first]), T0 + 10_000);
    state = withJobs([first, job("running")], T0 + 10_000, state);
    expect(pillView(state).compact).toMatchObject({ more: 1, full: true });
  });

  it("the same jobs re-sent are NOT a change: the fold is not undone", () => {
    const first = job("running");
    let state = tick(withJobs([first]), T0 + 10_000);
    state = withJobs([{ ...first }], T0 + 10_000, state);
    expect(pillView(state).compact?.full).toBe(false);
  });
});

describe("a notice: a sentence for a moment, which keeps the notch up after the last job left", () => {
  const notice = (state: PillState, now = T0): PillState =>
    reducePill(state, { type: "notice", text: CANCELLED_NOTHING_SENT, now });

  it("alone: grey, no icon, then gone after NOTICE_MS", () => {
    let state = notice(initialPillState(false, T0));
    expect(pillView(state)).toMatchObject({
      mode: "notice",
      compact: { service: null, word: CANCELLED_NOTHING_SENT, tone: "grey", full: true },
      notice: CANCELLED_NOTHING_SENT,
    });
    state = tick(state, T0 + NOTICE_MS - 1);
    expect(pillView(state).mode).toBe("notice");
    state = tick(state, T0 + NOTICE_MS);
    expect(pillView(state)).toMatchObject({ mode: "hidden", compact: null, notice: null });
  });

  it("with jobs still shown and the list closed, it takes the word for its moment; the jobs are its +N", () => {
    let state = notice(withJobs([job("running")]));
    expect(pillView(state)).toMatchObject({ mode: "running", compact: { word: CANCELLED_NOTHING_SENT, more: 1 } });
    state = tick(state, T0 + NOTICE_MS);
    expect(pillView(state).compact).toMatchObject({ word: "Sending", more: 0 });
  });

  it("with the list open, the notch keeps naming the job and the list shows the sentence", () => {
    let state = withJobs([job("running")]);
    state = reducePill(state, { type: "expand", expanded: true, now: T0 });
    state = notice(state);
    expect(pillView(state)).toMatchObject({ expanded: true, compact: { word: "Sending" }, notice: CANCELLED_NOTHING_SENT });
  });
});

describe("THE ISLAND COVERS THE JOBS NOTCH (M39a change 4)", () => {
  // Over both size functions: the island's (core/notch/shape.ts) and the jobs notch's. If the
  // jobs notch under the island were wider or taller than the island's smallest shape, it would
  // show beside the island while the island is up, because the jobs notch is never hidden for it.
  //
  // M39i re-justified this: the island's width now follows its content, and its narrowest floor
  // (listening, 160 + 28 = 188) is narrower than the full label (280 + 28 = 308). Under the old
  // fixed widths (narrowest 420) the full label fitted; now only the dot does, so the jobs notch
  // shows its dot while the island is up (the next describe).
  it("the island's smallest shape contains the jobs notch's dot, in width and in height", () => {
    expect(jobsNotchFitsUnderIsland()).toBe(true);
    const island = smallestIslandWindow();
    expect(island).toEqual({ width: Math.min(...Object.values(NOTCH_WIDTH_RANGE).map((r) => r.min)) + 2 * SHOULDER, height: NOTCH_ROW });
    expect(island).toEqual({ width: 188, height: 44 });
    expect(JOBS_NOTCH_UNDER_ISLAND).toEqual({ width: JOBS_NOTCH_DOT_WIDTH + 2 * SHOULDER, height: JOBS_NOTCH_HEIGHT });
    expect(JOBS_NOTCH_UNDER_ISLAND.width).toBeLessThanOrEqual(island.width);
    expect(JOBS_NOTCH_UNDER_ISLAND.height).toBeLessThanOrEqual(island.height);
    // And the full label would NOT fit: the dot is needed, not a nicety.
    expect(JOBS_NOTCH_START).toEqual({ width: JOBS_NOTCH_FULL_WIDTH + 2 * SHOULDER, height: JOBS_NOTCH_HEIGHT });
    expect(JOBS_NOTCH_START.width).toBeGreaterThan(island.width);
  });
});

describe("while the island is up the jobs notch is its dot (M39i)", () => {
  it("a label that would show in full shows the dot while the island is up, and in full again after", () => {
    let state = withJobs([job("running")]);
    expect(pillView(state).compact?.full).toBe(true);
    state = reducePill(state, { type: "island", up: true });
    expect(pillView(state).compact?.full).toBe(false);
    expect(jobsNotchSize(pillView(state))).toEqual(JOBS_NOTCH_UNDER_ISLAND);
    // A change while it is up (a second job) would show the full label: not while the island is up.
    state = withJobs([job("running"), job("failed")], T0 + 10, state);
    expect(pillView(state).compact?.full).toBe(false);
    state = reducePill(state, { type: "island", up: false });
    expect(pillView(state).compact?.full).toBe(true);
  });
});

describe("Open: a finished job's result, shown in the island", () => {
  const look = (state: JobView["state"]): ResultLook | undefined =>
    openedResult({ state, result: "What it said.", lines: [] })?.look;

  it("the job's own result, with the look its ending calls for", () => {
    expect(openedResult({ state: "done", result: "Three emails need you.", lines: ["older"] })).toEqual({
      text: "Three emails need you.",
      look: { kind: "answer" },
    });
    expect(look("failed")).toEqual({ kind: "error" });
    expect(look("interrupted")).toEqual({ kind: "error" });
    expect(look("expired")).toEqual({ kind: "cantDo" });
    expect(look("cancelled")).toEqual({ kind: "cantDo" });
  });

  it("nothing for a job that has not ended, or that left nothing to show; the last line stands in for a missing result", () => {
    expect(openedResult({ state: "running", result: "x", lines: [] })).toBeNull();
    expect(openedResult({ state: "needs-you", result: "x", lines: [] })).toBeNull();
    expect(openedResult({ state: "done", result: null, lines: [] })).toBeNull();
    expect(openedResult({ state: "done", result: "   ", lines: [] })).toBeNull();
    expect(openedResult({ state: "done", result: null, lines: ["first", "Noted."] })?.text).toBe("Noted.");
  });
});

// --- Through the real manager and controller, on a fake clock ---

function world(options: { withOpen?: boolean } = {}) {
  const clock = { now: T0 };
  let n = 0;
  const manager = new JobManager({ store: new InMemoryJobStore(), now: () => clock.now, newId: () => `job${(n += 1)}` });
  const views: PillView[] = [];
  const opened: { text: string; look: ResultLook }[] = [];
  const lines: string[] = [];
  const controller = new PillController({
    manager,
    settings: new InMemorySettings(),
    surface: { render: (view) => void views.push(view) },
    playChime: () => undefined,
    isBusy: () => false,
    now: () => clock.now,
    log: (line) => void lines.push(line),
    ...(options.withOpen === false ? {} : { openResult: (text: string, look: ResultLook) => void opened.push({ text, look }) }),
  });
  const ended = (state: "done" | "failed", result: string): string => {
    const id = manager.submit("summarize my inbox");
    manager.detachAttached("hotkey");
    manager.finish(id, state, result);
    return id;
  };
  const waiting = async (): Promise<string> => {
    const id = manager.submit("send these notes");
    manager.detachAttached("hotkey");
    const gate = manager.gateFor(id);
    await gate.admit({ tools: ["sendMessage"], statusOnly: false });
    await gate.enterStep({ tool: "sendMessage", index: 1, total: 1, foregroundOnly: false });
    void gate.beforeConfirm();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return id;
  };
  return { clock, manager, controller, views, opened, lines, ended, waiting, last: () => views.at(-1) };
}

describe("PillController: Open", () => {
  it("shows the result in the island, marks the job seen and takes its row out of the list", () => {
    const w = world();
    const id = w.ended("done", "Three emails need you.");
    w.controller.onHover(true);
    expect(w.last()?.items.find((item) => item.id === id)?.actions).toEqual(["open", "dismiss"]);
    w.controller.onAction(id, "open");
    expect(w.opened).toEqual([{ text: "Three emails need you.", look: { kind: "answer" } }]);
    expect(w.manager.get(id)).toMatchObject({ acknowledged: true });
    expect(w.manager.get(id)?.seenAt).not.toBeNull();
    expect(w.last()).toMatchObject({ mode: "hidden", items: [] });
  });

  it("an Open that arrives after the list has folded still marks the job seen itself", () => {
    // M39h's mutation pass: Open's own markSeen could be removed with every test green, because
    // each one opened the list first, and an open list marks its rows seen. A click that lands
    // as the list folds (HOVER_CLOSE_MS) reaches the controller with the list closed: the row is
    // still in the view, so it is offered, and nothing else marks it.
    const w = world();
    const id = w.ended("done", "Three emails need you.");
    expect(w.last()?.expanded).toBe(false);
    expect(w.last()?.items.find((item) => item.id === id)?.actions).toEqual(["open", "dismiss"]);
    expect(w.manager.get(id)?.seenAt).toBeNull();
    w.controller.onAction(id, "open");
    expect(w.opened).toEqual([{ text: "Three emails need you.", look: { kind: "answer" } }]);
    expect(w.manager.get(id)?.seenAt).not.toBeNull();
  });

  it("a failed job opens in red", () => {
    const w = world();
    const id = w.ended("failed", "Slack said no.");
    w.controller.onAction(id, "open");
    expect(w.opened).toEqual([{ text: "Slack said no.", look: { kind: "error" } }]);
  });

  it("is not offered, and is dropped, on a job still waiting", async () => {
    const w = world();
    const id = await w.waiting();
    w.controller.onAction(id, "open");
    expect(w.opened).toEqual([]);
    expect(w.manager.get(id)?.state).toBe("needs-you");
    expect(w.lines.some((line) => line.includes('action dropped: "open" is not offered'))).toBe(true);
  });

  it("with nowhere to show it, changes nothing: the row stays, unseen", () => {
    const w = world({ withOpen: false });
    const id = w.ended("done", "An answer.");
    w.controller.onAction(id, "open");
    expect(w.manager.get(id)).toMatchObject({ acknowledged: false, seenAt: null });
    expect(w.controller.view().items.map((item) => item.id)).toEqual([id]);
  });
});

describe("PillController: the × on a waiting job cancels it, and its run's sentence is shown", () => {
  it("cancel from the row, then the run says how it ended: the notch shows that sentence for a moment", async () => {
    const w = world();
    const id = await w.waiting();
    w.controller.onAction(id, "cancel");
    expect(w.manager.get(id)?.state).toBe("cancelled");
    // The planner's gate stop writes the job's result (planner.ts gateStopped); here, by hand.
    w.manager.finish(id, "cancelled", CANCELLED_NOTHING_SENT);
    expect(w.last()).toMatchObject({ mode: "notice", compact: { word: CANCELLED_NOTHING_SENT, tone: "grey" } });
    w.clock.now += NOTICE_MS;
    w.controller.tick();
    expect(w.last()?.mode).toBe("hidden");
  });

  it("a job cancelled some OTHER way (not from its row) shows no notice", async () => {
    const w = world();
    const id = await w.waiting();
    w.manager.cancel(id);
    w.manager.finish(id, "cancelled", CANCELLED_NOTHING_SENT);
    expect(w.last()?.mode).toBe("hidden");
  });

  it("a job still listed after its cancel (a step had run) says it in its row, not as a notice", async () => {
    const w = world();
    const id = w.manager.submit("read then send");
    w.manager.detachAttached("hotkey");
    const gate = w.manager.gateFor(id);
    await gate.admit({ tools: ["readEmail", "sendMessage"], statusOnly: false });
    await gate.enterStep({ tool: "readEmail", index: 1, total: 2, foregroundOnly: false });
    gate.handlerStarting();
    gate.handlerFinished();
    gate.leaveStep();
    await gate.enterStep({ tool: "sendMessage", index: 2, total: 2, foregroundOnly: false });
    void gate.beforeConfirm();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(w.manager.get(id)?.state).toBe("needs-you");
    w.controller.onAction(id, "cancel");
    w.manager.finish(id, "cancelled", "You cancelled that, so I stopped there. I'd already done step 1 of 2.");
    // The precondition that makes this case: the job is still shown.
    expect(w.manager.get(id)?.stepsRun).toBeGreaterThan(0);
    expect(w.last()).toMatchObject({ mode: "failed", compact: { word: "Stopped partway" }, notice: null });
  });
});

describe("PillController: hover opens, and Clear all never touches a waiting send", () => {
  it("the pointer resting on the jobs notch opens its list, and the log says why", async () => {
    const w = world();
    await w.waiting();
    w.controller.onHover(true);
    expect(w.last()?.expanded).toBe(true);
    expect(w.lines.some((line) => line.includes("list OPENED: the pointer rested on the jobs notch"))).toBe(true);
  });

  it("Clear all takes the finished and failed rows and leaves the waiting one", async () => {
    const w = world();
    const done = w.ended("done", "An answer.");
    const failed = w.ended("failed", "It broke.");
    const waiting = await w.waiting();
    w.controller.onHover(true);
    expect(w.last()?.dismissAll).toBe(true);
    w.controller.onDismissAll();
    expect(w.manager.get(done)?.acknowledged).toBe(true);
    expect(w.manager.get(failed)?.acknowledged).toBe(true);
    // The waiting send is untouched: still waiting, still listed, nothing cancelled.
    expect(w.manager.get(waiting)).toMatchObject({ state: "needs-you", acknowledged: false });
    expect(w.last()?.items.map((item) => item.id)).toEqual([waiting]);
  });
});

// Clear all is held by two checks: the row's state is one of the ended ones, AND the row offers a
// dismiss. Today a waiting row never offers dismiss, so breaking either check alone changed no
// other test (M39d mutation pass). This pins the state check on its own: a waiting row that DID
// carry a dismiss (a future actionsOf change) must still never be cleared, nor a running one.
describe("Clear all's state check, on its own", () => {
  it("a waiting, running or interrupted row is never a target, even with a dismiss action", () => {
    const row = (id: string, state: string) => ({
      id,
      title: id,
      state,
      detail: "",
      actions: ["dismiss" as const],
      service: "app" as const,
    });
    expect(
      dismissAllTargets([
        row("w", "needs-you"),
        row("r", "running"),
        row("q", "queued"),
        row("i", "interrupted"),
        row("d", "done"),
        row("f", "failed"),
      ]),
    ).toEqual(["d", "f"]);
  });
});
