// M44b fakes for the task engine, written from the M44a recon (spec.md §9 M44), not from the engine's code.
//
// - The windows are her real control lists (tests/fixtures/uia/m44, R1), with every action and state as the
//   host read them.
// - Everything the real thing does asynchronously is async here, with a delay of its own (CLAUDE.md: a
//   synchronous fake cannot test ordering).
// - The model's failures are the real client's: a network error is a thrown Error; an abort is the SDK's
//   AbortError-shaped throw, thrown when the signal aborts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";
import type { Risk } from "../../src/core/risk.ts";
import type { NativeRect, Tool, ToolDeps, ToolInput, ToolSchema } from "../../src/core/types.ts";
import type {
  TaskElement,
  TaskModel,
  TaskModelReply,
  TaskWindow,
  TaskWindowRead,
  TaskWindowReader,
} from "../../src/core/task/types.ts";
import type { PressFeed, PressPoint } from "../../src/core/task/press.ts";
import type { ActOutcome, ActRequest, ActWindow, KeysOutcome, TaskHands } from "../../src/core/task/act.ts";
import type { Keyboard } from "../../src/core/task/keyboard.ts";
import type { KeyMeant } from "../../src/core/task/keyRisk.ts";
import type { KeyCombo } from "../../src/core/task/keys.ts";
import type { TaskControl } from "../../src/core/task/types.ts";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "uia", "m44");

interface FixtureElement {
  name: string;
  controlType: string;
  automationId: string;
  rect: { x: number; y: number; width: number; height: number };
  enabled: boolean;
  password: boolean;
  actions: string[];
  states: Record<string, string>;
}

