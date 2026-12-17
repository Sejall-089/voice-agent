// What the task tools share (M44c, M44d): pointing at a control and waiting for her press, the short box drawn
// before an act, and the check that "Do it" acts only in an ordinary window.
import { UserFixableError } from "../../errors.ts";
import { toScreenRect } from "../../screen/geometry.ts";
import type { TaskStepDeps } from "../../task/engine.ts";
import { PRESS_WAIT_MS } from "../../task/press.ts";
import { notHereSentence } from "../../task/targets.ts";
import { actRefusalSentence } from "../../task/act.ts";
import type { TaskControl } from "../../task/types.ts";
import type { ToolDeps } from "../../types.ts";

// What a pointing step returns. Not shown or spoken (a task step reports nothing); it is what the action log keeps.
export const POINTED_AND_CLICKED = "She clicked it.";
export const NOT_DRAWN_SWITCHED = "The window changed before I could point, so nothing was drawn.";
export const WAIT_ENDED = "The wait for her click ended.";

// How long the box is up on a control before "Do it" acts on it (her answer: about half a second), so she sees
// where each act lands. Counted in the task's time: it is the run's, not hers.
export const ACT_BOX_MS = 500;

// Only a task's engine sets `deps.task`. Not a UserFixableError: reaching a task tool without it is a malfunction.
export function taskOf(deps: ToolDeps, tool: string): TaskStepDeps {
  if (deps.task === undefined) throw new Error(`${tool} runs only as a step of a task.`);
  return deps.task;
}

export function controlOf(task: TaskStepDeps, tool: string): TaskControl {
  if (task.control === null) throw new Error(`${tool} needs a control from this round's list.`);
  return task.control;
}

// "Do it" acts only in an ordinary window (core/task/targets.ts). Refused in the tool's own words otherwise; the
// sentence goes back to the model as this step's outcome.
export function requireOrdinary(task: TaskStepDeps): void {
  const kind = task.window.target;
  if (kind !== "ordinary") throw new UserFixableError(notHereSentence(kind));
}

// "Show me", and "Do it" on a control with no action (her answer: pointed at, never clicked). Draws the held box on
// the control, labelled "Step N: <its name from UI Automation>", and waits for HER press inside it (M44c,
// pointTo.ts says why each part is so).
export async function pointAndWait(task: TaskStepDeps, control: TaskControl, deps: ToolDeps): Promise<string> {
  // Never a box over a window she has switched to: the rect means something only in the window it was read in.
  if (!(await task.stillInFront())) {
    task.end("switched");
    return NOT_DRAWN_SWITCHED;
  }
  const display = await deps.screen.displayForNative(control.rect);
  const rect = toScreenRect(control.rect, display);
  await deps.screen.point({ rect, label: `Step ${task.index}: ${control.name}`, hold: true });
  try {
    const result = await task.clock.waitingOnUser(() => task.presses.waitForPressIn(rect, PRESS_WAIT_MS, task.signal));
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
}

// The box on the control for ACT_BOX_MS, then the act, then the box goes. Drawn only while the round's window is
// still in front, as pointAndWait's is: a window she switched to ends the run with nothing drawn and nothing acted
// on. (The act itself checks again, in the host, at the moment it acts.)
export async function withBriefBox<T>(task: TaskStepDeps, control: TaskControl, deps: ToolDeps, act: () => Promise<T>): Promise<T> {
  if (!(await task.stillInFront())) {
    task.end("switched");
    throw new UserFixableError(actRefusalSentence("not-front"));
  }
  const display = await deps.screen.displayForNative(control.rect);
  const rect = toScreenRect(control.rect, display);
  await deps.screen.point({ rect, label: `Step ${task.index}: ${control.name}`, hold: true });
  try {
    await deps.sleep(ACT_BOX_MS);
    return await act();
  } finally {
    deps.screen.clearPointer();
  }
}

// A window title for a confirm's sentence: one line, at most 80 characters, the app's name when it has none.
export function windowWords(task: TaskStepDeps): string {
  const title = task.window.title.replace(/\s+/g, " ").trim();
  const words = title.length > 0 ? title : task.window.app.trim();
  if (words.length === 0) return "the window in front";
  return words.length > 80 ? `${words.slice(0, 80)}…` : words;
}
