// M44b: the bounded task loop, run through the REAL planner and its `runStep`, on MockShell, against her R1
// windows. Every step must pass the same gates a lone call does; the bounds, Stop and the one-task lock are code.
import { describe, expect, it } from "vitest";
import { Planner, TASK_NOT_AVAILABLE } from "../../src/core/planner.ts";
import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../../src/core/memory/NoopMemoryResolver.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import { OPEN_GATE, type GateAnswer, type JobGate, type StepEntry } from "../../src/core/jobs/gate.ts";
import { JobManager } from "../../src/core/jobs/JobManager.ts";
import { InMemoryJobStore } from "../../src/core/jobs/JobStore.ts";
import { TaskLock, ONE_TASK_AT_A_TIME } from "../../src/core/task/lock.ts";
import { NOT_IN_OWN_WINDOWS, TASK_NEEDS_POINTING } from "../../src/core/task/mode.ts";
import { REASK_LINE } from "../../src/core/task/request.ts";
import {
  BAR_CANCELLED,
  DECLINED_STEP,
  FOCUS_NOT_BACK,
  MODEL_FAILED,
  READ_FAILED,
  STOPPED,
  SWITCHED,
  WINDOW_CLOSED,
  TWO_BAD_ANSWERS,
  startSentence,
  type TaskSetup,
} from "../../src/core/task/engine.ts";
import type { TaskFacts, TaskModelReply, TaskWindowRead } from "../../src/core/task/types.ts";
import type { Tool } from "../../src/core/types.ts";
import { FakeLLM } from "../FakeLLM.ts";
import { NotBroughtBack, SwitchedAway, WindowClosed } from "../../src/core/task/follow.ts";
import { TASK_TOOL, TASK_TOOL_NAME, TASKS_NEED_OPENAI, type TaskOff } from "../../src/core/task/meta.ts";
import { APP_IN_FRONT_LABEL, CHOOSE_SYSTEM } from "../../src/core/llm/prompt.ts";
import { notSetUpSentence } from "../../src/core/setup.ts";
import { FakeTaskModel, FakeTaskWindow, call, fixtureWindow, taskTool, type TaskToolCall } from "../fakes/task.ts";
import { taskWindow } from "../../src/core/task/controls.ts";

const NO_CONTEXT = { selectedText: null, activeApp: null, activeWindowTitle: null };
const ON: TaskFacts = { pointing: true, english: true, browser: "none", tab: null, ownInFront: false };
const tick = (ms = 1): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// A job gate that records what it was asked, can be stopped like the jobs notch's ×, and can make each step wait.
class RecordingGate implements JobGate {
  readonly entered: StepEntry[] = [];
  confirmsAsked = 0;
  readonly stop = new AbortController();
  readonly stopped = this.stop.signal;
  constructor(private readonly onEnter: (step: StepEntry) => Promise<void> | void = () => undefined) {}
  admit(): Promise<GateAnswer> {
    return Promise.resolve(this.stopped.aborted ? "cancelled" : "go");
  }
  async enterStep(step: StepEntry): Promise<GateAnswer> {
    this.entered.push(step);
    await this.onEnter(step);
    return this.stopped.aborted ? "cancelled" : "go";
  }
  leaveStep(): void {}
  beforeConfirm(): Promise<{ answer: GateAnswer; waited: boolean }> {
    this.confirmsAsked += 1;
    return Promise.resolve({ answer: this.stopped.aborted ? "cancelled" : "go", waited: false });
  }
  handlerStarting(): void {}
  handlerFinished(): void {}
}

