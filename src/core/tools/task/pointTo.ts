import type { Tool, ToolDeps, ToolInput } from "../../types.ts";
import { controlOf, pointAndWait, requireInView, taskOf } from "./shared.ts";

// M44c, "Show me": one step of a walkthrough. Draws the box on the control the task model named (by its NUMBER
// in this round's list, resolved by code: the engine hands it over as `deps.task.control`), labelled
// "Step N: <its name from UI Automation>", and waits for HER press inside the box. Nothing is clicked: she is the
// one who acts, as with pointAt (M16), and her click both does the thing and moves the walkthrough on (R4: every
// press passed through the overlay to the window beneath).
//
// WHAT IT NEVER TAKES FROM THE MODEL: the box (UI Automation's rect, converted to DIP by `toScreenRect`), the
// label's name (UI Automation's), the step number (the engine's count) or how long it waits (PRESS_WAIT_MS). The
// model writes `say` alone, the one line of what to do, and it is shown as the step's narration in the notch,
// never spoken (her answer, 2026-12-17: only a task's start, a confirm and its end are spoken). It is written by
// the step that has seen the controls (CLAUDE.md, M36: words by the step that has seen what they describe).
//
// THE WAIT IS HERS. The task's clock is paused during it (core/task/bounds.ts), so a slow walkthrough never
// meets the 5-minute bound. It ends:
//   - on her press inside the box (R4: judged in DIP, with 1 px of slack, core/task/press.ts);
//   - after 2 minutes with no such press: the run ends with NO_PRESS (`end("no-press")`);
//   - on Stop (the notch's ×): the run ends as stopped;
//   - at once when presses cannot be watched: the run ends, since a walkthrough that cannot see her clicks
//     cannot go on.
// A press OUTSIDE the box never advances it: she may be doing something else, and a walkthrough that moved on
// then would point at the wrong next thing.
//
// `caution`, like pointAt: it reads another window and draws on it, and the names have gone to a model.

export const POINT_TO_TOOL_NAME = "pointTo";
const MAX_SAY_CHARS = 200;

// What the step returns (shared.ts, since M44d's "Do it" points the same way at a control with no action).
export { NOT_DRAWN_SWITCHED, POINTED_AND_CLICKED, WAIT_ENDED } from "./shared.ts";

export const pointToTool: Tool = {
  name: POINT_TO_TOOL_NAME,
  description:
    "Show the user the next thing to click: draws a box on control `number` from the list and waits for them " +
    "to click it themselves. Nothing is clicked for them. Use one call per step.",
  inputSchema: {
    type: "object",
    properties: {
      number: { type: "integer", description: "The control's number in this round's list." },
      say: {
        type: "string",
        description:
          "One short line telling the user what to do with it, e.g. \"Click View to open its menu.\" Shown, " +
          "not spoken. Never a position in pixels.",
      },
    },
    required: ["number"],
  },
  risk: "caution",
  background: "foreground-only",
  planPhrase: "point at the next step",
  resolvesReferences: false,
  // Shown in the notch as "Step N: <say>", not spoken (narrateAs "shown"). With no `say`, the control's own name.
  narrate: (input: ToolInput, deps: ToolDeps): string => {
    // M45g. Judged before the line is shown, as an act's refusals are (F10): a control out of view is scrolled to first.
    const control = deps.task?.control;
    if (control !== undefined && control !== null) requireInView(control);
    const say = asSay(input);
    if (say !== null) return say;
    const name = deps.task?.control?.name;
    return name === undefined ? "Click the box I'm pointing at." : `Click "${name}".`;
  },
  narrateAs: "shown",
  handler: async (_input: ToolInput, deps: ToolDeps): Promise<string> => {
    const task = taskOf(deps, POINT_TO_TOOL_NAME);
    return await pointAndWait(task, controlOf(task, POINT_TO_TOOL_NAME), deps);
  },
};

function asSay(input: ToolInput): string | null {
  const value = input["say"];
  if (typeof value !== "string") return null;
  const said = value.replace(/\s+/g, " ").trim();
  if (said.length === 0) return null;
  return said.length > MAX_SAY_CHARS ? `${said.slice(0, MAX_SAY_CHARS)}…` : said;
}
