import { describe, expect, it } from "vitest";
import {
  ANSWER_TEXT_WIDTH,
  NOTCH_ROW,
  NOTCH_WIDTH_RANGE,
  notchPath,
  notchRadius,
  notchSize,
  readSize,
  SHOULDER,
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

// M39i (live finding F1). Re-justified: until M39i the width was one fixed number per state (540
// typing, 520 answer), whatever the content. Each case below names a width the old rule could not
// produce: the content's own, or a floor or ceiling the content was clamped to.
describe("notchSize: the width follows the content (M39i)", () => {
  it("takes the content's own width between the state's floor and ceiling", () => {
    // Listening: mic, "Listening…", the bars, measured about 196 wide.
    expect(notchSize("listening", { width: 196, height: 44 }, 672)).toEqual({ width: 196, height: 44 });
    // "It's 10:50 PM." under its question, 231.4 wide: rounded up.
    expect(notchSize("answer", { width: 231.4, height: 97.4 }, 672)).toEqual({ width: 232, height: 98 });
  });
  it("is never narrower than the state's floor: a typing notch leaves room to type", () => {
    expect(notchSize("typing", { width: 120, height: 44 }, 672).width).toBe(360);
    expect(notchSize("listening", { width: 90, height: 44 }, 672).width).toBe(160);
  });
  it("is never wider than the state's ceiling: past it the text wraps (F9)", () => {
    expect(notchSize("thinking", { width: 900, height: 66 }, 672).width).toBe(560);
    expect(notchSize("error", { width: 900, height: 66 }, 672).width).toBe(520);
  });
  it("with nothing measured (a test's DOM, a first frame), is the floor", () => {
    expect(notchSize("answer", { width: 0, height: 0 }, 672)).toEqual({ width: 200, height: NOTCH_ROW });
    expect(notchSize("answer", { width: Number.NaN, height: Number.NaN }, 672)).toEqual({ width: 200, height: NOTCH_ROW });
  });
  it("is never shorter than one row", () => {
    expect(notchSize("thinking", { width: 200, height: 10 }, 672).height).toBe(NOTCH_ROW);
  });
  it("is never taller than 70 % of the work area (672 -> 470)", () => {
    expect(notchSize("answer", { width: 560, height: 5000 }, 672).height).toBe(470);
  });
  it("every state's floor is below its ceiling, and the answer's widest text is its ceiling less 18 each side", () => {
    for (const range of Object.values(NOTCH_WIDTH_RANGE)) expect(range.min).toBeLessThan(range.max);
    expect(ANSWER_TEXT_WIDTH).toBe(524);
  });
});

describe("windowSizeFor: the window is exactly what is drawn", () => {
  it("is the body plus its two shoulders, nothing else", () => {
    expect(windowSizeFor({ width: 380, height: 38 })).toEqual({ width: 408, height: 38 });
  });
  it("rounds up, so nothing drawn is clipped", () => {
    expect(windowSizeFor({ width: 380.2, height: 38.1 })).toEqual({ width: 409, height: 39 });
  });
});

describe("unionSize: the window during a change holds both shapes", () => {
  it("takes the larger of each side", () => {
    expect(unionSize({ width: 408, height: 120 }, { width: 548, height: 44 })).toEqual({ width: 548, height: 120 });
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
