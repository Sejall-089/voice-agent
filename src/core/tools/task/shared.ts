// What the task tools share (M44c, M44d): pointing at a control and waiting for her press, the short box drawn
// before an act, and the check that "Do it" acts only in an ordinary window.
import { UserFixableError } from "../../errors.ts";
import { toScreenRect } from "../../screen/geometry.ts";
import { PAGE_ASKED, type TaskStepDeps } from "../../task/engine.ts";
import { PRESS_WAIT_MS } from "../../task/press.ts";
import { notHereSentence } from "../../task/targets.ts";
import { actRefusalSentence, type ActRefusal, type KeysRefusal } from "../../task/act.ts";
import type { TaskControl } from "../../task/types.ts";
import type { NativeRect, ToolDeps } from "../../types.ts";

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

// "Do it" acts only in an ordinary window (core/task/targets.ts), and, from M45c, in a web page that was read over CDP
// (`window.web`), where every act is judged against the page itself (core/web/act.ts). A browser whose page was not read
// that way is still refused. Refused in the tool's own words otherwise; the sentence goes back to the model as this
// step's outcome.
// M45f: or one seen through UI Automation only (`window.plain`), with its own stricter rules (core/web/plain.ts).
export function requireActable(task: TaskStepDeps): void {
  const kind = task.window.target;
  if (kind === "browser" && (task.window.web !== undefined || task.window.plain !== undefined)) return;
  if (kind !== "ordinary") throw new UserFixableError(notHereSentence(kind));
}

// M45c. A web control's rect is in the page's own pixels, so nothing is ever drawn from it. M45d: the hands say where it is
// on the screen now (core/web/onScreen.ts); when they can't, she is told, and nothing is drawn.
async function boxOf(task: TaskStepDeps, control: TaskControl): Promise<NativeRect | null> {
  if (control.web === undefined) return control.rect;
  return (await task.hands.boxOf?.(task.window, control)) ?? null;
}

export const NOT_POINTED_IN_A_PAGE = "I can't point at that in the page, so click it yourself.";

// M45g. A control read through UI Automation out of view has its rectangle off the screen: nothing is drawn on it or done
// to it until scrollTo has brought it into view and it is read again. (A page read over CDP scrolls before each act.)
export const SCROLL_FIRST = "That's out of view. Scroll to it first.";

export function requireInView(control: TaskControl): void {
  if (control.outOfView !== undefined) throw new UserFixableError(SCROLL_FIRST);
}

// "Show me", and "Do it" on a control with no action (her answer: pointed at, never clicked). Draws the held box on
// the control, labelled "Step N: <its name from UI Automation>", and waits for HER press inside it (M44c,
// pointTo.ts says why each part is so).
export async function pointAndWait(task: TaskStepDeps, control: TaskControl, deps: ToolDeps): Promise<string> {
  requireInView(control);
  // Never a box over a window she has switched to: the rect means something only in the window it was read in.
  if (!(await task.stillInFront())) {
    task.end("switched");
    return NOT_DRAWN_SWITCHED;
  }
  const box = await boxOf(task, control);
  if (box === null) throw new UserFixableError(NOT_POINTED_IN_A_PAGE);
  const display = await deps.screen.displayForNative(box);
  const rect = toScreenRect(box, display);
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
  // A page's control that can't be placed on the screen is acted on with no box: the notch still says what is happening.
  const box = await boxOf(task, control);
  if (box === null) return await act();
  const display = await deps.screen.displayForNative(box);
  const rect = toScreenRect(box, display);
  await deps.screen.point({ rect, label: `Step ${task.index}: ${control.name}`, hold: true });
  try {
    await deps.sleep(ACT_BOX_MS);
    return await act();
  } finally {
    deps.screen.clearPointer();
  }
}

const MAX_PLACE_CHARS = 80;

// Where an act lands, for a confirm's sentence. On a web page: "on www.example.com", the site from its address, never
// the title, which the page writes. A site too long to show keeps its END, which is the part that says whose it is
// ("www.bank.example.evil.test" must not be cut to the bank). In a window: "in <its title>", on one line, at most 80
// characters, or the app's name when it has none.
export function placeWords(task: TaskStepDeps): string {
  const host = task.window.web?.host ?? task.window.plain?.host;
  if (host !== undefined) return `on ${host.length > MAX_PLACE_CHARS ? `…${host.slice(-MAX_PLACE_CHARS)}` : host}`;
  return `in ${windowWords(task)}`;
}

function windowWords(task: TaskStepDeps): string {
  const title = task.window.title.replace(/\s+/g, " ").trim();
  const words = title.length > 0 ? title : task.window.app.trim();
  if (words.length === 0) return "the window in front";
  return words.length > MAX_PLACE_CHARS ? `${words.slice(0, MAX_PLACE_CHARS)}…` : words;
}

// M45c. An act or a key that did not go as asked. A page that opened a dialog of its own ends the whole run; anything else
// goes back to the model in fixed words.
export function notDone(task: TaskStepDeps, outcome: "asked" | ActRefusal | KeysRefusal): UserFixableError {
  if (outcome === "asked") {
    task.end("asked");
    return new UserFixableError(PAGE_ASKED);
  }
  return new UserFixableError(actRefusalSentence(outcome));
}
