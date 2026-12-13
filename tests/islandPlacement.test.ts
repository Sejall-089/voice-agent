import { describe, expect, it } from "vitest";
import type { Rect } from "../src/core/jobs/pill.ts";
import { IslandPlacement } from "../src/main/islandPlacement.ts";

// M38a. The bar's window as the island: placed at the top centre, its own page saying what it draws.
//
// M41 F1 re-justified every case here. Until then the WINDOW took each reported size (and so moved
// sideways); now its left edge and width are fixed by the display alone, its height is the drawn one
// and its OUTLINE takes the whole size. Each case asserts both.

const W = 568;
const size = (height: number, width = W) => ({ width, height });

const HERS: Rect = { x: 0, y: 0, width: 1280, height: 672 };
// On her display, always x 346 and 588 wide (the widest notch and its shoulders).
const windowAt = (height: number): Rect => ({ x: 346, y: 0, width: 588, height });

function fakeWindow(visible = true) {
  const bounds: Rect[] = [];
  const shapes: Rect[][] = [];
  let destroyed = false;
  let shown = visible;
  return {
    bounds,
    shapes,
    destroy: () => (destroyed = true),
    hide: () => (shown = false),
    show: () => (shown = true),
    window: {
      setBounds: (next: Rect) => void bounds.push(next),
      setShape: (rects: Rect[]) => void shapes.push(rects),
      isDestroyed: () => destroyed,
      isVisible: () => shown,
    },
  };
}

describe("IslandPlacement", () => {
  it("a report sets the OUTLINE, centred in the window against the top; the window takes the height and NEVER MOVES SIDEWAYS", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    expect(placement.onSize(true, size(236))).toBe(true);
    expect(placement.onSize(true, size(44, 208))).toBe(true);
    expect(fake.shapes).toEqual([
      [{ x: 10, y: 0, width: 568, height: 236 }],
      [{ x: 190, y: 0, width: 208, height: 44 }],
    ]);
    expect(fake.bounds).toEqual([windowAt(236), windowAt(44)]);
  });

  it("a size from ANY OTHER page is ignored, however valid it looks", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    expect(placement.onSize(false, size(236))).toBe(false);
    expect(fake.shapes).toEqual([]);
    expect(fake.bounds).toEqual([]);
  });

  it("a size that is not two finite positive numbers is ignored, and the outline stays", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    placement.onSize(true, size(236));
    for (const bad of [236, size(Number.NaN), size(Number.POSITIVE_INFINITY), size(-1), size(0), size(44, 0), "400", null, { height: 400 }, { width: "568", height: 44 }]) {
      expect(placement.onSize(true, bad), JSON.stringify(bad)).toBe(false);
    }
    expect(fake.shapes).toHaveLength(1);
    // ...and the last good size is still the one a display change uses.
    placement.reposition();
    expect(fake.shapes[1]?.[0]?.height).toBe(236);
  });

  it("a display change moves the window to the work area as it is NOW, and sets the outline again at the size it had", () => {
    const fake = fakeWindow();
    let area: Rect = HERS;
    const placement = new IslandPlacement(fake.window, () => area);
    placement.onSize(true, size(300));
    area = { x: 0, y: 40, width: 1920, height: 1000 }; // a bigger display, taskbar at the top
    expect(placement.reposition()).toBe(true);
    expect(fake.bounds).toEqual([windowAt(300), { x: 666, y: 40, width: 588, height: 300 }]);
    expect(fake.shapes[1]).toEqual([{ x: 10, y: 0, width: W, height: 300 }]);
  });

  it("WHILE HIDDEN nothing is touched: a report is remembered, and the next show uses it", () => {
    const fake = fakeWindow(false);
    const placement = new IslandPlacement(fake.window, () => HERS);
    expect(placement.onSize(true, size(44, 208))).toBe(false);
    expect(placement.reposition()).toBe(false);
    expect(fake.bounds).toEqual([]);
    expect(fake.shapes).toEqual([]);
    expect(placement.placeForShow()).toBe(true);
    expect(fake.bounds).toEqual([windowAt(44)]);
    expect(fake.shapes).toEqual([[{ x: 190, y: 0, width: 208, height: 44 }]]);
  });

  it("before the page has reported, a show outlines the typing notch at its floor", () => {
    const fake = fakeWindow(false);
    new IslandPlacement(fake.window, () => HERS).placeForShow();
    expect(fake.shapes).toEqual([[{ x: 100, y: 0, width: 388, height: 44 }]]);
  });

  it("drawnBounds is what is drawn, on the screen, not the larger window", () => {
    const fake = fakeWindow();
    const area: Rect = { x: -1920, y: -200, width: 1920, height: 1040 };
    const placement = new IslandPlacement(fake.window, () => area);
    placement.onSize(true, size(100, 408));
    expect(placement.drawnBounds()).toEqual({ x: -1920 + (1920 - 408) / 2, y: -200, width: 408, height: 100 });
  });

  it("does nothing to a destroyed window (the app is quitting)", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    fake.destroy();
    expect(placement.onSize(true, size(236))).toBe(false);
    expect(placement.reposition()).toBe(false);
    expect(placement.placeForShow()).toBe(false);
    expect(fake.bounds).toEqual([]);
    expect(fake.shapes).toEqual([]);
  });
});

