// The bounded task loop (M44b, docs/M44-plan.md "How the loop runs").
//
// Each round: check the bounds and Stop, read the window in front, ask the model ONCE (re-asked once on a bad
// answer), and run the ONE tool it picked through `runStep`: the planner's own step, with every gate a lone call
// passes (validation, the tier, narration, the confirm). There is no second gate here to drift from it. The
// engine never decides a tier, never acts on its own, and never takes a name from the model: a control is a
// number in this round's list, resolved by code.
import type { PlannerOutcome, Tool, ToolInput } from "../types.ts";
import type { Screenshot } from "../screen/screenshot.ts";
import type { JobGate } from "../jobs/gate.ts";
import { readTaskAnswer, type TaskAnswer } from "./answer.ts";
import { TASK_LIMITS, TaskBudget, TaskClock, boundSentence, type Bound, type TaskLimits } from "./bounds.ts";
import { taskWindow } from "./controls.ts";
import type { TaskLock } from "./lock.ts";
import { taskLine, type TaskLogEntry } from "./log.ts";
import { BOTH_TOOLS, SHOW_TOOLS, allowedIn, menuFor } from "./menus.ts";
import { buildTaskRequest, type StepOutcome, type TaskHistoryEntry } from "./request.ts";
import type { TaskControl, TaskFacts, TaskMode, TaskModel, TaskWindow, TaskWindowReader } from "./types.ts";
import { NO_PRESSES, PRESS_WAIT_MS, type PressWatch } from "./press.ts";
import { NO_HANDS, type TaskHands } from "./act.ts";
import type { Keyboard } from "./keyboard.ts";
import { keyNote, placeMatters, whyKeyAsks } from "./keyRisk.ts";
import { comboIn, KEY_PRESSER } from "./keys.ts";
import { KeyWishes, keyWordsIn } from "./keyWords.ts";
import { NotBroughtBack, SwitchedAway, WindowClosed } from "./follow.ts";
import { NOTHING_OPENS, type TaskOpener } from "./open.ts";
import { PageRefused, TabUnclear } from "../web/pages.ts";
import { PageAsked } from "../web/watch.ts";
import { GOING_ROUND, goesRound, readKey, stepKey, type PastStep } from "./circles.ts";

// What main hands the planner to run tasks with (M44e wires it; without it a task is refused).
export interface TaskSetup {
  model: TaskModel;
  window: TaskWindowReader;
  // The task tools the app registered (M44c: pointTo; M44d: the do tools). Offered by core/task/menus.ts's lists.
  tools: readonly Tool[];
  facts(): Promise<TaskFacts>;
  lock: TaskLock;
  // Where the `[task]` lines go.
  log(line: string): void;
  limits?: TaskLimits;
  // The monthly spending limit has been reached (core/spend.ts).
  overSpend?(): boolean;
  // A fresh screenshot for the round, with "Let it see my screen" on (M44e). Never stored or logged.
  screenshot?(): Promise<Screenshot | null>;
  // M44c. Her presses, for "Show me" (core/task/press.ts). Without it a walkthrough step ends the run.
  presses?: PressWatch;
  // M44d. What acts, for "Do it" (core/task/act.ts): main's UIA host and input host. Without it every act is
  // refused ("I can't act in windows here.").
  hands?: TaskHands;
  // M45d. What opens a site or an app for the task, and moves the task there.
  opens?: TaskOpener;
}

// M44c. Why a step ended the whole run from inside its tool (`TaskStepDeps.end`):
//   no-press:   she did not press inside the box within the wait;
//   no-presses: her presses cannot be watched;
//   switched:   the window read this round is no longer in front, so nothing was drawn;
//   stopped:    the job was stopped while the step waited on her;
//   asked:      the page opened a dialog of its own (M45c), which is hers to answer.
//   paused:     she pressed the hotkey while the step waited for her click (M45 F18). The run waits for Resume.
export type StepEnd = "no-press" | "no-presses" | "switched" | "stopped" | "asked" | "paused";

