// The `[task]` console line (M44b). Built ONLY from fields that cannot hold her content: a round number, a tool
// name from the menu, a control TYPE, a tier, an outcome code, times and counts. Never a control's name, a window
// title, typed text, a goal or a file name: those are screen text and her words (CLAUDE.md, the task loop).
import type { Risk } from "../types.ts";

export type TaskLogOutcome =
  | "ok"
  | "clicked"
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
  | "circles";

export interface TaskLogEntry {
  round: number;
  tool: string | null;
  controlType: string | null;
  tier: Risk | null;
  outcome: TaskLogOutcome;
  // A short code beside the outcome: the bad answer's kind ("bad-number") or the bound ("steps"). Codes only.
  detail?: string;
  ms: number;
  calls: number;
}

export function taskLine(entry: TaskLogEntry): string {
  const parts = [
    `round ${entry.round}`,
    `tool ${entry.tool ?? "-"}`,
    `control ${entry.controlType ?? "-"}`,
    `tier ${entry.tier ?? "-"}`,
    `outcome ${entry.outcome}${entry.detail === undefined ? "" : ` (${entry.detail})`}`,
    `${entry.ms} ms`,
    `calls ${entry.calls}`,
  ];
  return `[task] ${parts.join(" | ")}`;
}
