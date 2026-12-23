// M44d, "Do it": the tools that act on one control of the window in front, through a UI Automation pattern
// (spec.md §2 "Added after v0 (M44)"): pressControl (Invoke), toggleControl (Toggle), expandControl
// (ExpandCollapse), selectControl (SelectionItem) and setText (Value). Nothing is clicked: there are no mouse clicks
// in M44 (her answer).
//
// WHAT NONE OF THEM TAKES FROM THE MODEL: the control (a NUMBER in this round's list, resolved by code: the engine
// hands it over as `deps.task.control`), its name, the tier, the window, or the words of the confirm. The model
// gives the number, and for setText the text, and for expandControl whether to open or close.
//
// THE TIER IS THE CONTROL'S (core/task/riskyNames.ts): an act on a control whose name or automation id holds a
// risky word (Delete, Send, Don't save...) is `dangerous` and confirmed in the app's own dialog, with a fixed
// button label and a sentence built by code from UI Automation's name and the window's title. Everything else is
// `caution`: shown in the notch (narrateAs "shown", her answer: only a task's start, a confirm and its end are
// spoken) and boxed on the control for half a second before it acts. setText is `caution` always: it changes a
// field's text and presses nothing.
//
// A CONTROL WITH NO ACTION AT ALL is pointed at, and she clicks it (her answer): the step becomes "Show me" for
// that control, `caution`, and its narration says to click it. A control that has actions but not this one is
// refused ("That control can't do that."), so the model picks again; nothing is acted on.
//
// THE ACT IS CHECKED AGAIN WHERE IT HAPPENS: the hands (main's UIA host) find the control again in the window read
// this round, exactly once, and act only while that window is in front and has not moved (core/task/act.ts).
import { UserFixableError } from "../../errors.ts";
import type { RiskPolicy } from "../../risk.ts";
import { actRefusalSentence, type ActRequest } from "../../task/act.ts";
import type { TaskStepDeps } from "../../task/engine.ts";
import { isRiskyControl } from "../../task/riskyNames.ts";
import type { ControlAction, TaskControl } from "../../task/types.ts";
import type { Tool, ToolDeps, ToolInput, ToolSchema } from "../../types.ts";
import { asksToSearch, fieldRefusalSentence, webRiskOf, webTier } from "../../web/risk.ts";
import { isPlainRisky } from "../../web/plain.ts";
import { controlOf, notDone, placeWords, pointAndWait, requireActable, requireInView, spokenPlace, taskOf, withBriefBox } from "./shared.ts";

// What an act step returns. Not shown or spoken; it is the action log row's result.
export const ACTED = "Done.";
export const ACTED_LATE = "Sent; the app had not answered yet.";

export const MAX_SET_TEXT_CHARS = 2000;

const NUMBER = { type: "integer", description: "The control's number in this round's list." } as const;

interface ControlToolSpec {
  name: string;
  action: ControlAction;
  description: string;
  properties?: ToolSchema["inputSchema"]["properties"];
  required?: readonly string[];
  confirmLabel?: string;
  // What is about to happen, for the notch: `Pressing "Save".`
  doing(control: TaskControl, input: ToolInput): string;
  // The confirm's question, for a risky control: `Press "Delete" in Untitled - Notepad?` `place` is " in <window>", or
  // " on <site>" for a web page; empty for a page's question as it is said aloud.
  asking?(control: TaskControl, input: ToolInput, place: string): string;
  // The pattern call, from the input (validated here, never by the host).
  request(input: ToolInput): ActRequest;
  // setText: never `dangerous` (it presses nothing).
  alwaysCaution?: boolean;
  // setText: the text is kept out of the action log (its length only).
  loggedArgs?: (input: ToolInput) => ToolInput;
}

// The tier of an act on this control. Fail closed: no control means `dangerous` (resolveRisk escalates a throw the
// same way). A control this tool will not act on (no such action) is `caution`: nothing will be acted on by us.
function riskOf(spec: ControlToolSpec): RiskPolicy<ToolInput, ToolDeps> {
  return {
    tiers: spec.alwaysCaution === true ? ["caution"] : ["caution", "dangerous"],
    resolve: (_args, deps) => {
      if (spec.alwaysCaution === true) return "caution";
      const control = deps.task?.control;
      if (control === undefined || control === null) return "dangerous";
      if (!control.actions.includes(spec.action)) return "caution";
      // M45c. A web page's control: what the page's own structure says a click on it does, and the web words beside
      // M44's (core/web/risk.ts).
      if (control.web !== undefined) return webTier({ name: control.name, facts: control.web }, spec.action, asksToSearch(deps.task!.instruction));
      // M45f. Without the extension, only a risky word in its name or id can say (her call, 2026-12-23).
      if (control.plain !== undefined) return isPlainRisky(control, spec.action) ? "dangerous" : "caution";
      return isRiskyControl(control) ? "dangerous" : "caution";
    },
  };
}

