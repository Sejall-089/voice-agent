// The command bar's window, as an island (M38a), drawn as a notch since M39b.
//
// Until M38 the bar was a fixed 640x640 transparent window centred on the primary display. M38
// made it an island at the top centre of the WORK AREA, as tall as its card. M39b draws it as a
// black notch against the top edge, and the window follows the shape in WIDTH as well as height:
// exactly as big as what is drawn (core/notch/shape.ts), so a click beside the notch lands on
// whatever is beneath (M39a: notch-recon HIT found a transparent pixel inside the window takes the
// click; notch-width-recon found a width change while shown moves nothing, 0 of 6 each way).
//
// The island is the same window throughout (it also plays every sound and records the
// microphone, so it is never recreated).
//
// Everything here is in DIP, the space electron reports a work area in and places a window in.
// There is no scale factor, deliberately: see pillBounds (core/jobs/pill.ts), which this follows.
//
// What the island recon measured (scripts/island-recon.cjs, 2026-12-07): resizing the window
// while it is HIDDEN put the previous answer back on screen for one sample after the next show
// in 3 of 16 rounds; leaving its size alone until the page reports the reset size after the
// show did so in 0 of 24. So nothing here is called on hide: the window keeps its size, and the
// page's first report after a show sets it.

import type { Rect } from "./jobs/pill.ts";
import { NOTCH_MAX_FRACTION, NOTCH_ROW, notchSize, windowSizeFor, type Size } from "./notch/shape.ts";

// Before the page has measured itself (the first show): the typing notch, one row.
export const ISLAND_START: Size = windowSizeFor(notchSize("typing", { width: 0, height: NOTCH_ROW }, 10_000));

// The island's ceiling, as a share of the work area's height (as the notch's own).
export const ISLAND_MAX_FRACTION = NOTCH_MAX_FRACTION;

// The window's size for what the page reports it draws, within the work area: never wider than
// it, never taller than the ceiling. Before any report, the start size.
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
