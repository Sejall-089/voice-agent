import { describe, expect, it, vi } from "vitest";
import type { Rect } from "../src/core/jobs/pill.ts";
import type { PointerTarget, ScreenRect } from "../src/core/types.ts";

// Notepad-font F3. The island keeps clear of everything the pointing marker draws: its framed
// box, its arrow and its label. Live, the island covered Notepad's View menu and the marker was
// drawn on top of the island.

vi.mock("electron", () => ({
  app: { isPackaged: false },
  BrowserWindow: class {},
  screen: {
    getDisplayMatching: () => {
      throw new Error("a test must inject the display lookup");
    },
  },
}));

const { LABEL_MAX_HEIGHT, LABEL_MAX_WIDTH, markerFootprint } = await import(
  "../src/core/screen/markerPlacement.ts"
);
const { WindowsScreen } = await import("../src/main/screen/WindowsScreen.ts");

const target = (x: number, y: number, width: number, height: number, label = "View"): PointerTarget => ({
  rect: { x, y, width, height } as ScreenRect,
  label,
});

// Her display, 1280x720 DIP; the marker's window is that, less its top DIP (overlayPlacement).
const HER_DISPLAY: Rect = { x: 0, y: 0, width: 1280, height: 720 };

describe("markerFootprint", () => {
  it("the View menu: the box, the arrow down and right, and the widest label below its tail", () => {
    // Worked by hand from overlay.html and arrow.ts, not by calling them. In the window (origin
    // y=1) the box is (410,119) 50x32, centre (435,135): left and above the middle, so the arrow
    // comes from below right. Tip: centre + (16 + 10/sqrt2) each way = (458.07,158.07). Tail: tip
    // + 110/sqrt2 each way = (535.85,235.85). The label, 350x48, starts a third of its width left
    // of the tail and 6 below it: (419.18,241.85) to (769.18,289.85). The frame: 5 outside the box.
    const footprint = markerFootprint(target(410, 120, 50, 32), HER_DISPLAY);
    expect(footprint.x).toBeCloseTo(405, 1);
    expect(footprint.y).toBeCloseTo(115, 1);
    expect(footprint.x + footprint.width).toBeCloseTo(769.18, 1);
    expect(footprint.y + footprint.height).toBeCloseTo(290.85, 1);
  });

  it("the label is counted at its largest: wider than the box and the arrow together", () => {
    const footprint = markerFootprint(target(410, 120, 50, 32), HER_DISPLAY);
    expect(LABEL_MAX_WIDTH).toBe(350);
    expect(LABEL_MAX_HEIGHT).toBeGreaterThanOrEqual(13 * 1.4 + 2 * 6 + 2 * 2);
    expect(footprint.width).toBeGreaterThan(50 + 110 / Math.SQRT2);
  });

  // Each quadrant: the arrow comes from the roomier side, so the footprint reaches at least the
  // arrow's length (on the diagonal, 110/sqrt2 each way) past the box towards the middle.
  const reach = 110 / Math.SQRT2;
  const cases: { name: string; rect: [number, number, number, number]; towards: [1 | -1, 1 | -1] }[] = [
    { name: "top left", rect: [40, 60, 40, 24], towards: [1, 1] },
    { name: "top right", rect: [1180, 60, 40, 24], towards: [-1, 1] },
    { name: "bottom left", rect: [40, 620, 40, 24], towards: [1, -1] },
    { name: "bottom right", rect: [1180, 620, 40, 24], towards: [-1, -1] },
  ];
  for (const { name, rect, towards } of cases) {
    it(`${name}: contains the framed box and reaches past it towards the middle`, () => {
      const [x, y, w, h] = rect;
      const f = markerFootprint(target(x, y, w, h), HER_DISPLAY);
      expect(f.x).toBeLessThanOrEqual(x - 3);
      expect(f.y).toBeLessThanOrEqual(y - 3);
      expect(f.x + f.width).toBeGreaterThanOrEqual(x + w + 3);
      expect(f.y + f.height).toBeGreaterThanOrEqual(y + h + 3);
      if (towards[0] > 0) expect(f.x + f.width).toBeGreaterThan(x + w + reach);
      else expect(f.x).toBeLessThan(x - reach);
      if (towards[1] > 0) expect(f.y + f.height).toBeGreaterThan(y + h + reach);
      else expect(f.y).toBeLessThan(y - reach);
    });
  }

  it("on a second display it is in screen DIP, not the display's own frame", () => {
    const second: Rect = { x: 1280, y: -200, width: 1920, height: 1080 };
    const f = markerFootprint(target(1400, -110, 60, 30), second);
    expect(f.x).toBeLessThanOrEqual(1400 - 3);
    expect(f.y).toBeLessThanOrEqual(-110 - 3);
    expect(f.x + f.width).toBeGreaterThanOrEqual(1460 + 3);
    expect(f.x).toBeGreaterThanOrEqual(1280);
  });
});

describe("WindowsScreen.point — the island moves before the marker is drawn", () => {
  it("hands the footprint to beforePoint, then starts the marker, which shows later", async () => {
    const order: string[] = [];
    let handed: Rect | null = null;
    // The real overlay loads a page in a new window before it shows: async, so the fake is too.
    const overlay = {
      point: async () => {
        order.push("marker asked for");
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push("marker shown");
      },
      clear: () => undefined,
      dispose: () => undefined,
    };
    const surface = new WindowsScreen({
      overlay,
      displayMatching: () => HER_DISPLAY,
      beforePoint: (footprint) => {
        handed = footprint;
        order.push("island moved");
      },
    });
    const view = target(410, 120, 50, 32);
    await surface.point(view);
    expect(order).toEqual(["island moved", "marker asked for", "marker shown"]);
    expect(handed).toEqual(markerFootprint(view, HER_DISPLAY));
  });

  it("with no beforePoint (no island), the marker is drawn as before", async () => {
    const point = vi.fn(async () => undefined);
    const surface = new WindowsScreen({
      overlay: { point, clear: () => undefined, dispose: () => undefined },
      displayMatching: () => HER_DISPLAY,
    });
    await surface.point(target(410, 120, 50, 32));
    expect(point).toHaveBeenCalledTimes(1);
  });
});