function world(options: {
  mode?: "show" | "do";
  replies: (TaskModelReply | "network-error" | "hang")[];
  windows?: TaskWindowRead[];
  after?: ("same" | "switched" | "closed")[];
  tools?: Tool[];
  facts?: TaskFacts;
  setup?: Partial<TaskSetup>;
  confirms?: boolean[];
  gate?: JobGate;
  lock?: TaskLock;
  noSetup?: boolean;
  now?: () => number;
  failRead?: boolean;
  taskOff?: TaskOff;
}) {
  const shell = new MockShell({ context: NO_CONTEXT, confirms: options.confirms ?? [] });
  const log = new InMemoryActionLog();
  const llm = new FakeLLM({ kind: "task", goal: "turn on word wrap", mode: options.mode ?? "do" });
  const model = new FakeTaskModel(options.replies);
  const window = new FakeTaskWindow(options.windows ?? [fixtureWindow("notepad", "Untitled - Notepad")], options.after ?? [], options.failRead ?? false);
  const calls: TaskToolCall[] = [];
  const lines: string[] = [];
  const lock = options.lock ?? new TaskLock();
  const setup: TaskSetup = {
    model,
    window,
    tools: options.tools ?? [taskTool("pointTo", { calls }), taskTool("pressControl", { calls }), taskTool("toggleControl", { calls })],
    facts: () => Promise.resolve(options.facts ?? ON),
    lock,
    log: (line) => lines.push(line),
    ...options.setup,
  };
  const gate = options.gate ?? new RecordingGate();
  const planner = new Planner(
    llm, shell, [], new NoopMemoryResolver(), log,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    () => Promise.resolve(), undefined, undefined, gate, undefined, options.now ?? (() => Date.now()),
    undefined, undefined, undefined, options.noSetup === true ? undefined : setup,
    options.taskOff,
  );
  return { shell, log, llm, model, window, calls, lines, lock, gate, planner };
}

// Dialogs D1. "Saved", said while the Save window it opened was still waiting.
describe("a window that comes up while the model is answering", () => {
  const [notepad, save] = [fixtureWindow("notepad", "Untitled - Notepad"), fixtureWindow("settings", "Save as")];

  it("'done' is not taken: the new window is read, and the model goes on from it", async () => {
    const w = world({ windows: [notepad, notepad, save], replies: [call("pressControl", { number: 12 }), call("done", { summary: "Saved." }), call("pressControl", { number: 3 }), call("done", { summary: "Saved it." })] });
    w.window.overtakes = [true];
    const outcome = await w.planner.run("save it");
    expect(w.calls).toHaveLength(2);
    expect(w.model.requests[2]).toContain("Save as");
    expect(outcome.result).toContain("Saved it.");
    expect(w.lines.filter((line) => line.includes("outcome overtaken"))).toHaveLength(1);
  });

  it("nor is 'cannot'", async () => {
    const w = world({ windows: [notepad, save], replies: [call("cannot", { reason: "There's no Save window." }), call("done", { summary: "Saved it." })] });
    w.window.overtakes = [true];
    expect((await w.planner.run("save it")).result).toContain("Saved it.");
  });

  it("nothing came up, or it can't be told: its word is taken, once", async () => {
    for (const answer of [false, "throws"] as const) {
      const w = world({ replies: [call("done", { summary: "Saved it." })] });
      w.window.overtakes = [answer];
      expect((await w.planner.run("save it")).result).toContain("Saved it.");
      expect(w.model.calls).toBe(1);
    }
  });

  it("windows that keep coming up don't keep it going: the limit on asks holds", async () => {
    const w = world({ replies: Array.from({ length: 30 }, () => call("done", { summary: "Saved it." })) });
    w.window.overtakes = Array.from({ length: 30 }, () => true);
    await w.planner.run("save it");
    expect(w.model.calls).toBe(20);
  });
});

