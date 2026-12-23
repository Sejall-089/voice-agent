// The `task` meta-tool (M44b): how the planning model starts a task. Like `plan` (core/llm/plan.ts) it is not in
// the registry and has no handler, so the closed world holds: nothing can run under the name `task`. All three
// providers' replies pass through `classifyToolCalls`, which turns a call to it into `{ kind: "task" }`.
//
// OFFERED from M44e (docs/M44-plan.md, "Entry"): with a task engine (Pointing on, OpenAI), or as a stub that refuses
// with why there is none (`TaskOff`). A planner with neither does not offer it, and refuses a model that names it.
import type { ToolSchema } from "../types.ts";
import type { Feature } from "../setup.ts";
import type { TaskMode } from "./types.ts";

export const TASK_TOOL_NAME = "task";

// The goal is the model's restatement of her request, shown to the task model each round beside her own words.
// Bounded where it enters the app, like a plan step's `describe`.
export const MAX_GOAL_CHARS = 300;

// M44e. Why the app has no task engine, when it has none: said when a model starts a task anyway, with the "Set up"
// look for a feature (Pointing). Built by main from the same facts that decide whether the engine is built.
export interface TaskOff {
  sentence: string;
  feature?: Feature;
}

// M44e. Tasks plan each round on the Responses API (core/llm/openai.ts `nextTaskStep`), as web search does.
export const TASKS_NEED_OPENAI = "Tasks need OpenAI as the model provider.";

export const TASK_UNREADABLE =
  "I worked out that this is a task of several steps, but couldn't read how I meant to start it. Try saying it again.";

export const TASK_TOOL: ToolSchema = {
  name: TASK_TOOL_NAME,
  description:
    "Start a task of several steps in the app or web page in front, or on a site it opens first: walk the user through it ('show me how to turn on word " +
    "wrap', 'how do I change the font', 'walk me through turning on dark mode'), or do it for them ('turn on word wrap', " +
    "'turn on dark mode in Settings'). It also covers a single step in that app that no other tool does: pressing " +
    "a key, selecting text, typing into a box or into the app, choosing an item in a list, or acting on what is " +
    "selected there, a file selected in File Explorer included. When the app the request names is the one after " +
    "'App in front:', it is already open: this is the tool, not openApp. " +
    "It covers any setting, option, bar, panel or view inside that app: turning it on or off, showing or hiding it. " +
    "The application works through the app's own buttons and menus, so no tool of its own is needed for that " +
    "setting: never reply that there is no tool for it. A request that names no app means the app in front. " +
    "Never for a question you can answer in words, and never when one of the other tools does the whole job.",
  inputSchema: {
    type: "object",
    properties: {
      goal: {
        type: "string",
        description: "What the task is for, in a short sentence: 'turn on word wrap in Notepad'.",
      },
      mode: {
        type: "string",
        enum: ["show", "do"],
        description:
          "'do' when the request tells you to do something, plainly or politely ('can you…', 'please…'), even " +
          "when you will have to find the way there yourself; 'show' only when the user asks to be shown, walked " +
          "through or taught, or asks how to do it or where something is.",
      },
    },
    required: ["goal", "mode"],
  },
};

export interface TaskRequest {
  goal: string;
  mode: TaskMode;
}

// Shape only, like `parsePlan`. A goal that is missing or empty, or a mode that is neither word, is unreadable.
// Whether the task may run, and in which mode, is decided by code afterwards (core/task/mode.ts), which can only
// turn "do" into "show".
export function parseTask(input: unknown): TaskRequest | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const goal = record["goal"];
  const mode = record["mode"];
  if (typeof goal !== "string" || goal.trim().length === 0) return null;
  if (mode !== "show" && mode !== "do") return null;
  const trimmed = goal.trim().replace(/\s+/g, " ");
  return {
    goal: trimmed.length > MAX_GOAL_CHARS ? `${trimmed.slice(0, MAX_GOAL_CHARS).trimEnd()}…` : trimmed,
    mode,
  };
}
