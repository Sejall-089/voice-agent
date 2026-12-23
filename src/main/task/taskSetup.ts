// M44e-3. What runs a task in the app: one TaskSetup, shared by every job's planner (a task holds the one lock, so
// only one ever uses it at a time). Built by main when Pointing is on and the chat model is OpenAI; kept out of
// main.ts so it imports no electron and its adapters can be read in one place. The rules are all in core:
// core/task/follow.ts decides whose window it is and gives the keyboard back, core/task/act.ts judges each act,
// core/task/press.ts her presses.
import type { TaskSetup } from "../../core/task/engine.ts";
import { FollowingTaskWindow } from "../../core/task/follow.ts";
import { TaskLock } from "../../core/task/lock.ts";
import { PressWaiter, type PressFeed } from "../../core/task/press.ts";
import { handsFor } from "../../core/task/act.ts";
import type { BrowserFront, TaskFacts, TaskModel } from "../../core/task/types.ts";
import type { Screenshot } from "../../core/screen/screenshot.ts";
import { pointToTool } from "../../core/tools/task/pointTo.ts";
import { scrollToTool } from "../../core/tools/task/scroll.ts";
import { ACT_TOOLS } from "../../core/tools/task/act.ts";
import { KEY_TOOLS } from "../../core/tools/task/keys.ts";
import { OPEN_TOOLS } from "../../core/tools/task/open.ts";
import type { NativeRect } from "../../core/types.ts";
import type { TaskBrowser } from "../../core/web/tabs.ts";
import { pickBrowser, type PickDeps } from "../../core/browser/pickBrowser.ts";
import { TaskPages } from "../../core/web/taskPages.ts";
import { PlainPages } from "../../core/web/plainPages.ts";
import { classifyTarget } from "../../core/task/targets.ts";
import type { WindowsElements } from "../uia/WindowsElements.ts";
import type { WindowsInputInjector } from "../shell/WindowsInputInjector.ts";
import { actOutcomeOf, keysOutcomeOf, virtualKeysOf, WindowsTaskHands } from "./WindowsTaskHands.ts";

export interface TaskSetupDeps {
  model: TaskModel;
  elements: Pick<
    WindowsElements,
    | "taskFront" | "windowRect" | "readTaskWindow" | "targetFacts" | "findForAct" | "doAct" | "focusIn"
    | "openWindows" | "pageRect" | "webLook" | "webRead" | "webFind" | "webFocus" | "readBack"
  >;
  injector: Pick<WindowsInputInjector, "handBack" | "typeInto" | "pressCombo" | "bringForward">;
  // M45d. The agent's Chrome, or null when it isn't set up.
  agentBrowser: (() => Promise<TaskBrowser>) | null;
  // M45e. Her browsers with the Voice Agent extension (core/browser/browserLinks.ts).
  links: PickDeps["links"];
  // A rectangle of the screen's pixels in DIP, the units a browser measures its windows in.
  toDip(rect: NativeRect): NativeRect;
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
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const windows = (): ReturnType<typeof elements.openWindows> => elements.openWindows();
  const toDip = (rect: NativeRect): NativeRect => deps.toDip(rect);
  const pages = new TaskPages({
    connect: (at) => pickBrowser(at, { links: deps.links, agent: deps.agentBrowser, windows, toDip }),
    windows,
    toDip,
    inFront: () => window.stillInFront(),
    pageRect: (handle) => elements.pageRect(handle),
    sleep,
    now: Date.now,
  });
  // M45f. A browser without the extension: its page through UI Automation, with the stricter rules (core/web/plain.ts).
  const plain = new PlainPages({
    look: (handle) => elements.webLook(handle),
    read: (handle, page) => elements.webRead(handle, page),
    find: (handle, query) => elements.webFind(handle, query),
    focus: (handle, page) => elements.webFocus(handle, page),
    doAct: async (index, request) => actOutcomeOf(await elements.doAct(index, request)),
    readBack: () => elements.readBack(),
    typeInto: async (handle, text) => keysOutcomeOf(await injector.typeInto(handle, text)),
    pressCombo: async (handle, combo) => keysOutcomeOf(await injector.pressCombo(handle, virtualKeysOf(combo))),
    sleep,
    now: Date.now,
  });
  const window: FollowingTaskWindow = new FollowingTaskWindow({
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
    windows: () => elements.openWindows(),
    bringForward: async (target, from) => {
      deps.log(`[task] bring-forward ${await injector.bringForward(target, from)}`);
    },
    stepAside: () => {
      deps.stepAside();
      return Promise.resolve();
    },
    sleep,
    now: Date.now,
    ownPid: deps.ownPid,
    log: deps.log,
  }, pages, plain);
  // What a task would be in, at her snapshotted window.
  // M45f: told from her window's program (core/task/targets.ts), so a browser that was not measured is one too, and gets
  // Show me. One the extension or the agent's Chrome can't reach is looked at through UI Automation.
  const front = async (): Promise<{ browser: BrowserFront; tab: string | null }> => {
    const handle = deps.snapshot();
    if (handle === null) return { browser: "none", tab: null };
    const facts = await elements.targetFacts(handle).catch(() => null);
    if (facts === null || classifyTarget(facts, deps.ownPid) !== "browser") return { browser: "none", tab: null };
    const linked = await pages.look(handle);
    return linked.browser === "unreached" ? await plain.look(handle, facts.processName) : linked;
  };
  const desktop = new WindowsTaskHands(elements, injector);
  return {
    model: deps.model,
    window,
    tools: [pointToTool, scrollToTool, ...ACT_TOOLS, ...KEY_TOOLS, ...OPEN_TOOLS],
    facts: async (): Promise<TaskFacts> => ({
      // Built only with Pointing on.
      pointing: true,
      english: deps.english(),
      ...(await front()),
      ownInFront: deps.ownInFront(),
    }),
    lock: new TaskLock(),
    log: deps.log,
    overSpend: deps.overSpend,
    screenshot: () => (deps.seeScreen() ? deps.screenshot() : Promise.resolve(null)),
    presses: new PressWaiter(deps.presses),
    hands: handsFor(pages.hands, desktop, plain.hands),
    opens: window,
  };
}
