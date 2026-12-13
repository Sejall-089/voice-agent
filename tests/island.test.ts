import { describe, expect, it } from "vitest";
import {
  ISLAND_MAX_FRACTION,
  ISLAND_START,
  coversMarker,
  islandBounds,
  islandOutline,
  islandSize,
  islandWindow,
  markerRelative,
  readMarker,
} from "../src/core/island.ts";

// M38a, M39b. The command bar is an island: centred on the primary display's work area, against
// its top edge (a notch since M39b, so no margin there), and exactly the size the page says it
// draws, in width as well as height (M39a notch-width-recon). Everything is in DIP, as electron
// reports a work area and places a window (the same rule as pillBounds).
//
// M39b re-justified these: until M39b the island was always 640 wide and 8 below the top edge, and
// a test that only checked "top centre" would pass under both rules. Each case below names a
// number the old rule would not produce (y 0, a width from the report).

// Sejal's panel: 1920x1080 at 150%, a 48 DIP taskbar at the bottom (M15's recon; the island recon
// read the same work area, 2026-12-07).
const HERS = { x: 0, y: 0, width: 1280, height: 672 };
// The typing notch's window: a 540 body and two 14 shoulders.
const W = 568;

describe("islandBounds — top centre of the work area, against its top edge", () => {
  it("sits at the top centre with NO margin (a notch joins the edge), not in the middle", () => {
    const bounds = islandBounds(HERS, { width: W, height: 200 });
    expect(bounds).toEqual({ x: (1280 - W) / 2, y: 0, width: W, height: 200 });
    expect(islandBounds(HERS, { width: W, height: 450 }).y).toBe(0);
  });

  it("is as wide as asked: a narrower notch is a narrower, still centred, window", () => {
    expect(islandBounds(HERS, { width: 408, height: 44 })).toEqual({ x: 436, y: 0, width: 408, height: 44 });
  });

  it("grows DOWNWARD: a taller island keeps its top edge and its x", () => {
    const short = islandBounds(HERS, { width: W, height: 120 });
    const tall = islandBounds(HERS, { width: W, height: 420 });
    expect(tall.y).toBe(short.y);
    expect(tall.x).toBe(short.x);
    expect(tall.y + tall.height).toBeGreaterThan(short.y + short.height);
  });

  it("a work area that does not start at the top (a taskbar at the TOP) keeps the island below it", () => {
    const taskbarOnTop = { x: 0, y: 48, width: 1280, height: 672 };
    expect(islandBounds(taskbarOnTop, { width: W, height: 200 }).y).toBe(48);
  });

  it("a primary display whose origin is not (0, 0) is carried through, negative included", () => {
    const shifted = { x: -1920, y: -200, width: 1920, height: 1040 };
    expect(islandBounds(shifted, { width: W, height: 300 })).toEqual({
      x: -1920 + (1920 - W) / 2,
      y: -200,
      width: W,
      height: 300,
    });
  });

  it("a work area narrower or shorter than the island shrinks it to fit and keeps it on that display", () => {
    const tiny = { x: 100, y: 50, width: 500, height: 300 };
    const bounds = islandBounds(tiny, { width: W, height: 600 });
    expect(bounds.width).toBe(500);
    expect(bounds.x).toBe(100);
    expect(bounds.y).toBe(50);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(50 + 300);
  });

  it("answers whole DIP", () => {
    const odd = { x: 0, y: 0, width: 1281, height: 671 };
    const bounds = islandBounds(odd, { width: 408.4, height: 199.6 });
    for (const value of Object.values(bounds)) expect(Number.isInteger(value)).toBe(true);
  });
});

// M41 F1. The window is fixed by the display; the outline is what is drawn inside it.
describe("islandWindow and islandOutline — a window that never moves sideways, and the part of it that is there", () => {
  it("is always the widest notch and its shoulders (588) at the top centre, and only as tall as what is drawn", () => {
    // Not taller: Windows' opening animation scales the window, so a tall one came in below the top.
    expect(islandWindow(HERS, { width: 208, height: 44 })).toEqual({ x: 346, y: 0, width: 588, height: 44 });
    expect(islandWindow(HERS, { width: 566, height: 236 })).toEqual({ x: 346, y: 0, width: 588, height: 236 });
  });

  it("stays on a small display, whole", () => {
    expect(islandWindow({ x: 100, y: 50, width: 500, height: 300 }, { width: 588, height: 210 })).toEqual({ x: 100, y: 50, width: 500, height: 210 });
  });

  it("the outline is centred against the top, at the drawn size", () => {
    expect(islandOutline({ width: 588, height: 44 }, { width: 208, height: 44 })).toEqual({ x: 190, y: 0, width: 208, height: 44 });
  });

  it("an odd width is rounded OUTWARD, so neither shoulder is shaved", () => {
    // The page centres 283 in 588 at 152.5 to 435.5.
    expect(islandOutline({ width: 588, height: 470 }, { width: 283, height: 44 })).toEqual({ x: 152, y: 0, width: 284, height: 44 });
  });

  it("never reaches past the window", () => {
    expect(islandOutline({ width: 500, height: 210 }, { width: 588, height: 900 })).toEqual({ x: 0, y: 0, width: 500, height: 210 });
  });
});

