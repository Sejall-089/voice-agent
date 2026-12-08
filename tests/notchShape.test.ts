import { describe, expect, it } from "vitest";
import {
  floatingPath,
  NOTCH_ROW,
  notchPath,
  notchRadius,
  notchSize,
  readSize,
  SHEET_GAP,
  SHEET_SHADOW_BOTTOM,
  SHEET_SHADOW_X,
  SHOULDER,
  sheetMaxHeight,
  unionSize,
  windowSizeFor,
} from "../src/core/notch/shape.ts";

// M39b. The notch's outline and the window around it (core/notch/shape.ts). Expectations are
// literal numbers worked out by hand from the agreed mockup, never produced by the code itself.

describe("notchPath: one outline, body plus two concave shoulders", () => {
  it("is the mockup's path for a 380 x 38 body: shoulders 14, corners 16", () => {
    expect(notchPath(380, 38)).toBe(
      "M0 0 A14 14 0 0 1 14 14 L14 22 A16 16 0 0 0 30 38 L378 38 A16 16 0 0 0 394 22 L394 14 A14 14 0 0 1 408 0 Z",
    );
  });

  it("is a single closed path: one M, one Z", () => {
    const d = notchPath(520, 140);
    expect(d.match(/M/g)).toHaveLength(1);
    expect(d.match(/Z/g)).toHaveLength(1);
    expect(d.startsWith("M0 0")).toBe(true);
    expect(d).toContain(`${520 + 2 * SHOULDER} 0 Z`);
  });

  it("never lets a corner or a shoulder exceed half a short body", () => {
    // 20 tall: corners and shoulders both 10, so nothing crosses the bottom edge.
    expect(notchPath(100, 20)).toBe(
      "M4 0 A10 10 0 0 1 14 10 L14 10 A10 10 0 0 0 24 20 L104 20 A10 10 0 0 0 114 10 L114 10 A10 10 0 0 1 124 0 Z",
    );
  });
});

describe("notchRadius", () => {
  it("is 16 for a row, 18 a little taller, 24 for a tall body", () => {
    expect(notchRadius(38)).toBe(16);
    expect(notchRadius(44)).toBe(18);
    expect(notchRadius(70)).toBe(24);
    expect(notchRadius(200)).toBe(24);
  });
  it("is at most half the height", () => {
    expect(notchRadius(20)).toBe(10);
  });
});

describe("floatingPath: the bottom-anchored island has no shoulders", () => {
  it("is a rounded rectangle in the same box, body from x 14", () => {
    expect(floatingPath(100, 44, 18)).toBe(
      "M32 0 L96 0 A18 18 0 0 1 114 18 L114 26 A18 18 0 0 1 96 44 L32 44 A18 18 0 0 1 14 26 L14 18 A18 18 0 0 1 32 0 Z",
    );
  });
});

describe("notchSize", () => {
  it("takes each state's agreed width, and the content's height", () => {
    expect(notchSize("typing", 44, 672)).toEqual({ width: 540, height: 44 });
    expect(notchSize("answer", 97.4, 672)).toEqual({ width: 520, height: 98 });
    expect(notchSize("slim", 44, 672)).toEqual({ width: 420, height: 44 });
  });
  it("is never shorter than one row", () => {
    expect(notchSize("thinking", 10, 672).height).toBe(NOTCH_ROW);
    expect(notchSize("thinking", Number.NaN, 672).height).toBe(NOTCH_ROW);
  });
  it("is never taller than 70 % of the work area (672 -> 470)", () => {
    expect(notchSize("answer", 5000, 672).height).toBe(470);
  });
});

describe("windowSizeFor: the window is exactly what is drawn", () => {
  it("is the body plus its two shoulders, nothing else", () => {
    expect(windowSizeFor({ width: 380, height: 38 }, null)).toEqual({ width: 408, height: 38 });
  });
  it("under a slim notch, holds the sheet and its shadow", () => {
    expect(windowSizeFor({ width: 420, height: 44 }, { width: 500, height: 200 })).toEqual({
      width: 500 + 2 * SHEET_SHADOW_X,
      height: 44 + SHEET_GAP + 200 + SHEET_SHADOW_BOTTOM,
    });
  });
  it("rounds up, so nothing drawn is clipped", () => {
    expect(windowSizeFor({ width: 380.2, height: 38.1 }, null)).toEqual({ width: 409, height: 39 });
  });
});

describe("unionSize: the window during a change holds both shapes", () => {
  it("takes the larger of each side", () => {
    expect(unionSize({ width: 408, height: 120 }, { width: 548, height: 44 })).toEqual({ width: 548, height: 120 });
  });
});

describe("sheetMaxHeight", () => {
  it("leaves the notch, the gap and the shadow inside the ceiling", () => {
    // 470 - 44 - 8 - 50
    expect(sheetMaxHeight(44, 672)).toBe(368);
  });
});

describe("readSize: main never sizes a window from an unchecked value", () => {
  it("accepts finite positive numbers", () => {
    expect(readSize({ width: 408, height: 44 })).toEqual({ width: 408, height: 44 });
  });
  it("refuses anything else", () => {
    for (const bad of [null, 5, "x", {}, { width: 0, height: 4 }, { width: 4, height: -1 }, { width: Infinity, height: 4 }, { width: "408", height: 44 }]) {
      expect(readSize(bad)).toBeNull();
    }
  });
});
