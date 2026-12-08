import { describe, expect, it } from "vitest";
import {
  CORNER_MAX,
  CURSOR_SIZE,
  CURSOR_TIP,
  TRACE_GAP,
  cornerRadius,
  cursorAt,
  easeOut,
  flightPath,
  flightStartFor,
  pointOnFlight,
  restPoint,
  tagPlacement,
  tracePath,
  tracedBox,
} from "../src/core/screen/flight.ts";

// M39f. The pointer's flight, trace and tag. Every expected number below was worked out by hand
// from the design (docs/M39-plan.md Part A, "Pointer"), not by calling the code: 3 px from the
// target, corners about 12 px and capped for small targets, rest at the bottom-right corner; on the
// taskbar the tip on the right edge, the tag above, an equal gap on every side.

// Her display: 1280x720 DIP; the overlay window is one DIP shorter (taskbar finding R.1).
const VIEW = { width: 1280, height: 719 };

describe("the traced box", () => {
  it("is 3 px outside the control on every side", () => {
    expect(TRACE_GAP).toBe(3);
    expect(tracedBox({ x: 410, y: 119, w: 50, h: 32 })).toEqual({ x: 407, y: 116, w: 56, h: 38 });
  });

  it("has 12 px corners, capped at half the shorter side for a small target", () => {
    expect(CORNER_MAX).toBe(12);
    expect(cornerRadius({ x: 0, y: 0, w: 56, h: 38 })).toBe(12);
    // A 10 px icon: its box is 16 px, so 8 px corners, never corners that cross.
    expect(cornerRadius(tracedBox({ x: 0, y: 0, w: 10, h: 10 }))).toBe(8);
    expect(cornerRadius({ x: 0, y: 0, w: 0, h: 0 })).toBe(0);
  });

  it("on the taskbar, is centred on the button with an equal gap on every side", () => {
    // Volume on her taskbar, window-relative: DIP 1137,671 24x48.
    const button = { x: 1137, y: 671, w: 24, h: 48 };
    const box = tracedBox(button);
    expect(box).toEqual({ x: 1134, y: 668, w: 30, h: 54 });
    expect(button.x - box.x).toBe(box.x + box.w - (button.x + button.w));
    expect(button.y - box.y).toBe(box.y + box.h - (button.y + button.h));
  });
});

describe("where the cursor lands and rests", () => {
  it("a window's control: on the bottom-right corner's curve", () => {
    // 12 * (1 - 1/sqrt2) = 3.5147 in from each edge.
    const rest = restPoint({ x: 407, y: 116, w: 56, h: 38 }, "window");
    expect(rest.x).toBeCloseTo(459.485, 2);
    expect(rest.y).toBeCloseTo(150.485, 2);
  });

  it("a taskbar button: the tip on the box's right edge, halfway down", () => {
    expect(restPoint({ x: 1134, y: 668, w: 30, h: 54 }, "taskbar")).toEqual({ x: 1164, y: 695 });
  });

  it("the cursor is placed by its tip", () => {
    expect(CURSOR_TIP).toEqual({ x: 2, y: 2 });
    expect(cursorAt({ x: 100, y: 50 })).toEqual({ x: 98, y: 48 });
  });
});

describe("the trace", () => {
  // Written out by hand: up the right edge, the top-right corner, along the top, down the left,
  // along the bottom, and back to where it started; every corner a quarter circle (sweep 0).
  it("a taskbar button: from the middle of the right edge, all the way round, and back", () => {
    expect(tracePath({ x: 0, y: 0, w: 40, h: 30 }, "taskbar")).toBe(
      "M 40 15 L 40 12 A 12 12 0 0 0 28 0 L 12 0 A 12 12 0 0 0 0 12 L 0 18 " +
        "A 12 12 0 0 0 12 30 L 28 30 A 12 12 0 0 0 40 18 L 40 15",
    );
  });

  it("a window's control: from the bottom-right curve, all the way round, and back", () => {
    expect(tracePath({ x: 0, y: 0, w: 40, h: 30 }, "window")).toBe(
      "M 36.49 26.49 A 12 12 0 0 0 40 18 L 40 12 A 12 12 0 0 0 28 0 L 12 0 A 12 12 0 0 0 0 12 " +
        "L 0 18 A 12 12 0 0 0 12 30 L 28 30 A 12 12 0 0 0 36.49 26.49",
    );
  });

  it("starts and ends where the cursor rests, in both modes", () => {
    for (const mode of ["window", "taskbar"] as const) {
      const box = { x: 407, y: 116, w: 56, h: 38 };
      const rest = restPoint(box, mode);
      const path = tracePath(box, mode);
      const at = `${Math.round(rest.x * 100) / 100} ${Math.round(rest.y * 100) / 100}`;
      expect(path.startsWith(`M ${at} `), mode).toBe(true);
      expect(path.endsWith(` ${at}`), mode).toBe(true);
    }
  });
});

