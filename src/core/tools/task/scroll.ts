// M45g, scrollTo: bring one control of the list into view, in "Show me" and in "Do it" (her answer, 2026-12-18: Show me
// may scroll). It is how a task reaches a control the list marks out of view: a browser menu taller than the screen
// (F12), a page's rows below the fold, a long settings page.
//
// WHAT IT DOES: the hands find the control again, exactly as before an act (core/task/act.ts judgeFind, or the page's
// own judge), and scroll it into view: UI Automation's ScrollItem, or CDP's `DOM.scrollIntoViewIfNeeded` for a page read
// over CDP. Measured (uia-scroll-recon, Chrome, Brave and Edge): 0 to 10 ms, the row lands in the page, and nothing is
// pressed or sent. Never a wheel, a key or a point: nothing from the model but the control's number.
//
// `caution`, never confirmed: it presses, sets and types nothing. Shown in the notch, not spoken, like every step. It
// scrolls wherever a task may point, a browser's own menus and a private window too, since a scroll changes nothing
// there (spec.md §2, "Added after v0 (M45)").
import { UserFixableError } from "../../errors.ts";
import { notHereSentence, type TargetKind } from "../../task/targets.ts";
import type { TaskControl } from "../../task/types.ts";
import type { Tool, ToolDeps, ToolInput } from "../../types.ts";
import { controlOf, notDone, taskOf } from "./shared.ts";

export const SCROLL_TO_TOOL_NAME = "scrollTo";

// What the step returns. Not shown or spoken; it is the action log row's result.
export const SCROLLED = "Scrolled into view.";
export const ALREADY_IN_VIEW = "That's already in view.";
export const NOT_SCROLLED_SWITCHED = "The window changed before I could scroll, so nothing was done.";

// Is this control out of view? A UI Automation read marks it (`outOfView`); a page read over CDP says where (`web`).
export function isOutOfView(control: TaskControl): boolean {
  return control.outOfView !== undefined || (control.web?.outOfView ?? null) !== null;
}

// Where a task may scroll: where it may point. Her own app's windows, an elevated one, a terminal and the rest stay out.
function requireScrollable(kind: TargetKind): void {
  if (kind !== "ordinary" && kind !== "browser") throw new UserFixableError(notHereSentence(kind));
}

export const scrollToTool: Tool = {
  name: SCROLL_TO_TOOL_NAME,
  description:
    "Scroll control `number` into view when the list marks it out of view. Nothing is pressed. Use the control in the " +
    "next list, where it is in view.",
  inputSchema: {
    type: "object",
    properties: { number: { type: "integer", description: "The control's number in this round's list." } },
    required: ["number"],
  },
  risk: "caution",
  background: "foreground-only",
  planPhrase: "scroll to a control",
  resolvesReferences: false,
  narrate: (_input: ToolInput, deps: ToolDeps): string => {
    const task = taskOf(deps, SCROLL_TO_TOOL_NAME);
    const control = controlOf(task, SCROLL_TO_TOOL_NAME);
    requireScrollable(task.window.target);
    return `Scrolling to "${control.name}".`;
  },
  narrateAs: "shown",
  handler: async (_input: ToolInput, deps: ToolDeps): Promise<string> => {
    const task = taskOf(deps, SCROLL_TO_TOOL_NAME);
    const control = controlOf(task, SCROLL_TO_TOOL_NAME);
    requireScrollable(task.window.target);
    if (!isOutOfView(control)) throw new UserFixableError(ALREADY_IN_VIEW);
    if (!(await task.stillInFront())) {
      task.end("switched");
      return NOT_SCROLLED_SWITCHED;
    }
    const outcome = await task.hands.scroll?.(task.window, control) ?? "unavailable";
    if (outcome === "ok" || outcome === "late") return SCROLLED;
    throw notDone(task, outcome);
  },
};
