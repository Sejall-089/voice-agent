// The pointer's flight, trace and tag (M39f). Pure geometry, no DOM, so every rule is tested under
// node (tests/flight.test.ts), and the overlay page (renderer/overlay/marker.ts) and the island's
// keep-clear footprint (markerPlacement.ts) both draw from these same functions.
//
// What is drawn, in the window's own coordinates (the overlay covers one display, less its top DIP):
//   1. a cursor flies from the notch to the box on a curve, easing out (FLIGHT_MS);
//   2. a small ripple shows where it lands;
//   3. it traces a snug rounded box around the control like a pen (TRACE_MS), starting and ending
//      where it landed;
//   4. it rests there, with the name tag on its tail (a window's control) or above the box (the
//      taskbar).
// The cursor is always upright: it is a mouse pointer, and a pointer is never drawn on its side.
//
// The design (docs/M39-plan.md Part A, "Pointer"): 3 px from the target, corners about 12 px and
// capped for small targets, rest at the bottom-right corner; on the taskbar the tip rests on the
// box's right edge, the tag sits above, and the box is centred on the control with an equal gap
// on every side.

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  width: number;
  height: number;
}

// A control in a window, or a button on the taskbar (pointAt's `surface`).
export type PointMode = "window" | "taskbar";

// The gap between the control and the traced line, the same on every side.
export const TRACE_GAP = 3;
// The traced box's corner radius, at most; a small target gets less (`cornerRadius`).
export const CORNER_MAX = 12;
// The traced line's width (overlay.html), counted in the footprint with its glow.
export const TRACE_STROKE = 3;
export const TRACE_GLOW = 8;
// How long each part takes, in ms. With reduced motion everything is drawn at once.
export const FLIGHT_MS = 900;
export const TRACE_MS = 700;
// The ripple where the cursor lands, at its widest (overlay.html #ripple).
export const RIPPLE_RADIUS = 18;
// The cursor drawing (overlay.html #cursor): its size, and where its tip is inside it. The cursor
// is placed so its tip is on the point.
export const CURSOR_SIZE: Size = { width: 22, height: 28 };
export const CURSOR_TIP: Point = { x: 2, y: 2 };
// How far the tag sits from the cursor's tail or from the box, and from the window's edge.
export const TAG_GAP = 6;
export const EDGE_MARGIN = 4;

// The box the line is drawn on: the control, TRACE_GAP outside it on every side.
export function tracedBox(target: Box): Box {
  return {
    x: target.x - TRACE_GAP,
    y: target.y - TRACE_GAP,
    w: target.w + 2 * TRACE_GAP,
    h: target.h + 2 * TRACE_GAP,
  };
}

// About 12 px, but never more than half the box's shorter side: a 16 px icon gets a circle-ish
// box, not corners that cross each other.
export function cornerRadius(box: Box): number {
  return Math.max(0, Math.min(CORNER_MAX, box.w / 2, box.h / 2));
}

// Where the cursor lands, where the trace starts and ends, and where the cursor rests.
//   window:  the bottom-right corner, on the rounded corner's curve (its midpoint);
//   taskbar: the middle of the box's right edge, so the tip touches the edge and the box stays
//            centred on the button.
export function restPoint(box: Box, mode: PointMode): Point {
  const right = box.x + box.w;
  if (mode === "taskbar") return { x: right, y: box.y + box.h / 2 };
  const off = cornerRadius(box) * (1 - Math.SQRT1_2);
  return { x: right - off, y: box.y + box.h - off };
}

// The traced line as an SVG path: one closed loop from `restPoint` and back to it, up the right
// edge first (anticlockwise on screen), each corner a quarter circle. Drawn as a stroke dash, so
// the line appears behind the cursor as it goes.
export function tracePath(box: Box, mode: PointMode): string {
  const k = cornerRadius(box);
  const left = box.x;
  const top = box.y;
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  const start = restPoint(box, mode);
  const arc = (to: Point): string => `A ${n(k)} ${n(k)} 0 0 0 ${n(to.x)} ${n(to.y)}`;
  const line = (to: Point): string => `L ${n(to.x)} ${n(to.y)}`;
  const parts = [`M ${n(start.x)} ${n(start.y)}`];
  // From a window's rest point (on the bottom-right curve), finish that curve first.
  if (mode === "window") parts.push(arc({ x: right, y: bottom - k }));
  parts.push(
    line({ x: right, y: top + k }),
    arc({ x: right - k, y: top }),
    line({ x: left + k, y: top }),
    arc({ x: left, y: top + k }),
    line({ x: left, y: bottom - k }),
    arc({ x: left + k, y: bottom }),
    line({ x: right - k, y: bottom }),
  );
  if (mode === "window") {
    parts.push(arc(start));
  } else {
    parts.push(arc({ x: right, y: bottom - k }), line(start));
  }
  return parts.join(" ");
}

