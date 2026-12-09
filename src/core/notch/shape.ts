// M39b. The notch: its outline, its size in each state, and the window that holds it.
//
// The island is drawn as ONE black SVG path against the top edge of the screen: a body with
// rounded bottom corners and two concave "shoulders" where it meets the edge (docs/M39-plan.md,
// Part A). One path, never separate corner pieces: the first mockup's pieces left a grey seam
// where they met, and notch-recon found none on this path at 150 %.
//
// THE WINDOW FOLLOWS THE SHAPE (M39a, notch-width-recon): exactly as wide and tall as what is
// drawn, centred, so a click beside the notch reaches the app beneath. A transparent pixel inside
// the window still takes the click (notch-recon HIT), which is why the window is not just left
// at its largest. During a change the window is the UNION of the old and new shapes (grown before
// the shape grows, shrunk after it shrinks); notch-recon and notch-width-recon measured that
// clean, 0 of 6 each way, for height and for width.
//
// Everything here is in DIP (= CSS px in the island's page). Pure: the page and main both use it.

// The concave curve where the notch meets the screen's top edge, each side.
export const SHOULDER = 14;

// The notch's bottom-corner radius for a body this tall: the mockups' 16 for a one-line row,
// growing to 24 for a taller body, never more than half the height.
export function notchRadius(height: number): number {
  const wanted = height < 42 ? 16 : height < 60 ? 18 : 24;
  return Math.max(0, Math.min(wanted, height / 2));
}

const n = (value: number): string => String(Math.round(value * 100) / 100);

// The outline, in a box `width + 2 * SHOULDER` wide and `height` tall: the body runs from
// x = SHOULDER to x = SHOULDER + width, and each shoulder curves out to the box's edge along the
// top. The agreed mockup's path function, unchanged.
export function notchPath(width: number, height: number, radius: number = notchRadius(height), shoulder = SHOULDER): string {
  const s = Math.max(0, Math.min(shoulder, height / 2));
  const r = Math.max(0, Math.min(radius, height / 2, width / 2));
  const x0 = shoulder;
  const x1 = shoulder + width;
  return (
    `M${n(x0 - s)} 0 A${n(s)} ${n(s)} 0 0 1 ${n(x0)} ${n(s)} ` +
    `L${n(x0)} ${n(height - r)} A${n(r)} ${n(r)} 0 0 0 ${n(x0 + r)} ${n(height)} ` +
    `L${n(x1 - r)} ${n(height)} A${n(r)} ${n(r)} 0 0 0 ${n(x1)} ${n(height - r)} ` +
    `L${n(x1)} ${n(s)} A${n(s)} ${n(s)} 0 0 1 ${n(x1 + s)} 0 Z`
  );
}

// What the notch is showing: which floor and ceiling its width has. Its size comes from its
// content.
export type NotchKind =
  | "typing" // the input, the mic and the gear
  | "listening" // the mic open: teal bars
  | "thinking" // the question line and violet bars
  | "answer" // an answer; a long one rolls in three lines (M39i, replacing the light sheet)
  | "ask" // a question the app is waiting on (amber)
  | "steps" // a chain's steps
  | "status" // a narration line ("Reading the open email…")
  | "error" // red: it broke
  | "cantDo" // grey: it can't do that
  | "notSetUp" // a service's logo, its sentence and a button
  | "firstRun" // no OpenAI key yet
  | "stopped" // the 90 s recording cap
  | "dictation" // M39c: dictating into another app (Ctrl+M), and how it ended
  | "waiting"; // M39e: its own job waits at the confirm window ("Waiting for your OK", amber)

// M39i (live finding F1): THE WIDTH FOLLOWS THE CONTENT. Until live pass 1 each state had one
// fixed width from the mockups (540 for listening, 520 for "It's 10:50 PM."), and Sejal saw a
// wide black band around a few words. Now the page measures its content at its natural width
// (one line of a question, an answer unwrapped) and the body takes that, between a floor and a
// ceiling for the state:
//   - the floor keeps a state from looking like a stray pixel, and leaves typing room to type;
//   - the ceiling is where text WRAPS instead (F9: a long question wraps, never cut off).
// Listening comes to about 200 (her approved mockup): mic, "Listening…", the bars.
export interface WidthRange {
  min: number;
  max: number;
}
export const NOTCH_WIDTH_RANGE: Readonly<Record<NotchKind, WidthRange>> = {
  typing: { min: 360, max: 560 },
  listening: { min: 160, max: 560 },
  thinking: { min: 160, max: 560 },
  answer: { min: 200, max: 560 },
  ask: { min: 360, max: 560 },
  steps: { min: 300, max: 520 },
  status: { min: 200, max: 560 },
  error: { min: 240, max: 520 },
  cantDo: { min: 240, max: 520 },
  notSetUp: { min: 300, max: 560 },
  firstRun: { min: 300, max: 560 },
  stopped: { min: 360, max: 560 },
  dictation: { min: 240, max: 520 },
  waiting: { min: 200, max: 520 },
};

// The answer's widest text: the answer state's ceiling less the row's padding either side
// (styles.css .command-echo, 18 each side). A long answer is measured at this width.
export const ANSWER_PADDING = 18;
export const ANSWER_TEXT_WIDTH = NOTCH_WIDTH_RANGE.answer.max - 2 * ANSWER_PADDING;

// The one-line row's height, and the floor under any body.
export const NOTCH_ROW = 44;

// The tallest the island may be, as a share of the work area (as M38's island: far from the
// display's own size, which Windows takes for a full-screen app, taskbar finding R.1).
export const NOTCH_MAX_FRACTION = 0.7;

export interface Size {
  width: number;
  height: number;
}

// The body's size for a state, its content measured by the page at its natural width. Never
// narrower than the state's floor or wider than its ceiling; never shorter than one row, never
// taller than the island's ceiling (a longer answer scrolls inside).
export function notchSize(kind: NotchKind, content: Size, availHeight: number): Size {
  const range = NOTCH_WIDTH_RANGE[kind];
  const width = Number.isFinite(content.width) && content.width > 0 ? Math.ceil(content.width) : range.min;
  const ceiling = Math.max(NOTCH_ROW, Math.floor(availHeight * NOTCH_MAX_FRACTION));
  const height = Number.isFinite(content.height) ? Math.ceil(content.height) : NOTCH_ROW;
  return {
    width: Math.max(range.min, Math.min(range.max, width)),
    height: Math.max(NOTCH_ROW, Math.min(ceiling, height)),
  };
}

// The window that holds a body: the body and its shoulders. Whole DIP, rounded up, so nothing
// drawn is clipped.
export function windowSizeFor(notch: Size): Size {
  return { width: Math.ceil(notch.width + 2 * SHOULDER), height: Math.ceil(notch.height) };
}

// The window during a change: big enough for both the old shape and the new one.
export function unionSize(a: Size, b: Size): Size {
  return { width: Math.max(a.width, b.width), height: Math.max(a.height, b.height) };
}

// A size reported over IPC, checked: main never sizes a window from an unchecked value.
export function readSize(value: unknown): Size | null {
  if (typeof value !== "object" || value === null) return null;
  const { width, height } = value as Record<string, unknown>;
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
  return ok(width) && ok(height) ? { width, height } : null;
}