// One of her R1 windows, as the host would hand it to the engine.
export function fixtureWindow(which: "notepad" | "settings" | "settings-display" | "calculator", title = "A window"): TaskWindowRead {
  const raw = JSON.parse(readFileSync(join(FIXTURES, `${which}-controls.json`), "utf8").replace(/^﻿/, "")) as {
    windowRect: { x: number; y: number; width: number; height: number };
    elements: FixtureElement[];
  };
  const elements: TaskElement[] = raw.elements.map((element) => ({
    name: element.name,
    controlType: element.controlType,
    automationId: element.automationId,
    rect: element.rect,
    enabled: element.enabled,
    offscreen: false,
    focusable: true,
    actions: element.actions,
    states: element.states,
    password: element.password,
  }));
  const app = { notepad: "Notepad", settings: "Settings", "settings-display": "Settings", calculator: "Calculator" }[which];
  return { handle: 4242, target: "ordinary", app, title, windowRect: raw.windowRect, elements };
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class FakeTaskWindow implements TaskWindowReader {
  public reads = 0;
  public afterActs = 0;
  private readonly windows: (TaskWindowRead | TaskWindow)[];
  private readonly after: ("same" | "switched" | "closed")[];

  // `windows`: what each read returns, in order; the last is repeated. `after`: each afterAct's answer, "same"
  // when the queue is empty.
  constructor(windows: (TaskWindowRead | TaskWindow)[], after: ("same" | "switched" | "closed")[] = [], private readonly failRead = false) {
    this.windows = [...windows];
    this.after = [...after];
  }

  // M45 F16. Each movedOn's answer in order, false when the queue is empty. "throws" fails as the UIA host does.
  public moves: (boolean | "throws")[] = [];
  public moveChecks = 0;

  async movedOn(): Promise<boolean> {
    await delay(2);
    this.moveChecks += 1;
    const next = this.moves.shift() ?? false;
    if (next === "throws") throw new Error("the UIA host did not answer");
    return next;
  }

  // Dialogs D1. Each overtaken's answer in order, false when the queue is empty. "throws" fails as the UIA host does.
  public overtakes: (boolean | "throws")[] = [];

  async overtaken(): Promise<boolean> {
    await delay(2);
    const next = this.overtakes.shift() ?? false;
    if (next === "throws") throw new Error("the UIA host did not answer");
    return next;
  }

  // M44e. What each read throws, in order (the real reader's NotBroughtBack, SwitchedAway and WindowClosed); `undefined`: none.
  public readThrows: (Error | undefined)[] = [];
  // M44e. The modes `start` was called with, and what `focusLost` answers.
  public readonly started: string[] = [];
  public lost = false;

  // M45d. The tab it was told to begin in.
  public readonly tabs: (string | null)[] = [];

  start(mode: "show" | "do", from?: { tab: string | null }): void {
    this.started.push(mode);
    this.tabs.push(from?.tab ?? null);
  }

  focusLost(): boolean {
    return this.lost;
  }

  // M45d.
  public finished = 0;

  async finish(): Promise<void> {
    await delay(2);
    this.finished += 1;
  }

  async read(): Promise<TaskWindowRead | TaskWindow> {
    await delay(2);
    this.reads += 1;
    if (this.failRead) throw new Error("the UIA host did not answer");
    const thrown = this.readThrows.shift();
    if (thrown !== undefined) throw thrown;
    return this.windows.length > 1 ? this.windows.shift()! : this.windows[0]!;
  }

  async afterAct(): Promise<"same" | "switched" | "closed"> {
    await delay(2);
    this.afterActs += 1;
    return this.after.shift() ?? "same";
  }

  // M44c. Each stillInFront's answer in order, true when the queue is empty. "throws" fails as the UIA host does.
  public inFront: (boolean | "throws")[] = [];
  public inFrontChecks = 0;

  async stillInFront(): Promise<boolean> {
    await delay(2);
    this.inFrontChecks += 1;
    const next = this.inFront.shift() ?? true;
    if (next === "throws") throw new Error("the UIA host did not answer");
    return next;
  }
}

// A call the fake model makes: a tool name and its arguments, as the real reply carries them.
export const call = (name: string, input: unknown = {}): TaskModelReply => ({
  calls: [{ name, input }],
  text: null,
  cutOff: null,
});

export class FakeTaskModel implements TaskModel {
  public readonly requests: string[] = [];
  public readonly menus: (readonly ToolSchema[])[] = [];
  public readonly images: (Screenshot | null)[] = [];
  public calls = 0;
  private readonly replies: (TaskModelReply | "network-error" | "hang")[];

  // Each round's reply in order. "network-error" throws as the SDK does on a failed request; "hang" waits until
  // the signal aborts, then throws as the SDK does on an abort.
  constructor(replies: (TaskModelReply | "network-error" | "hang")[]) {
    this.replies = [...replies];
  }

  async nextTaskStep(request: string, menu: readonly ToolSchema[], signal: AbortSignal, image: Screenshot | null): Promise<TaskModelReply> {
    this.calls += 1;
    this.requests.push(request);
    this.menus.push(menu);
    this.images.push(image);
    const reply = this.replies.shift();
    if (reply === "hang") {
      await new Promise<void>((_, reject) => {
        const abort = (): void => {
          const error = new Error("Request was aborted.");
          error.name = "AbortError";
          reject(error);
        };
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      });
      throw new Error("FakeTaskModel: a hung call ends only by its abort");
    }
    await delay(3);
    if (signal.aborted) {
      const error = new Error("Request was aborted.");
      error.name = "AbortError";
      throw error;
    }
    if (reply === "network-error") throw new Error("Connection error.");
    if (reply === undefined) throw new Error("FakeTaskModel: no reply queued");
    return reply;
  }
}

export interface TaskToolCall {
  input: ToolInput;
  deps: ToolDeps;
}

// A task tool as M44c and M44d will declare one: a `number` argument, a tier, and a handler that records what it
// was handed. `result` may be a string or a function of the call.
export function taskTool(
  name: string,
  options: {
    risk?: Risk;
    takesNumber?: boolean;
    calls?: TaskToolCall[];
    result?: string;
    throws?: Error;
    narrate?: string;
  } = {},
): Tool {
  const calls = options.calls;
  return {
    name,
    description: `The ${name} task tool (a fake).`,
    inputSchema:
      options.takesNumber === false
        ? { type: "object", properties: { keys: { type: "string" } }, required: ["keys"] }
        : { type: "object", properties: { number: { type: "number" } }, required: ["number"] },
    risk: options.risk ?? "caution",
    background: "foreground-only",
    planPhrase: name,
    confirmLabel: "Press it",
    confirmSummary: (_args, deps) => `Press "${deps.task?.control?.name ?? "?"}"?`,
    narrate: () => options.narrate ?? `Doing ${name}`,
    narrateAs: "shown",
    handler: async (input, deps) => {
      await delay(2);
      calls?.push({ input, deps });
      if (options.throws !== undefined) throw options.throws;
      return options.result ?? "Done.";
    },
  };
}

// M44c. Her presses, as main's shared pointer watcher would report them (DIP). Async like the real one: `ready`
// waits as the PowerShell host's start-up does (about 0.5 s real, R4; a few ms here), and a failed start REJECTS
// with an Error, as `WindowsPointerWatcher.prepare` does. Presses are delivered to whoever is subscribed when
// `press` is called; one made with nobody subscribed is lost, as the real watcher's are.
export class FakePressFeed implements PressFeed {
  public readyCalls = 0;
  public subscribed = 0;
  private readonly listeners = new Set<(point: PressPoint) => void>();
  private readonly losts = new Set<(reason: string) => void>();

  constructor(private readonly failStart = false) {}

  async ready(): Promise<void> {
    this.readyCalls += 1;
    await delay(3);
    if (this.failStart) throw new Error("pointer watcher: the host did not start");
  }

  subscribe(onPress: (point: PressPoint) => void, lost?: (reason: string) => void): () => void {
    this.subscribed += 1;
    this.listeners.add(onPress);
    if (lost !== undefined) this.losts.add(lost);
    return () => {
      this.listeners.delete(onPress);
      if (lost !== undefined) this.losts.delete(lost);
    };
  }

  // The host died and was not revived: every subscriber is told, as SharedPointerPresses does.
  fail(reason = "pointer watcher: the host exited"): void {
    const told = [...this.losts];
    this.listeners.clear();
    this.losts.clear();
    for (const lost of told) lost(reason);
  }

  get listening(): number {
    return this.listeners.size;
  }

  press(x: number, y: number): void {
    for (const listener of [...this.listeners]) listener({ x, y });
  }
}

// M44d. What acts, as main's hands would: every call is async with a delay of its own (the real ones are two
// round trips to a PowerShell host), records what it was asked, and answers from a queue (each outcome the real
// hands can return: core/task/act.ts). `seen` lets a test check what was on screen at the moment of the act.
export interface HandsCall {
  kind: "act" | "type" | "keys" | "scroll";
  handle: number;
  // M45c. The document a page's act is for.
  loaderId?: string;
  control?: TaskControl;
  request?: ActRequest;
  text?: string;
  combo?: KeyCombo;
  // What a key was let through on (core/task/keyRisk.ts).
  meant?: KeyMeant;
  // What the test's probe said at the moment of the call (the box drawn? the sleep done?).
  seen?: unknown;
}

export class FakeHands implements TaskHands {
  public readonly calls: HandsCall[] = [];
  public probe: () => unknown = () => undefined;
  // What the probe said of each act while the page settled after it.
  public readonly settling: unknown[] = [];
  // M45d. Where a page's control is on the screen; null as a real one is when that can't be said.
  public box: NativeRect | null = null;

  // M45 R1. Each look's answer; a real one rejects when the host does not answer. True when the queue is empty.
  public there: (boolean | "throws")[] = [];
  public looks = 0;

  async stillThere(): Promise<boolean> {
    this.looks += 1;
    const answer = this.there.shift() ?? true;
    await delay(2);
    if (answer === "throws") throw new Error("the UIA host did not answer");
    return answer;
  }

  async boxOf(): Promise<NativeRect | null> {
    await delay(2);
    return this.box;
  }

  constructor(
    private readonly acts: ActOutcome[] = [],
    private readonly keys: KeysOutcome[] = [],
    // M45g. Each scroll's answer, "ok" when the queue is empty.
    private readonly scrolls: ActOutcome[] = [],
  ) {}

  async scroll(window: ActWindow, control: TaskControl): Promise<ActOutcome> {
    this.calls.push({ kind: "scroll", handle: window.handle, loaderId: window.web?.loaderId, control, seen: this.probe() });
    await delay(2);
    return this.scrolls.shift() ?? "ok";
  }

  async act(window: ActWindow, control: TaskControl, request: ActRequest, sent?: () => Promise<void> | void): Promise<ActOutcome> {
    this.calls.push({ kind: "act", handle: window.handle, loaderId: window.web?.loaderId, control, request, seen: this.probe() });
    await delay(2);
    // M45 F7. Only a page's hands say when it was sent; the wait after it is the page settling.
    if (window.web !== undefined || window.plain !== undefined) await sent?.();
    this.settling.push(this.probe());
    await delay(2);
    return this.acts.shift() ?? "ok";
  }

  async typeText({ handle, web }: ActWindow, text: string): Promise<KeysOutcome> {
    this.calls.push({ kind: "type", handle, loaderId: web?.loaderId, text, seen: this.probe() });
    await delay(2);
    return this.keys.shift() ?? "ok";
  }

  // Where the keyboard is at each look, in turn; the last is repeated. Null, as a real one is when that can't be said.
  public keyboards: (Keyboard | null | "throws")[] = [null];
  public keyboardLooks = 0;
  // Called while a look is under way, before it answers.
  public onLook: () => void = () => undefined;

  async keyboardAt(): Promise<Keyboard | null> {
    this.keyboardLooks += 1;
    const answer = (this.keyboards.length > 1 ? this.keyboards.shift() : this.keyboards[0]) ?? null;
    await delay(2);
    this.onLook();
    if (answer === "throws") throw new Error("the UIA host did not answer");
    return answer;
  }

  async pressKeys({ handle, web }: ActWindow, combo: KeyCombo, meant: KeyMeant): Promise<KeysOutcome> {
    this.calls.push({ kind: "keys", handle, loaderId: web?.loaderId, combo, meant, seen: this.probe() });
    await delay(2);
    return this.keys.shift() ?? "ok";
  }
}
