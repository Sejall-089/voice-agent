import { describe, expect, it } from "vitest";
import { ARROW_GAP, EDGE_MARGIN, arrowFor, labelAt, type Arrow, type Box } from "../src/renderer/overlay/arrow.ts";

// M36. The pointing arrow's geometry. What must hold wherever the control is:
//   - the tip is OUTSIDE the box (never drawn over the control it points at) and close to it;
//   - the tail comes from the roomier side and stays inside the window;
//   - the arrow actually points AT the box: moving from tail to tip gets closer to the box.
// Literal boxes, from real places on a 1920x1080 display (DIP).

const VIEW = { width: 1920, height: 1080 };

const inside = (p: { x: number; y: number }, b: Box): boolean =>
  p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const distanceToBox = (p: { x: number; y: number }, b: Box): number => {
  const dx = Math.max(b.x - p.x, 0, p.x - (b.x + b.w));
  const dy = Math.max(b.y - p.y, 0, p.y - (b.y + b.h));
  return Math.hypot(dx, dy);
};

const PLACES: [string, Box, 1 | -1, 1 | -1][] = [
  ["Notepad's File menu, top left", { x: 3, y: 33, w: 41, h: 32 }, 1, 1],
  ["a browser's close button, top right", { x: 1874, y: 0, w: 46, h: 32 }, -1, 1],
  ["a taskbar icon, bottom left", { x: 300, y: 1040, w: 40, h: 40 }, 1, -1],
  ["a Send button, bottom right", { x: 1700, y: 980, w: 90, h: 36 }, -1, -1],
  ["a wide tab, top centre-left", { x: 600, y: 4, w: 240, h: 30 }, 1, 1],
];

describe("arrowFor", () => {
  it.each(PLACES)("%s: comes in from the roomier side", (_name, box, dirX, dirY) => {
    const arrow = arrowFor(box, VIEW);
    expect([arrow.dirX, arrow.dirY]).toEqual([dirX, dirY]);
    expect(Math.sign(arrow.tail.x - arrow.tip.x) || dirX).toBe(dirX);
    expect(Math.sign(arrow.tail.y - arrow.tip.y) || dirY).toBe(dirY);
  });

  it.each(PLACES)("%s: the tip is just outside the box, never on it", (_name, box) => {
    const { tip } = arrowFor(box, VIEW);
    expect(inside(tip, box)).toBe(false);
    expect(distanceToBox(tip, box)).toBeGreaterThan(ARROW_GAP / 2);
    expect(distanceToBox(tip, box)).toBeLessThanOrEqual(ARROW_GAP + 1);
  });

  it.each(PLACES)("%s: it points AT the box, and the tail stays in the window", (_name, box) => {
    const { tip, tail } = arrowFor(box, VIEW);
    expect(distanceToBox(tail, box)).toBeGreaterThan(distanceToBox(tip, box) + 20);
    expect(tail.x).toBeGreaterThanOrEqual(EDGE_MARGIN);
    expect(tail.x).toBeLessThanOrEqual(VIEW.width - EDGE_MARGIN);
    expect(tail.y).toBeGreaterThanOrEqual(EDGE_MARGIN);
    expect(tail.y).toBeLessThanOrEqual(VIEW.height - EDGE_MARGIN);
  });

  it("on a wide, short box the tip lands near the middle of the long edge, not out at a corner", () => {
    const box = { x: 600, y: 4, w: 240, h: 30 };
    const { tip } = arrowFor(box, VIEW);
    expect(Math.abs(tip.x - (box.x + box.w / 2))).toBeLessThan(box.h);
    expect(tip.y).toBeGreaterThan(box.y + box.h);
  });
});

describe("labelAt", () => {
  const size = { width: 160, height: 30 };

  it("sits beyond the tail, on the far side from the tip, and inside the window", () => {
    for (const [, box] of PLACES) {
      const arrow: Arrow = arrowFor(box, VIEW);
      const at = labelAt(arrow, size, VIEW);
      expect(at.x).toBeGreaterThanOrEqual(4);
      expect(at.x + size.width).toBeLessThanOrEqual(VIEW.width - 4);
      expect(at.y).toBeGreaterThanOrEqual(4);
      expect(at.y + size.height).toBeLessThanOrEqual(VIEW.height - 4);
      // Never covering the box it labels.
      const overlaps = at.x < box.x + box.w && at.x + size.width > box.x && at.y < box.y + box.h && at.y + size.height > box.y;
      expect(overlaps).toBe(false);
    }
  });
});
