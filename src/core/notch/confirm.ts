// M39e. The app's own confirm window: what it shows and where, decided here with no window in
// sight, so each rule can be wrong in a test (docs/M39-plan.md, M39e).
//
// Pure: no DOM, no electron.

import { serviceOfTool, type Rect } from "../jobs/pill.ts";
import type { JobService } from "../jobs/pillView.ts";

// What the window is asked to show. Every field is set by the app's own code:
//   - `question` and `text` are the message the planner built from the tool's `confirmSummary`
//     (M21: the act settled before the dialog), split here and nowhere else;
//   - `approveLabel` is `approveLabel(options)`: the tool's fixed `confirmLabel`, or "Send";
//   - `service` picks the icon from the tool's registered name, never from anything a model wrote.
export interface ConfirmView {
  question: string;
  text: string;
  approveLabel: string;
  service: JobService;
  // M39g. "danger": the approve button is red. Only the Voice Agent window's Delete all my data
  // asks for it; a tool's question never does.
  tone?: "danger";
}

// The message, split at its FIRST blank line: the question above it, the exact text below it.
// Nothing is dropped or rewritten: `question + "\n\n" + text` is the message, character for
// character, whenever there is a blank line (a test checks it). A message with none is all
// question. A note on the line under the question (a webhook's "posts to #x, not #y") has one line
// break, not two, so it stays with the question, where it was written to be read.
export function splitConfirmMessage(message: string): { question: string; text: string } {
  const at = message.indexOf("\n\n");
  if (at === -1) return { question: message, text: "" };
  return { question: message.slice(0, at), text: message.slice(at + 2) };
}

export function confirmView(message: string, approveLabel: string, tool: string | null): ConfirmView {
  const { question, text } = splitConfirmMessage(message);
  return { question, text, approveLabel, service: serviceOfTool(tool) };
}

// What the island says while its own job's question is up (Part A). Fixed words.
export const WAITING_FOR_OK = "Waiting for your OK";

// What the island says between an approval and the result (Part A: "Sending…" then "Sent to …").
// From the approve button's first word, which is the tool's own fixed label; anything else gets a
// plain line rather than a guess at its verb.
const WORKING: Readonly<Record<string, string>> = {
  Send: "Sending…",
  Create: "Creating…",
  Move: "Moving…",
  Change: "Changing…",
  Save: "Saving…",
};
export function workingLine(approveLabel: string): string {
  const first = approveLabel.trim().split(/\s+/)[0] ?? "";
  return WORKING[first] ?? "Working on it…";
}

// The window's size and place: CONFIRM_WIDTH wide, as tall as its page says it needs, between
// CONFIRM_MIN_HEIGHT and CONFIRM_MAX_FRACTION of the work area (past that the text scrolls), and
// centred in the work area of the display under the pointer. In DIP, like every other window's
// bounds here (core/types.ts): no scale factor.
export const CONFIRM_WIDTH = 460;
export const CONFIRM_MIN_HEIGHT = 150;
export const CONFIRM_MAX_FRACTION = 0.8;

export function confirmBounds(workArea: Rect, contentHeight: number): Rect {
  const ceiling = Math.max(CONFIRM_MIN_HEIGHT, Math.floor(workArea.height * CONFIRM_MAX_FRACTION));
  const wanted = Number.isFinite(contentHeight) ? Math.ceil(contentHeight) : CONFIRM_MIN_HEIGHT;
  const height = Math.max(CONFIRM_MIN_HEIGHT, Math.min(ceiling, wanted));
  const width = Math.min(CONFIRM_WIDTH, workArea.width);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
  };
}
