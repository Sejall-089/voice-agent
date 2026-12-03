import { describe, it, expect } from "vitest";
import { BAR_FLOOR, barsFrom, levelOf } from "./level.ts";

// The waveform's numbers (M35, B7b). Literal frames only: nothing here asks a microphone, or the
// code under test, to produce its own input.

describe("levelOf", () => {
  it("is 0 for silence and for an empty frame", () => {
    expect(levelOf(new Float32Array(512))).toBe(0);
    expect(levelOf(new Float32Array(0))).toBe(0);
  });

  it("measures energy, not the average: a wave that swings evenly either side of 0 is loud", () => {
    // Speech is like this. Its plain average is 0, and a waveform built on the average would lie
    // flat while someone talks.
    const square = Float32Array.from({ length: 512 }, (_, i) => (i % 2 === 0 ? 0.25 : -0.25));
    expect(levelOf(square)).toBeGreaterThan(0.9);
  });

  it("rises with loudness and stops at 1 for a clipped signal", () => {
    const quiet = levelOf(new Float32Array(512).fill(0.01));
    const louder = levelOf(new Float32Array(512).fill(0.05));
    expect(quiet).toBeGreaterThan(0);
    expect(louder).toBeGreaterThan(quiet);
    expect(levelOf(new Float32Array(512).fill(1))).toBe(1);
    expect(levelOf(new Float32Array(512).fill(-1))).toBe(1);
  });

  it("treats a frame that is not a number as silence", () => {
    expect(levelOf(Float32Array.from([Number.NaN, 0.5]))).toBe(0);
  });
});

describe("barsFrom", () => {
  it("pads the left with silent stubs, so the wave enters from the right", () => {
    expect(barsFrom([0.5], 4)).toEqual([BAR_FLOOR, BAR_FLOOR, BAR_FLOOR, 0.5]);
  });

  it("keeps only the newest levels, oldest on the left", () => {
    expect(barsFrom([0.2, 0.3, 0.4, 0.5, 0.6], 3)).toEqual([0.4, 0.5, 0.6]);
  });

  it("never draws below the floor or above full height", () => {
    expect(barsFrom([0, -2, 3, Number.NaN], 4)).toEqual([BAR_FLOOR, BAR_FLOOR, 1, BAR_FLOOR]);
  });
});
