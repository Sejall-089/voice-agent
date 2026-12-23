// The numbered controls of one round (M44b), built by code from what the host read. The same filtering and order
// as pointing's candidates (core/screen/elements.ts `keptElements`), so a task and a lone pointAt see one list.
//
// M44d, from her R1 windows (spec.md §9 M44, "For M44d"):
//   - a TEXT FIELD is kept however large it is: Notepad's page is one Document ("Text editor") bigger than half the
//     window, which pointing's size rule drops, and `setText` needs it. Only an editable one (Value, not read-only,
//     not a Window) is let through the size rule; every other rule still applies;
//   - a WINDOW never offers "set text": Settings' and Calculator's title bars (Window, automation id TitleBar) claim
//     the Value pattern, and setting a title bar's text is not a thing anyone means.
import { OUT_OF_VIEW_WORDS, candidateOf, keptElements, outOfViewElements } from "../screen/elements.ts";
import { CONTROL_ACTIONS, type ControlAction, type TaskControl, type TaskElement, type TaskWindow, type TaskWindowRead } from "./types.ts";

function offersValue(element: TaskElement): boolean {
  return element.controlType !== "Window" && element.actions.includes("value");
}

function isTextField(element: TaskElement): boolean {
  return offersValue(element) && element.states["readOnly"] === "False" && !element.password;
}

// The actions a task can take on this element.
function taskActions(element: TaskElement): ControlAction[] {
  return CONTROL_ACTIONS.filter(
    (action: ControlAction) => element.actions.includes(action) && (action !== "value" || offersValue(element)),
  );
}

// M44 F2 (her 3.3 and the read of Settings' Display page, 2026-12-18): a larger same-named element hides a nested
// one only when it can do everything the nested one can. Settings' "Night light" row (a Group, no action) hid its
// own switch (toggle) and the arrow that opens its page (invoke). A label (no action) is still hidden as before.
export function hidesForTask(outer: TaskElement, inner: TaskElement): boolean {
  const can = taskActions(outer);
  return taskActions(inner).every((action) => can.includes(action));
}

// M45g. At most this many controls out of view are listed (W1's cap for a web page); the rest are counted.
export const MAX_OUT_OF_VIEW = 50;

// M45g. Can it be scrolled into view? UI Automation's ScrollItem, reported by the host as "scroll".
export function canScroll(element: TaskElement): boolean {
  return element.actions.includes("scroll");
}

export function taskWindow(read: TaskWindowRead): TaskWindow {
  const inView = keptElements(read, isTextField, hidesForTask).map((element, index) => controlOf(element, index + 1, read));
  // M45g (F12): what is out of view is listed after, in the window's order, so the model knows it is there.
  const away = outOfViewElements(read, canScroll, hidesForTask);
  const outOfView = away.slice(0, MAX_OUT_OF_VIEW).map(({ element, where }, index): TaskControl => ({
    ...controlOf(element, inView.length + index + 1, read),
    position: OUT_OF_VIEW_WORDS[where],
    outOfView: where,
  }));
  return {
    handle: read.handle,
    target: read.target,
    windowRect: read.windowRect,
    app: read.app,
    title: read.title,
    controls: [...inView, ...outOfView],
    ...(away.length > MAX_OUT_OF_VIEW ? { outOfViewNotListed: away.length - MAX_OUT_OF_VIEW } : {}),
  };
}

function controlOf(element: TaskElement, number: number, read: TaskWindowRead): TaskControl {
  const states = element.states;
  const toggle = states["toggle"];
  const expand = states["expand"];
  const selected = states["selected"];
  const readOnly = states["readOnly"];
  const actions = taskActions(element);
  return {
    ...candidateOf(element, number, read.windowRect),
    automationId: element.automationId,
    actions,
    ...(toggle === "On" ? { toggled: "on" as const } : toggle === "Off" ? { toggled: "off" as const } : toggle === "Indeterminate" ? { toggled: "mixed" as const } : {}),
    // Expanded and PartiallyExpanded both count as open; LeafNode has nothing to open.
    ...(expand === "Collapsed" ? { expanded: false } : expand === "Expanded" || expand === "PartiallyExpanded" ? { expanded: true } : {}),
    ...(selected === "True" ? { selected: true } : selected === "False" ? { selected: false } : {}),
    ...(actions.includes("value") && readOnly === "True" ? { readOnly: true } : actions.includes("value") && readOnly === "False" ? { readOnly: false } : {}),
    password: element.password,
  };
}
