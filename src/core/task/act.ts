// M44d, "Do it": acting on a control, and the rules that decide whether it may be acted on (docs/M44-plan.md
// "Finding a control again"). The host (src/main/uia/WindowsElements.ts) only REPORTS what it found; the decision
// is made here, in TypeScript a test can reach, because a rule inside a script string cannot be tested from node
// (CLAUDE.md, M27). Main runs it in two host calls: FIND reports every element of the control's type in the
// window, this judges them, and DOACT acts on the one judged, by its place in that same report.
//
// THE RULES, from her R2 runs (spec.md §9 M44):
//   - the window must still be the one in front (the handle read this round);
//   - its rect must EQUAL the round's read: after the window moves or changes, every control's rect is stale (a
//     resize moved Notepad's controls by a median 139 px, Explorer's 70) and in Explorer nothing else can tell a
//     list's cells apart, so no tolerance can rescue a stale read. That is `moved`: the engine's next round reads
//     afresh, and nothing is guessed;
//   - the control is found again by its name (cleaned as the list's was), control type, automation id (exact,
//     empty matching empty) and a rect within ACT_RECT_SLACK of the round's read (between a read and an act a moment later no
//     control moved in any of her pairs, so 4 px is slack for rounding, not for drift);
//   - EXACTLY ONE such element: none is `none`, two or more is `several` (Explorer's twins at one rect: R1);
//   - it is enabled, offers the pattern asked for, and for text is neither a password field nor read-only.
import { candidateName } from "../screen/elements.ts";
import type { NativeRect } from "../types.ts";
import type { KeyCombo } from "./keys.ts";
import type { ControlAction, TaskControl } from "./types.ts";

export const ACT_RECT_SLACK = 4;

// What an act asks for. The text of `value` is data typed into her app; it is never logged.
export type ActRequest =
  | { action: "invoke" }
  | { action: "toggle" }
  | { action: "expand"; open: boolean }
  | { action: "select" }
  | { action: "value"; text: string };

export type ActRefusal =
  // The window read this round is no longer in front.
  | "not-front"
  // The window moved or changed size since this round's read.
  | "moved"
  // No element matches the control any more.
  | "none"
  // More than one does.
  | "several"
  | "disabled"
  // The element no longer offers the pattern.
  | "unsupported"
  | "password"
  | "readonly"
  // The host's reply could not be read, or the pattern call threw.
  | "failed"
  // Nothing can act (no host): the planner was built without hands.
  | "unavailable";

// "late": the pattern call had not returned within the host's bound (a Win32 Invoke that opens a modal dialog can
// block until the dialog closes). It was sent, so it is reported as done, and the next round reads what it did.
export type ActOutcome = "ok" | "late" | ActRefusal;

export type KeysRefusal =
  | "not-front"
  // The focused element is not inside the window read this round.
  | "not-in-window"
  | "password"
  // Some characters went and some did not (Windows refused the rest, or she switched windows partway).
  | "partial"
  | "failed"
  | "unavailable";

export type KeysOutcome = "ok" | KeysRefusal;

// What acts, in main (the UIA host and the input host); a fake in tests. Every method checks the window it is given
// is still the one in front before it does anything.
export interface TaskHands {
  act(window: { handle: number; windowRect: NativeRect }, control: TaskControl, request: ActRequest): Promise<ActOutcome>;
  typeText(handle: number, text: string): Promise<KeysOutcome>;
  pressKeys(handle: number, combo: KeyCombo): Promise<KeysOutcome>;
}

export const NO_HANDS: TaskHands = {
  act: async () => "unavailable",
  typeText: async () => "unavailable",
  pressKeys: async () => "unavailable",
};

// One element the host found of the control's type (FIND's reply). The name is UI Automation's own, raw: it is
// compared here after the same cleaning and cut the model's list was given (`candidateName`), because the list's
// name is cut at 100 characters and cleaned of line breaks and invisible marks, and could not be searched for as is.
export interface FoundElement {
  name: string;
  controlType: string;
  automationId: string;
  rect: NativeRect;
  enabled: boolean;
  password: boolean;
  // Null when the element has no Value pattern.
  readOnly: boolean | null;
  // The patterns it offers, as the host names them (ControlAction names).
  actions: readonly string[];
}

export interface FindReply {
  // The window in front when the host looked.
  foreground: number;
  // The window's rect then.
  windowRect: NativeRect;
  found: readonly FoundElement[];
}

function near(a: NativeRect, b: NativeRect, slack: number): boolean {
  return (
    Math.abs(a.x - b.x) <= slack &&
    Math.abs(a.y - b.y) <= slack &&
    Math.abs(a.width - b.width) <= slack &&
    Math.abs(a.height - b.height) <= slack
  );
}

function sameRect(a: NativeRect, b: NativeRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// Which found element is the control, or why none may be acted on. The index is the element's place in `found`,
// which is what DOACT names.
export function judgeFind(
  reply: FindReply,
  wanted: { handle: number; windowRect: NativeRect; control: TaskControl; action: ControlAction },
): { index: number } | { refused: ActRefusal } {
  if (reply.foreground !== wanted.handle) return { refused: "not-front" };
  if (!sameRect(reply.windowRect, wanted.windowRect)) return { refused: "moved" };
  const { control } = wanted;
  const matches = reply.found
    .map((element, index) => ({ element, index }))
    .filter(
      ({ element }) =>
        candidateName(element.name) === control.name &&
        element.controlType === control.controlType &&
        element.automationId === control.automationId &&
        near(element.rect, control.rect, ACT_RECT_SLACK),
    );
  if (matches.length === 0) return { refused: "none" };
  if (matches.length > 1) return { refused: "several" };
  const { element, index } = matches[0]!;
  if (!element.enabled) return { refused: "disabled" };
  if (!element.actions.includes(wanted.action)) return { refused: "unsupported" };
  if (wanted.action === "value") {
    if (element.password) return { refused: "password" };
    if (element.readOnly !== false) return { refused: "readonly" };
  }
  return { index };
}

// The focused element as the host saw it (FOCUS's reply), before text is typed.
export interface FocusReply {
  foreground: number;
  // The focused element is inside the window (a descendant of its UI Automation element).
  inside: boolean;
  password: boolean;
}

export function judgeFocus(reply: FocusReply, handle: number): "ok" | KeysRefusal {
  if (reply.foreground !== handle) return "not-front";
  if (!reply.inside) return "not-in-window";
  if (reply.password) return "password";
  return "ok";
}

// What she is told (through the step's history, and the model) when an act was not done. Fixed sentences.
export function actRefusalSentence(refusal: ActRefusal | KeysRefusal): string {
  switch (refusal) {
    case "not-front":
      return "The window changed before I could act, so nothing was done.";
    case "moved":
      return "The window moved or changed size, so I read it again before acting.";
    case "none":
      return "That control isn't there any more.";
    case "several":
      return "I found more than one control like that, so I didn't guess.";
    case "disabled":
      return "That control is greyed out.";
    case "unsupported":
      return "That control can't do that.";
    case "password":
      return "I never type into a password field.";
    case "readonly":
      return "That field can't be changed.";
    case "not-in-window":
      return "The place I would type into isn't in that window.";
    case "partial":
      return "Only part of it went through, so I stopped there.";
    case "failed":
      return "The app didn't accept that.";
    case "unavailable":
      return "I can't act in windows here.";
  }
}
