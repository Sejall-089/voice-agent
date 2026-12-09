import { describe, expect, it } from "vitest";
import { hugRect } from "../src/core/screen/hug.ts";
import { parseInnerLine } from "../src/main/uia/WindowsElements.ts";

// M39i (live finding F6): the pointer's box hugs the word or the icon, not the control's padding.
//
// The numbers are her Notepad at 150 %, read by scripts/hug-recon.ps1 (read-only), not made up:
//   View      MenuItem 587,166 75x48; inside it a TextBlock "View" at 602,176 45x28
//   Settings  Button 1673,166 45x48, with no children (the glyph is not exposed)
//   File      MenuItem 62x48, text 32x28;  Edit  MenuItem 66x48, text 36x28
const SCALE = 1.5;
const VIEW = { x: 587, y: 166, width: 75, height: 48 };
const VIEW_TEXT = { x: 602, y: 176, width: 45, height: 28 };
const SETTINGS = { x: 1673, y: 166, width: 45, height: 48 };

describe("the box hugs what is inside the control (M39i, F6)", () => {
  it("View: the word's own rectangle, read inside the menu item", () => {
    expect(hugRect(VIEW, VIEW_TEXT, "MenuItem", SCALE)).toEqual({ rect: VIEW_TEXT, way: "inner" });
  });

  it("Settings: nothing inside, so a centred square about the glyph's size (25 px for its 24)", () => {
    // 45 x 0.55 = 24.75 -> 25; 16 DIP at 1.5 = 24; the larger, capped at the side, 45.
    expect(hugRect(SETTINGS, null, "Button", SCALE)).toEqual({
      rect: { x: 1683, y: 178, width: 25, height: 25 },
      way: "icon",
    });
  });

  it("the icon square is never under a 16 DIP glyph: a 30 px button at 1.5 gets 24, not 17", () => {
    const small = { x: 0, y: 0, width: 30, height: 30 };
    expect(hugRect(small, null, "Button", SCALE).rect).toEqual({ x: 3, y: 3, width: 24, height: 24 });
  });

  it("and never bigger than the control itself", () => {
    const tiny = { x: 10, y: 10, width: 20, height: 20 };
    expect(hugRect(tiny, null, "Button", SCALE).rect).toEqual({ x: 10, y: 10, width: 20, height: 20 });
  });

  it("a menu WORD with no inner read is not squared: File's 62x48 is too wide to be an icon", () => {
    const file = { x: 4, y: 49, width: 62, height: 48 };
    expect(hugRect(file, null, "MenuItem", SCALE)).toEqual({ rect: file, way: "control" });
  });

  it("a Group or a Pane is never squared, however square: it may be a whole panel", () => {
    const group = { x: 0, y: 0, width: 45, height: 45 };
    expect(hugRect(group, null, "Group", SCALE).way).toBe("control");
    expect(hugRect(group, null, "Pane", SCALE).way).toBe("control");
  });

  it("a large square button (over 48 DIP) is a tile or a picture, not a glyph: its own rect", () => {
    const tile = { x: 0, y: 0, width: 90, height: 90 };
    expect(hugRect(tile, null, "Button", SCALE)).toEqual({ rect: tile, way: "control" });
  });

  it("a control over 64 DIP tall is a region: its own rect, even with text inside", () => {
    const region = { x: 0, y: 0, width: 300, height: 100 };
    expect(hugRect(region, { x: 10, y: 10, width: 50, height: 20 }, "Button", SCALE).way).toBe("control");
    // 96 px at 1.5 is exactly 64 DIP: still hugged.
    const edge = { x: 0, y: 0, width: 300, height: 96 };
    expect(hugRect(edge, { x: 10, y: 10, width: 50, height: 20 }, "Button", SCALE).way).toBe("inner");
  });

  it("an inner part OUTSIDE the control is not its label: its own rect (no icon guess either)", () => {
    const outside = { x: 700, y: 176, width: 45, height: 28 };
    expect(hugRect(VIEW, outside, "MenuItem", SCALE)).toEqual({ rect: VIEW, way: "control" });
  });

  // Clipping alone would keep the overlap (587-620, 33x28) and call it the label: the part is
  // something else spilling in (mutation pass, M39i: the containment check survived without this).
  it("an inner part sticking OUT of the control by more than a pixel is not its label, even where it overlaps", () => {
    const spilling = { x: 560, y: 176, width: 60, height: 28 };
    expect(hugRect(VIEW, spilling, "MenuItem", SCALE)).toEqual({ rect: VIEW, way: "control" });
  });

  it("an inner part one pixel over the edge is taken, clipped to the control", () => {
    const over = { x: 586, y: 176, width: 45, height: 28 };
    expect(hugRect(VIEW, over, "MenuItem", SCALE)).toEqual({ rect: { x: 587, y: 176, width: 44, height: 28 }, way: "inner" });
  });

  it("an inner part as big as the control has no padding to remove: its own rect", () => {
    expect(hugRect(VIEW, { ...VIEW }, "MenuItem", SCALE).way).toBe("control");
  });

  it("a sliver (under 4 px) is a stray, not the label", () => {
    expect(hugRect(VIEW, { x: 600, y: 180, width: 3, height: 20 }, "MenuItem", SCALE).way).toBe("control");
  });

  it("an unusable scale is taken as 1, never NaN in the rect", () => {
    const hugged = hugRect(SETTINGS, null, "Button", Number.NaN);
    expect(Object.values(hugged.rect).every(Number.isFinite)).toBe(true);
  });
});

// The host's INNER reply (WindowsElements.ts).
describe("the reader's INNER reply", () => {
  it("a rectangle, nothing inside, and anything else is not an INNER reply", () => {
    expect(parseInnerLine("INNER 602 176 45 28")).toEqual(VIEW_TEXT);
    expect(parseInnerLine("INNER none")).toBeNull();
    expect(parseInnerLine("INNER 602 176 0 28")).toBeNull();
    expect(parseInnerLine("INNER 602 176 45")).toBeUndefined();
    expect(parseInnerLine("INNER a b c d")).toBeUndefined();
    expect(parseInnerLine("ERR not found")).toBeUndefined();
  });
});
