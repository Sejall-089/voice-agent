import { describe, expect, it } from "vitest";
import {
  ISLAND_MARGIN,
  ISLAND_MAX_FRACTION,
  ISLAND_START,
  islandAnchorFor,
  islandBounds,
  islandMargin,
  islandSize,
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

describe("islandMargin", () => {
  it("is 0 at the top (the notch) and the margin at the bottom (floating)", () => {
    expect(islandMargin("top")).toBe(0);
    expect(islandMargin("bottom")).toBe(ISLAND_MARGIN);
  });
});

describe("islandSize — exactly what the page draws, within limits", () => {
  it("is the reported width and height", () => {
    expect(islandSize({ width: 408, height: 236 }, HERS)).toEqual({ width: 408, height: 236 });
  });

  it("before the page has measured, is the typing notch: 568 x 44", () => {
    expect(ISLAND_START).toEqual({ width: 568, height: 44 });
    expect(islandSize(null, HERS)).toEqual({ width: 568, height: 44 });
    expect(islandSize(undefined, HERS)).toEqual({ width: 568, height: 44 });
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

// Notepad-font F3. Live, "point to View" drew the marker on top of the island, which covered
// Notepad's View menu. Her work area (1280x672 DIP); an island 568 wide and 300 tall spans x 356-924,
// and y 0-300 at the top or 364-664 at the bottom. The footprints are literal rects, not computed.
describe("islandBounds — the bottom anchor (notepad-font F3)", () => {
  it("sits the margin above the work area's bottom, same width and centre as at the top", () => {
    const top = islandBounds(HERS, { width: W, height: 300 });
    const bottom = islandBounds(HERS, { width: W, height: 300 }, "bottom");
    expect(bottom).toEqual({ x: top.x, y: 672 - ISLAND_MARGIN - 300, width: top.width, height: 300 });
  });

  it("grows upward at the bottom: its bottom edge stays put", () => {
    const short = islandBounds(HERS, { width: W, height: 120 }, "bottom");
    const tall = islandBounds(HERS, { width: W, height: 420 }, "bottom");
    expect(short.y + short.height).toBe(672 - ISLAND_MARGIN);
    expect(tall.y + tall.height).toBe(672 - ISLAND_MARGIN);
  });

  it("the top is still the default", () => {
    expect(islandBounds(HERS, { width: W, height: 300 }).y).toBe(0);
  });
});

describe("islandAnchorFor — out of the marker's way (notepad-font F3)", () => {
  const SIZE = { width: W, height: 300 };

  it("the View menu under the island at the top: it goes to the bottom", () => {
    expect(islandAnchorFor({ x: 405, y: 115, width: 365, height: 176 }, HERS, SIZE, "top")).toBe("bottom");
  });

  it("a status-bar target low on the screen leaves it at the top", () => {
    expect(islandAnchorFor({ x: 300, y: 560, width: 400, height: 100 }, HERS, SIZE, "top")).toBe("top");
  });

  it("a taskbar target, below the work area, leaves it at the top", () => {
    expect(islandAnchorFor({ x: 900, y: 600, width: 300, height: 120 }, HERS, SIZE, "top")).toBe("top");
  });

  it("a File menu at the top left, clear of the island, leaves it at the top", () => {
    expect(islandAnchorFor({ x: 20, y: 100, width: 200, height: 150 }, HERS, SIZE, "top")).toBe("top");
  });

  it("covered at both places: it goes where it covers less", () => {
    // y 100-400: 200 rows under the top island, 36 under the bottom one.
    expect(islandAnchorFor({ x: 400, y: 100, width: 100, height: 300 }, HERS, SIZE, "top")).toBe("bottom");
    // y 200-500: 100 under the top, 136 under the bottom.
    expect(islandAnchorFor({ x: 400, y: 200, width: 100, height: 300 }, HERS, SIZE, "top")).toBe("top");
  });

  it("an equal overlap at both places keeps it where it is", () => {
    // y 292-372: 8 rows under each (292-300 at the top, 364-372 at the bottom).
    const even = { x: 400, y: 292, width: 100, height: 80 };
    expect(islandAnchorFor(even, HERS, SIZE, "top")).toBe("top");
    expect(islandAnchorFor(even, HERS, SIZE, "bottom")).toBe("bottom");
  });

  it("already at the bottom, a new target clear of both places leaves it there", () => {
    expect(islandAnchorFor({ x: 20, y: 100, width: 200, height: 150 }, HERS, SIZE, "bottom")).toBe("bottom");
  });

  it("already at the bottom, a target under it sends it back to the top", () => {
    expect(islandAnchorFor({ x: 300, y: 560, width: 400, height: 100 }, HERS, SIZE, "bottom")).toBe("top");
  });
});
