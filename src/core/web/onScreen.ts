// M45d: where a box in a page is on the screen, so a control can be boxed before an act and pointed at.
//
// MEASURED, not worked out (recon W2, her runs): the box in the page's pixels times the page's ratio (zoom times scale),
// from the top left of the page's own rectangle as UI Automation gives it, is within 2 px of the control, zoomed or not.
// The page's rectangle must be the whole view times the same ratio; when it is not, something else was read (another
// tab, a side panel), and NOTHING IS DRAWN rather than a box in the wrong place.
import type { NativeRect } from "../types.ts";
import { list, numeric, record } from "./snapshot.ts";

const PAGE_SLACK = 3;

// All in screen pixels but `box` and `view`, which are the page's. Null: it can't be said, or it is out of view.
export function onScreen(
  box: NativeRect,
  view: { ratio: number; width: number; height: number },
  page: NativeRect,
): NativeRect | null {
  if (Math.abs(page.width - view.width * view.ratio) > PAGE_SLACK || Math.abs(page.height - view.height * view.ratio) > PAGE_SLACK) return null;
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const right = Math.min(view.width, box.x + box.width);
  const bottom = Math.min(view.height, box.y + box.height);
  if (right <= left || bottom <= top) return null;
  return {
    x: Math.round(page.x + left * view.ratio),
    y: Math.round(page.y + top * view.ratio),
    width: Math.round((right - left) * view.ratio),
    height: Math.round((bottom - top) * view.ratio),
  };
}

// The rectangle around everything DOM.getContentQuads answered (a link over several lines has one box for each). Null: it
// has none.
export function around(reply: unknown): NativeRect | null {
  const quads = list(record(reply)["quads"]).map((quad) => list(quad).map(numeric));
  const xs = quads.flatMap((quad) => quad.filter((_, at) => at % 2 === 0));
  const ys = quads.flatMap((quad) => quad.filter((_, at) => at % 2 === 1));
  if (xs.length === 0) return null;
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
