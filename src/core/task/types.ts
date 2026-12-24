// M44, the task engine (docs/M44-plan.md). The types the engine and its parts share.
//
// The engine runs ONE bounded loop: each round it reads the window in front, asks the model once, and runs the
// ONE tool it picked through the planner's own `runStep` (every gate a lone call passes). What it is allowed to
// see and do is below; where each thing comes from is said beside it, because the rule of this milestone is that
// a name, a tier or a coordinate never comes from a model.
import type { Candidate, NativeRect, ToolSchema, UiElement } from "../types.ts";
import type { OutOfView } from "../screen/elements.ts";
import type { Screenshot } from "../screen/screenshot.ts";
import type { TargetKind } from "./targets.ts";
import type { PageRefusal } from "../web/pages.ts";
import type { PlainFacts, PlainSurface, WebFacts, WebSurface } from "../web/types.ts";

export type TaskMode = "show" | "do";

// The five UI Automation actions "Do it" can use (spec.md §2, "Added after v0 (M44)"). The host also reports
// ScrollItem as "scroll" (M45g), which is never one of a control's actions: only scrollTo uses it, on a control listed
// out of view.
export type ControlAction = "invoke" | "toggle" | "expand" | "select" | "value";
export const CONTROL_ACTIONS: readonly ControlAction[] = ["invoke", "toggle", "expand", "select", "value"];

// One control as the host reads it (M44d's ENUM, and the R1 fixtures in tests/fixtures/uia/m44): a `UiElement`
// plus what it offers. `states` holds what UI Automation said, as it said it ("On", "Collapsed", "False"), only
// for the states it supports.
export interface TaskElement extends UiElement {
  actions: readonly string[];
  states: Readonly<Record<string, string>>;
  password: boolean;
}

// The window in front as the host read it.
export interface TaskWindowRead {
  // M44d. The window's handle, as the host read it. Opaque to core: handed back to the hands, which act only while
  // this window is still the one in front. Never shown to the model.
  handle: number;
  // M44d. What kind of window it is (core/task/targets.ts, from the host's TARGETFACTS). "Do it" acts only in an
  // ordinary one.
  target: TargetKind;
  // The app, from the process (code): "Notepad", "Settings". Shown to the model as data.
  app: string;
  // The window's title. Data from the screen: it can hold a file name, so it is never logged.
  title: string;
  windowRect: NativeRect;
  elements: readonly TaskElement[];
}

// A numbered control the model may name. Built by code (core/task/controls.ts) from what the host read.
export interface TaskControl extends Candidate {
  automationId: string;
  actions: readonly ControlAction[];
  toggled?: "on" | "off" | "mixed";
  expanded?: boolean;
  selected?: boolean;
  readOnly?: boolean;
  password: boolean;
  // M45b. Set on a web page's control, read over CDP (core/web): what code knows about it, and which node it is. Its
  // `rect` is then CSS pixels in the page's view, NOT screen pixels: nothing may draw or act from it without M45c's
  // mapping.
  web?: WebFacts;
  // M45f. Set on a control of a page seen through UI Automation only (core/web/plain.ts). Its rect is the screen's.
  plain?: PlainFacts;
  // M45g. Set on a control read through UI Automation that is out of view (core/screen/elements.ts
  // outOfViewElements). It is listed so the model knows it is there; nothing is done with it but scrollTo, since its
  // rectangle is off the screen (a web control read over CDP says so in `web.outOfView`, and its acts scroll).
  outOfView?: OutOfView;
}

// One round's view of the window: the list the model is shown, numbered from 1.
export interface TaskWindow {
  handle: number;
  target: TargetKind;
  windowRect: NativeRect;
  app: string;
  title: string;
  controls: readonly TaskControl[];
  // M45b. Set when this is a web page read over CDP (core/web/webControls.ts).
  web?: WebSurface;
  // M45f. Set when this is a page seen through UI Automation only, in a browser without the extension.
  plain?: PlainSurface;
  // M45g. Controls out of view that were over the cap and are not listed (a UI Automation read).
  outOfViewNotListed?: number;
}

