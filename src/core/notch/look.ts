// M39b. What kind of result the notch is showing, decided where the result is made.
//
// Until M39 the bar was sent text and nothing else, so an error, a refusal and an answer looked
// the same. The notch draws them differently (docs/M39-plan.md, the colour rule): red when
// something broke, grey when it can't do that, a service's logo and a button when a feature is
// not set up, the first-run look with no OpenAI key, and the plain answer otherwise.
//
// The look is decided by the app's own code at the place the result is made (the planner knows
// the status it is about to log), never guessed from the text and never chosen by a model: a
// model's prose must not be able to dress itself as an app prompt (CLAUDE.md, M21).

import type { ActionStatus } from "../types.ts";
import type { ResultSource } from "../resultLinks.ts";
import type { Feature } from "../setup.ts";

export type ResultLook =
  // `sent`: the result of a send (a tool declaring `resultShape: "sent"`): its first paragraph is
  // the outcome ("Sent to #social."), and everything after the first blank line is the exact text
  // that was sent. The notch draws the outcome as a status line and the text as a quote under it
  // (M39i pass 2, P2: drawn alike, the two read as one muddle).
  //
  // M43a: `sources`, the pages a search cited (core/llm/searchResponse.ts), drawn as the answer's
  // Sources line. Main keeps the same list and opens only those (WindowsShell.openResultLink).
  | { kind: "answer"; sent?: true; sources?: readonly ResultSource[] }
  | { kind: "error" }
  | { kind: "cantDo" }
  // One or more features a plan named that are not configured, in plan order.
  | { kind: "notSetUp"; features: Feature[] }
  // No OpenAI key: nothing can be planned (settingsHandlers.ts firstRun).
  | { kind: "firstRun" }
  // M42d. The monthly limit is reached: nothing was asked of a model (main/overLimit.ts).
  | { kind: "overLimit" }
  // M42f. A downloaded update, and "Restart to update" (main/updates.ts). Its button is not a page of
  // Settings, so it isn't a SetupButton: the page draws it for this look.
  | { kind: "update" }
  // M43c part 2. readFile found no file to read, and offers "Choose a file…". `words` are what the user asked,
  // kept in main (WindowsShell) so the file picked is answered against them; the press itself carries nothing.
  // Its button is not a page of Settings either: the page draws it for this look.
  | { kind: "chooseFile"; words: string };

export const ANSWER: ResultLook = { kind: "answer" };

// How long a result shown without focus stays up before it hides itself (WindowsShell's auto-hide).
// Twelve seconds, except an update offer: its button needs a person to reach for the mouse, and
// twelve seconds closed it first (M42 live finding F1). Not for ever: while the notch is up it holds
// Escape for the whole system, so a minute, and updates.ts offers it again later.
export const RESULT_HOLD_MS = 12_000;
export const UPDATE_OFFER_MS = 60_000;
// M43c part 2. Long enough to reach for the mouse and press "Choose a file…", as for an update.
export const CHOICE_OFFER_MS = 30_000;
export function resultHoldMs(look: ResultLook | undefined): number {
  if (look?.kind === "update") return UPDATE_OFFER_MS;
  return look?.kind === "chooseFile" ? CHOICE_OFFER_MS : RESULT_HOLD_MS;
}

// M43c part 2. The button's label, a fixed string here (never text a model wrote, CLAUDE.md M21).
export const CHOOSE_FILE = "Choose a file…";

// M43c part 2. The words of the request whose result offers "Choose a file…", or null for any other look.
// WindowsShell keeps it for the result on screen, replaced by every result, as it keeps the vouched links.
export function fileChoiceOf(look: ResultLook | undefined): string | null {
  return look?.kind === "chooseFile" ? look.words : null;
}
export const SENT: ResultLook = { kind: "answer", sent: true };

// A sent result, split where its tool put the break: the outcome (the first paragraph) and the text
// that was sent (everything after the first blank line, unchanged). Null when there is no text
// after the outcome: then it is drawn as a plain answer.
export function splitSent(text: string): { outcome: string; sent: string } | null {
  const match = /\r?\n[ \t]*\r?\n/.exec(text);
  if (match === null) return null;
  const outcome = text.slice(0, match.index).trim();
  const sent = text.slice(match.index + match[0].length).replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
  if (outcome.length === 0 || sent.trim().length === 0) return null;
  return { outcome, sent };
}

