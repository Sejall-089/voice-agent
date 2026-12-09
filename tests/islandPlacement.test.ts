import { describe, expect, it } from "vitest";
import type { Rect } from "../src/core/jobs/pill.ts";
import { IslandPlacement } from "../src/main/islandPlacement.ts";

// M38a. The bar's window as the island: placed at the top centre, sized by its own page's report.
// M39b: the report is the whole size (width and height) of what the page draws, and the top place
// has no margin (the notch joins the screen's edge). Re-justified: each case uses a width other
// than the old fixed 640, and y 0, so the old rule would fail it.

// The typing notch's window.
const W = 568;
const size = (height: number, width = W) => ({ width, height });

const HERS: Rect = { x: 0, y: 0, width: 1280, height: 672 };

function fakeWindow(visible = true) {
  const calls: Rect[] = [];
  let destroyed = false;
  let shown = visible;
  return {
    calls,
    destroy: () => (destroyed = true),
    hide: () => (shown = false),
    window: {
      setBounds: (bounds: Rect) => calls.push(bounds),
      isDestroyed: () => destroyed,
      isVisible: () => shown,
    },
  };
}

describe("IslandPlacement", () => {
  it("is created at the top centre at its starting height", () => {
    const { window } = fakeWindow();
    const placement = new IslandPlacement(window, () => HERS);
    // M39i: the typing notch at its floor, 360 + two 14 shoulders.
    expect(placement.initialBounds()).toEqual({ x: 446, y: 0, width: 388, height: 44 });
  });

  it("the bar's own page sizes it: width and height follow the report, centred, top edge fixed", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    expect(placement.onSize(true, size(236))).toBe(true);
    expect(placement.onSize(true, size(44, 408))).toBe(true);
    expect(fake.calls).toEqual([
      { x: 356, y: 0, width: 568, height: 236 },
      { x: 436, y: 0, width: 408, height: 44 },
    ]);
  });

  it("a height from ANY OTHER page is ignored, however valid it looks", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    expect(placement.onSize(false, size(236))).toBe(false);
    expect(fake.calls).toEqual([]);
  });

  it("a size that is not two finite positive numbers is ignored, and the window keeps its size", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    placement.onSize(true, size(236));
    for (const bad of [236, size(Number.NaN), size(Number.POSITIVE_INFINITY), size(-1), size(0), size(44, 0), "400", null, { height: 400 }, { width: "568", height: 44 }]) {
      expect(placement.onSize(true, bad), JSON.stringify(bad)).toBe(false);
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
    placement.onSize(true, size(300));
    area = { x: 0, y: 40, width: 1920, height: 1000 }; // a bigger display, taskbar at the top
    placement.reposition();
    expect(fake.calls[1]).toEqual({ x: (1920 - W) / 2, y: 40, width: W, height: 300 });
  });

  it("does nothing to a destroyed window (the app is quitting)", () => {
    const fake = fakeWindow();
    const placement = new IslandPlacement(fake.window, () => HERS);
    fake.destroy();
    expect(placement.onSize(true, size(236))).toBe(false);
    expect(placement.reposition()).toBe(false);
    expect(fake.calls).toEqual([]);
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
  const X = (1280 - W) / 2;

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
    expect(fake.calls.at(-1)).toEqual({ x: X, y: 0, width: W, height: 300 });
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
    expect(fake.calls).toEqual([]);
  });

  it("the page's folded report is logged once, with whether one row still covers it; the window stays at the top", () => {
    const { fake, folds, placement } = placed();
    placement.onSize(true, size(100));
    placement.avoid(VIEW);
    placement.onSize(true, { ...size(44), folded: true });
    placement.onSize(true, { ...size(44), folded: true });
    expect(folds).toEqual([[true, false]]);
    expect(placement.isFolded()).toBe(true);
    expect(fake.calls.at(-1)).toEqual({ x: X, y: 0, width: W, height: 44 });
  });

  it("an answer that grows into the marker AFTER it was placed is a fold the log sees (F5's silent move)", () => {
    const { fake, folds, placement } = placed();
    placement.onSize(true, size(100));
    // y 150-250: clear of a 100-tall island, so not covered...
    expect(placement.avoid({ x: 400, y: 150, width: 100, height: 100 }).covers).toBe(false);
    // ...then the page, about to grow to 300, folds instead, and says so.
    placement.onSize(true, { ...size(44), folded: true });
    expect(folds).toEqual([[true, false]]);
    expect(fake.calls.every((bounds) => bounds.y === 0)).toBe(true);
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
    expect(fake.calls.at(-1)?.y).toBe(0);
    // Forgotten: nothing left to take away.
    placement.markerGone();
    expect(markers).toHaveLength(1);
  });

  it("a display change keeps it at the top while a marker is held", () => {
    const { fake, placement } = placed();
    placement.onSize(true, size(300));
    placement.avoid(VIEW);
    placement.reposition();
    expect(fake.calls.at(-1)?.y).toBe(0);
  });
});
