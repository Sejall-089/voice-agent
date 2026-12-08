import { describe, expect, it, vi } from "vitest";
import type { Rect } from "../src/core/jobs/pill.ts";
import type { PointerTarget, ScreenRect } from "../src/core/types.ts";

// Notepad-font F3. The island keeps clear of everything the pointing marker draws (M39f: the traced
// box, the cursor and the tag; it was the framed box, the arrow and the label). Live, the island covered Notepad's View menu and the marker was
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

// RE-JUSTIFIED (M39f): the arrow is gone. What is drawn now is the traced box (3 px out, its 3 px
// line and glow), the ripple and the cursor where it lands and rests, and the name tag on the
// cursor's tail (above a taskbar button). Each case below would fail under the arrow's footprint,
// which reached 110/sqrt2 towards the middle of the screen in every quadrant.
describe("markerFootprint", () => {
  it("the View menu: the box with its glow, the cursor at the bottom-right corner, and the widest tag on its tail", () => {
    // Worked by hand from overlay.html and flight.ts, not by calling them. In the window (origin
    // y=1) the control is (410,119) 50x32; traced 3 px out it is (407,116) 56x38, corners 12. The
    // line and glow reach 1.5 + 8 = 9.5 past it: x 397.5, y 106.5. The cursor rests on the
    // bottom-right curve, 12(1 - 1/sqrt2) = 3.515 in: (459.485,150.485). The tag, 348x48, starts
    // at the cursor's tail less half its width plus 6, 6 up: (474.485,170.485) to (822.485,218.485).
    const footprint = markerFootprint(target(410, 120, 50, 32), HER_DISPLAY);
    expect(footprint.x).toBeCloseTo(397.5, 2);
    expect(footprint.y).toBeCloseTo(107.5, 2);
    expect(footprint.x + footprint.width).toBeCloseTo(822.485, 2);
    expect(footprint.y + footprint.height).toBeCloseTo(219.485, 2);
  });

  it("the tag is counted at its largest: wider than the box and the cursor together", () => {
    const footprint = markerFootprint(target(410, 120, 50, 32), HER_DISPLAY);
    expect(LABEL_MAX_WIDTH).toBe(348);
    expect(LABEL_MAX_HEIGHT).toBeGreaterThanOrEqual(13 * 1.4 + 2 * 5 + 2 * 1.5);
    expect(footprint.width).toBeGreaterThan(LABEL_MAX_WIDTH);
  });

  it("a taskbar button: the tag ABOVE the box, pulled back to stay on the screen", () => {
    // Volume, DIP 1137,672 24x48; in the window (1137,671). Traced: (1134,668) 30x54. The cursor's
    // tip rests on the right edge at (1164,695). The tag, 348x48, centred above would start at
    // 1149 - 174 = 975 and end at 1323, past the window's edge, so it is pulled back to
    // 1280 - 4 - 348 = 928 and ends at 1276; its top is 668 - 6 - 48 = 614 (screen 615). The
    // bottom is the box's line and glow: 722 + 9.5 = 731.5 (screen 732.5).
    const footprint = markerFootprint(
      { rect: { x: 1137, y: 672, width: 24, height: 48 } as ScreenRect, label: "Volume Speakers", surface: "taskbar" },
      HER_DISPLAY,
    );
    expect(footprint.x).toBeCloseTo(928, 2);
    expect(footprint.y).toBeCloseTo(615, 2);
    expect(footprint.x + footprint.width).toBeCloseTo(1276, 2);
    expect(footprint.y + footprint.height).toBeCloseTo(732.5, 2);
  });

  it("the mode is what moves the tag: above the whole box on the taskbar, only above the cursor's tip as a window's control", () => {
    const asWindow = markerFootprint(target(1137, 672, 24, 48, "Volume Speakers"), HER_DISPLAY);
    const asTaskbar = markerFootprint(
      { rect: { x: 1137, y: 672, width: 24, height: 48 } as ScreenRect, label: "Volume Speakers", surface: "taskbar" },
      HER_DISPLAY,
    );
    expect(asTaskbar.y).toBeLessThan(asWindow.y);
  });

  // Each quadrant: it contains the control and its line, whichever side of the screen it is on;
  // the tag goes to whichever side of the cursor keeps it on screen.
  const cases: { name: string; rect: [number, number, number, number] }[] = [
    { name: "top left", rect: [40, 60, 40, 24] },
    { name: "top right", rect: [1180, 60, 40, 24] },
    { name: "bottom left", rect: [40, 620, 40, 24] },
    { name: "bottom right", rect: [1180, 620, 40, 24] },
  ];
  for (const { name, rect } of cases) {
    it(`${name}: contains the traced box and its line, and stays on the display`, () => {
      const [x, y, w, h] = rect;
      const f = markerFootprint(target(x, y, w, h), HER_DISPLAY);
      expect(f.x).toBeLessThanOrEqual(x - 3 - 1.5);
      expect(f.y).toBeLessThanOrEqual(y - 3 - 1.5);
      expect(f.x + f.width).toBeGreaterThanOrEqual(x + w + 3 + 1.5);
      expect(f.y + f.height).toBeGreaterThanOrEqual(y + h + 3 + 1.5);
      expect(f.x).toBeGreaterThanOrEqual(0);
      expect(f.x + f.width).toBeLessThanOrEqual(1280 + 22);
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
      cue: () => undefined,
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
      overlay: { point, clear: () => undefined, dispose: () => undefined, cue: () => undefined },
      displayMatching: () => HER_DISPLAY,
    });
    await surface.point(target(410, 120, 50, 32));
    expect(point).toHaveBeenCalledTimes(1);
  });
});