// What a step's tool is told about the task it is part of (`ToolDeps.task`). Set by the engine, never by a model.
export interface TaskStepDeps {
  // M45d. Her own words: which site she named is judged from them, never from the goal or the address a model wrote.
  instruction: string;
  // The control the model named, resolved by code from this round's list. Null for a tool that takes no number.
  control: TaskControl | null;
  window: TaskWindow;
  mode: TaskMode;
  // Pause it while waiting on her (her click in "Show me").
  clock: TaskClock;
  // M44c. The step's number (1-based), for the marker's "Step N" label.
  index: number;
  // M44c. The job's Stop (the notch's ×): a wait on her ends when it is aborted.
  signal: AbortSignal;
  // M45 F18. She pressed the hotkey during this step (JobGate.pausing): a wait on her click ends too.
  pausing: AbortSignal;
  presses: PressWatch;
  // M44c. Is the window read this round still in front? (TaskWindowReader.stillInFront)
  stillInFront(): Promise<boolean>;
  // M45 F16. Has the window in front changed since this round's read? (TaskWindowReader.movedOn)
  movedOn(): Promise<boolean>;
  // M45 F16. She clicked something else and the window changed: the step's outcome is that, and the next round looks again.
  wentElsewhere(): void;
  // M45 R1. The control moved or closed before she clicked it: the same, the next round looks again.
  controlGone(): void;
  // M44c. End the whole run after this step, for a reason only the step can see. The step's own outcome is
  // still returned; the engine reads this first.
  end(why: StepEnd): void;
  // M44d. What acts in the window read this round (TaskSetup.hands, or one that refuses).
  hands: TaskHands;
  // Where the keyboard is, read before a key that depends on it (docs/keys-plan.md). Null: it can't be said.
  keyboard: Keyboard | null;
  // What her own words asked to save, close or paste, less what was already pressed for them.
  wishes: KeyWishes;
  // M45d. What opens a site or an app, and moves the task there.
  opens: TaskOpener;
  // M44d. This "Do it" step pointed at a control with no action, and she clicked it herself: its outcome is "the
  // user clicked it", not "it worked", and nothing of ours acted, so there is no settle wait after it.
  handedToHer(): void;
}

// The planner's `runStep`, bound to its task position. `index` is the step's number (1-based).
export type TaskStepRunner = (
  tool: Tool,
  input: ToolInput,
  step: { index: number; gate: JobGate; task: TaskStepDeps },
) => Promise<PlannerOutcome>;

export type TaskEnd =
  | { kind: "done"; summary: string; steps: number }
  | { kind: "cannot"; reason: string; steps: number }
  | { kind: "bound"; bound: Bound; steps: number }
  | { kind: "stopped"; steps: number }
  // M45e. She pressed Cancel on the browser's own bar.
  | { kind: "cancelled"; steps: number }
  | { kind: "expired"; steps: number }
  | { kind: "declined"; steps: number }
  | { kind: "switched"; steps: number }
  // Keys K7. The task's own window closed. `asked`: her words asked for something to be closed, so this is no refusal.
  | { kind: "closed"; asked: boolean; steps: number }
  | { kind: "no-press"; steps: number }
  | { kind: "asked"; steps: number }
  // M45d. A page nothing is done in, or a tab that could not be told: `sentence` is one of core/web/pages.ts's.
  | { kind: "page"; sentence: string; steps: number }
  // M45g. The step picked would have gone round in circles (core/task/circles.ts); it was not run.
  | { kind: "circles"; steps: number }
  | { kind: "failed"; why: "read" | "model" | "answers" | "mode" | "presses" | "focus"; steps: number };

export const READ_FAILED = "I couldn't read the window in front, so I stopped.";
export const MODEL_FAILED = "I couldn't reach the model, so I stopped.";
export const TWO_BAD_ANSWERS = "I couldn't work out the next step, so I stopped.";
export const NOT_IN_THIS_MODE = "I was only showing you the steps, so I stopped instead of doing one.";
export const SWITCHED = "You switched windows, so I stopped.";
// Says only what is known. Whether everything she asked for was done by then is not.
export const WINDOW_CLOSED = "The window closed, so I stopped there.";
export const STOPPED = "Stopped.";
export const BAR_CANCELLED = "You stopped it from the browser's bar.";
export const DECLINED_STEP = "You didn't approve that, so I stopped.";
export const EXPIRED_TASK = "I waited for you too long, so I stopped.";
export const NO_PRESS = `I waited ${PRESS_WAIT_MS / 60_000} minutes for your click, so I stopped.`;
export const PRESSES_FAILED = "I couldn't watch for your clicks, so I stopped.";
// M45c. A page's alert, confirm or "leave this page?" is never answered.
export const PAGE_ASKED = "The page asked you something, so I stopped.";
// M44e. The keyboard could not be given back to her window (core/task/follow.ts); nothing was acted on.
export const FOCUS_NOT_BACK = "I couldn't bring that window back to the front, so I stopped.";