// What main sends the notch for a result (commandbar:echo), and for each sentence the voice
// starts (commandbar:caption).
// M43a. The pages the result on screen vouches for: main keeps them, and opens no other page a click
// asks for beyond the fixed host list (core/resultLinks.ts `mayOpenResultLink`). Any other look has none.
export function vouchedSources(look: ResultLook | undefined): readonly ResultSource[] {
  return look?.kind === "answer" ? (look.sources ?? []) : [];
}

export interface NotchEcho {
  text: string;
  look: ResultLook;
  // Whether the voice is expected to read it: the notch then draws it grey and lights each word
  // as it is said (core/notch/wordTiming.ts).
  willSpeak: boolean;
  // The white button beside a not-set-up or first-run sentence, or null (buttonFor).
  button: SetupButton | null;
}
export interface NotchCaption {
  text: string;
  // The clip's length, or null when it could not be read: the sentence then lights at once.
  clipMs: number | null;
}

// The look for a result logged with this status. Something broke (`error`) is red; declined,
// refused, nothing chosen, cancelled or expired is grey; done or answered is the plain answer.
export function lookForStatus(status: ActionStatus): ResultLook {
  switch (status) {
    case "ok":
    case "answered":
      return ANSWER;
    case "error":
      return { kind: "error" };
    case "refused":
    case "no_tool":
    case "cancelled":
    case "expired":
      return { kind: "cantDo" };
  }
}

// The look for a plan refused because features are not set up (core/chain.ts checkNotSetUp).
// No feature named: the plain grey refusal, with the sentence.
export function notSetUpLook(check: { features: readonly Feature[] }): ResultLook {
  return check.features.length > 0 ? { kind: "notSetUp", features: [...check.features] } : { kind: "cantDo" };
}

// The Voice Agent window's pages (M39g), in the sidebar's order.
export const SETTINGS_PAGES = ["history", "routines", "accounts", "voice-privacy", "your-data", "status"] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];

// Where a "Set up" button (or a Status row's "Set up →") takes the user: a page of the Voice Agent
// window and the card on it, opened and briefly lit (M39g).
export interface SettingsTarget {
  page: SettingsPage;
  card: string;
}

// The button a not-set-up feature gets, or null for none. Google Calendar is not in the packaged
// app, so it is grey with no button (Part A, "Not set up" replies). Pointing is turned on, not set
// up, and lives on the Voice and privacy page.
export interface SetupButton {
  label: "Set up" | "Turn on" | "Open settings" | "Change limit";
  target: SettingsTarget;
}

export function setupButton(feature: Feature, packaged: boolean): SetupButton | null {
  switch (feature) {
    case "calendar":
      return packaged ? null : { label: "Set up", target: { page: "accounts", card: "calendar" } };
    case "pointing":
      return { label: "Turn on", target: { page: "voice-privacy", card: "pointing" } };
    case "gmail":
    case "notion":
      // One card: both are signed in through the agent's Chrome window.
      return { label: "Set up", target: { page: "accounts", card: "chrome" } };
    case "slack":
    case "linear":
    case "github":
      return { label: "Set up", target: { page: "accounts", card: feature } };
  }
}

// The first-run notch's sentence and its button's target.
export const FIRST_RUN_TEXT = "Add your OpenAI key to start";
export const FIRST_RUN_TARGET: SettingsTarget = { page: "accounts", card: "openai" };
// M42d. Where the monthly limit is changed.
export const SPENDING_TARGET: SettingsTarget = { page: "status", card: "spending" };

// The button a result's look gets, decided in main (which knows whether this is the packaged app):
// a not-set-up reply's first feature's, "Open settings" on the first run, "Change limit" at the monthly
// limit, none otherwise.
export function buttonFor(look: ResultLook, packaged: boolean): SetupButton | null {
  if (look.kind === "firstRun") return { label: "Open settings", target: FIRST_RUN_TARGET };
  if (look.kind === "overLimit") return { label: "Change limit", target: SPENDING_TARGET };
  if (look.kind === "notSetUp" && look.features.length > 0) return setupButton(look.features[0]!, packaged);
  return null;
}

// A settings target sent back over IPC by the renderer, checked: only the pages and cards this
// file can produce.
const CARDS = new Set(["calendar", "pointing", "chrome", "browsers", "slack", "linear", "github", "openai", "spending"]);
export function readSettingsTarget(value: unknown): SettingsTarget | null {
  if (typeof value !== "object" || value === null) return null;
  const { page, card } = value as Record<string, unknown>;
  if (page !== "accounts" && page !== "voice-privacy" && page !== "status") return null;
  if (typeof card !== "string" || !CARDS.has(card)) return null;
  return { page, card };
}