// The flight: a quadratic curve from the notch to where the cursor lands. The control point is
// level with the start and above (or below) the end, so the cursor leaves the notch sideways and
// drops onto the box, the way a hand moves to a thing it is about to point at.
export interface Flight {
  start: Point;
  control: Point;
  end: Point;
}

export function flightPath(start: Point, end: Point): Flight {
  return { start, control: { x: end.x, y: start.y }, end };
}

// Where the cursor is at time t (0..1, already eased).
export function pointOnFlight(flight: Flight, t: number): Point {
  const q = clamp(t, 0, 1);
  const u = 1 - q;
  return {
    x: u * u * flight.start.x + 2 * u * q * flight.control.x + q * q * flight.end.x,
    y: u * u * flight.start.y + 2 * u * q * flight.control.y + q * q * flight.end.y,
  };
}

// An easy curve with no bounce (Part A, "Motion"): fast away, slow onto the target.
export function easeOut(t: number): number {
  const q = clamp(t, 0, 1);
  return 1 - Math.pow(1 - q, 3);
}

// The cursor drawing's top-left, for its tip to be on `at`.
export function cursorAt(at: Point): Point {
  return { x: at.x - CURSOR_TIP.x, y: at.y - CURSOR_TIP.y };
}

// Where the name tag's top-left goes, kept inside the window.
//   window:  on the cursor's tail (below and right of the tip). If it would run off the right or
//            the bottom it goes to the cursor's other side instead, rather than being squashed;
//   taskbar: centred above the box, clear of it; below the box only when there is no room above
//            (a taskbar at the top of the screen).
export function tagPlacement(rest: Point, box: Box, size: Size, view: Size, mode: PointMode): Point {
  let x: number;
  let y: number;
  if (mode === "taskbar") {
    x = box.x + box.w / 2 - size.width / 2;
    y = box.y - TAG_GAP - size.height;
    if (y < EDGE_MARGIN) y = box.y + box.h + TAG_GAP;
  } else {
    const tail = { x: rest.x - CURSOR_TIP.x + CURSOR_SIZE.width, y: rest.y - CURSOR_TIP.y + CURSOR_SIZE.height };
    x = tail.x - CURSOR_SIZE.width / 2 + TAG_GAP;
    y = tail.y - TAG_GAP;
    if (x + size.width > view.width - EDGE_MARGIN) x = rest.x - TAG_GAP - size.width;
    if (y + size.height > view.height - EDGE_MARGIN) y = rest.y - TAG_GAP - size.height;
  }
  return {
    x: clamp(x, EDGE_MARGIN, view.width - size.width - EDGE_MARGIN),
    y: clamp(y, EDGE_MARGIN, view.height - size.height - EDGE_MARGIN),
  };
}

// Where the flight starts: the notch (M39f). The island's window, when it is on this display,
// else the top centre of the display, where the notch lives. Screen DIP in, screen DIP out.
//   top-anchored island (the notch): the middle of its bottom edge, just inside it;
//   bottom-anchored island (notepad-font F3/F4, the floating shape): the middle of its top edge.
export const FLIGHT_START_INSET = 8;

export function flightStartFor(island: { x: number; y: number; width: number; height: number } | null, display: { x: number; y: number; width: number; height: number }): Point {
  const top = { x: display.x + display.width / 2, y: display.y + FLIGHT_START_INSET };
  if (island === null || island.width <= 0 || island.height <= 0) return top;
  const cx = island.x + island.width / 2;
  const cy = island.y + island.height / 2;
  const onDisplay =
    cx >= display.x && cx < display.x + display.width && cy >= display.y && cy < display.y + display.height;
  if (!onDisplay) return top;
  const inTopHalf = cy < display.y + display.height / 2;
  return inTopHalf
    ? { x: cx, y: island.y + island.height - FLIGHT_START_INSET }
    : { x: cx, y: island.y + FLIGHT_START_INSET };
}

function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function clamp(value: number, low: number, high: number): number {
  if (high < low) return low;
  return Math.min(high, Math.max(low, value));
}