function stepsDone(steps: number): string {
  if (steps === 0) return "Nothing was done.";
  return steps === 1 ? "I did 1 step before that." : `I did ${steps} steps before that.`;
}

// The sentence she is shown and told at the end. Every word is from code except a done's summary and a cannot's
// reason, which are the model's, shown as its answer (like any M36 answer).
export function endSentence(end: TaskEnd, limits: TaskLimits = TASK_LIMITS): string {
  switch (end.kind) {
    case "done":
      return end.summary;
    case "cannot":
      return `I couldn't finish it: ${end.reason}`;
    case "bound":
      return boundSentence(end.bound, limits, end.steps);
    case "stopped":
      return `${STOPPED} ${stepsDone(end.steps)}`;
    case "cancelled":
      return `${BAR_CANCELLED} ${stepsDone(end.steps)}`;
    case "expired":
      return `${EXPIRED_TASK} ${stepsDone(end.steps)}`;
    case "declined":
      return `${DECLINED_STEP} ${stepsDone(end.steps)}`;
    case "switched":
      return `${SWITCHED} ${stepsDone(end.steps)}`;
    case "closed":
      return end.steps === 0 ? `${WINDOW_CLOSED} Nothing was done.` : `${WINDOW_CLOSED} I did ${end.steps} ${end.steps === 1 ? "step" : "steps"}.`;
    case "no-press":
      return `${NO_PRESS} ${stepsDone(end.steps)}`;
    case "asked":
      return `${PAGE_ASKED} ${stepsDone(end.steps)}`;
    case "page":
      return `${end.sentence} ${stepsDone(end.steps)}`;
    case "circles":
      return `${GOING_ROUND} ${stepsDone(end.steps)}`;
    case "failed": {
      const why = {
        read: READ_FAILED,
        model: MODEL_FAILED,
        answers: TWO_BAD_ANSWERS,
        mode: NOT_IN_THIS_MODE,
        presses: PRESSES_FAILED,
        focus: FOCUS_NOT_BACK,
      }[end.why];
      return `${why} ${stepsDone(end.steps)}`;
    }
  }
}

// The one line said at the start (her answer: only the start, a confirm and the end are spoken).
export function startSentence(mode: TaskMode, note: string | null): string {
  const lead =
    mode === "show"
      ? "I'll show you, one step at a time. Click each thing I point at."
      : "I'll do it one step at a time. You can stop me from the notch.";
  return note === null ? lead : `${note} ${lead}`;
}

const NEVER_STOPPED: AbortSignal = new AbortController().signal;

// The job's gate, with the clock stopped while the run waits on her: a paused job (waitIfPaused, enterStep) and a
// confirm (from beforeConfirm until the handler starts, or the step ends). A gate that can't be paused never is.
export function clockedGate(gate: JobGate, clock: TaskClock): JobGate & Required<Pick<JobGate, "waitIfPaused" | "isPaused" | "pausing">> {
  return {
    ...(gate.stopped === undefined ? {} : { stopped: gate.stopped }),
    admit: (plan) => gate.admit(plan),
    waitIfPaused: () => clock.waitingOnUser(() => gate.waitIfPaused?.() ?? Promise.resolve({ answer: "go", waited: false })),
    isPaused: () => gate.isPaused?.() ?? false,
    pausing: () => gate.pausing?.() ?? NEVER_STOPPED,
    enterStep: (step) => clock.waitingOnUser(() => gate.enterStep(step)),
    leaveStep: () => gate.leaveStep(),
    beforeConfirm: () => {
      clock.pause();
      return gate.beforeConfirm();
    },
    handlerStarting: () => {
      clock.resumeAll();
      gate.handlerStarting();
    },
    handlerFinished: () => gate.handlerFinished(),
    ...(gate.stepSays === undefined ? {} : { stepSays: (text: string) => gate.stepSays?.(text) }),
  };
}

interface RunArgs {
  instruction: string;
  goal: string;
  mode: TaskMode;
  // M45d. The tab she was on when she asked (TaskFacts.tab).
  tab?: string | null;
  setup: TaskSetup;
  gate: JobGate;
  runStep: TaskStepRunner;
  now: () => number;
}

