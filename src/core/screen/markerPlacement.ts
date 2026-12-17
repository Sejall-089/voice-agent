import type { PointerTarget } from "../types.ts";
import type { Rect } from "../jobs/pill.ts";
import {
  CURSOR_SIZE,
  CURSOR_TIP,
  RIPPLE_RADIUS,
  flightStartFor,
  TRACE_GLOW,
  TRACE_STROKE,
  restPoint,
  tagPlacement,
  tracedBox,
  type Point,
  type PointMode,
} from "./flight.ts";

// Where the pointing marker's window goes, what its page is told, and what it draws (M16.11,
// taskbar finding R.1, notepad-font F3). Pure: no electron, so a test can reach every rule, and
// main (PointerOverlay, the island's placement) and the overlay page all use the same functions.
//
// Moved here from main/screen/PointerOverlay.ts for notepad-font F3: the island now keeps out of
// the marker's way, and the footprint it keeps out of must be measured in the frame the marker is
// actually drawn in. One file for the window's placement and the footprint means they cannot be
// computed from two different origins (M38 F1: call the owner's rule, never restate it).

// Building the overlay's URL parameters, extracted so the property that was violated is
// TESTABLE WITHOUT ELECTRON (M16.11).
//
// The stale-by-one bug lived in the difference between two URLs, and there was no test that
// could see a URL. This makes the two things that matter assertable: the coordinates are
// window-relative, and NO TWO CALLS EVER PRODUCE THE SAME QUERY STRING — which is what forces
// Chromium to load the document again instead of treating it as a same-page navigation.
//
// M39f: also where the cursor's flight starts (`sx`, `sy`: the notch, window-relative like the
// rest) and how the marker is drawn (`mode`: a window's control or a taskbar button).
export function overlayParams(
  target: PointerTarget,
  windowOrigin: { x: number; y: number },
  nonce: number,
  start: Point | null = null,
): URLSearchParams {
  const from = start ?? { x: target.rect.x + target.rect.width / 2, y: windowOrigin.y };
  return new URLSearchParams({
    x: String(target.rect.x - windowOrigin.x),
    y: String(target.rect.y - windowOrigin.y),
    w: String(target.rect.width),
    h: String(target.rect.height),
    label: target.label,
    sx: String(from.x - windowOrigin.x),
    sy: String(from.y - windowOrigin.y),
    mode: modeOf(target),
    n: String(nonce),
    // M44c. A walkthrough step's held box (main/screen/markerLifecycle.ts reads it).
    ...(target.hold === true ? { hold: "1" } : {}),
  });
}

// How a target is drawn (core/screen/flight.ts).
export function modeOf(target: PointerTarget): PointMode {
  return target.surface === "taskbar" ? "taskbar" : "window";
}

// WHERE THE MARKER WINDOW GOES, AND THE PAGE'S COORDINATES WITHIN IT (taskbar pointing, live
// finding R.1). One function for both, so the page can never be given numbers relative to a
// different origin than the window actually has.
//
// THE WINDOW IS ONE DIP SHORTER THAN THE DISPLAY, ON PURPOSE. Exactly the display's size, Windows
// takes it for a full-screen app and turns on Do Not Disturb, and the taskbar's "Notifications"
// button then moves every tray icon left 42 px. The taskbar had been read before the window
// existed, so the box for "Volume Speakers" was drawn on the battery (Sejal's photos, 1.1 and
// R.1). It also switched her Do Not Disturb on for every marker, window pointing included.
// scripts/overlay-tray-recon.cjs measured both shapes: display-sized, the tray moved, twice;
// starting one DIP lower, it did not. The DIP comes off the TOP so the bottom edge, where the
// taskbar is, stays covered; a control in the top DIP of the display loses one DIP of its frame.
//
// M39f: `start` is where the flight leaves from, in screen DIP (flight.ts `flightStartFor`).
export function overlayPlacement(
  target: PointerTarget,
  display: Rect,
  nonce: number,
  start: Point | null = null,
): { bounds: Rect; params: URLSearchParams } {
  const bounds = overlayWindowBounds(display);
  // With no island to start from, the flight leaves from the top centre, where the notch lives.
  return { bounds, params: overlayParams(target, bounds, nonce, start ?? flightStartFor(null, display)) };
}

function overlayWindowBounds(display: Rect): Rect {
  return { x: display.x, y: display.y + 1, width: display.width, height: display.height - 1 };
}

// The name tag's largest size, in DIP (overlay.html #label): `max-width: 320px` on its content,
// plus 12 px padding and a 1.5 px border each side, rounded up; one line of 13 px text at
// line-height 1.4, plus 5 px padding and the border each side, rounded up for its shadow.
export const LABEL_MAX_WIDTH = 320 + 2 * 12 + 2 * 2;
export const LABEL_MAX_HEIGHT = 48;

// EVERYTHING THE MARKER DRAWS FOR A TARGET, in screen DIP (notepad-font F3; M39f): the traced box
// with its line and glow, the ripple and the cursor where it lands and rests, and the name tag at
// its largest. Computed with the same `tracedBox`, `restPoint` and `tagPlacement` the overlay page
// draws with, in the same window frame `overlayPlacement` gives it, so what is kept clear is what
// is drawn. The tag is taken at its largest because its real width is measured by the page, after
// the island has already had to move. The flight itself is not counted: it starts at the island.
export function markerFootprint(target: PointerTarget, display: Rect): Rect {
  const win = overlayWindowBounds(display);
  const view = { width: win.width, height: win.height };
  const mode = modeOf(target);
  const box = tracedBox({
    x: target.rect.x - win.x,
    y: target.rect.y - win.y,
    w: target.rect.width,
    h: target.rect.height,
  });
  const rest = restPoint(box, mode);
  const tagSize = { width: LABEL_MAX_WIDTH, height: LABEL_MAX_HEIGHT };
  const tag = tagPlacement(rest, box, tagSize, view, mode);
  const line = TRACE_STROKE / 2 + TRACE_GLOW;
  const cursorLeft = rest.x - CURSOR_TIP.x;
  const cursorTop = rest.y - CURSOR_TIP.y;

  const left = Math.min(box.x - line, rest.x - RIPPLE_RADIUS, cursorLeft, tag.x);
  const top = Math.min(box.y - line, rest.y - RIPPLE_RADIUS, cursorTop, tag.y);
  const right = Math.max(
    box.x + box.w + line,
    rest.x + RIPPLE_RADIUS,
    cursorLeft + CURSOR_SIZE.width,
    tag.x + tagSize.width,
  );
  const bottom = Math.max(
    box.y + box.h + line,
    rest.y + RIPPLE_RADIUS,
    cursorTop + CURSOR_SIZE.height,
    tag.y + tagSize.height,
  );
  return { x: left + win.x, y: top + win.y, width: right - left, height: bottom - top };
}
