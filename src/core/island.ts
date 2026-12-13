// The command bar's window, as an island (M38a), drawn as a notch since M39b.
//
// Until M38 the bar was a fixed 640x640 transparent window centred on the primary display. M38
// made it an island at the top centre of the WORK AREA, as tall as its card. M39b draws it as a
// black notch against the top edge, and until M41 F1 the window itself followed the shape's size,
// so that a click beside the notch lands on whatever is beneath (M39a: notch-recon HIT found a
// transparent pixel inside the window takes the click).
//
// M41 F1 (Sejal's video, 2026-12-13): THE WINDOW NEVER MOVES SIDEWAYS; ITS OUTLINE DOES. A centred window
// whose width changes moves its left edge, and for a frame Windows shows the OLD picture in the NEW
// place: the notch flashed up to 180 px off centre (scripts/notch-show-recon.cjs: 9 of 12 shows,
// 5 of 9 grows; M39a's notch-width-recon, 0 of 12, had not seen it). So the window is always as
// WIDE as the notch can be (islandWindow), and its OUTLINE (BrowserWindow.setShape) is what is drawn
// (islandOutline): Windows neither draws nor takes a click outside it. Measured the same way: 0 of
// 12 and 0 of 9, and the points beside and below the notch belong to the app beneath, 9 of 9.
//
// Its HEIGHT is the drawn one. It was first 70 % of the work area, always, and Windows' opening
// animation scales the whole window about its middle: the notch came in up to 7 DIP below the top
// edge and slid up. A change of height moves neither the left edge nor the top.
//
// The island is the same window throughout (it also plays every sound and records the
// microphone, so it is never recreated).
//
// Everything here is in DIP, the space electron reports a work area in and places a window in.
// There is no scale factor, deliberately: see pillBounds (core/jobs/pill.ts), which this follows.
//
// What the island recon measured (scripts/island-recon.cjs, 2026-12-07): resizing the window
// while it is HIDDEN put the previous answer back on screen for one sample after the next show in 3
// of 16 rounds. The page does report while hidden (18 of 18 hides, M41 F1; M39b had assumed it
// could not), so main only remembers such a size (src/main/islandPlacement.ts).

import type { Rect } from "./jobs/pill.ts";
import {
  NOTCH_MAX_FRACTION,
  NOTCH_ROW,
  NOTCH_WIDTH_RANGE,
  notchSize,
  windowSizeFor,
  type Size,
} from "./notch/shape.ts";

// Before the page has measured itself (the first show): the typing notch, one row.
export const ISLAND_START: Size = windowSizeFor(notchSize("typing", { width: 0, height: NOTCH_ROW }, 10_000));

// The island's ceiling, as a share of the work area's height (as the notch's own).
export const ISLAND_MAX_FRACTION = NOTCH_MAX_FRACTION;

// The drawn size for what the page reports, within the work area: never wider than it, never
// taller than the ceiling. Before any report, the start size.
export function islandSize(reported: Size | null | undefined, workArea: Rect): Size {
  const wanted = reported ?? ISLAND_START;
  const ceiling = Math.max(1, Math.floor(workArea.height * ISLAND_MAX_FRACTION));
  return {
    width: Math.max(1, Math.min(workArea.width, Math.ceil(wanted.width))),
    height: Math.max(1, Math.min(ceiling, Math.ceil(wanted.height))),
  };
}

// The island's rectangle: centred in a work area, against its top edge, so it grows downward. An
// island larger than the work area is shrunk to fit and kept on that display.
//
// M39i (live finding F5): ALWAYS THE TOP. Notepad-font F3 moved the island to the bottom of the
// work area while it would cover the pointing marker; Sejal wants every answer in the top notch.
// The island now FOLDS to one row instead (coversMarker below; the page folds, main logs it).
export function islandBounds(workArea: Rect, size: { width: number; height: number }): Rect {
  const width = Math.max(1, Math.min(Math.round(size.width), workArea.width));
  const height = Math.max(1, Math.min(Math.round(size.height), workArea.height));
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y),
    width,
    height,
  };
}

// The widest the notch can be drawn, shoulders included: 588.
export const ISLAND_WIDEST = windowSizeFor({
  width: Math.max(...Object.values(NOTCH_WIDTH_RANGE).map((range) => range.max)),
  height: NOTCH_ROW,
}).width;

// M41 F1. The island's window: as wide as the notch can ever be, as tall as what is drawn
// (`islandSize`), at the top centre. Where its left edge is depends on the display alone.
export function islandWindow(workArea: Rect, size: Size): Rect {
  return islandBounds(workArea, { width: ISLAND_WIDEST, height: size.height });
}

// M41 F1. What of that window is there: the drawn size, centred against the top, relative to the
// window's own corner. Rounded OUTWARD: the page centres with CSS, so an odd width starts on half a
// DIP, and rounding inward would shave a shoulder.
export function islandOutline(window: { width: number; height: number }, size: Size): Rect {
  const width = Math.min(size.width, window.width);
  const left = Math.floor((window.width - width) / 2);
  const right = Math.ceil((window.width + width) / 2);
  return { x: left, y: 0, width: right - left, height: Math.min(size.height, window.height) };
}

// WHERE THE MARKER IS, SEEN FROM THE ISLAND (M39i, F5). Everything the marker draws (box, cursor,
// tag: core/screen/markerPlacement.ts), as a rectangle relative to the top centre of the work
// area: x from its centre line, y down from its top edge. That point is the island's own origin
// whatever its size (islandBounds), so the page can ask whether a size it is about to take would
// cover the marker BEFORE it takes it, and fold instead of growing into it and back.
export function markerRelative(footprint: Rect, workArea: Rect): Rect {
  return {
    x: footprint.x - (workArea.x + workArea.width / 2),
    y: footprint.y - workArea.y,
    width: footprint.width,
    height: footprint.height,
  };
}

// Would an island of this size, at the top centre, cover any of the marker (a `markerRelative`
// rectangle)? Touching edges do not count. Pure: the page calls it with each size it is about to
// report, main with each size it is given (the log's proof).
export function coversMarker(marker: Rect, size: { width: number; height: number }): boolean {
  const left = Math.max(-size.width / 2, marker.x);
  const right = Math.min(size.width / 2, marker.x + marker.width);
  const top = Math.max(0, marker.y);
  const bottom = Math.min(size.height, marker.y + marker.height);
  return right > left && bottom > top;
}

// A marker rectangle sent over IPC, checked: the page never folds on an unchecked value.
export function readMarker(value: unknown): Rect | null {
  if (typeof value !== "object" || value === null) return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}
