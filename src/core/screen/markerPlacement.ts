import type { PointerTarget } from "../types.ts";
import type { Rect } from "../jobs/pill.ts";
import { arrowFor, labelAt } from "./arrow.ts";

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
export function overlayParams(
  target: PointerTarget,
  windowOrigin: { x: number; y: number },
  nonce: number,
): URLSearchParams {
  return new URLSearchParams({
    x: String(target.rect.x - windowOrigin.x),
    y: String(target.rect.y - windowOrigin.y),
    w: String(target.rect.width),
    h: String(target.rect.height),
    label: target.label,
    n: String(nonce),
  });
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
export function overlayPlacement(
  target: PointerTarget,
  display: Rect,
  nonce: number,
): { bounds: Rect; params: URLSearchParams } {
  const bounds = overlayWindowBounds(display);
  return { bounds, params: overlayParams(target, bounds, nonce) };
}

function overlayWindowBounds(display: Rect): Rect {
  return { x: display.x, y: display.y + 1, width: display.width, height: display.height - 1 };
}

// The frame is drawn 3 DIP outside the target's rect (overlay.html #marker, content-box border),
// with a white ring 2 DIP beyond it.
export const MARKER_FRAME = 5;
// The label bubble's largest size, in DIP (overlay.html #label): `max-width: 320px` on its
// content, plus 13 px padding and a 2 px border each side; one line of 13 px text at line-height
// 1.4, plus 6 px padding and the border each side, rounded up for its shadow.
export const LABEL_MAX_WIDTH = 320 + 2 * 13 + 2 * 2;
export const LABEL_MAX_HEIGHT = 48;

// EVERYTHING THE MARKER DRAWS FOR A TARGET, in screen DIP (notepad-font F3): the framed box, the
// arrow from its tail to its tip, and the label at the tail at its largest. Computed with the
// same `arrowFor` and `labelAt` the overlay page runs, in the same window frame `overlayPlacement`
// gives it, so what is kept clear is what is drawn. The label is taken at its largest because its
// real width is measured by the page, after the island has already had to move.
export function markerFootprint(target: PointerTarget, display: Rect): Rect {
  const win = overlayWindowBounds(display);
  const view = { width: win.width, height: win.height };
  const box = {
    x: target.rect.x - win.x,
    y: target.rect.y - win.y,
    w: target.rect.width,
    h: target.rect.height,
  };
  const arrow = arrowFor(box, view);
  const labelSize = { width: LABEL_MAX_WIDTH, height: LABEL_MAX_HEIGHT };
  const label = labelAt(arrow, labelSize, view);

  const left = Math.min(box.x - MARKER_FRAME, arrow.tip.x, arrow.tail.x, label.x);
  const top = Math.min(box.y - MARKER_FRAME, arrow.tip.y, arrow.tail.y, label.y);
  const right = Math.max(box.x + box.w + MARKER_FRAME, arrow.tip.x, arrow.tail.x, label.x + labelSize.width);
  const bottom = Math.max(box.y + box.h + MARKER_FRAME, arrow.tip.y, arrow.tail.y, label.y + labelSize.height);
  return { x: left + win.x, y: top + win.y, width: right - left, height: bottom - top };
}
