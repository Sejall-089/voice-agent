import { describe, expect, it } from "vitest";
import { ISLAND_MARGIN, ISLAND_START_HEIGHT, ISLAND_WIDTH } from "../src/core/island.ts";
import type { Rect } from "../src/core/jobs/pill.ts";
import { IslandPlacement } from "../src/main/islandPlacement.ts";

// M38a. The bar's window as the island: placed at the top centre, sized by its own page's report.

const HERS: Rect = { x: 0, y: 0, width: 1280, height: 672 };

function fakeWindow() {
  const calls: Rect[] = [];
  let destroyed = false;
  return {
    calls,
    destroy: () => (destroyed = true),
    window: {
      setBounds: (bounds: Rect) => calls.push(bounds),
      isDestroyed: () => destroyed,
    },
  };
}

describe("IslandPlacement", () => {
  it("is created at the top centre at its starting height", () => {
    const { window } = fakeWindow();
    const placement = new IslandPlacement(window, () => HERS);
    expect(placement.initialBounds()).toEqual({
      x: (1280 - ISLAND_WIDTH) / 2,
      y: ISLAND_MARGIN,
      width: ISLAND_WIDTH,
      height: ISLAND_START_HEIGHT,
    });
  });

  it("the bar's own page sizes it: the window follows the reported height, top edge fixed", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    expect(placement.onHeight(true, 236)).toBe(true);
    expect(placement.onHeight(true, 120)).toBe(true);
    expect(fake.calls).toEqual([
      { x: (1280 - ISLAND_WIDTH) / 2, y: ISLAND_MARGIN, width: ISLAND_WIDTH, height: 236 },
      { x: (1280 - ISLAND_WIDTH) / 2, y: ISLAND_MARGIN, width: ISLAND_WIDTH, height: 120 },
    ]);
  });

  it("a height from ANY OTHER page is ignored, however valid it looks", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    expect(placement.onHeight(false, 236)).toBe(false);
    expect(fake.calls).toEqual([]);
  });

  it("a height that is not a finite positive number is ignored, and the window keeps its size", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    placement.onHeight(true, 236);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, "400", null, { height: 400 }]) {
      expect(placement.onHeight(true, bad), String(bad)).toBe(false);
    }
    expect(fake.calls).toHaveLength(1);
    // ...and the last good height is still the one a display change uses.
    placement.reposition();
    expect(fake.calls[1]?.height).toBe(236);
  });

  it("a display change re-places it on the work area as it is NOW, at the height it already had", () => {
    const fake = fakeWindow();
    let area: Rect = HERS;
    const placement = new IslandPlacement(fake.window, () => area);
    placement.onHeight(true, 300);
    area = { x: 0, y: 40, width: 1920, height: 1000 }; // a bigger display, taskbar at the top
    placement.reposition();
    expect(fake.calls[1]).toEqual({ x: (1920 - ISLAND_WIDTH) / 2, y: 40 + ISLAND_MARGIN, width: ISLAND_WIDTH, height: 300 });
  });

  it("does nothing to a destroyed window (the app is quitting)", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    fake.destroy();
    expect(placement.onHeight(true, 236)).toBe(false);
    expect(placement.reposition()).toBe(false);
    expect(fake.calls).toEqual([]);
  });
});
