// The `task` meta-tool (M44b): how the planning model starts a task. Like `plan` (core/llm/plan.ts) it is not in
// the registry and has no handler, so the closed world holds: nothing can run under the name `task`. All three
// providers' replies pass through `classifyToolCalls`, which turns a call to it into `{ kind: "task" }`.
//
// It is OFFERED only from M44e, and only with Pointing on (docs/M44-plan.md, "Entry"). Until then a model that
// names it anyway is parsed here and refused by the planner, which has no task engine to run it.
import type { ToolSchema } from "../types.ts";
import type { TaskMode } from "./types.ts";

export const TASK_TOOL_NAME = "task";

// The goal is the model's restatement of her request, shown to the task model each round beside her own words.
// Bounded where it enters the app, like a plan step's `describe`.
export const MAX_GOAL_CHARS = 300;

export const TASK_UNREADABLE =
  "I worked out that this is a task of several steps, but couldn't read how I meant to start it. Try saying it again.";

export const TASK_TOOL: ToolSchema = {
  name: TASK_TOOL_NAME,
  description:
    "Start a task of several steps in the app in front: walk the user through it ('show me how to turn on word " +
    "wrap', 'how do I change the font', 'where do I turn on dark mode'), or do it for them ('turn on word wrap', " +
    "'turn on dark mode in Settings'). Use this only when it takes more than one click or keystroke in an app. " +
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
          "'show' when the user wants to be shown, walked through, or asks how or where; 'do' when they ask " +
          "for it to be done.",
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
