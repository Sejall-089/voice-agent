import { describe, expect, it } from "vitest";
import { rollAnswer } from "../src/core/notch/roll.ts";

// M39i (live finding F7): a long answer shows three lines at a time in the notch, the line being
// spoken kept as the last of them; the last line fades while there is more below.
const LINE = 22;
const VIEW = 3 * LINE;
const SIX_LINES = 6 * LINE;

const roll = (spokenBottom: number | null, previous = 0, fullHeight = SIX_LINES) =>
  rollAnswer({ fullHeight, viewHeight: VIEW, lineHeight: LINE, spokenBottom, previous });

describe("rolling a long answer (M39i, F7)", () => {
  it("not read aloud: the first three lines, and more below", () => {
    expect(roll(null)).toEqual({ offset: 0, more: true });
  });

  it("while the first three lines are spoken nothing moves", () => {
    expect(roll(LINE)).toEqual({ offset: 0, more: true });
    expect(roll(3 * LINE)).toEqual({ offset: 0, more: true });
  });

  it("the fourth line spoken rolls it up one line: it is the last of the three", () => {
    expect(roll(4 * LINE)).toEqual({ offset: LINE, more: true });
  });

  it("a word ending part-way down a line rolls by the whole line, never half of one", () => {
    expect(roll(4 * LINE - 5)).toEqual({ offset: LINE, more: true });
    expect(roll(3 * LINE + 1)).toEqual({ offset: LINE, more: true });
  });

  it("the last line spoken: rolled to the end, and nothing more below (no fade)", () => {
    expect(roll(6 * LINE)).toEqual({ offset: 3 * LINE, more: false });
  });

  it("never past the end, whatever is reported", () => {
    expect(roll(60 * LINE)).toEqual({ offset: 3 * LINE, more: false });
  });

  it("never back up: a word lit earlier in the text does not pull it down again", () => {
    expect(roll(2 * LINE, 2 * LINE)).toEqual({ offset: 2 * LINE, more: true });
  });

  it("the voice finished (null): it stays where it rolled to", () => {
    expect(roll(null, 2 * LINE)).toEqual({ offset: 2 * LINE, more: true });
  });

  it("an answer that fits does not roll and does not fade", () => {
    expect(roll(3 * LINE, 0, 3 * LINE)).toEqual({ offset: 0, more: false });
    expect(roll(null, 40, 2 * LINE)).toEqual({ offset: 0, more: false });
  });

  it("folded to one row: the spoken line is the one row", () => {
    const one = rollAnswer({ fullHeight: SIX_LINES, viewHeight: LINE, lineHeight: LINE, spokenBottom: 3 * LINE, previous: 0 });
    expect(one).toEqual({ offset: 2 * LINE, more: true });
  });
});
