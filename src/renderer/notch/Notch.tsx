import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { coversMarker } from "../../core/island.ts";
import type { Rect } from "../../core/jobs/pill.ts";
import {
  NOTCH_ROW,
  NOTCH_WIDTH_RANGE,
  SHOULDER,
  notchPath,
  notchRadius,
  notchSize,
  unionSize,
  windowSizeFor,
  type NotchKind,
  type Size,
} from "../../core/notch/shape.ts";

// M39b. The notch: one black SVG shape against the top edge, and the content inside it
// (core/notch/shape.ts for the shape and the sizes).
//
// M39i (live finding F1): THE WIDTH FOLLOWS THE CONTENT. The content is laid out at its natural
// width (`max-content`), between the state's floor and ceiling (NOTCH_WIDTH_RANGE), and measured;
// the body takes that width. Text wraps at the ceiling. A content box narrower than the body
// would be the wrong way round, so the content is never given the body's width: the body follows
// it, never the reverse, and nothing measured depends on the shape being drawn.
//
// M39i (F5): THE FOLD. While a pointing marker is up, the page knows where it is (`marker`,
// relative to the island's top-centre origin, core/island.ts). If the shape it is about to take
// would cover it, it takes one row instead and shows `foldRow` (the line being spoken), and says
// so with its size report, so main logs every fold. The full content stays laid out underneath,
// hidden, so the decision is made on the same measurement folded or not and cannot flip-flop.
//
// THE MORPH. Each change of state changes the shape's width and height; it eases from the old to
// the new over MORPH_MS on an easeInOutCubic curve, and the content cross-fades. The window's
// OUTLINE is kept exactly as big as what is drawn (M41 F1: the outline, not the window, which never
// moves; core/island.ts), so during a change:
//   1. the page reports the union of the old and new sizes, and waits for main to have applied it
//      (`reportSize` is an invoke, answered after setShape);
//   2. the shape animates inside that outline;
//   3. the page reports the new size, and the outline shrinks to it.
// A change that arrives mid-way starts from wherever the shape has got to; the outline already
// holds that, so the union with the new target holds both.
//
// NO MORPH ON A RESET OR A SHOW. A reset (the bar was hidden) or a show (`instantKey` changes) goes
// straight to the new shape: nothing on screen to ease from. Under reduced motion every change does.
//
// EVERY REPORT IS SENT FROM AN ANIMATION FRAME, once the change is laid out. M39b believed that kept
// a report made while hidden waiting for the next show. It does not: the bar's window is not
// throttled (backgroundThrottling: false), and the page reported while hidden on 18 of 18 hides
// (M41 F1). Main only remembers such a size.
//
// AT REST IT DRAWS NOTHING (M41 F1). A hidden window keeps its last picture and shows it for a frame
// when it is shown again, so from a reset until main says it is on screen (`resting`) the notch is
// fully transparent (not `visibility: hidden`: the box must still take the keyboard). It is laid out
// and measured all the while, and takes each new size at once, so it opens at its right size.
export const MORPH_MS = 380;

interface Shape {
  w: number;
  h: number;
}

export type NotchReport = Size & { folded: boolean };