// M39i (live finding F5). The island stays at the top while a marker is up: the page is told where
// the marker is (relative to the island's origin) and folds; main logs each fold from the page's
// own report. Re-justified against the rule it replaces: under notepad-font F3 every case below
// with the View marker would have moved the window to y 364 (672 - 8 - 300); here every placement
// is at y 0, and the page, not the window, changes. The footprint is the View menu's, from F3's
// live log, on her 1280x672 work area.
describe("IslandPlacement — the marker, the fold, and always the top (M39i)", () => {
  const VIEW = { x: 405, y: 115, width: 365, height: 176 };
  // The outline's own x, inside the 588 window.
  const X = 10;

  function placed(visible = true) {
    const fake = fakeWindow(visible);
    const markers: (Rect | null)[] = [];
    const folds: [boolean, boolean][] = [];
    const placement = new IslandPlacement(fake.window, () => HERS, {
      onMarker: (marker) => markers.push(marker),
      onFold: (folded, covers) => folds.push([folded, covers]),
    });
    return { fake, markers, folds, placement };
  }

  it("a marker under the island is passed to the page, relative to the island's origin, and the window does not move", () => {
    const { fake, markers, placement } = placed();
    placement.onSize(true, size(300));
    expect(placement.avoid(VIEW)).toEqual({ told: true, covers: true });
    expect(markers).toEqual([{ x: -235, y: 115, width: 365, height: 176 }]);
    expect(fake.shapes.at(-1)).toEqual([{ x: X, y: 0, width: W, height: 300 }]);
    expect(fake.bounds).toEqual([windowAt(300)]);
  });

  it("a marker clear of it is passed on too, and said not to be covered", () => {
    const { markers, placement } = placed();
    placement.onSize(true, size(300));
    expect(placement.avoid({ x: 300, y: 560, width: 400, height: 100 })).toEqual({ told: true, covers: false });
    expect(markers).toHaveLength(1);
  });

  it("a HIDDEN island is not told: its page is reset at the next show", () => {
    const { fake, markers, placement } = placed(false);
    expect(placement.avoid(VIEW)).toEqual({ told: false, covers: false });
    expect(markers).toEqual([]);
    expect(fake.shapes).toEqual([]);
  });

  it("the page's folded report is logged once, with whether one row still covers it; the window stays at the top", () => {
    const { fake, folds, placement } = placed();
    placement.onSize(true, size(100));
    placement.avoid(VIEW);
    placement.onSize(true, { ...size(44), folded: true });
    placement.onSize(true, { ...size(44), folded: true });
    expect(folds).toEqual([[true, false]]);
    expect(placement.isFolded()).toBe(true);
    expect(fake.shapes.at(-1)).toEqual([{ x: X, y: 0, width: W, height: 44 }]);
    expect(fake.bounds).toEqual([windowAt(100), windowAt(44), windowAt(44)]);
  });

  it("an answer that grows into the marker AFTER it was placed is a fold the log sees (F5's silent move)", () => {
    const { fake, folds, placement } = placed();
    placement.onSize(true, size(100));
    // y 150-250: clear of a 100-tall island, so not covered...
    expect(placement.avoid({ x: 400, y: 150, width: 100, height: 100 }).covers).toBe(false);
    // ...then the page, about to grow to 300, folds instead, and says so.
    placement.onSize(true, { ...size(44), folded: true });
    expect(folds).toEqual([[true, false]]);
    expect(fake.bounds).toEqual([windowAt(100), windowAt(44)]);
  });

  it("a target right under the notch: the fold is logged as still covering it (the known limit)", () => {
    const { folds, placement } = placed();
    placement.onSize(true, size(300));
    placement.avoid({ x: 630, y: 10, width: 20, height: 20 });
    placement.onSize(true, { ...size(44), folded: true });
    expect(folds).toEqual([[true, true]]);
  });

  it("only `folded: true` is a fold: a truthy string or a 1 is not", () => {
    const { folds, placement } = placed();
    placement.onSize(true, { ...size(44), folded: "yes" });
    placement.onSize(true, { ...size(44), folded: 1 });
    expect(folds).toEqual([]);
  });

  it("the marker going tells the page (null), once; the unfold it reports is logged", () => {
    const { markers, folds, placement } = placed();
    placement.onSize(true, size(300));
    placement.avoid(VIEW);
    placement.onSize(true, { ...size(44), folded: true });
    placement.markerGone();
    placement.markerGone();
    expect(markers).toEqual([{ x: -235, y: 115, width: 365, height: 176 }, null]);
    placement.onSize(true, size(300));
    // One row (44) does not reach the marker (from y 115): the fold clears it.
    expect(folds).toEqual([
      [true, false],
      [false, false],
    ]);
  });

  it("no marker held: markerGone tells the page nothing", () => {
    const { markers, placement } = placed();
    placement.markerGone();
    expect(markers).toEqual([]);
  });

  it("the next show from hidden opens it at the top and forgets the marker", () => {
    const { fake, markers, placement } = placed();
    placement.onSize(true, size(300));
    placement.avoid(VIEW);
    fake.hide();
    expect(placement.placeForShow()).toBe(true);
    expect(fake.bounds.at(-1)).toEqual(windowAt(300));
    // Forgotten: nothing left to take away.
    placement.markerGone();
    expect(markers).toHaveLength(1);
  });

  it("a display change keeps it at the top while a marker is held", () => {
    const { fake, placement } = placed();
    placement.onSize(true, size(300));
    placement.avoid(VIEW);
    placement.reposition();
    expect(fake.bounds.at(-1)).toEqual(windowAt(300));
  });
});
