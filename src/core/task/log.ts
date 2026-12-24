// The `[task]` console line (M44b). Built ONLY from fields that cannot hold her content: a round number, a tool
// name from the menu, a control TYPE, a tier, an outcome code, times and counts. Never a control's name, a window
// title, typed text, a goal or a file name: those are screen text and her words (CLAUDE.md, the task loop).
import { canonicalToolName } from "../chain.ts";
import type { PlannedStep, Risk } from "../types.ts";
import { TASK_TOOL_NAME } from "./meta.ts";

export type TaskLogOutcome =
  | "ok"
  | "clicked"
  // M45 F16: she clicked something else and the window changed, so it looks again.
  | "elsewhere"
  // M45 R1: what the box was on moved or closed before she clicked it.
  | "gone"
  | "refused"
  | "failed"
  | "declined"
  | "stopped"
  | "expired"
  | "bad-answer"
  | "done"
  | "cannot"
  | "bound"
  | "switched"
  // Dialogs D1: the model said it was over, and another of the task's windows had come up meanwhile.
  | "overtaken"
  // Keys K7: the task's own window closed.
  | "closed"
  | "read-failed"
  | "model-failed"
  // M44c: no press inside the box within the wait, or presses could not be watched.
  | "no-press"
  | "no-presses"
  // M44e: the keyboard could not be given back to the task's window (core/task/follow.ts).
  | "focus-lost"
  // M45c: the page opened a dialog of its own.
  | "asked"
  // M45d: a page nothing is done in, or a tab that could not be told.
  | "page"
  // M45g: the step picked would have gone round in circles, so it was not run.
  | "circles"
  // M45 F18: she pressed the hotkey while the step waited for her click, so the wait was given up.
  | "paused";

// M45 F17. A refused plan is printed as the model sent it, and a task in it held what she asked for in its goal and its
// line. PRIVACY.md says none of a task is logged, so those are lengths here.
export function planForLog(plan: readonly PlannedStep[]): unknown[] {
  return plan.map((step) => {
    if (canonicalToolName(step.tool, [TASK_TOOL_NAME]) !== TASK_TOOL_NAME) return step;
    const { goal, mode } = step.arguments;
    return { tool: step.tool, goalChars: typeof goal === "string" ? goal.length : 0, mode: mode === "show" || mode === "do" ? mode : null };
  });
}

export interface TaskLogEntry {
  round: number;
  tool: string | null;
  controlType: string | null;
  tier: Risk | null;
  outcome: TaskLogOutcome;
  // A short code beside the outcome: the bad answer's kind ("bad-number") or the bound ("steps"). Codes only.
  detail?: string;
  // A key's rule and the kind of place it was judged by (keyRisk.ts `keyNote`). Codes only.
  key?: string;
  ms: number;
  calls: number;
}

export function taskLine(entry: TaskLogEntry): string {
  const parts = [
    `round ${entry.round}`,
    `tool ${entry.tool ?? "-"}`,
    `control ${entry.controlType ?? "-"}`,
    ...(entry.key === undefined ? [] : [entry.key]),
    `tier ${entry.tier ?? "-"}`,
    `outcome ${entry.outcome}${entry.detail === undefined ? "" : ` (${entry.detail})`}`,
    `${entry.ms} ms`,
    `calls ${entry.calls}`,
  ];
  return `[task] ${parts.join(" | ")}`;
}