export function Notch(props: {
  kind: NotchKind;
  // Changes when the next shape must be taken at once, without a morph (a show or a reset).
  instantKey: number;
  // M41 F1. Hidden, or not yet told it is on screen: draw nothing, and take every size at once.
  resting: boolean;
  availHeight: number;
  report: (size: NotchReport) => Promise<void>;
  // M39i. Where the pointing marker is, relative to the island's origin, or null.
  marker: Rect | null;
  // M39i. What one folded row shows; null where a state has nothing to fold to (it never folds).
  foldRow: ReactNode | null;
  // M39i. Gives the page's hover to the gear (styles.css shows it while the pointer is over).
  className?: string;
  children: ReactNode;
}): JSX.Element {
  const { kind, instantKey, resting, availHeight, report, marker } = props;
  const contentRef = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<Size>({ width: 0, height: 0 });

  // The content's own size, as drawn, whenever it changes.
  useEffect(
    () =>
      observeSize(contentRef.current, (next) =>
        setContent((before) => (before.width === next.width && before.height === next.height ? before : next)),
      ),
    [],
  );
  // And measured again in the same render, before anything is painted or reported: a new state's
  // content is a new size, and waiting for the observer (a frame later) made the window grow in
  // two steps, the first to the OLD state's size (notch-page-recon, GROW). The observer stays for
  // changes no render causes (the font loading, a word lighting up).
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (element === null) return;
    const box = element.getBoundingClientRect();
    const width = Math.ceil(box.width);
    const height = Math.ceil(box.height);
    if ((width > 0 || height > 0) && (width !== content.width || height !== content.height)) setContent({ width, height });
  });

  const full = notchSize(kind, content, availHeight);
  const folded = marker !== null && props.foldRow !== null && coversMarker(marker, windowSizeFor(full));
  const target: Shape = { w: full.width, h: folded ? NOTCH_ROW : full.height };

  const [shape, setShape] = useState<Shape>(target);
  const shapeRef = useRef<Shape>(target);
  const reported = useRef<NotchReport | null>(null);
  const generation = useRef(0);
  const lastInstant = useRef(instantKey);
  const [settled, setSettled] = useState(true);
  // Unmounted: whatever is in flight stops (every step checks the generation).
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  useLayoutEffect(() => {
    const gen = ++generation.current;
    const goal: NotchReport = { ...windowOf(target), folded };
    const from = shapeRef.current;
    const instant =
      lastInstant.current !== instantKey ||
      // The content is measured after the first render of a new state, so the size changes once more
      // after `instantKey` did (M41 F1: that second change animated, and the notch opened too wide).
      resting ||
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    lastInstant.current = instantKey;

    // A report from a change that has been overtaken, or from a notch no longer on the page, is
    // dropped: only the latest change sizes the window.
    const send = (size: NotchReport): Promise<void> =>
      new Promise((resolve) =>
        frame(() => {
          if (gen !== generation.current) return resolve();
          void report(size).then(resolve, resolve);
        }),
      );
    const apply = (next: Shape): void => {
      shapeRef.current = next;
      setShape(next);
    };
    if (sameShape(from, target)) {
      if (reported.current === null || !sameReport(reported.current, goal)) {
        reported.current = goal;
        void send(goal);
      }
      return;
    }
    if (instant) {
      apply(target);
      reported.current = goal;
      void send(goal);
      setSettled(true);
      return;
    }

    const union: NotchReport = { ...unionSize(reported.current ?? windowOf(from), goal), folded };
    const grow = reported.current === null || !sameReport(union, reported.current);
    if (grow) reported.current = union;
    setSettled(false);
    void (grow ? send(union) : Promise.resolve()).then(() => {
      if (gen !== generation.current) return;
      const start = Date.now();
      const step = (): void => {
        if (gen !== generation.current) return;
        const t = Math.min(1, (Date.now() - start) / MORPH_MS);
        const p = easeInOutCubic(t);
        apply({ w: from.w + (target.w - from.w) * p, h: from.h + (target.h - from.h) * p });
        if (t < 1) {
          frame(step);
          return;
        }
        apply(target);
        setSettled(true);
        if (reported.current === null || !sameReport(reported.current, goal)) {
          reported.current = goal;
          void send(goal);
        }
      };
      frame(step);
    });
    // The target's numbers are what change; the object is new every render.
  }, [target.w, target.h, folded, instantKey]);

  const box = { width: shape.w + 2 * SHOULDER, height: shape.h };
  const radius = notchRadius(shape.h);
  const drawn = windowOf(shape);
  const range = NOTCH_WIDTH_RANGE[kind];

  return (
    <div className={["notch-stage", props.className ?? "", folded ? "folded" : ""].filter(Boolean).join(" ")} style={resting ? { opacity: 0 } : undefined}>
      <div className="notch-drawing" style={{ width: drawn.width, height: drawn.height }}>
        <svg className="notch-shape" width={box.width} height={box.height} viewBox={`0 0 ${box.width} ${box.height}`} aria-hidden="true">
          <path d={notchPath(shape.w, shape.h, radius)} />
        </svg>
        <div
          className={settled ? "notch-body" : "notch-body morphing"}
          style={{ width: shape.w, height: shape.h, maxHeight: shape.h, borderRadius: `0 0 ${radius}px ${radius}px` }}
        >
          <div
            className="notch-content"
            ref={contentRef}
            style={{ minWidth: range.min, maxWidth: range.max } as CSSProperties}
            data-kind={kind}
            aria-hidden={folded ? "true" : undefined}
          >
            {props.children}
          </div>
          {/* M39i. One row, clear of the marker, until it goes. */}
          {folded && (
            <div className="notch-fold" style={{ width: shape.w }}>
              {props.foldRow}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function windowOf(shape: Shape): Size {
  return windowSizeFor({ width: shape.w, height: shape.h });
}

function sameShape(a: Shape, b: Shape): boolean {
  return a.w === b.w && a.h === b.h;
}
function sameReport(a: NotchReport, b: NotchReport): boolean {
  return a.width === b.width && a.height === b.height && a.folded === b.folded;
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

function frame(callback: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(callback);
  else setTimeout(callback, 16);
}

type Observer = new (callback: () => void) => { observe(target: Element): void; disconnect(): void };

// Whole pixels, rounded up, on every change of size. jsdom has no ResizeObserver: nothing is
// measured there, and the notch keeps its floor: the state's narrowest width, one row.
function observeSize(element: HTMLElement | null, report: (size: Size) => void): (() => void) | undefined {
  const ResizeObserverClass = (globalThis as { ResizeObserver?: Observer }).ResizeObserver;
  if (element === null || ResizeObserverClass === undefined) return undefined;
  const measure = (): void => {
    const box = element.getBoundingClientRect();
    report({ width: Math.ceil(box.width), height: Math.ceil(box.height) });
  };
  const observer = new ResizeObserverClass(measure);
  observer.observe(element);
  measure();
  return () => observer.disconnect();
}
