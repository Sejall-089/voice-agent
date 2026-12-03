// The pointing marker's script (M15). Moved out of overlay.html in M35 so the page can run under
// `script-src 'self'` with no inline script (src/main/csp.ts). Behaviour is unchanged: it runs
// ONCE per document load and reads everything from the query string.
//
// THE POSITION ARRIVES IN THE QUERY STRING, NOT THE HASH (M16.11): a hash-only change is a
// same-document navigation, Chromium never reloads, and this would never re-run. See
// overlay.html and tests/overlayParams.test.ts.

import "../theme.css";

const params = new URLSearchParams(location.search);
const x = Number(params.get("x"));
const y = Number(params.get("y"));
const w = Number(params.get("w"));
const h = Number(params.get("h"));
const label = params.get("label") ?? "";

// Place the caption where it can actually be read: above the marker normally, below it when the
// marker is near the top of the screen, and pulled back inside the viewport when it would
// otherwise run off the right edge. A label that is off-screen is the same as no label, and the
// label is how the user checks the app found the right thing.
function place(node: HTMLElement, gap: number): void {
  const box = node.getBoundingClientRect();
  const above = y - box.height - gap;
  const top = above >= 0 ? above : y + h + gap;
  const left = Math.max(4, Math.min(x, window.innerWidth - box.width - 4));
  node.style.top = `${Math.max(4, Math.min(top, window.innerHeight - box.height - 4))}px`;
  node.style.left = `${left}px`;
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
  place(chip, 8);
  // B7b: placed again once the bundled font (theme.css) has loaded. It is wider than the
  // fallback the first placement measured, and could otherwise run off the screen's edge.
  void document.fonts.ready.then(() => place(chip, 8));
}
