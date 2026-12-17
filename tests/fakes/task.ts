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
import type { Tool, ToolDeps, ToolInput, ToolSchema } from "../../src/core/types.ts";
import type {
  TaskElement,
  TaskModel,
  TaskModelReply,
  TaskWindowRead,
  TaskWindowReader,
} from "../../src/core/task/types.ts";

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
export function fixtureWindow(which: "notepad" | "settings" | "calculator", title = "A window"): TaskWindowRead {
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
  const app = { notepad: "Notepad", settings: "Settings", calculator: "Calculator" }[which];
  return { app, title, windowRect: raw.windowRect, elements };
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class FakeTaskWindow implements TaskWindowReader {
  public reads = 0;
  public afterActs = 0;
  private readonly windows: TaskWindowRead[];
  private readonly after: ("same" | "switched")[];

  // `windows`: what each read returns, in order; the last is repeated. `after`: each afterAct's answer, "same"
  // when the queue is empty.
  constructor(windows: TaskWindowRead[], after: ("same" | "switched")[] = [], private readonly failRead = false) {
    this.windows = [...windows];
    this.after = [...after];
  }

  async read(): Promise<TaskWindowRead> {
    await delay(2);
    this.reads += 1;
    if (this.failRead) throw new Error("the UIA host did not answer");
    return this.windows.length > 1 ? this.windows.shift()! : this.windows[0]!;
  }

  async afterAct(): Promise<"same" | "switched"> {
    await delay(2);
    this.afterActs += 1;
    return this.after.shift() ?? "same";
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