// M44 F10 (her re-watch, 2026-12-18): on the desktop, "delete this file" asked "Press Delete…?", she approved, and only
// then was the press refused, because the window's kind was judged in the handler, AFTER the planner's narration and
// confirm (M21: a confirm must describe what will actually happen). Every refusal the handler can make before acting
// is judged here, and called by the narration and the confirm summary too, which run first: a throw from either ends
// the step as a refusal in these words before anything is shown or asked. The handler calls it again, unchanged.
// A control with no action is not refused: it is pointed at, for her to click.
function refuseUnlessActable(task: TaskStepDeps, control: TaskControl, spec: ControlToolSpec): void {
  requireActable(task);
  // M45c. Before anything else is said of it: a password, card, code or file field is never touched, and "click it
  // yourself" would not say why.
  const field = control.web?.field ?? control.plain?.field ?? null;
  if (field !== null) throw new UserFixableError(fieldRefusalSentence(field));
  // M45g. Out of view on a UI Automation read: scrolled to first, so the act lands where it was read.
  requireInView(control);
  if (control.actions.length === 0) return;
  if (!control.actions.includes(spec.action)) throw new UserFixableError(actRefusalSentence("unsupported"));
  if (!control.enabled) throw new UserFixableError(actRefusalSentence("disabled"));
  // Text never goes into a password field or a read-only one. Checked here on this round's read AND by the hands
  // on the element they find again (core/task/act.ts judgeFind): either alone refuses.
  if (spec.action === "value" && control.password) throw new UserFixableError(actRefusalSentence("password"));
  if (spec.action === "value" && control.readOnly !== false) throw new UserFixableError(actRefusalSentence("readonly"));
}

// M45c. What the confirm adds about a web control, beyond its name: what a press of it does that the name may not say. A
// download is stopped during a task, so she is never asked to approve a file that will not arrive.
function alsoDoes(control: TaskControl, spec: ControlToolSpec): string {
  if (control.web === undefined) return "";
  if (control.web.submits && control.web.optionOf === null) return " It can send a form.";
  switch (webRiskOf({ name: control.name, facts: control.web }, spec.action)) {
    case "downloads":
      return " I stop downloads during a task, so no file will be saved.";
    default:
      return "";
  }
}

function controlTool(spec: ControlToolSpec): Tool {
  return {
    name: spec.name,
    description: spec.description,
    inputSchema: {
      type: "object",
      properties: { number: NUMBER, ...(spec.properties ?? {}) },
      required: ["number", ...(spec.required ?? [])],
    },
    risk: riskOf(spec),
    background: "foreground-only",
    planPhrase: spec.description,
    resolvesReferences: false,
    ...(spec.confirmLabel === undefined ? {} : { confirmLabel: spec.confirmLabel }),
    ...(spec.loggedArgs === undefined ? {} : { loggedArgs: spec.loggedArgs }),
    ...(spec.asking === undefined
      ? {}
      : {
          confirmSummary: (input: ToolInput, deps: ToolDeps): string => {
            const task = taskOf(deps, spec.name);
            const control = controlOf(task, spec.name);
            refuseUnlessActable(task, control, spec);
            return `${spec.asking!(control, input, ` ${placeWords(task)}`)}${alsoDoes(control, spec)}`;
          },
          speakConfirm: (input: ToolInput, deps: ToolDeps): string => {
            const task = taskOf(deps, spec.name);
            const control = controlOf(task, spec.name);
            return `${spec.asking!(control, input, spokenPlace(task))}${alsoDoes(control, spec)}`;
          },
        }),
    narrate: (input: ToolInput, deps: ToolDeps): string => {
      const task = taskOf(deps, spec.name);
      const control = controlOf(task, spec.name);
      refuseUnlessActable(task, control, spec);
      if (control.actions.length === 0) return `Click "${control.name}" yourself.`;
      return spec.doing(control, input);
    },
    narrateAs: "shown",
    handler: async (input: ToolInput, deps: ToolDeps): Promise<string> => {
      const task = taskOf(deps, spec.name);
      const control = controlOf(task, spec.name);
      // Before anything is drawn: the window's kind (her app's own window, an elevated one, a terminal...) and the
      // control. Already judged by the narration or the confirm (F10); judged again here, as before.
      refuseUnlessActable(task, control, spec);
      if (control.actions.length === 0) {
        task.handedToHer();
        return await pointAndWait(task, control, deps);
      }
      const asked = spec.request(input);
      const request: ActRequest = asked.action === "invoke" && control.web !== undefined && asksToSearch(task.instruction) ? { ...asked, searching: true } : asked;
      const outcome = await withBriefBox(task, control, deps, (sent) =>
        task.hands.act(task.window, control, request, sent),
      );
      if (outcome === "ok") return ACTED;
      if (outcome === "late") return ACTED_LATE;
      throw notDone(task, outcome);
    },
  };
}