describe("the flight", () => {
  const start = { x: 640, y: 40 };
  const end = { x: 459.485, y: 150.485 };

  it("leaves the notch sideways and drops onto the box", () => {
    const flight = flightPath(start, end);
    expect(flight.control).toEqual({ x: 459.485, y: 40 });
    expect(pointOnFlight(flight, 0)).toEqual(start);
    expect(pointOnFlight(flight, 1)).toEqual(end);
    // Halfway: a quarter of the start, half the control, a quarter of the end.
    const mid = pointOnFlight(flight, 0.5);
    expect(mid.x).toBeCloseTo(160 + 229.7425 + 114.87125, 3);
    expect(mid.y).toBeCloseTo(10 + 20 + 37.62125, 3);
  });

  it("eases out with no bounce: fast away, slow onto the target, never past it", () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(0.5)).toBeCloseTo(0.875, 6);
    let last = 0;
    for (let i = 1; i <= 100; i += 1) {
      const value = easeOut(i / 100);
      expect(value).toBeGreaterThanOrEqual(last);
      expect(value).toBeLessThanOrEqual(1);
      last = value;
    }
    expect(easeOut(1.5)).toBe(1);
    expect(easeOut(-1)).toBe(0);
  });
});

describe("where the flight starts", () => {
  const display = { x: 0, y: 0, width: 1280, height: 720 };

  it("the notch at the top: the middle of its bottom edge, just inside", () => {
    expect(flightStartFor({ x: 450, y: 0, width: 380, height: 60 }, display)).toEqual({ x: 640, y: 52 });
  });

  it("the floating island at the bottom (notepad-font F3): the middle of its top edge", () => {
    expect(flightStartFor({ x: 450, y: 640, width: 380, height: 60 }, display)).toEqual({ x: 640, y: 648 });
  });

  it("no island, or one on another display: the top centre, where the notch lives", () => {
    expect(flightStartFor(null, display)).toEqual({ x: 640, y: 8 });
    expect(flightStartFor({ x: 1500, y: 0, width: 380, height: 60 }, display)).toEqual({ x: 640, y: 8 });
    const second = { x: 1280, y: -200, width: 1920, height: 1080 };
    expect(flightStartFor(null, second)).toEqual({ x: 2240, y: -192 });
  });
});

describe("the name tag", () => {
  const size = { width: 100, height: 24 };

  it("a window's control: on the cursor's tail, below and right of the tip", () => {
    // The cursor's tail is (tip - 2 + 22, tip - 2 + 28); the tag starts half the cursor's width
    // back from that, 6 px on, and 6 px up.
    const rest = { x: 459.485, y: 150.485 };
    const at = tagPlacement(rest, { x: 407, y: 116, w: 56, h: 38 }, size, VIEW, "window");
    expect(CURSOR_SIZE).toEqual({ width: 22, height: 28 });
    expect(at.x).toBeCloseTo(474.485, 3);
    expect(at.y).toBeCloseTo(170.485, 3);
    expect(at.x).toBeGreaterThan(rest.x);
    expect(at.y).toBeGreaterThan(rest.y);
  });

  it("a window's control by the right edge: the tag goes to the cursor's other side, whole", () => {
    const rest = { x: 1270, y: 300 };
    const at = tagPlacement(rest, { x: 1200, y: 260, w: 72, h: 42 }, size, VIEW, "window");
    expect(at.x).toBe(1270 - 6 - 100);
    expect(at.x + size.width).toBeLessThan(rest.x);
  });

  it("a window's control by the bottom edge: the tag goes above the tip, whole", () => {
    const rest = { x: 400, y: 700 };
    const at = tagPlacement(rest, { x: 340, y: 670, w: 62, h: 32 }, size, VIEW, "window");
    expect(at.y).toBe(700 - 6 - 24);
  });

  it("a taskbar button: centred above the box, clear of it", () => {
    const box = { x: 1134, y: 668, w: 30, h: 54 };
    const at = tagPlacement({ x: 1164, y: 695 }, box, size, VIEW, "taskbar");
    expect(at).toEqual({ x: 1149 - 50, y: 668 - 6 - 24 });
    expect(at.y + size.height).toBeLessThanOrEqual(box.y);
  });

  it("a taskbar at the top of the screen: the tag goes below the box", () => {
    const box = { x: 600, y: 0, w: 30, h: 48 };
    const at = tagPlacement({ x: 630, y: 24 }, box, size, VIEW, "taskbar");
    expect(at.y).toBe(48 + 6);
  });

  it("is always kept inside the window", () => {
    const at = tagPlacement({ x: 1278, y: 2 }, { x: 1250, y: 0, w: 30, h: 20 }, { width: 340, height: 48 }, VIEW, "taskbar");
    expect(at.x).toBeGreaterThanOrEqual(4);
    expect(at.x + 340).toBeLessThanOrEqual(1280 - 4);
    expect(at.y).toBeGreaterThanOrEqual(4);
  });
});