// Reads the window in front (main: the UIA host; tests: a fake from the R1 fixtures).
export interface TaskWindowReader {
  // The window in front, after the settle wait. Throws when it cannot be read. A web page read over CDP comes already
  // numbered (core/web/webControls.ts), since what it lists is chosen by the page's own rules.
  read(): Promise<TaskWindowRead | TaskWindow>;
  // After an act: wait for the window to settle (recon R5: up to 3 s), then say whether the window in front is
  // still the one acted in, or one that appeared because of the act ("same"), or one she switched to
  // ("switched"), or whatever came up when the task's own window closed ("closed"). Never called in show mode, where
  // her own click moves things on.
  afterAct(): Promise<"same" | "switched" | "closed">;
  // M44c. Is the window this round read still the one in front, where it was? Asked by pointTo just before it
  // draws, so a box is never drawn over a window she has switched to (M15's asymmetry, pointAt.ts step 4). A
  // check that cannot say is false.
  stillInFront(): Promise<boolean>;
  // M45 F16. Has the window in front changed since it was read: another one, or this one under a new title? Asked after she
  // clicked outside the box. One of the app's own in front is no change.
  movedOn?(): Promise<boolean>;
  // Dialogs D1. Has another of the task's own windows come up in front since this round's read (a Save window, a moment after Save
  // was pressed)? Asked before the model's word that the task is over is taken. Looks only.
  overtaken?(): Promise<boolean>;
  // M44e. A new task begins (core/task/follow.ts keeps which window is the task's between rounds).
  start?(mode: TaskMode, from?: TaskStart): void;
  // M45d. The task is over, however it ended: what was held for its length is let go (the browser's connection, its
  // stopped downloads). Never rejects.
  finish?(): Promise<void>;
  // M44e. The last "not in front" was the keyboard not coming back to the task's window (FOCUS_NOT_BACK), not her
  // switching.
  focusLost?(): boolean;
  // M45 F18. She pressed Resume: the next read brings the task's window (and its tab) back to the front first, from
  // wherever she went meanwhile.
  resumed?(): void;
  // M45e. Aborted when she pressed Cancel on the browser's own bar during this task. Asked once `start` was called.
  cancelled?(): AbortSignal;
}

// M45d. What a reader is told as a task begins.
export interface TaskStart {
  // The tab she was on when she asked (TaskFacts.tab).
  tab: string | null;
  // Her words and the goal: they only choose which of a long page's controls are listed (core/web/webControls.ts).
  wanted: string;
  // M45 F18. Has she paused the task? The keyboard is not given back to its window then (JobGate.isPaused).
  paused?(): boolean;
}

// What the task model answered in one round. Its calls' names and arguments are model text, read by
// core/task/answer.ts and nothing else.
export interface TaskModelReply {
  calls: readonly { name: string; input: unknown }[];
  text: string | null;
  // Set when the model was cut off before it finished (its reason).
  cutOff: string | null;
}

// The model each round is asked (main: OpenAILLMClient on the Responses API, `store: false`). An interface of its
// own, not a method on LLMClient: the Realtime planner hears and plans, but a task's rounds always go to the
// Responses API.
export interface TaskModel {
  nextTaskStep(
    request: string,
    menu: readonly ToolSchema[],
    signal: AbortSignal,
    image: Screenshot | null,
  ): Promise<TaskModelReply>;
}

// M45d. The window in front, as a place for a task:
//   none:      not a browser;
//   page:      a web page a task can act in (the agent's Chrome, or a browser with the extension);
//   blank:     an empty tab: nothing to act on, but a site can be opened from it;
//   unreached: a browser it can't reach (a browser not measured, a window that is not an ordinary one);
//   plain:     a web page in a measured browser without the extension, seen through UI Automation only (M45f);
//   unseen:    a browser with the extension, in a window the extension is told nothing of (M45e);
//   unclear:   not exactly one tab could be the one she is on;
//   the rest:  a page never acted in (core/web/pages.ts).
export type BrowserFront = "none" | "page" | "plain" | "blank" | "unreached" | "unseen" | "unclear" | PageRefusal;

// What the engine knows about the PC when a task starts.
export interface TaskFacts {
  // "Pointing at things" is on (her answer: "Do it" comes with Pointing).
  pointing: boolean;
  // The Windows display language is English (the risky-name list is English: M44d).
  english: boolean;
  // What the window in front is, when it is a browser.
  browser: BrowserFront;
  // The tab she is on, when it is one a task can start from. A task that finds her on another one by its first round
  // stops: what she asked was about this page.
  tab: string | null;
  // M45 F14. The site of the page she is on, from its address (never its title); absent when there is none to work in.
  // Compared on this PC with a short list; never logged, and not sent by this.
  site?: string;
  // M44 F11. The window in front when she pressed the hotkey was the Voice Agent window. The hotkey's snapshot skips
  // the app's own windows (M16.11), so without this the task would run in the window BEHIND it (live: dark mode was
  // turned on in Claude). A task is refused instead.
  ownInFront: boolean;
}