describe("starting a task", () => {
  it("is refused, with nothing read or asked, when the app has no task engine", async () => {
    const w = world({ replies: [], noSetup: true });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe(TASK_NOT_AVAILABLE);
    expect(w.window.reads).toBe(0);
    expect(w.model.calls).toBe(0);
  });

  it("is refused with Pointing off, and leaves the lock free", async () => {
    const w = world({ replies: [], facts: { ...ON, pointing: false } });
    expect((await w.planner.run("turn on word wrap")).result).toBe(TASK_NEEDS_POINTING);
    expect(w.model.calls).toBe(0);
    expect(w.lock.busy).toBe(false);
  });

  // M44 F11 (her 5.1).
  it("is refused when the Voice Agent window was in front: no start line, no read, no model, no card, the lock free", async () => {
    const w = world({ replies: [], facts: { ...ON, ownInFront: true } });
    const outcome = await w.planner.run("turn on dark mode here");
    expect(outcome.result).toBe(NOT_IN_OWN_WINDOWS);
    expect(w.shell.spoken.join(" ")).not.toContain("one step at a time");
    expect(w.window.reads).toBe(0);
    expect(w.model.calls).toBe(0);
    expect(w.lock.busy).toBe(false);
    expect(w.shell.looks.at(-1)).not.toEqual({ kind: "notSetUp", features: ["pointing"] });
  });

  it("refuses a second task while one holds the lock, and releases it after a run", async () => {
    const lock = new TaskLock();
    lock.tryAcquire();
    const busy = world({ replies: [], lock });
    expect((await busy.planner.run("turn on word wrap")).result).toBe(ONE_TASK_AT_A_TIME);
    expect(busy.model.calls).toBe(0);
    lock.release();
    const free = world({ replies: [call("done", { summary: "Word wrap is on." })], lock });
    await free.planner.run("turn on word wrap");
    expect(lock.busy).toBe(false);
  });

  it("says one start line and one end line, and nothing for the steps between", async () => {
    const w = world({ replies: [call("pressControl", { number: 12 }), call("done", { summary: "Word wrap is on." })] });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome).toMatchObject({ status: "ok", tool: "task", result: "Word wrap is on." });
    expect(w.shell.spoken.length).toBe(2);
    expect(w.shell.spoken[0]).toContain("one step at a time");
    expect(w.shell.spoken[1]).toBe("Word wrap is on.");
    // The step was narrated in the notch, with its number, and not spoken.
    expect(w.shell.actions).toContainEqual({ kind: "notify", payload: "Step 1: Doing pressControl" });
    expect(w.shell.actions).toContainEqual({ kind: "notify", payload: startSentence("do", null) });
  });
});

describe("each step goes through runStep's gates", () => {
  it("hands the tool the control from THIS round's list, resolved by code", async () => {
    const w = world({ replies: [call("pressControl", { number: 12 }), call("done", { summary: "Done." })] });
    await w.planner.run("turn on word wrap");
    expect(w.calls.length).toBe(1);
    expect(w.calls[0]!.deps.task?.control).toMatchObject({ name: "View", controlType: "MenuItem", number: 12 });
    expect(w.calls[0]!.deps.task?.mode).toBe("do");
  });

  it("asks the job gate before every step, as a foreground-only step with its number", async () => {
    const gate = new RecordingGate();
    const w = world({ gate, replies: [call("pressControl", { number: 12 }), call("toggleControl", { number: 10 }), call("done", { summary: "Done." })] });
    await w.planner.run("turn on word wrap");
    expect(gate.entered.map((step) => [step.tool, step.index, step.foregroundOnly])).toEqual([
      ["pressControl", 1, true],
      ["toggleControl", 2, true],
    ]);
  });

  it("validates a step's arguments like any call: the handler never runs, and the loop goes on", async () => {
    const calls: TaskToolCall[] = [];
    const keys = taskTool("pressKeys", { takesNumber: false, calls });
    const w = world({ tools: [keys], replies: [call("pressKeys", {}), call("done", { summary: "Done." })] });
    const outcome = await w.planner.run("press escape");
    expect(calls).toEqual([]);
    expect(w.model.requests[1]).toContain("1. pressKeys: it failed.");
    expect(outcome.result).toBe("Done.");
  });

  it("feeds a step's refusal back in the tool's own sentence", async () => {
    const { UserFixableError } = await import("../../src/core/errors.ts");
    const tool = taskTool("pressControl", { throws: new UserFixableError("That control is greyed out.") });
    const w = world({ tools: [tool], replies: [call("pressControl", { number: 12 }), call("done", { summary: "Done." })] });
    await w.planner.run("turn on word wrap");
    expect(w.model.requests[1]).toContain('1. pressControl on "View": it was not done: That control is greyed out..');
  });

  it("confirms a dangerous step with the code's summary and the tool's fixed label, and stops when she declines", async () => {
    const calls: TaskToolCall[] = [];
    const w = world({
      tools: [taskTool("pressControl", { risk: "dangerous", calls })],
      confirms: [false],
      replies: [call("pressControl", { number: 8 }), call("done", { summary: "Done." })],
    });
    const outcome = await w.planner.run("close this tab");
    expect(w.shell.confirmMessages).toEqual(['Step 1: Press "Close Tab"?']);
    expect(w.shell.confirmLabels).toEqual(["Press it"]);
    expect(calls).toEqual([]);
    expect(w.model.calls).toBe(1);
    expect(outcome).toMatchObject({ status: "cancelled", result: `${DECLINED_STEP} Nothing was done.` });
  });
});

