import { toScreenRect } from "../../screen/geometry.ts";
import { PRESS_WAIT_MS } from "../../task/press.ts";
import type { Tool, ToolDeps, ToolInput } from "../../types.ts";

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

// What the step returns. Not shown or spoken (a task step reports nothing); it is what the action log row keeps.
export const POINTED_AND_CLICKED = "She clicked it.";
export const NOT_DRAWN_SWITCHED = "The window changed before I could point, so nothing was drawn.";
export const WAIT_ENDED = "The wait for her click ended.";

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
    const say = asSay(input);
    if (say !== null) return say;
    const name = deps.task?.control?.name;
    return name === undefined ? "Click the box I'm pointing at." : `Click "${name}".`;
  },
  narrateAs: "shown",
  handler: async (_input: ToolInput, deps: ToolDeps): Promise<string> => {
    const task = deps.task;
    // Only a task's engine sets these. Not a UserFixableError: reaching here without them is a malfunction.
    if (task === undefined) throw new Error("pointTo runs only as a step of a task.");
    const control = task.control;
    if (control === null) throw new Error("pointTo needs a control from this round's list.");

    // Never a box over a window she has switched to: the rect means something only in the window it was read in.
    if (!(await task.stillInFront())) {
      task.end("switched");
      return NOT_DRAWN_SWITCHED;
    }

    // Native pixels -> DIP, on the display the control is on (M16). The press watcher reports DIP too (R4), so
    // the box drawn and the box her press is judged against are one rect.
    const display = await deps.screen.displayForNative(control.rect);
    const rect = toScreenRect(control.rect, display);
    await deps.screen.point({ rect, label: `Step ${task.index}: ${control.name}`, hold: true });
    try {
      const result = await task.clock.waitingOnUser(() =>
        task.presses.waitForPressIn(rect, PRESS_WAIT_MS, task.signal),
      );
      switch (result) {
        case "pressed":
          return POINTED_AND_CLICKED;
        case "timeout":
          task.end("no-press");
          return WAIT_ENDED;
        case "stopped":
          task.end("stopped");
          return WAIT_ENDED;
        case "unavailable":
          task.end("no-presses");
          return WAIT_ENDED;
      }
    } finally {
      // The box goes as soon as the step is over, whatever ended it: a held marker has no dismiss of its own.
      deps.screen.clearPointer();
    }
  },
};

function asSay(input: ToolInput): string | null {
  const value = input["say"];
  if (typeof value !== "string") return null;
  const said = value.replace(/\s+/g, " ").trim();
  if (said.length === 0) return null;
  return said.length > MAX_SAY_CHARS ? `${said.slice(0, MAX_SAY_CHARS)}…` : said;
}
