import { describe, expect, it } from "vitest";
import {
  cardMaxHeight,
  ISLAND_PAD_BOTTOM,
  ISLAND_PAD_TOP,
  ISLAND_MARGIN,
  ISLAND_MAX_FRACTION,
  ISLAND_MIN_HEIGHT,
  ISLAND_START_HEIGHT,
  ISLAND_WIDTH,
  islandBounds,
  islandSize,
  readIslandHeight,
} from "../src/core/island.ts";

// M38a. The command bar becomes an island: anchored at the top centre of the primary display's
// work area, as wide as it always was, and as tall as the page says its content is. Everything is
// in DIP, as electron reports a work area and places a window (the same rule as pillBounds).

// Sejal's panel: 1920x1080 at 150%, a 48 DIP taskbar at the bottom (M15's recon; the island recon
// read the same work area, 2026-12-07).
const HERS = { x: 0, y: 0, width: 1280, height: 672 };

describe("islandBounds — top centre of the work area", () => {
  it("sits at the top centre, inset by the margin, NOT in the middle of the screen", () => {
    const bounds = islandBounds(HERS, { width: ISLAND_WIDTH, height: 200 });
    expect(bounds).toEqual({ x: (1280 - ISLAND_WIDTH) / 2, y: ISLAND_MARGIN, width: ISLAND_WIDTH, height: 200 });
    // The old bar was centred vertically: (672 - 640) / 2 = 16 with a 640-high window. With a
    // 200-high one a vertical centre would be 236. The island's top must not move with its height.
    expect(islandBounds(HERS, { width: ISLAND_WIDTH, height: 450 }).y).toBe(ISLAND_MARGIN);
  });

  it("grows DOWNWARD: a taller island keeps its top edge and its x", () => {
    const short = islandBounds(HERS, { width: ISLAND_WIDTH, height: 120 });
    const tall = islandBounds(HERS, { width: ISLAND_WIDTH, height: 420 });
    expect(tall.y).toBe(short.y);
    expect(tall.x).toBe(short.x);
    expect(tall.y + tall.height).toBeGreaterThan(short.y + short.height);
  });

  it("a work area that does not start at the top (a taskbar at the TOP) keeps the island below it", () => {
    const taskbarOnTop = { x: 0, y: 48, width: 1280, height: 672 };
    expect(islandBounds(taskbarOnTop, { width: ISLAND_WIDTH, height: 200 }).y).toBe(48 + ISLAND_MARGIN);
  });

  it("a primary display whose origin is not (0, 0) is carried through, negative included", () => {
    const shifted = { x: -1920, y: -200, width: 1920, height: 1040 };
    const bounds = islandBounds(shifted, { width: ISLAND_WIDTH, height: 300 });
    expect(bounds).toEqual({
      x: -1920 + (1920 - ISLAND_WIDTH) / 2,
      y: -200 + ISLAND_MARGIN,
      width: ISLAND_WIDTH,
      height: 300,
    });
  });

  it("a work area narrower or shorter than the island shrinks it to fit and keeps it on that display", () => {
    const tiny = { x: 100, y: 50, width: 500, height: 300 };
    const bounds = islandBounds(tiny, { width: ISLAND_WIDTH, height: 600 });
    expect(bounds.width).toBe(500);
    expect(bounds.x).toBe(100);
    expect(bounds.y).toBe(50 + ISLAND_MARGIN);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(50 + 300);
  });

  it("answers whole DIP", () => {
    const odd = { x: 0, y: 0, width: 1281, height: 671 };
    const bounds = islandBounds(odd, { width: ISLAND_WIDTH, height: 199.6 });
    for (const value of Object.values(bounds)) expect(Number.isInteger(value)).toBe(true);
  });
});

describe("islandSize — as tall as the page's content, within limits", () => {
  it("is the width it always was, and the height the page measured", () => {
    expect(islandSize(236, HERS)).toEqual({ width: ISLAND_WIDTH, height: 236 });
  });

  it("before the page has measured, starts at a fixed height", () => {
    expect(islandSize(null, HERS).height).toBe(ISLAND_START_HEIGHT);
    expect(islandSize(undefined, HERS).height).toBe(ISLAND_START_HEIGHT);
  });

  it("never taller than its share of the work area — a long answer scrolls inside", () => {
    expect(islandSize(5000, HERS).height).toBe(Math.floor(672 * ISLAND_MAX_FRACTION));
    // ...and never near the display's size, which turns on Do Not Disturb (taskbar finding R.1).
    expect(islandSize(5000, HERS).height).toBeLessThan(672);
  });

  it("never shorter than its minimum", () => {
    expect(islandSize(3, HERS).height).toBe(ISLAND_MIN_HEIGHT);
  });

  it("rounds a fractional measurement UP, so the last pixel row is not cut", () => {
    expect(islandSize(200.2, HERS).height).toBe(201);
  });
});

describe("cardMaxHeight — the card scrolls before the island would pass its ceiling", () => {
  it("is the island's ceiling less the room around the card", () => {
    expect(cardMaxHeight(672)).toBe(Math.floor(672 * ISLAND_MAX_FRACTION) - ISLAND_PAD_TOP - ISLAND_PAD_BOTTOM);
    // So a card at its tallest, plus its room, is exactly what islandSize allows.
    expect(cardMaxHeight(672) + ISLAND_PAD_TOP + ISLAND_PAD_BOTTOM).toBe(islandSize(5000, HERS).height);
  });

  it("never below the island's minimum on a tiny screen", () => {
    expect(cardMaxHeight(50)).toBe(ISLAND_MIN_HEIGHT);
  });
});

describe("readIslandHeight — what the page reports, checked before main uses it", () => {
  it("takes a finite positive number", () => {
    expect(readIslandHeight(236)).toBe(236);
    expect(readIslandHeight(200.5)).toBe(200.5);
  });

  it("refuses anything else: NaN, infinity, zero, negatives, strings, objects", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5, "300", null, undefined, { height: 300 }, [300]]) {
      expect(readIslandHeight(bad), String(bad)).toBeNull();
    }
  });
});