describe("show mode", () => {
  it("offers only pointing, and never runs an acting tool the model names", async () => {
    const w = world({ mode: "show", replies: [call("pressControl", { number: 12 }), call("pressControl", { number: 12 })] });
    const outcome = await w.planner.run("show me how to turn on word wrap");
    expect(w.model.menus[0]!.map((tool) => tool.name)).toEqual(["pointTo", "done", "cannot"]);
    expect(w.calls).toEqual([]);
    expect(outcome.result).toBe(`${TWO_BAD_ANSWERS} Nothing was done.`);
    // Her click moves a walkthrough on; nothing waits for a window to settle after an act that never happened.
    expect(w.window.afterActs).toBe(0);
  });

  it("is chosen by her words even when the model asked to do it", async () => {
    const w = world({ mode: "do", replies: [call("done", { summary: "Done." })] });
    await w.planner.run("how do I turn on word wrap");
    expect(w.model.requests[0]).toContain("Mode: show.");
    expect(w.model.menus[0]!.map((tool) => tool.name)).toEqual(["pointTo", "done", "cannot"]);
  });

  it("does not wait for the window after a pointing step", async () => {
    const w = world({ mode: "show", replies: [call("pointTo", { number: 12 }), call("done", { summary: "That's it." })] });
    await w.planner.run("show me how to turn on word wrap");
    expect(w.window.afterActs).toBe(0);
    expect(w.model.requests[1]).toContain('1. pointTo on "View": the user clicked it.');
  });
});

describe("bad answers", () => {
  it("asks again once with the fixed line, and counts both calls", async () => {
    const w = world({ replies: [{ calls: [], text: "I'd open View.", cutOff: null }, call("done", { summary: "Done." })] });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe("Done.");
    expect(w.model.calls).toBe(2);
    expect(w.model.requests[0]!.endsWith(REASK_LINE)).toBe(false);
    expect(w.model.requests[1]!.endsWith(REASK_LINE)).toBe(true);
    expect(w.lines.filter((line) => line.includes("bad-answer (no-tool)")).length).toBe(1);
  });

  it("reads the number against the window read THIS round, not an earlier one", async () => {
    const first = fixtureWindow("notepad");
    const second = fixtureWindow("calculator");
    const w = world({ windows: [first, second], replies: [call("pressControl", { number: 12 }), call("pressControl", { number: 12 }), call("done", { summary: "Done." })] });
    await w.planner.run("turn on word wrap");
    // Number 12 in each window as that round read it, and they differ (F2 moved Calculator's 12, so it is read here).
    const twelfth = taskWindow(second).controls[11]!.name;
    expect(twelfth).not.toBe("View");
    expect(w.calls.map((entry) => entry.deps.task?.control?.name)).toEqual(["View", twelfth]);
  });
});

