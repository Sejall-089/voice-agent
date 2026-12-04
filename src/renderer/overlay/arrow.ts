// Where the pointing arrow goes (M36). Pure geometry, no DOM, so the rule that matters is tested
// under node (tests/overlayArrow.test.ts): the arrow comes IN FROM THE ROOMIER SIDE and its tip
// stops just outside the highlighted box — never on top of the control the user is meant to see.
//
// The box is the marker's rectangle, in this window's own coordinates (the overlay covers one
// display). The arrow is drawn on a diagonal: from the side of the screen with more room, so a
// control in the top-left corner gets an arrow from below-right, one near the taskbar on the
// right gets an arrow from above-left. The label bubble sits at the arrow's tail.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Arrow {
  tip: Point;
  tail: Point;
  // Which way the tail lies from the tip: +1 right/down, -1 left/up. The label is placed from it.
  dirX: 1 | -1;
  dirY: 1 | -1;
}

export const ARROW_LENGTH = 110;
// The gap between the tip and the box's frame. The frame is drawn 3 px outside the box
// (overlay.html), so this keeps the arrowhead clear of it.
export const ARROW_GAP = 10;
// How close to the window's edge the tail may come.
export const EDGE_MARGIN = 12;

export function arrowFor(
  box: Box,
  view: { width: number; height: number },
  length: number = ARROW_LENGTH,
  gap: number = ARROW_GAP,
): Arrow {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  // From the roomier side: a target left of centre gets its tail to the right, and so on.
  const dirX: 1 | -1 = cx < view.width / 2 ? 1 : -1;
  const dirY: 1 | -1 = cy < view.height / 2 ? 1 : -1;

  // The tip: where a 45° ray from the box's centre, towards the tail, leaves the box, then `gap`
  // further along it. On a wide, short box (a tab, a menu item) that lands on the long edge near
  // the middle rather than out at a far corner.
  const reach = Math.min(box.w, box.h) / 2;
  const step = gap * Math.SQRT1_2;
  const tip = { x: cx + dirX * (reach + step), y: cy + dirY * (reach + step) };

  const along = length * Math.SQRT1_2;
  const tail = {
    x: clamp(tip.x + dirX * along, EDGE_MARGIN, view.width - EDGE_MARGIN),
    y: clamp(tip.y + dirY * along, EDGE_MARGIN, view.height - EDGE_MARGIN),
  };
  return { tip, tail, dirX, dirY };
}

// The label bubble's top-left corner: just beyond the tail, on the far side from the tip, kept
// inside the window. `size` is the bubble's measured size.
export function labelAt(arrow: Arrow, size: { width: number; height: number }, view: { width: number; height: number }): Point {
  const pad = 6;
  const left = arrow.dirX > 0 ? arrow.tail.x - size.width / 3 : arrow.tail.x - (size.width * 2) / 3;
  const top = arrow.dirY > 0 ? arrow.tail.y + pad : arrow.tail.y - size.height - pad;
  return {
    x: clamp(left, 4, view.width - size.width - 4),
    y: clamp(top, 4, view.height - size.height - 4),
  };
}

function clamp(value: number, low: number, high: number): number {
  if (high < low) return low;
  return Math.min(high, Math.max(low, value));
}
