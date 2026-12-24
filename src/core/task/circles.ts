// M45g, the going-round stop (her answer, 2026-12-18: stop it). M44's F12 went round between a browser's menu button
// and its address bar until she stopped it, and only the 15-step and 5-minute bounds would have ended it. Judged by code
// before each step runs, in both modes and on every surface, from what the engine itself recorded: never from a model.
//
// THE TWO RULES, on the step the model has just picked, before it is run:
//   - THE SAME STEP A THIRD TIME ON THE SAME READ: the same control (or, for a step with no control, the same tool with
//     the same input), chosen twice before while the window read exactly as it does now. Whatever it did, it changed
//     nothing that can be read.
//   - TWO STEPS IN TURN: the steps' controls, with a step repeated at once counted once, end in X, Y, X, Y. F12's
//     "menu, address bar, address bar, menu, address bar" is that, and is stopped at its fifth step. A step whose control
//     went before she clicked it is left out (M45 R4, below): the first rule still counts it, so this has an end too.
// A control is the same when its window or page, its type, its name and its automation id are: a control of another
// page (a new document) or another window (a dialog) is another control.
import type { ToolInput } from "../types.ts";
import type { TaskControl, TaskWindow } from "./types.ts";

export const GOING_ROUND = "I was going round in circles, so I stopped.";

export interface PastStep {
  // What it was done to (stepKey).
  key: string;
  // The window as it read when the step was picked (readKey).
  read: string;
  // M45 R4 (Sejal's look, 2026-12-24). What it pointed at moved or closed before she clicked it, so she never took the
  // step. She opened another menu by mistake, was shown View again, and Word wrap after it was stopped as going round.
  gone?: boolean;
}

// Where a round's window is: a page read over CDP by its document, one seen through UI Automation by its page, else the
// window itself.
function whereOf(window: TaskWindow): string {
  if (window.web !== undefined) return `web ${window.web.loaderId}`;
  if (window.plain !== undefined) return `plain ${window.plain.page}`;
  return `window ${window.handle}`;
}

// The step, as the rules compare it. Held in memory only: it can hold text she asked to be typed, and is never logged.
export function stepKey(window: TaskWindow, tool: string, control: TaskControl | null, input: ToolInput): string {
  if (control === null) return JSON.stringify(["tool", tool, input]);
  return JSON.stringify(["control", whereOf(window), control.controlType, control.name, control.automationId]);
}

// The window as read, as the rules compare it: where it is, its title, and every control's name, kind, place and state.
// Two reads that differ in anything the model was shown, or in where a control is, are not the same read.
export function readKey(window: TaskWindow): string {
  return JSON.stringify([
    whereOf(window),
    window.title,
    window.controls.map((control) => [
      control.controlType,
      control.name,
      control.automationId,
      control.position,
      control.rect,
      control.enabled,
      control.toggled ?? null,
      control.expanded ?? null,
      control.selected ?? null,
      control.readOnly ?? null,
      control.web?.value ?? null,
    ]),
  ]);
}

// Would running this step go round? `past` is every step run so far, in order.
export function goesRound(past: readonly PastStep[], next: PastStep): boolean {
  if (past.filter((step) => step.key === next.key && step.read === next.read).length >= 2) return true;
  const keys: string[] = [];
  for (const { key } of [...past.filter((step) => step.gone !== true), next]) if (keys[keys.length - 1] !== key) keys.push(key);
  if (keys.length < 4) return false;
  const [a, b, c, d] = keys.slice(-4);
  return a !== b && a === c && b === d;
}