describe("the bounds", () => {
  it("stops at the step limit and says so", async () => {
    // A different control each step (M45g: the same one on an unchanged window a third time is going round).
    const replies = Array.from({ length: 10 }, (_, i) => call("pressControl", { number: 8 + i }));
    const w = world({ replies, setup: { limits: { steps: 3, ms: 300_000, calls: 20 } } });
    const outcome = await w.planner.run("turn on word wrap");
    expect(w.calls.length).toBe(3);
    expect(outcome.result).toBe("I stopped: a task can take at most 3 steps, and this one needed more. I did 3 steps before that.");
    expect(w.lines.at(-1)).toContain("outcome bound (steps)");
  });

  it("stops at the call limit, counting re-asks", async () => {
    const replies = Array.from({ length: 10 }, () => call("pressControl", { number: 12 }));
    replies.splice(0, 1, { calls: [], text: "hm", cutOff: null });
    const w = world({ replies, setup: { limits: { steps: 15, ms: 300_000, calls: 3 } } });
    const outcome = await w.planner.run("turn on word wrap");
    expect(w.model.calls).toBe(3);
    expect(w.calls.length).toBe(2);
    expect(outcome.result).toContain("I had asked the model 3 times");
  });

  it("stops at the time limit, counting the run's own time", async () => {
    let now = 0;
    const w = world({
      now: () => now,
      tools: [{ ...taskTool("pressControl"), handler: async () => { now += 3 * 60_000; return "Done."; } }],
      replies: Array.from({ length: 10 }, () => call("pressControl", { number: 12 })),
    });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe("I stopped: a task can take at most 5 minutes, and this one took longer. I did 2 steps before that.");
  });

  it("does not count time the job spent paused, waiting for her", async () => {
    let now = 0;
    const gate = new RecordingGate(() => {
      now += 10 * 60_000;
    });
    const w = world({ gate, now: () => now, replies: [call("pressControl", { number: 12 }), call("pressControl", { number: 12 }), call("done", { summary: "Done." })] });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe("Done.");
    expect(gate.entered.length).toBe(2);
  });

  it("stops when the month's spending limit is reached", async () => {
    const w = world({ replies: [call("done", { summary: "x" })], setup: { overSpend: () => true } });
    expect((await w.planner.run("turn on word wrap")).result).toBe("I stopped: this month's spending limit has been reached. Nothing was done.");
    expect(w.model.calls).toBe(0);
  });
});

describe("Stop, a switched window, and failures", () => {
  it("cuts off a model call in flight when she stops the job, and runs nothing after", async () => {
    const gate = new RecordingGate();
    const w = world({ gate, replies: [call("pressControl", { number: 12 }), "hang", call("pressControl", { number: 12 })] });
    const running = w.planner.run("turn on word wrap");
    while (w.model.calls < 2) await tick();
    gate.stop.abort();
    const outcome = await running;
    expect(outcome).toMatchObject({ status: "cancelled", result: `${STOPPED} I did 1 step before that.` });
    expect(w.calls.length).toBe(1);
    expect(w.model.calls).toBe(2);
  });

  it("stops before the next round once the job is stopped between rounds", async () => {
    const gate = new RecordingGate();
    const calls: TaskToolCall[] = [];
    const tool = { ...taskTool("pressControl", { calls }), handler: async () => { gate.stop.abort(); return "Done."; } };
    const w = world({ gate, tools: [tool], replies: [call("pressControl", { number: 12 }), call("pressControl", { number: 12 })] });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe(`${STOPPED} I did 1 step before that.`);
    expect(w.model.calls).toBe(1);
    // Nothing more is read from the screen once she has stopped it.
    expect(w.window.reads).toBe(1);
  });

  // M45e. Cancel on the browser's own bar, which takes the page away from whatever was under way.
  it("Cancel on the browser's bar cuts off a model call, and says who stopped it", async () => {
    const bar = new AbortController();
    const w = world({ replies: [call("pressControl", { number: 12 }), "hang"] });
    Object.assign(w.window, { cancelled: () => bar.signal });
    const running = w.planner.run("turn on word wrap");
    while (w.model.calls < 2) await tick();
    bar.abort();
    expect((await running).result).toBe(`${BAR_CANCELLED} I did 1 step before that.`);
    expect(w.calls.length).toBe(1);
  });

  it("the read it broke is not called a window that can't be read; the notch's Stop and a finished task keep their own words", async () => {
    const bar = AbortSignal.abort();
    const broken = world({ failRead: true, replies: [] });
    Object.assign(broken.window, { cancelled: () => bar });
    expect((await broken.planner.run("turn on word wrap")).result).toBe(`${BAR_CANCELLED} Nothing was done.`);
    const gate = new RecordingGate();
    const second = new AbortController();
    const both = world({ gate, replies: ["hang"] });
    Object.assign(both.window, { cancelled: () => second.signal });
    const running = both.planner.run("turn on word wrap");
    while (both.model.calls < 1) await tick();
    gate.stop.abort();
    second.abort();
    expect((await running).result).toBe(`${STOPPED} Nothing was done.`);
    // Cancel pressed as the last answer came in.
    const late = new AbortController();
    const done = world({ replies: [call("done", { summary: "All done." })], setup: { log: () => late.abort() } });
    Object.assign(done.window, { cancelled: () => late.signal });
    expect((await done.planner.run("turn on word wrap")).result).toBe("All done.");
  });

  it("stops when she switched windows after an act", async () => {
    const w = world({ after: ["switched"], replies: [call("pressControl", { number: 12 }), call("pressControl", { number: 12 })] });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe(`${SWITCHED} I did 1 step before that.`);
    expect(w.calls.length).toBe(1);
    expect(w.window.afterActs).toBe(1);
  });

  it("the window closes after an act: it stops there and says so, as done only when she asked for something to be closed", async () => {
    const press = call("pressControl", { number: 12 });
    const ended = async (words: string) => {
      const w = world({ after: ["closed"], replies: [press, press] });
      const { result, status } = await w.planner.run(words);
      expect([w.calls.length, w.lines.some((line) => line.includes("outcome closed"))]).toEqual([1, true]);
      return { result, status };
    };
    expect(await ended("save it and close it")).toEqual({ result: `${WINDOW_CLOSED} I did 1 step.`, status: "ok" });
    expect(await ended("turn on word wrap")).toEqual({ result: `${WINDOW_CLOSED} I did 1 step.`, status: "refused" });
  });

  it("the window is found closed at the next read: the same", async () => {
    const press = call("pressControl", { number: 12 });
    const w = world({ replies: [press, press] });
    w.window.readThrows = [undefined, new WindowClosed()];
    expect(await w.planner.run("close Notepad")).toMatchObject({ result: `${WINDOW_CLOSED} I did 1 step.`, status: "ok" });
    expect(w.calls.length).toBe(1);
  });

  it("stops when the window can't be read or the model can't be reached", async () => {
    expect((await world({ failRead: true, replies: [] }).planner.run("turn on word wrap")).result).toBe(`${READ_FAILED} Nothing was done.`);
    expect((await world({ replies: ["network-error"] }).planner.run("turn on word wrap")).result).toBe(`${MODEL_FAILED} Nothing was done.`);
  });

  it("stops the job manager's task: cancel aborts the signal its gate carries", () => {
    const manager = new JobManager({ store: new InMemoryJobStore() });
    const id = manager.submit("turn on word wrap");
    const gate = manager.gateFor(id);
    expect(gate.stopped?.aborted).toBe(false);
    manager.cancel(id);
    expect(gate.stopped?.aborted).toBe(true);
    expect(manager.gateFor(id).stopped?.aborted).toBe(true);
    expect(OPEN_GATE.stopped).toBeUndefined();
  });
});

