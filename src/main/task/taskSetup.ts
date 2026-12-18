// M44e-3. What runs a task in the app: one TaskSetup, shared by every job's planner (a task holds the one lock, so
// only one ever uses it at a time). Built by main when Pointing is on and the chat model is OpenAI; kept out of
// main.ts so it imports no electron and its adapters can be read in one place. The rules are all in core:
// core/task/follow.ts decides whose window it is and gives the keyboard back, core/task/act.ts judges each act,
// core/task/press.ts her presses.
import type { TaskSetup } from "../../core/task/engine.ts";
import { FollowingTaskWindow } from "../../core/task/follow.ts";
import { TaskLock } from "../../core/task/lock.ts";
import { PressWaiter, type PressFeed } from "../../core/task/press.ts";
import type { TaskFacts, TaskModel } from "../../core/task/types.ts";
import type { Screenshot } from "../../core/screen/screenshot.ts";
import { pointToTool } from "../../core/tools/task/pointTo.ts";
import { ACT_TOOLS } from "../../core/tools/task/act.ts";
import { KEY_TOOLS } from "../../core/tools/task/keys.ts";
import type { WindowsElements } from "../uia/WindowsElements.ts";
import type { WindowsInputInjector } from "../shell/WindowsInputInjector.ts";
import { WindowsTaskHands } from "./WindowsTaskHands.ts";

export interface TaskSetupDeps {
  model: TaskModel;
  elements: Pick<
    WindowsElements,
    "taskFront" | "windowRect" | "readTaskWindow" | "targetFacts" | "frontKind" | "findForAct" | "doAct" | "focusIn"
  >;
  injector: Pick<WindowsInputInjector, "handBack" | "typeInto" | "pressCombo">;
  // The window the hotkey snapshotted for the instruction being run (main's `pointTarget`).
  snapshot(): number | null;
  // M44 F11. The window in front at that hotkey was the Voice Agent window (main judges it with
  // core/task/targets.ts `startedInVoiceAgent`).
  ownInFront(): boolean;
  // The app's own windows a person does not open (not the Voice Agent window).
  ownWindows(): readonly number[];
  // The island steps aside for the task.
  stepAside(): void;
  presses: PressFeed;
  // The Windows display language is English (the risky-name list is English).
  english(): boolean;
  // A fresh picture of the screen, or null; asked each round only while "Let it see my screen" is on.
  screenshot(): Promise<Screenshot | null>;
  seeScreen(): boolean;
  overSpend(): boolean;
  log(line: string): void;
  ownPid: number;
}

export function createTaskSetup(deps: TaskSetupDeps): TaskSetup {
  const { elements, injector } = deps;
  const window = new FollowingTaskWindow({
    snapshot: () => deps.snapshot(),
    front: () => elements.taskFront(),
    ownWindows: () => deps.ownWindows(),
    read: async (handle) => {
      const raw = await elements.readTaskWindow(handle);
      return { title: raw.windowTitle, windowRect: raw.windowRect, elements: raw.elements };
    },
    facts: (handle) => elements.targetFacts(handle),
    rectOf: (handle) => elements.windowRect(handle),
    handBack: async (target, own) => {
      const did = await injector.handBack(target, own);
      // What the host did, never a name: "sent", "already" or "not-ours".
      deps.log(`[task] hand-back ${did}`);
    },
    stepAside: () => {
      deps.stepAside();
      return Promise.resolve();
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
    ownPid: deps.ownPid,
    log: deps.log,
  });
  return {
    model: deps.model,
    window,
    tools: [pointToTool, ...ACT_TOOLS, ...KEY_TOOLS],
    facts: async (): Promise<TaskFacts> => ({
      // Built only with Pointing on.
      pointing: true,
      english: deps.english(),
      browserInFront: (await elements.frontKind().catch(() => "other" as const)) === "browser",
      ownInFront: deps.ownInFront(),
    }),
    lock: new TaskLock(),
    log: deps.log,
    overSpend: deps.overSpend,
    screenshot: () => (deps.seeScreen() ? deps.screenshot() : Promise.resolve(null)),
    presses: new PressWaiter(deps.presses),
    hands: new WindowsTaskHands(elements, injector),
  };
}
