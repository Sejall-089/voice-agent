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

// The island while it sits at the BOTTOM of the work area (notepad-font F3: moved out of the
// pointing marker's way). A notch only makes sense against the top edge, so there it is a
// floating rounded shape with no shoulders, in the same box (docs/M39-plan.md, settled item 5).
export function floatingPath(width: number, height: number, radius: number = notchRadius(height), shoulder = SHOULDER): string {
  const r = Math.max(0, Math.min(radius, height / 2, width / 2));
  const x0 = shoulder;
  const x1 = shoulder + width;
  return (
    `M${n(x0 + r)} 0 L${n(x1 - r)} 0 A${n(r)} ${n(r)} 0 0 1 ${n(x1)} ${n(r)} ` +
    `L${n(x1)} ${n(height - r)} A${n(r)} ${n(r)} 0 0 1 ${n(x1 - r)} ${n(height)} ` +
    `L${n(x0 + r)} ${n(height)} A${n(r)} ${n(r)} 0 0 1 ${n(x0)} ${n(height - r)} ` +
    `L${n(x0)} ${n(r)} A${n(r)} ${n(r)} 0 0 1 ${n(x0 + r)} 0 Z`
  );
}

// What the notch is showing, as far as its WIDTH goes. Its height comes from its content.
export type NotchKind =
  | "typing" // the input, the mic and the gear
  | "listening" // the mic open: teal bars
  | "thinking" // the question line and violet bars
  | "answer" // a short answer inside the notch
  | "slim" // a long answer: a slim notch over the light sheet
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

// The body's width in each state, from the agreed mockups (tour part 1).
export const NOTCH_WIDTH: Readonly<Record<NotchKind, number>> = {
  typing: 540,
  listening: 540,
  thinking: 460,
  answer: 520,
  slim: 420,
  ask: 520,
  steps: 460,
  status: 520,
  error: 460,
  cantDo: 460,
  notSetUp: 480,
  firstRun: 460,
  stopped: 520,
  dictation: 480,
  waiting: 460,
};

// The one-line row's height, and the floor under any body.
export const NOTCH_ROW = 44;

// The light sheet under a slim notch: its width, the gap above it, and the room its shadow needs
// around it (0 14px 36px in the stylesheet: down 14, blur 36).
export const SHEET_WIDTH = 500;
export const SHEET_GAP = 8;
export const SHEET_SHADOW_X = 36;
export const SHEET_SHADOW_BOTTOM = 50;

// The tallest the island may be, as a share of the work area (as M38's island: far from the
// display's own size, which Windows takes for a full-screen app, taskbar finding R.1).
export const NOTCH_MAX_FRACTION = 0.7;

export interface Size {
  width: number;
  height: number;
}

// The body's size for a state, its content measured by the page. Never shorter than one row,
// never taller than the ceiling; a longer answer scrolls inside.
export function notchSize(kind: NotchKind, contentHeight: number, availHeight: number): Size {
  const ceiling = Math.max(NOTCH_ROW, Math.floor(availHeight * NOTCH_MAX_FRACTION));
  const height = Number.isFinite(contentHeight) ? Math.ceil(contentHeight) : NOTCH_ROW;
  return { width: NOTCH_WIDTH[kind], height: Math.max(NOTCH_ROW, Math.min(ceiling, height)) };
}

// How tall the sheet may be before it scrolls, under a slim notch of this height.
export function sheetMaxHeight(notchHeight: number, availHeight: number): number {
  const ceiling = Math.floor(availHeight * NOTCH_MAX_FRACTION);
  return Math.max(NOTCH_ROW, ceiling - notchHeight - SHEET_GAP - SHEET_SHADOW_BOTTOM);
}

// The window that holds a shape: the body and its shoulders, and under a slim notch the sheet
// with room for its shadow. Whole DIP, rounded up, so nothing drawn is clipped.
export function windowSizeFor(notch: Size, sheet: Size | null): Size {
  const notchBox = { width: notch.width + 2 * SHOULDER, height: notch.height };
  if (sheet === null) return { width: Math.ceil(notchBox.width), height: Math.ceil(notchBox.height) };
  return {
    width: Math.ceil(Math.max(notchBox.width, sheet.width + 2 * SHEET_SHADOW_X)),
    height: Math.ceil(notch.height + SHEET_GAP + sheet.height + SHEET_SHADOW_BOTTOM),
  };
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