export async function runTask(args: RunArgs): Promise<TaskEnd> {
  try {
    const end = await runRounds(args);
    // M45e. Cancel on the browser's bar takes the page away from whatever was under way, so it comes back as a failed
    // read, a switch or a stop, by what that was. Whichever it was, she stopped it.
    const cancelled = args.setup.window.cancelled?.().aborted === true && args.gate.stopped?.aborted !== true;
    return cancelled && end.kind !== "done" ? { kind: "cancelled", steps: end.steps } : end;
  } finally {
    await args.setup.window.finish?.();
  }
}

async function runRounds(args: RunArgs): Promise<TaskEnd> {
  const { instruction, goal, mode, setup, runStep, now } = args;
  const limits = setup.limits ?? TASK_LIMITS;
  const clock = new TaskClock(now);
  const budget = new TaskBudget(clock, limits, setup.overSpend ?? (() => false));
  const gate = clockedGate(args.gate, clock);
  const history: TaskHistoryEntry[] = [];
  // M45g. Every step run, as the going-round rules compare them.
  const past: PastStep[] = [];
  const wishes = new KeyWishes(instruction);
  // This round's key, for its log line.
  let key: string | undefined;
  // M45 R5 (Sejal's look, 2026-12-24: "1, 3, 4 and there's no 2nd step"). Scrolls so far. One is over before it can be
  // seen, so it has the number of the step it is for. Every bound still counts it.
  let scrolls = 0;
  let round = 0;
  setup.window.start?.(mode, { tab: args.tab ?? null, wanted: `${instruction} ${goal}`, paused: () => gate.isPaused() });
  // The notch's Stop, or Cancel on the browser's bar: both end a model's answer and a wait on her at once.
  const stops = [args.gate.stopped, setup.window.cancelled?.()].filter((stop) => stop !== undefined);
  const signal = stops.length === 0 ? NEVER_STOPPED : AbortSignal.any(stops);

  const log = (entry: Omit<TaskLogEntry, "round" | "calls">): void =>
    setup.log(taskLine({ ...entry, ...(key === undefined ? {} : { key }), round, calls: budget.calls }));
  // M44e. A window found not in front ends the run as switched, unless the reason was the keyboard not coming back.
  const switched = (steps: number): TaskEnd =>
    setup.window.focusLost?.() === true ? { kind: "failed", why: "focus", steps } : { kind: "switched", steps };
  const windowClosed = (): TaskEnd => ({ kind: "closed", asked: keyWordsIn(instruction).close !== "no", steps: budget.steps });
  const bound = (which: Bound): TaskEnd => {
    log({ tool: null, controlType: null, tier: null, outcome: "bound", detail: which, ms: 0 });
    return { kind: "bound", bound: which, steps: budget.steps };
  };

  // M45 F18. Wait for Resume if she has paused the task. "waited": what was read or asked before it is old.
  const resumed = async (): Promise<"going" | "waited" | TaskEnd> => {
    const { answer, waited } = await gate.waitIfPaused();
    if (answer !== "go") return { kind: answer === "expired" ? "expired" : "stopped", steps: budget.steps };
    if (waited) setup.window.resumed?.();
    return waited ? "waited" : "going";
  };

  for (;;) {
    round += 1;
    key = undefined;
    if (signal.aborted) return { kind: "stopped", steps: budget.steps };
    // Before anything looks at her window: the look itself gives it the keyboard.
    const before = await resumed();
    if (typeof before === "object") return before;
    const stepBound = budget.beforeStep();
    if (stepBound !== null) return bound(stepBound);

    // Read the window in front.
    const readStarted = now();
    let window: TaskWindow;
    try {
      const read = await setup.window.read();
      window = "controls" in read ? read : taskWindow(read);
    } catch (error) {
      // She paused it during the look, so what the look ran into says nothing. (`Paused` is thrown only then.)
      if (gate.isPaused()) continue;
      if (error instanceof NotBroughtBack) {
        log({ tool: null, controlType: null, tier: null, outcome: "focus-lost", ms: now() - readStarted });
        return { kind: "failed", why: "focus", steps: budget.steps };
      }
      if (error instanceof WindowClosed) {
        log({ tool: null, controlType: null, tier: null, outcome: "closed", ms: now() - readStarted });
        return windowClosed();
      }
      if (error instanceof SwitchedAway) {
        log({ tool: null, controlType: null, tier: null, outcome: "switched", ms: now() - readStarted });
        return { kind: "switched", steps: budget.steps };
      }
      if (error instanceof PageAsked) {
        log({ tool: null, controlType: null, tier: null, outcome: "asked", ms: now() - readStarted });
        return { kind: "asked", steps: budget.steps };
      }
      if (error instanceof PageRefused || error instanceof TabUnclear) {
        const detail = error instanceof PageRefused ? error.kind : "unclear";
        log({ tool: null, controlType: null, tier: null, outcome: "page", detail, ms: now() - readStarted });
        return { kind: "page", sentence: error.message, steps: budget.steps };
      }
      log({ tool: null, controlType: null, tier: null, outcome: "read-failed", ms: now() - readStarted });
      return { kind: "failed", why: "read", steps: budget.steps };
    }
    const menu = menuFor(mode, setup.tools);

    // Ask once; on a bad answer, once more with a fixed line. Each ask is a call.
    let answer: TaskAnswer | null = null;
    for (let attempt = 0; attempt < 2 && answer === null; attempt += 1) {
      const callBound = budget.beforeCall();
      if (callBound !== null) return bound(callBound);
      if (signal.aborted) return { kind: "stopped", steps: budget.steps };
      budget.calls += 1;
      const asked = now();
      const image = setup.screenshot === undefined ? null : await setup.screenshot();
      const request = buildTaskRequest({ instruction, goal, mode, window, history, reask: attempt > 0 });
      let read: TaskAnswer;
      try {
        read = readTaskAnswer(await setup.model.nextTaskStep(request, menu, signal, image), menu, window);
      } catch {
        if (signal.aborted) return { kind: "stopped", steps: budget.steps };
        log({ tool: null, controlType: null, tier: null, outcome: "model-failed", ms: now() - asked });
        return { kind: "failed", why: "model", steps: budget.steps };
      }
      if (signal.aborted) return { kind: "stopped", steps: budget.steps };
      if (read.kind === "bad") {
        // A second bad answer leaves `answer` null, and the run ends below.
        log({ tool: null, controlType: null, tier: null, outcome: "bad-answer", detail: read.why, ms: now() - asked });
        continue;
      }
      answer = read;
    }
    if (answer === null) return { kind: "failed", why: "answers", steps: budget.steps };

    // Dialogs D1. The model takes seconds to answer, and a window an act opens can come up meanwhile: Save, then "Saved" with the
    // Save window waiting. So it is asked again with that window read. The bounds count each ask; a look that fails says nothing.
    if ((answer.kind === "done" || answer.kind === "cannot") && (await setup.window.overtaken?.().catch(() => false)) === true) {
      log({ tool: answer.kind, controlType: null, tier: null, outcome: "overtaken", ms: 0 });
      continue;
    }
    if (answer.kind === "done") {
      log({ tool: "done", controlType: null, tier: null, outcome: "done", ms: 0 });
      return { kind: "done", summary: answer.summary, steps: budget.steps };
    }
    if (answer.kind === "cannot") {
      log({ tool: "cannot", controlType: null, tier: null, outcome: "cannot", ms: 0 });
      return { kind: "cannot", reason: answer.reason, steps: budget.steps };
    }
    // Where the keyboard is. Asked before the last check for a pause, so that nothing is awaited after it.
    const combo = mode === "do" && answer.tool === KEY_PRESSER ? comboIn(answer.input) : null;
    let keyboard: Keyboard | null = null;
    if (combo !== null) {
      if (placeMatters(combo)) keyboard = (await setup.hands?.keyboardAt?.(window).catch(() => null)) ?? null;
      key = keyNote(combo, keyboard, whyKeyAsks(combo, keyboard, wishes.allows(combo.label)));
    }
    // The step was picked from a window she has had back since. From here to `runStep`'s own `enterStep` nothing is
    // awaited, so no press can come between.
    const after = await resumed();
    if (typeof after === "object") return after;
    if (after === "waited") continue;

    // The engine's own check, behind the menu's: an acting tool never runs in "Show me".
    const chosen = answer.tool;
    const tool = setup.tools.find((entry) => entry.name === chosen);
    if (tool === undefined || !allowedIn(mode, chosen)) {
      log({ tool: chosen, controlType: answer.control?.controlType ?? null, tier: null, outcome: "refused", detail: "mode", ms: 0 });
      return { kind: "failed", why: "mode", steps: budget.steps };
    }

    // M45g. Judged before the step runs: a step that would go round is never taken.
    const step: PastStep = { key: stepKey(window, chosen, answer.control, answer.input), read: readKey(window) };
    if (goesRound(past, step)) {
      log({ tool: chosen, controlType: answer.control?.controlType ?? null, tier: null, outcome: "circles", ms: 0 });
      return { kind: "circles", steps: budget.steps };
    }
    past.push(step);

    budget.steps += 1;
    const started = now();
    let ended: StepEnd | null = null;
    let handed = false;
    let elsewhere: "elsewhere" | "gone" | null = null;
    const index = budget.steps - scrolls;
    const ran = await runStep(tool, answer.input, {
      index,
      gate,
      task: {
        instruction,
        control: answer.control,
        window,
        mode,
        clock,
        index,
        signal,
        pausing: gate.pausing(),
        presses: setup.presses ?? NO_PRESSES,
        stillInFront: () => setup.window.stillInFront().catch(() => false),
        movedOn: async () => (await setup.window.movedOn?.()) ?? false,
        wentElsewhere: () => {
          elsewhere = "elsewhere";
        },
        controlGone: () => {
          elsewhere = "gone";
        },
        end: (why) => {
          ended = why;
        },
        hands: setup.hands ?? NO_HANDS,
        keyboard,
        wishes,
        opens: setup.opens ?? NOTHING_OPENS,
        handedToHer: () => {
          handed = true;
        },
      },
    });
    clock.resumeAll();
    const ms = now() - started;
    const controlType = answer.control?.controlType ?? null;
    const tier = ran.tier ?? null;

    // M44c. The step ended the run from inside (her press never came, or the window changed under it). The step
    // did not do what it was for, so it is not counted as done. Stop wins: a wait ended by Stop is a stop.
    const endedBy = ended as StepEnd | null;
    if (endedBy !== null) {
      const done = budget.steps - 1;
      if (endedBy === "stopped" || signal.aborted) {
        log({ tool: tool.name, controlType, tier, outcome: "stopped", ms });
        return { kind: "stopped", steps: done };
      }
      switch (endedBy) {
        case "paused":
          // Not a step: the same one may be picked again after Resume, so it is not counted as going round either.
          log({ tool: tool.name, controlType, tier, outcome: "paused", ms });
          budget.steps = done;
          past.pop();
          continue;
        case "no-press":
          log({ tool: tool.name, controlType, tier, outcome: "no-press", ms });
          return { kind: "no-press", steps: done };
        case "no-presses":
          log({ tool: tool.name, controlType, tier, outcome: "no-presses", ms });
          return { kind: "failed", why: "presses", steps: done };
        case "switched":
          log({ tool: tool.name, controlType, tier, outcome: "switched", ms });
          return switched(done);
        case "asked":
          log({ tool: tool.name, controlType, tier, outcome: "asked", ms });
          return { kind: "asked", steps: done };
      }
    }

    if (BOTH_TOOLS.includes(tool.name)) scrolls += 1;
    if ((elsewhere as "elsewhere" | "gone" | null) === "gone") past[past.length - 1] = { ...step, gone: true };
    let outcome: StepOutcome;
    switch (ran.status) {
      case "ok":
        if (elsewhere !== null) outcome = { kind: elsewhere };
        else outcome = SHOW_TOOLS.includes(tool.name) || (handed as boolean) ? { kind: "clicked" } : { kind: "ok" };
        break;
      case "cancelled": {
        // Stop pressed (the job's signal) or the job's gate said so: stopped. Otherwise she declined a confirm.
        const stopped = signal.aborted || ran.result !== null;
        log({ tool: tool.name, controlType, tier, outcome: stopped ? "stopped" : "declined", ms });
        return stopped ? { kind: "stopped", steps: budget.steps - 1 } : { kind: "declined", steps: budget.steps - 1 };
      }
      case "expired":
        log({ tool: tool.name, controlType, tier, outcome: "expired", ms });
        return { kind: "expired", steps: budget.steps - 1 };
      case "refused":
        outcome = { kind: "refused", sentence: ran.result ?? "it could not be done." };
        break;
      default:
        outcome = { kind: "failed" };
    }
    log({ tool: tool.name, controlType, tier, outcome: outcome.kind, ms });
    history.push({ tool: tool.name, control: answer.control, ...(combo === null ? {} : { key: combo.label }), outcome });

    // After an act in "Do it": wait for the window to settle, and stop if she has switched windows.
    if (mode === "do" && outcome.kind === "ok") {
      const settled = await setup.window.afterAct();
      // Paused as the step ended: where she is now is not her leaving the task.
      if (settled !== "same" && !gate.isPaused()) {
        log({ tool: tool.name, controlType, tier, outcome: settled, ms: 0 });
        return settled === "closed" ? windowClosed() : { kind: "switched", steps: budget.steps };
      }
    }
  }
}