describe("islandSize — exactly what the page draws, within limits", () => {
  it("is the reported width and height", () => {
    expect(islandSize({ width: 408, height: 236 }, HERS)).toEqual({ width: 408, height: 236 });
  });

  // M39i: the typing notch's floor (360) and two shoulders, no longer the fixed 540 + 28.
  it("before the page has measured, is the typing notch at its floor: 388 x 44", () => {
    expect(ISLAND_START).toEqual({ width: 388, height: 44 });
    expect(islandSize(null, HERS)).toEqual({ width: 388, height: 44 });
    expect(islandSize(undefined, HERS)).toEqual({ width: 388, height: 44 });
  });

  it("never taller than its share of the work area — a long answer scrolls inside", () => {
    expect(islandSize({ width: 568, height: 5000 }, HERS).height).toBe(Math.floor(672 * ISLAND_MAX_FRACTION));
    // ...and never near the display's size, which turns on Do Not Disturb (taskbar finding R.1).
    expect(islandSize({ width: 568, height: 5000 }, HERS).height).toBeLessThan(672);
  });

  it("never wider than the work area", () => {
    expect(islandSize({ width: 3000, height: 44 }, HERS).width).toBe(1280);
  });

  it("rounds a fractional measurement UP, so the last pixel row is not cut", () => {
    expect(islandSize({ width: 408.2, height: 200.2 }, HERS)).toEqual({ width: 409, height: 201 });
  });
});

// M39i (live finding F5). The island no longer moves to the bottom out of the marker's way: it stays
// at the top and FOLDS to one row. The page decides, from where the marker is relative to the
// island's top-centre origin. Her work area (1280x672 DIP, centre x 640). The footprints are literal
// rects, the View menu's from notepad-font F3's live log; the expectations are worked by hand.
describe("markerRelative — the marker, seen from the island's origin", () => {
  it("is x from the work area's centre line and y from its top", () => {
    expect(markerRelative({ x: 405, y: 115, width: 365, height: 176 }, HERS)).toEqual({ x: -235, y: 115, width: 365, height: 176 });
  });

  it("subtracts the work area's own origin (a taskbar at the top moves it down)", () => {
    const area = { x: 0, y: 48, width: 1280, height: 672 };
    expect(markerRelative({ x: 640, y: 148, width: 10, height: 10 }, area)).toEqual({ x: 0, y: 100, width: 10, height: 10 });
  });
});

describe("coversMarker — would an island this size, at the top centre, cover it?", () => {
  const VIEW = { x: -235, y: 115, width: 365, height: 176 };

  it("a 568 x 300 answer covers the View menu's marker", () => {
    expect(coversMarker(VIEW, { width: 568, height: 300 })).toBe(true);
  });

  it("the same island folded to one row (44 tall) clears it: the marker starts at y 115", () => {
    expect(coversMarker(VIEW, { width: 568, height: 44 })).toBe(false);
  });

  it("a narrow island beside the marker does not cover it, however tall", () => {
    // x -235..130 against an island 200 wide, x -100..100: they overlap. 150 wide, x -75..75: still.
    // A marker wholly left of a 200-wide island: x -400..-120.
    expect(coversMarker({ x: -400, y: 10, width: 280, height: 400 }, { width: 200, height: 600 })).toBe(false);
  });

  it("touching edges do not count", () => {
    expect(coversMarker({ x: 100, y: 0, width: 50, height: 50 }, { width: 200, height: 300 })).toBe(false);
    expect(coversMarker({ x: -50, y: 44, width: 100, height: 50 }, { width: 200, height: 44 })).toBe(false);
  });

  it("a taskbar target below the work area is never covered", () => {
    expect(coversMarker({ x: 260, y: 672, width: 300, height: 48 }, { width: 588, height: 470 })).toBe(false);
  });

  it("a target right under the notch is covered even by one row (the known limit)", () => {
    expect(coversMarker({ x: -20, y: 10, width: 40, height: 20 }, { width: 200, height: 44 })).toBe(true);
  });
});

describe("readMarker — a marker sent over IPC, checked", () => {
  it("passes a finite rect with a size", () => {
    expect(readMarker({ x: -235, y: 115, width: 365, height: 176 })).toEqual({ x: -235, y: 115, width: 365, height: 176 });
  });

  it("refuses anything else: null, a missing field, NaN, a zero size, a string", () => {
    expect(readMarker(null)).toBeNull();
    expect(readMarker({ x: 1, y: 2, width: 3 })).toBeNull();
    expect(readMarker({ x: Number.NaN, y: 2, width: 3, height: 4 })).toBeNull();
    expect(readMarker({ x: 1, y: 2, width: 0, height: 4 })).toBeNull();
    expect(readMarker({ x: "1", y: 2, width: 3, height: 4 })).toBeNull();
  });
});
