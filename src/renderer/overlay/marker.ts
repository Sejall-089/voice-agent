// The pointing marker's script (M15). Moved out of overlay.html in M35 so the page can run under
// `script-src 'self'` with no inline script (src/main/csp.ts). Behaviour is unchanged: it runs
// ONCE per document load and reads everything from the query string.
//
// THE POSITION ARRIVES IN THE QUERY STRING, NOT THE HASH (M16.11): a hash-only change is a
// same-document navigation, Chromium never reloads, and this would never re-run. See
// overlay.html and tests/overlayParams.test.ts.

import "../theme.css";
import { arrowFor, labelAt, type Arrow } from "../../core/screen/arrow.ts";

const params = new URLSearchParams(location.search);
const x = Number(params.get("x"));
const y = Number(params.get("y"));
const w = Number(params.get("w"));
const h = Number(params.get("h"));
const label = params.get("label") ?? "";

const view = (): { width: number; height: number } => ({ width: window.innerWidth, height: window.innerHeight });

// M36. The caption sits at the arrow's TAIL (core/screen/arrow.ts `labelAt`), kept inside the window.
// A label that is off-screen is the same as no label, and the label is how the user checks the app
// found the right thing.
function place(node: HTMLElement, arrow: Arrow): void {
  const box = node.getBoundingClientRect();
  const at = labelAt(arrow, { width: box.width, height: box.height }, view());
  node.style.left = `${at.x}px`;
  node.style.top = `${at.y}px`;
}

// M36. The arrow, from its tail to just outside the box, with a solid head at the tip.
function drawArrow(arrow: Arrow): void {
  const svg = document.getElementById("arrow");
  const line = document.getElementById("arrow-line");
  const head = document.getElementById("arrow-head");
  if (svg === null || line === null || head === null) return;
  const { tip, tail } = arrow;
  const dx = tip.x - tail.x;
  const dy = tip.y - tail.y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return;
  const ux = dx / length;
  const uy = dy / length;
  // The line stops where the head's base begins, so the round cap never shows past the point.
  const headLength = 18;
  const headHalf = 10;
  const base = { x: tip.x - ux * headLength, y: tip.y - uy * headLength };
  line.setAttribute("d", `M ${tail.x} ${tail.y} L ${base.x} ${base.y}`);
  line.style.setProperty("--arrow-length", `${Math.max(1, length - headLength)}`);
  head.setAttribute(
    "d",
    `M ${tip.x} ${tip.y} L ${base.x - uy * headHalf} ${base.y + ux * headHalf} ` +
      `L ${base.x + uy * headHalf} ${base.y - ux * headHalf} Z`,
  );
  svg.style.display = "block";
}

// Coordinates arrive already relative to this window's own origin — the main process did the
// display-origin subtraction, because it is the only side that knows which display this window
// was placed on.
const marker = document.getElementById("marker");
const chip = document.getElementById("label");
if ([x, y, w, h].every(Number.isFinite) && marker !== null && chip !== null) {
  marker.style.left = `${x}px`;
  marker.style.top = `${y}px`;
  marker.style.width = `${w}px`;
  marker.style.height = `${h}px`;
  marker.hidden = false;

  chip.textContent = label;
  chip.hidden = label.length === 0;

  // No "press Esc to dismiss" hint, deliberately. The command bar owns the global Escape only
  // while it is itself visible, and the expected next move — clicking the thing being pointed at
  // — blurs and hides the bar, releasing the key. A hint that stops working the moment the user
  // does what the marker is for is worse than no hint. The marker dismisses itself instead, and
  // until then it is click-through and harmless.
  const arrow = arrowFor({ x, y, w, h }, view());
  drawArrow(arrow);
  place(chip, arrow);
  // B7b: placed again once the bundled font (theme.css) has loaded. It is wider than the
  // fallback the first placement measured, and could otherwise run off the screen's edge.
  void document.fonts.ready.then(() => place(chip, arrow));
}