describe("what is sent and what is logged", () => {
  it("sends a fresh screenshot each round when one is given", async () => {
    const shot: import("../../src/core/screen/screenshot.ts").Screenshot = { mime: "image/png", base64: "AAAA", width: 1, height: 1 };
    const w = world({ setup: { screenshot: () => Promise.resolve(shot) }, replies: [call("pressControl", { number: 12 }), call("done", { summary: "Done." })] });
    await w.planner.run("turn on word wrap");
    expect(w.model.images).toEqual([shot, shot]);
  });

  it("never logs a control's name, the window title, her words or the goal", async () => {
    const window = fixtureWindow("notepad", "Secret Plan.txt - Notepad");
    const w = world({ windows: [window], replies: [call("pressControl", { number: 12 }), { calls: [], text: "x", cutOff: null }, call("cannot", { reason: "No." })] });
    await w.planner.run("turn on word wrap in my secret plan");
    expect(w.lines.length).toBeGreaterThan(2);
    for (const line of w.lines) {
      expect(line.startsWith("[task] ")).toBe(true);
      for (const forbidden of ["View", "Secret", "secret", "word wrap", "Notepad", "<private"]) expect(line).not.toContain(forbidden);
    }
    // The task's own row keeps her words and the end, like every job's; the arguments hold the mode and a count.
    expect(w.log.entries.at(-1)).toMatchObject({ tool: "task", arguments: { mode: "do", steps: 1 }, status: "refused" });
  });
});

