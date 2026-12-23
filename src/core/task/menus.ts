// What each mode may use (M44b). Fixed lists of names in core: a task tool is offered only when its name is on
// its mode's list AND the app registered it. "Show me" can only point; acting is "Do it" only.
import type { Tool, ToolSchema } from "../types.ts";
import type { TaskMode } from "./types.ts";

export const DONE_TOOL_NAME = "done";
export const CANNOT_TOOL_NAME = "cannot";

// Tools that point and wait for her click. In both modes: in "Do it", a control with no action is pointed at
// and she clicks it (her answer: M44 makes no mouse clicks).
export const SHOW_TOOLS: readonly string[] = ["pointTo"];

// M45g. Tools in both modes that neither point nor act: scrollTo brings a control into view (her answer: Show me may
// scroll). Not a pointing step, so its outcome is "it worked", not "the user clicked it".
export const BOTH_TOOLS: readonly string[] = ["scrollTo"];

// Tools that act. "Do it" only (M44d builds them; M45d adds the two that open something: core/tools/task/open.ts).
export const DO_TOOLS: readonly string[] = [
  "pressControl",
  "toggleControl",
  "expandControl",
  "selectControl",
  "setText",
  "typeText",
  "pressKeys",
  "openApp",
  "openSite",
];

export const MAX_SUMMARY_CHARS = 300;

// Ends the run: the task is finished. The summary is shown and spoken as the task's answer.
export const DONE_TOOL: ToolSchema = {
  name: DONE_TOOL_NAME,
  description:
    "The task is finished. Call this when the earlier steps have done what the user asked, or, in show mode, " +
    "when you have pointed at the last step. Say what was done in at most ten words.",
  inputSchema: {
    type: "object",
    properties: { summary: { type: "string", description: "At most ten words for the user: what was done." } },
    required: ["summary"],
  },
};

// Ends the run: the task cannot be done here. The reason is shown and spoken.
export const CANNOT_TOOL: ToolSchema = {
  name: CANNOT_TOOL_NAME,
  description:
    "The task cannot be done from here: what it needs is not in this window, the app cannot do it, or the " +
    "earlier steps did not work. Say why in one short sentence.",
  inputSchema: {
    type: "object",
    properties: { reason: { type: "string", description: "One short sentence for the user." } },
    required: ["reason"],
  },
};

export function allowedIn(mode: TaskMode, name: string): boolean {
  return SHOW_TOOLS.includes(name) || BOTH_TOOLS.includes(name) || (mode === "do" && DO_TOOLS.includes(name));
}

// The tools this mode may run, from the ones the app registered, in the lists' order.
export function toolsFor(mode: TaskMode, registered: readonly Tool[]): Tool[] {
  const order = mode === "show" ? [...SHOW_TOOLS, ...BOTH_TOOLS] : [...SHOW_TOOLS, ...BOTH_TOOLS, ...DO_TOOLS];
  return order.flatMap((name) => registered.filter((tool) => tool.name === name && allowedIn(mode, name)));
}

// The menu the model is shown: the mode's tools, then done and cannot.
export function menuFor(mode: TaskMode, registered: readonly Tool[]): ToolSchema[] {
  return [
    ...toolsFor(mode, registered).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    DONE_TOOL,
    CANNOT_TOOL,
  ];
}
