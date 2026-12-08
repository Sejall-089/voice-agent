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

// The gap between the island and the work area's edge: none at the top, where the notch is
// joined to the screen's edge; a little at the bottom, where it floats (notepad-font F3).
export const ISLAND_MARGIN = 8;
export function islandMargin(anchor: IslandAnchor): number {
  return anchor === "top" ? 0 : ISLAND_MARGIN;
}

// Before the page has measured itself (the first show): the typing notch, one row.
export const ISLAND_START: Size = windowSizeFor(notchSize("typing", NOTCH_ROW, 10_000), null);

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

// Where the island sits: the top centre of the work area, or (notepad-font F3) its bottom centre,
// just above the taskbar, while the top would cover what the pointing marker draws.
export type IslandAnchor = "top" | "bottom";

// The island's rectangle: centred in a work area, against its top edge (the notch), or (notepad-
// font F3) the margin above its bottom edge. At the top its top edge does not depend on its
// height, so it grows downward; at the bottom it grows upward. An island larger than the work
// area is shrunk to fit and kept on that display.
export function islandBounds(
  workArea: Rect,
  size: { width: number; height: number },
  anchor: IslandAnchor = "top",
): Rect {
  const margin = islandMargin(anchor);
  const width = Math.max(1, Math.min(Math.round(size.width), workArea.width));
  const height = Math.max(1, Math.min(Math.round(size.height), workArea.height - margin));
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y:
      anchor === "top"
        ? Math.round(workArea.y + margin)
        : Math.round(workArea.y + workArea.height - margin - height),
    width,
    height,
  };
}

// WHERE THE ISLAND GOES WHILE THE MARKER IS UP (notepad-font F3). Live, "point to View" in
// Notepad drew the marker on top of the island, which sat over the View menu: the answer was
// right and could not be seen. `footprint` is everything the marker draws (box, arrow, label:
// core/screen/markerPlacement.ts). The island goes wherever it covers none of it, staying where
// it is when both places are clear; when both overlap, wherever it covers less, staying put on a
// tie. So a target low on the screen (a status bar) or on the taskbar, below the work area,
// leaves it at the top.
export function islandAnchorFor(
  footprint: Rect,
  workArea: Rect,
  size: { width: number; height: number },
  current: IslandAnchor,
): IslandAnchor {
  const other: IslandAnchor = current === "top" ? "bottom" : "top";
  const here = overlapArea(islandBounds(workArea, size, current), footprint);
  if (here === 0) return current;
  const there = overlapArea(islandBounds(workArea, size, other), footprint);
  return there < here ? other : current;
}

function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}
