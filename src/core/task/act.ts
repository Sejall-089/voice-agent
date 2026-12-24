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
import type { Keyboard } from "./keyboard.ts";
import type { KeyMeant } from "./keyRisk.ts";
import type { ControlAction, TaskControl, TaskElement } from "./types.ts";
import type { PlainSurface, WebSurface } from "../web/types.ts";
import { fieldRefusalSentence } from "../web/risk.ts";

export const ACT_RECT_SLACK = 4;

// What an act asks for. The text of `value` is data typed into her app; it is never logged.
export type ActRequest =
  | { action: "invoke" }
  | { action: "toggle" }
  | { action: "expand"; open: boolean }
  | { action: "select" }
  | { action: "value"; text: string };

// M45g. What the host is asked to do with the element it found: an act, or a scroll into view (ScrollItem).
export type HostRequest = ActRequest | { action: "scroll" };
export type FindAction = ControlAction | "scroll";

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
  | "unavailable"
  | WebRefusal;

// M45c. Why an act in a web page was not done, or did not do what was asked (core/web/act.ts judges them).
export type WebRefusal =
  // The page went to another document since this round's read.
  | "page-changed"
  // Something else is under the point the click would land on.
  | "covered"
  // It would send, download or do something the round's read did not say, so it was not confirmed as that.
  | "unconfirmed"
  // It was still moving.
  | "moving"
  // Another site's frame.
  | "another-site"
  | "card"
  | "code"
  | "file"
  // Nothing in the page that takes text has the keyboard.
  | "no-focus"
  // What the field holds is not what was typed.
  | "different"
  // All the press did was start a download, which was stopped.
  | "downloaded";

// "late": the pattern call had not returned within the host's bound (a Win32 Invoke that opens a modal dialog can
// block until the dialog closes). It was sent, so it is reported as done, and the next round reads what it did.
// M45c. "asked": the page opened a dialog of its own, which is left for her; the run ends.
export type ActOutcome = "ok" | "late" | "asked" | ActRefusal;

export type KeysRefusal =
  | "not-front"
  // The focused element is not inside the window read this round.
  | "not-in-window"
  | "password"
  // Some characters went and some did not (Windows refused the rest, or she switched windows partway).
  | "partial"
  | "failed"
  | "unavailable"
  | WebRefusal;

export type KeysOutcome = "ok" | "asked" | KeysRefusal;

// The window read this round, as the hands are told it.
export interface ActWindow {
  handle: number;
  windowRect: NativeRect;
  // M45c. Set when it is a web page read over CDP.
  web?: WebSurface;
  // M45f. Set when it is a page seen through UI Automation only.
  plain?: PlainSurface;
}

// What acts, in main (the UIA host and the input host); a fake in tests. Every method checks the window it is given
// is still the one in front before it does anything.
export interface TaskHands {
  // M45 F7. `sent` is told just before the act reaches a web page, when it can be said; the act returns once the page has
  // settled. A press waits for it, and makes its last checks after it.
  act(window: ActWindow, control: TaskControl, request: ActRequest, sent?: () => Promise<void> | void): Promise<ActOutcome>;
  typeText(window: ActWindow, text: string): Promise<KeysOutcome>;
  // `meant`: what let it through. The hands look again at where the keyboard is, and don't press what would now ask.
  pressKeys(window: ActWindow, combo: KeyCombo, meant: KeyMeant): Promise<KeysOutcome>;
  // Where the keyboard is in this window, or null when that can't be said (or, absent, asked). Looks only.
  keyboardAt?(window: ActWindow): Promise<Keyboard | null>;
  // M45d. Where a web page's control is on the screen now, scrolled into view, or null when that can't be said. A desktop
  // control's rect is already the screen's.
  boxOf?(window: ActWindow, control: TaskControl): Promise<NativeRect | null>;
  // M45g. Bring the control into view, found again first as an act's is. Presses, sets and types nothing.
  scroll?(window: ActWindow, control: TaskControl): Promise<ActOutcome>;
  // M45 R1. Is the control still where it was read? Looks only. Absent: it can't be asked here.
  stillThere?(window: ActWindow, control: TaskControl): Promise<boolean>;
}

// M45d. The hands for wherever this round's window is: a web page has its own, and everything else has Windows'. M45f: a
// page seen through UI Automation only has its own too.
export function handsFor(web: TaskHands, desktop: TaskHands, plain: TaskHands = NO_HANDS): TaskHands {
  const of = (window: ActWindow): TaskHands => (window.web !== undefined ? web : window.plain !== undefined ? plain : desktop);
  return {
    act: (window, control, request, sent) => of(window).act(window, control, request, sent),
    typeText: (window, text) => of(window).typeText(window, text),
    pressKeys: (window, ...asked) => of(window).pressKeys(window, ...asked),
    keyboardAt: async (window) => (await of(window).keyboardAt?.(window)) ?? null,
    boxOf: async (window, control) => (await of(window).boxOf?.(window, control)) ?? null,
    scroll: async (window, control) => (await of(window).scroll?.(window, control)) ?? "unavailable",
    stillThere: async (window, control) => (await of(window).stillThere?.(window, control)) ?? true,
  };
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
  wanted: { handle: number; windowRect: NativeRect; control: TaskControl; action: FindAction },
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

// M45 R1 (her re-watch, 2026-12-24). Is the control she is being shown still where it was read? A browser's menu scrolls by
// itself while the mouse is near its arrow, and another item came under the box, which she then clicked. By the act's own
// rules, but for one: with another window in front this can't say, and `movedOn` does.
export function isWhereRead(reply: FindReply, wanted: { handle: number; windowRect: NativeRect; control: TaskControl }): boolean {
  if (reply.foreground !== wanted.handle) return true;
  if (!sameRect(reply.windowRect, wanted.windowRect)) return false;
  const { control } = wanted;
  return reply.found.some((element) => element.controlType === control.controlType && isCalled(element, control) && near(element.rect, control.rect, ACT_RECT_SLACK));
}

// Its name, or its automation id when it has one: a button can change its words ("Play", "Pause") and stay where it is.
function isCalled(element: FindReply["found"][number], control: TaskControl): boolean {
  if (element.automationId !== control.automationId) return false;
  return element.automationId !== "" || candidateName(element.name) === control.name;
}

// The focused element as the host saw it (FOCUS's reply), before text is typed.
export interface FocusReply {
  foreground: number;
  // The focused element is inside the window (a descendant of its UI Automation element).
  inside: boolean;
  password: boolean;
  // The element itself, or null when it could not be read.
  element: TaskElement | null;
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
    case "page-changed":
      return "The page changed before I could act, so nothing was done.";
    case "covered":
      return "Something else on the page is on top of that, so I didn't press it.";
    case "unconfirmed":
      return "That would do more than I had checked, so I didn't press it.";
    case "moving":
      return "That was still moving on the page, so I didn't press it.";
    case "another-site":
      return "That part of the page belongs to another site, so I don't act in it.";
    case "card":
    case "code":
    case "file":
      return fieldRefusalSentence(refusal);
    case "no-focus":
      return "Nothing on the page is ready to be typed into.";
    case "different":
      return "The page didn't keep exactly what I put there.";
    case "downloaded":
      return "That started a download, and I stopped it: no file was saved.";
  }
}