// M44e. The planner holds the task in the jobs notch after the start is said, and releases it before the end is
// shown, so the start and the end are the island's and the steps between are the row's.
describe("the task's place while it runs (M44e)", () => {
  class HoldingGate extends RecordingGate {
    readonly holds: { held: boolean; spoken: number; entered: number; results: number }[] = [];
    shell: { spoken: string[]; results: string[] } | null = null;
    holdForTask(held: boolean): void {
      this.holds.push({ held, spoken: this.shell?.spoken.length ?? -1, entered: this.entered.length, results: this.shell?.results.length ?? -1 });
    }
  }

  it("is held after the start is spoken and before step 1, and released before the end is shown and spoken", async () => {
    const gate = new HoldingGate();
    const w = world({ gate, replies: [call("pressControl", { number: 12 }), call("done", { summary: "Word wrap is on." })] });
    gate.shell = w.shell;
    await w.planner.run("turn on word wrap");
    expect(gate.holds.map((hold) => hold.held)).toEqual([true, false]);
    expect(gate.holds[0]).toMatchObject({ spoken: 1, entered: 0 });
    expect(gate.holds[1]).toMatchObject({ spoken: 1, entered: 1 });
    expect(gate.holds[1]?.results).toBe(w.shell.results.length - 1);
    expect(w.shell.spoken.length).toBe(2);
  });

  it("is released even when the run throws", async () => {
    const gate = new HoldingGate();
    const w = world({
      gate,
      replies: [call("pressControl", { number: 12 }), call("done", { summary: "Done." })],
      setup: { log: () => { throw new Error("the log broke"); } },
    });
    await w.planner.run("turn on word wrap").catch(() => undefined);
    expect(gate.holds.map((hold) => hold.held)).toEqual([true, false]);
  });

  it("is never held when the task is refused before it starts", async () => {
    const gate = new HoldingGate();
    const w = world({ gate, replies: [], facts: { ...ON, pointing: false } });
    await w.planner.run("turn on word wrap");
    expect(gate.holds).toEqual([]);
  });
});

// M44e-3. The real reader (core/task/follow.ts) ends a run in two new ways: the keyboard not coming back to her
// window, and another window being in front when a round reads.
describe("the window reader's ends (M44e)", () => {
  it("is told the task's mode before its first read", async () => {
    const w = world({ mode: "show", replies: [call("done", { summary: "Done." })] });
    await w.planner.run("show me how to turn on word wrap");
    expect(w.window.started).toEqual(["show"]);
  });

  it("a read whose hand-back failed: \"couldn't bring that window back\", and the model is never asked", async () => {
    const w = world({ replies: [call("done", { summary: "Done." })] });
    w.window.readThrows = [new NotBroughtBack()];
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe(`${FOCUS_NOT_BACK} Nothing was done.`);
    expect(w.model.calls).toBe(0);
    expect(w.lines.some((line) => line.includes("outcome focus-lost"))).toBe(true);
  });

  it("a read that found another window in front: switched, not a read failure", async () => {
    const w = world({ replies: [call("pressControl", { number: 12 }), call("done", { summary: "Done." })] });
    w.window.readThrows = [undefined, new SwitchedAway()];
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe(`${SWITCHED} I did 1 step before that.`);
    expect(outcome.result).not.toContain(READ_FAILED);
  });

  it("a step ended as switched because the keyboard did not come back: the focus sentence", async () => {
    const ending = (lost: boolean) => {
      const tool: Tool = {
        ...taskTool("pressControl"),
        handler: async (_input, deps) => {
          deps.task?.end("switched");
          return "Done.";
        },
      };
      const w = world({ tools: [tool], replies: [call("pressControl", { number: 12 })] });
      w.window.lost = lost;
      return w;
    };
    expect((await ending(true).planner.run("turn on word wrap")).result).toBe(`${FOCUS_NOT_BACK} Nothing was done.`);
    // CONTROL: the same step with the keyboard never lost is her switching.
    expect((await ending(false).planner.run("turn on word wrap")).result).toBe(`${SWITCHED} Nothing was done.`);
  });
});

