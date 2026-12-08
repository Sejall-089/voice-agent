import { useEffect, useRef } from "react";
import { BAR_COUNT, BAR_MIN, TEAL, VIOLET, barTargets } from "../../core/notch/bars.ts";
import type { BarsMode } from "../../core/notch/view.ts";

// M39b. The five bars at the right edge of the notch's row (core/notch/bars.ts for what each mode
// does). Drawn straight to the DOM from one animation loop, not through React state: they change
// every frame, and nothing else on the page needs to know.
//
// They only read the recorder's last level (`read`); they never open the microphone or touch the
// audio graph, as the waveform before them (M35). Under reduced motion they stand still, in the
// mode's colour.

const JITTER_MS = 110;

export function Bars({ mode, read }: { mode: BarsMode; read: () => number }): JSX.Element {
  const boxRef = useRef<HTMLSpanElement>(null);
  const modeRef = useRef(mode);
  const since = useRef(Date.now());
  if (modeRef.current !== mode) {
    modeRef.current = mode;
    since.current = Date.now();
  }

  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return undefined;
    const bars = Array.from(box.children) as HTMLElement[];
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const heights = Array<number>(BAR_COUNT).fill(BAR_MIN);
    let colour: number[] = [...(modeRef.current === "thinking" ? VIOLET : TEAL)];
    let jitter = heights.map(() => Math.random());
    let lastJitter = 0;
    let last = Date.now();
    let frame = 0;

    const paint = (): void => {
      const now = Date.now();
      const dt = Math.min(64, now - last);
      last = now;
      const current = modeRef.current;
      if (now - lastJitter > JITTER_MS) {
        lastJitter = now;
        jitter = jitter.map(() => Math.random());
      }
      const targets = reduced ? heights.map(() => BAR_MIN + 3) : barTargets(current, read(), jitter, now - since.current);
      const ease = current === "thinking" ? 0.12 : 0.3;
      const wanted = current === "listening" ? TEAL : VIOLET;
      colour = colour.map((v, i) => v + ((wanted[i] ?? v) - v) * Math.min(1, (0.08 * dt) / 16));
      const fill = `rgb(${colour.map(Math.round).join(",")})`;
      bars.forEach((bar, i) => {
        heights[i] = reduced ? (targets[i] ?? BAR_MIN) : heights[i]! + ((targets[i] ?? BAR_MIN) - heights[i]!) * Math.min(1, (ease * dt) / 16);
        bar.style.height = `${heights[i]!.toFixed(1)}px`;
        bar.style.background = fill;
      });
      box.style.opacity = current === "off" ? "0" : "1";
      frame = schedule(paint);
    };
    frame = schedule(paint);
    return () => cancel(frame);
  }, [read]);

  return (
    <span className={`notch-bars bars-${mode}`} ref={boxRef} aria-hidden="true">
      {Array.from({ length: BAR_COUNT }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

// requestAnimationFrame where there is one (the app), a timer where there is not (a test's DOM).
function schedule(callback: () => void): number {
  return typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(callback)
    : (setTimeout(callback, 16) as unknown as number);
}
function cancel(handle: number): void {
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle);
  else clearTimeout(handle);
}
