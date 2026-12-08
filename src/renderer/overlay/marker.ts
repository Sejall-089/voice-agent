// The pointing marker's script (M15; redrawn in M39f). Moved out of overlay.html in M35 so the page
// runs under `script-src 'self'` with no inline script (src/main/csp.ts). It runs ONCE per document
// load and reads everything from the query string.
//
// THE POSITION ARRIVES IN THE QUERY STRING, NOT THE HASH (M16.11): a hash-only change is a
// same-document navigation, Chromium never reloads, and this would never re-run. See
// overlay.html and tests/overlayParams.test.ts.
//
// M39f. The page draws NOTHING until main calls `window.release()` (PointerOverlay, when the voice
// starts the sentence naming the target, or the answer shows with no voice, or the fallback). Then
// a cursor flies from the notch (`sx`, `sy`) on a curve, a ripple shows where it lands, it traces a
// snug box around the control, and rests with the name tag. Every position comes from
// core/screen/flight.ts, the same functions the island's keep-clear footprint is computed with.

import "../theme.css";
import {
  FLIGHT_MS,
  TRACE_MS,
  cursorAt,
  easeOut,
  flightPath,
  pointOnFlight,
  restPoint,
  tagPlacement,
  tracePath,
  tracedBox,
  type Box,
  type Point,
  type PointMode,
} from "../../core/screen/flight.ts";

declare global {
  interface Window {
    // Called by main, once. Defined only when the page has something to draw.
    release?: () => void;
  }
}

const params = new URLSearchParams(location.search);
const num = (key: string): number => Number(params.get(key));
const target: Box = { x: num("x"), y: num("y"), w: num("w"), h: num("h") };
const from: Point = { x: num("sx"), y: num("sy") };
const label = params.get("label") ?? "";
const mode: PointMode = params.get("mode") === "taskbar" ? "taskbar" : "window";

const view = (): { width: number; height: number } => ({ width: window.innerWidth, height: window.innerHeight });

const line = document.getElementById("box-line") as SVGPathElement | null;
const fill = document.getElementById("box-fill") as SVGPathElement | null;
const cursor = document.getElementById("cursor");
const ripple = document.getElementById("ripple");
const chip = document.getElementById("label");

const valid = [target.x, target.y, target.w, target.h].every(Number.isFinite);

if (valid && line !== null && fill !== null && cursor !== null && ripple !== null && chip !== null) {
  const box = tracedBox(target);
  const rest = restPoint(box, mode);
  const d = tracePath(box, mode);
  line.setAttribute("d", d);
  fill.setAttribute("d", d);
  const length = Math.max(1, line.getTotalLength());
  line.style.strokeDasharray = `${length}`;
  line.style.strokeDashoffset = `${length}`;

  chip.textContent = label;

  const put = (at: Point): void => {
    const corner = cursorAt(at);
    cursor.style.left = `${corner.x}px`;
    cursor.style.top = `${corner.y}px`;
  };

  // The tag goes where flight.ts says, measured at its real size; again once the bundled font has
  // loaded (B7b: it is wider than the fallback, and could otherwise run off the screen's edge).
  const placeTag = (): void => {
    if (label.length === 0) return;
    chip.hidden = false;
    const size = chip.getBoundingClientRect();
    const at = tagPlacement(rest, box, { width: size.width, height: size.height }, view(), mode);
    chip.style.left = `${at.x}px`;
    chip.style.top = `${at.y}px`;
  };

  const finish = (): void => {
    put(rest);
    line.style.strokeDashoffset = "0";
    document.body.classList.add("drawn");
    placeTag();
    void document.fonts.ready.then(placeTag);
  };

  const fly = async (): Promise<void> => {
    // Where the flight starts: the notch. Without one (a bad number) it starts above the target.
    const start = Number.isFinite(from.x) && Number.isFinite(from.y) ? from : { x: rest.x, y: 0 };
    const flight = flightPath(start, rest);
    put(start);
    await tween(FLIGHT_MS, (q) => put(pointOnFlight(flight, easeOut(q))));
    put(rest);
    ripple.style.left = `${rest.x}px`;
    ripple.style.top = `${rest.y}px`;
    ripple.classList.add("go");
    await tween(TRACE_MS, (q) => {
      const at = line.getPointAtLength(length * q);
      put({ x: at.x, y: at.y });
      line.style.strokeDashoffset = `${length * (1 - q)}`;
    });
    finish();
  };

  let released = false;
  window.release = () => {
    if (released) return;
    released = true;
    document.body.classList.add("released");
    // "Quick" when Windows animations are off (Part A, "Motion"): everything at once.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    void fly();
  };
}

// One animation, frame by frame (scripts/flight-recon.cjs measured these frames at 16.7 ms).
function tween(ms: number, step: (q: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now();
    const frame = (now: number): void => {
      const q = Math.min(1, (now - started) / ms);
      step(q);
      if (q < 1) requestAnimationFrame(frame);
      else resolve();
    };
    requestAnimationFrame(frame);
  });
}