// M44e-4. Offering `task`: with an engine, or as a stub saying why there is none; never otherwise, never as a step.
describe("offering task (M44e)", () => {
  const offered = (w: ReturnType<typeof world>): string[] => (w.llm.lastToolsOffered ?? []).map((tool) => tool.name);

  it("is offered beside the registry's tools when the app can run one", async () => {
    const w = world({ replies: [call("done", { summary: "Done." })] });
    await w.planner.run("turn on word wrap");
    expect(offered(w)).toContain(TASK_TOOL_NAME);
  });

  it("is offered as a stub when the app says why it can't, and is not offered with neither", async () => {
    const stub = world({ replies: [], noSetup: true, taskOff: { sentence: TASKS_NEED_OPENAI } });
    await stub.planner.run("turn on word wrap");
    expect(offered(stub)).toContain(TASK_TOOL_NAME);
    const none = world({ replies: [], noSetup: true });
    await none.planner.run("turn on word wrap");
    expect(offered(none)).not.toContain(TASK_TOOL_NAME);
    expect(none.llm.lastToolsOffered).not.toBeUndefined();
  });

  it("Pointing off: the pointing card's sentence and its Turn on look; nothing read, no model asked", async () => {
    const w = world({ replies: [], noSetup: true, taskOff: { sentence: notSetUpSentence("pointing", false), feature: "pointing" } });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome).toMatchObject({ status: "refused", result: "Pointing is off. Turn it on, then restart the app." });
    expect(w.shell.looks.at(-1)).toEqual({ kind: "notSetUp", features: ["pointing"] });
    expect(w.window.reads).toBe(0);
    expect(w.model.calls).toBe(0);
  });

  it("not OpenAI: its sentence, grey with no button", async () => {
    const w = world({ replies: [], noSetup: true, taskOff: { sentence: TASKS_NEED_OPENAI } });
    const outcome = await w.planner.run("turn on word wrap");
    expect(outcome.result).toBe(TASKS_NEED_OPENAI);
    expect(w.shell.looks.at(-1)).toEqual({ kind: "cantDo" });
    expect(w.window.reads).toBe(0);
  });

  it("the engine's own Pointing check speaks with the same sentence and look", async () => {
    expect(TASK_NEEDS_POINTING).toBe(notSetUpSentence("pointing", false));
    const w = world({ replies: [], facts: { ...ON, pointing: false } });
    await w.planner.run("turn on word wrap");
    expect(w.shell.looks.at(-1)).toEqual({ kind: "notSetUp", features: ["pointing"] });
  });

  it("the planning prompt sends how-do-I and several-click requests to task, and where-is to pointAt", () => {
    expect(CHOOSE_SYSTEM).toContain("call `task` when it is on the menu");
    expect(CHOOSE_SYSTEM).toContain("A request that names no app means the app in front.");
    expect(CHOOSE_SYSTEM).toContain("is never a task: it is pointAt, even when getting there takes more than one click.");
    // F4 (her live pass, 2026-12-18): one step that no other tool does is a task too, and an app in front is not reopened.
    expect(CHOOSE_SYSTEM).toContain("press a key, select, type or choose something in it, or to act on what is selected there (a file selected in File Explorer too), that no other tool does, call `task` when");
    // F8: the app in front is named in the request; F9: a selected file is acted on through a task too.
    expect(CHOOSE_SYSTEM).toContain(`The app named after '${APP_IN_FRONT_LABEL}' is already open: never open it again with openApp.`);
    expect(CHOOSE_SYSTEM).toContain("you cannot press, select, type or delete there");
    expect(TASK_TOOL.description).toContain(`the one after '${APP_IN_FRONT_LABEL}', it is already open: this is the tool, not openApp.`);
    expect(CHOOSE_SYSTEM).toContain("request to press, select or type something is not a WHERE question.");
    expect(TASK_TOOL.description).not.toContain("only when it takes more than one click or keystroke");
    expect(TASK_TOOL.description).toContain("a single step in that app that no other tool does");
    // F3: an instruction to act, however polite, is 'do'; 'show' only when asked to be shown or how.
    expect(CHOOSE_SYSTEM).toContain("A task's mode is 'do' for any request that tells you to do something, however politely, and 'show' only when");
    const mode = (TASK_TOOL.inputSchema.properties as Record<string, { description?: string }>)["mode"];
    expect(mode?.description).toContain("'do' when the request tells you to do something, plainly or politely");
    expect(mode?.description).not.toContain("'show' when the user wants to be shown, walked through, or asks how or where;");
  });
});