function quoted(control: TaskControl): string {
  return `"${control.name}"`;
}

export const pressControlTool: Tool = controlTool({
  name: "pressControl",
  action: "invoke",
  description: "Press control `number` (a button, a menu item, a link) through the app, as a click would.",
  confirmLabel: "Press it",
  doing: (control) => `Pressing ${quoted(control)}.`,
  asking: (control, _input, place) => `Press ${quoted(control)}${place}?`,
  request: () => ({ action: "invoke" }),
});

export const toggleControlTool: Tool = controlTool({
  name: "toggleControl",
  action: "toggle",
  description: "Turn control `number` (a switch, a check box, a toggle menu item) over: on to off, or off to on.",
  confirmLabel: "Toggle it",
  doing: (control) =>
    control.toggled === "on"
      ? `Turning ${quoted(control)} off.`
      : control.toggled === "off"
        ? `Turning ${quoted(control)} on.`
        : `Toggling ${quoted(control)}.`,
  asking: (control, _input, place) => `Toggle ${quoted(control)}${place}?`,
  request: () => ({ action: "toggle" }),
});

function wantsOpen(input: ToolInput): boolean {
  const open = input["open"];
  if (typeof open !== "boolean") throw new UserFixableError("Say whether to open it or close it.");
  return open;
}

export const expandControlTool: Tool = controlTool({
  name: "expandControl",
  action: "expand",
  description: "Open (open: true) or close (open: false) control `number`: a menu, a drop-down, a tree item.",
  properties: { open: { type: "boolean", description: "true to open it, false to close it." } },
  required: ["open"],
  confirmLabel: "Go ahead",
  doing: (control, input) => (input["open"] === false ? `Closing ${quoted(control)}.` : `Opening ${quoted(control)}.`),
  asking: (control, input, place) =>
    input["open"] === false ? `Close ${quoted(control)}${place}?` : `Open ${quoted(control)}${place}?`,
  request: (input) => ({ action: "expand", open: wantsOpen(input) }),
});

export const selectControlTool: Tool = controlTool({
  name: "selectControl",
  action: "select",
  description: "Select control `number`: a list item, a tab, a page in a side list, a radio button.",
  confirmLabel: "Select it",
  doing: (control) => `Selecting ${quoted(control)}.`,
  asking: (control, _input, place) => `Select ${quoted(control)}${place}?`,
  request: () => ({ action: "select" }),
});

function textOf(input: ToolInput): string {
  const text = input["text"];
  if (typeof text !== "string") throw new UserFixableError("Say what text to put there.");
  if (text.length > MAX_SET_TEXT_CHARS) throw new UserFixableError(`That's more than ${MAX_SET_TEXT_CHARS} characters, so I didn't set it.`);
  return text;
}

export const setTextTool: Tool = controlTool({
  name: "setText",
  action: "value",
  description:
    "Replace the text of field `number` (a search box, a text box, a document) with `text`. Prefer this to " +
    "typeText. It presses nothing: a search or a form is not sent by it.",
  properties: { text: { type: "string", description: "The whole new text of the field. An empty string clears it." } },
  required: ["text"],
  doing: (control) => `Setting the text of ${quoted(control)}.`,
  request: (input) => ({ action: "value", text: textOf(input) }),
  alwaysCaution: true,
  loggedArgs: (input) => {
    const text = input["text"];
    return { number: input["number"] ?? null, textChars: typeof text === "string" ? text.length : 0 };
  },
});

export const ACT_TOOLS: readonly Tool[] = [pressControlTool, toggleControlTool, expandControlTool, selectControlTool, setTextTool];
