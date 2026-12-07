// M38a. The command bar's window, as an island at the top centre of the screen.
//
// Until M38 the bar was a fixed 640x640 transparent window centred once on the primary display,
// with a 560 px card centred inside it, so the card grew up and down from the middle and the
// transparent margin around it was part of the window. The island is the same window (it also
// plays every sound and records the microphone, so it is never recreated), anchored at the top
// centre of the primary display's WORK AREA and exactly as tall as the page says its content is:
// it grows downward, and a click below it lands on whatever is beneath.
//
// Everything here is in DIP, the space electron reports a work area in and places a window in.
// There is no scale factor, deliberately: see pillBounds (core/jobs/pill.ts), which this follows.
//
// What the island recon measured (scripts/island-recon.cjs, 2026-12-07): resizing the window
// while it is HIDDEN put the previous answer back on screen for one sample after the next show
// in 3 of 16 rounds; leaving its size alone until the page reports the reset height after the
// show did so in 0 of 24. So nothing here is called on hide: the window keeps its size, and the
// page's first report after a show shrinks it.

import type { Rect } from "./jobs/pill.ts";

// The card is 560 wide; the rest is room for its shadow, as in the old 640-wide window.
export const ISLAND_WIDTH = 640;
// The gap between the work area's top edge and the window's.
export const ISLAND_MARGIN = 8;
// Before the page has measured itself (the first show): about one input row and its shadow.
export const ISLAND_START_HEIGHT = 160;
export const ISLAND_MIN_HEIGHT = 64;
// The island's ceiling, as a share of the work area's height. A longer answer scrolls inside it.
// Far from the display's own size, which Windows takes for a full-screen app (taskbar finding R.1).
export const ISLAND_MAX_FRACTION = 0.7;

// The room the page leaves around its card inside the window, in CSS px (= DIP): a little above
// it, and below it for the card's shadow (theme.css --shadow: 20 px down, 50 px blur). The page
// applies these and measures the card WITH them, so the window it asks for includes the shadow.
export const ISLAND_PAD_TOP = 8;
export const ISLAND_PAD_BOTTOM = 72;

// How tall the card itself may grow before its contents scroll: the island's ceiling, minus the
// room around the card (above for its shadow's top, below for the rest of it: look-recon's first
// island screenshots showed the shadow cut in a hard line at 48). `availHeight` is the screen's height less the taskbar, as the page sees
// it (window.screen.availHeight, in CSS px): the work area's height on the primary display.
export function cardMaxHeight(availHeight: number): number {
  return Math.max(
    ISLAND_MIN_HEIGHT,
    Math.floor(availHeight * ISLAND_MAX_FRACTION) - ISLAND_PAD_TOP - ISLAND_PAD_BOTTOM,
  );
}

// The page's measured height, checked: main never sizes a window from an unchecked IPC value.
export function readIslandHeight(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

export function islandSize(
  contentHeight: number | null | undefined,
  workArea: Rect,
): { width: number; height: number } {
  const wanted = typeof contentHeight === "number" ? contentHeight : ISLAND_START_HEIGHT;
  const ceiling = Math.floor(workArea.height * ISLAND_MAX_FRACTION);
  return {
    width: ISLAND_WIDTH,
    height: Math.max(ISLAND_MIN_HEIGHT, Math.min(ceiling, Math.ceil(wanted))),
  };
}

// Where the island sits: the top centre of the work area, or (notepad-font F3) its bottom centre,
// just above the taskbar, while the top would cover what the pointing marker draws.
export type IslandAnchor = "top" | "bottom";

// The island's rectangle: the top centre of a work area, inset by the margin. Its top edge does
// not depend on its height, so it grows downward. At the bottom (notepad-font F3) it is the
// other way round: its bottom edge is fixed the margin above the work area's bottom, and it grows
// upward. An island larger than the work area is shrunk to fit and kept on that display.
export function islandBounds(
  workArea: Rect,
  size: { width: number; height: number },
  margin: number = ISLAND_MARGIN,
  anchor: IslandAnchor = "top",
): Rect {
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
  const here = overlapArea(islandBounds(workArea, size, ISLAND_MARGIN, current), footprint);
  if (here === 0) return current;
  const there = overlapArea(islandBounds(workArea, size, ISLAND_MARGIN, other), footprint);
  return there < here ? other : current;
}

function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}
