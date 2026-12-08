import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { IslandAnchor } from "../../core/island.ts";
import {
  NOTCH_WIDTH,
  SHEET_GAP,
  SHEET_WIDTH,
  SHOULDER,
  floatingPath,
  notchPath,
  notchRadius,
  notchSize,
  sheetMaxHeight,
  unionSize,
  windowSizeFor,
  type NotchKind,
  type Size,
} from "../../core/notch/shape.ts";

// M39b. The notch: one black SVG shape against the top edge, the content inside it, and under a
// slim notch the light sheet for a long answer (core/notch/shape.ts for the shape and the sizes).
//
// THE MORPH. Each change of state changes the shape's width and height; it eases from the old to
// the new over MORPH_MS on an easeInOutCubic curve, and the content cross-fades. The WINDOW is
// kept exactly as big as what is drawn (M39a, notch-width-recon), so during a change:
//   1. the page reports the union of the old and new sizes, and waits for main to have applied it
//      (`reportSize` is an invoke, answered after setBounds);
//   2. the shape animates inside that window;
//   3. the page reports the new size, and the window shrinks to it.
// A change that arrives mid-way starts from wherever the shape has got to; the window already
// holds that, so the union with the new target holds both.
//
// NO MORPH ON A RESET OR A SHOW. A hidden window paints nothing and its animation frames do not
// run, so a shape animated while hidden would play out on the next show, from the old answer's
// size. A reset (the bar was hidden) or a show (`instantKey` changes) goes straight to the new
// shape. Under reduced motion every change does.
//
// EVERY REPORT IS SENT FROM AN ANIMATION FRAME. The island recon (M38, core/island.ts) measured a
// window resized while hidden showing the previous answer after the next show, and M38's page
// never did that because it reported from a ResizeObserver, which runs only when the page renders:
// not while the window is hidden. An animation frame is the same step of rendering, so a report
// made while hidden (the reset on hide) waits for the next show, as M38's did.
export const MORPH_MS = 380;

interface Shape {
  w: number;
  h: number;
  // The sheet's height, or 0 with no sheet; `sheet` says whether one is drawn at all.
  sheetH: number;
  sheet: boolean;
}

export function Notch(props: {
  kind: NotchKind;
  anchor: IslandAnchor;
  // Changes when the next shape must be taken at once, without a morph (a show or a reset).
  instantKey: number;
  availHeight: number;
  report: (size: Size) => Promise<void>;
  sheet: ReactNode | null;
  children: ReactNode;
}): JSX.Element {
  const { kind, anchor, instantKey, availHeight, report } = props;
  const contentRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  // A hidden copy of the sheet's content at the sheet's width, so its height is known before the
  // sheet itself is drawn (the sheet waits for the window to grow: see below).
  const sheetMeasureRef = useRef<HTMLDivElement>(null);
  const [contentH, setContentH] = useState(0);
  const [sheetNatural, setSheetNatural] = useState(0);

  // The content's own height and the sheet's, as drawn: whenever either changes size.
  useEffect(() => observeHeight(contentRef.current, setContentH), []);
  // The sheet is drawn only once the window has grown to hold it (below); its hidden copy is what
  // is measured, from the first render it has content.
  useEffect(() => observeHeight(sheetMeasureRef.current, setSheetNatural), [props.sheet !== null]);
  // And measured again in the same render, before anything is painted or reported: a new state's
  // content is a new height, and waiting for the observer (a frame later) made the window grow in
  // two steps, the first to the OLD state's height (notch-page-recon, GROW). The observer stays
  // for changes no render causes (the font loading, the box growing as it wraps).
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content !== null) {
      const height = Math.ceil(content.getBoundingClientRect().height);
      if (height > 0 && height !== contentH) setContentH(height);
    }
    const sheet = sheetMeasureRef.current;
    if (sheet !== null) {
      const height = Math.ceil(sheet.getBoundingClientRect().height);
      if (height > 0 && height !== sheetNatural) setSheetNatural(height);
    }
  });

  const body = notchSize(kind, contentH, availHeight);
  const sheetMax = sheetMaxHeight(body.height, availHeight);
  const target: Shape = {
    w: NOTCH_WIDTH[kind],
    h: body.height,
    sheet: props.sheet !== null,
    sheetH: props.sheet !== null ? Math.min(sheetMax, Math.max(sheetNatural, 1)) : 0,
  };

  const [shape, setShape] = useState<Shape>(target);
  const shapeRef = useRef<Shape>(target);
  const reported = useRef<Size | null>(null);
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
    const goal = windowOf(target);
    const from = shapeRef.current;
    const instant =
      lastInstant.current !== instantKey ||
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
    lastInstant.current = instantKey;

    // A report from a change that has been overtaken, or from a notch no longer on the page, is
    // dropped: only the latest change sizes the window.
    const send = (size: Size): Promise<void> =>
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
      if (reported.current === null || !sameSize(reported.current, goal)) {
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

    const union = unionSize(reported.current ?? windowOf(from), goal);
    const grow = reported.current === null || !sameSize(union, reported.current);
    if (grow) reported.current = union;
    setSettled(false);
    void (grow ? send(union) : Promise.resolve()).then(() => {
      if (gen !== generation.current) return;
      const start = Date.now();
      const step = (): void => {
        if (gen !== generation.current) return;
        const t = Math.min(1, (Date.now() - start) / MORPH_MS);
        const p = easeInOutCubic(t);
        apply({
          w: from.w + (target.w - from.w) * p,
          h: from.h + (target.h - from.h) * p,
          sheetH: target.sheet ? (from.sheet ? from.sheetH + (target.sheetH - from.sheetH) * p : target.sheetH) : from.sheetH,
          sheet: target.sheet || (from.sheet && t < 1),
        });
        if (t < 1) {
          frame(step);
          return;
        }
        apply(target);
        setSettled(true);
        if (reported.current === null || !sameSize(reported.current, goal)) {
          reported.current = goal;
          void send(goal);
        }
      };
      frame(step);
    });
    // The target's numbers are what change; the object is new every render.
  }, [target.w, target.h, target.sheet, target.sheetH, instantKey]);

  const box = { width: shape.w + 2 * SHOULDER, height: shape.h };
  const radius = notchRadius(shape.h);
  const path = anchor === "top" ? notchPath(shape.w, shape.h, radius) : floatingPath(shape.w, shape.h, radius);
  const drawn = windowOf(shape);

  return (
    <div className={`notch-stage notch-${anchor}`}>
      <div className="notch-drawing" style={{ width: drawn.width, height: drawn.height }}>
        <svg className="notch-shape" width={box.width} height={box.height} viewBox={`0 0 ${box.width} ${box.height}`} aria-hidden="true">
          <path d={path} />
        </svg>
        <div
          className={settled ? "notch-body" : "notch-body morphing"}
          style={{ width: shape.w, height: shape.h, maxHeight: shape.h, borderRadius: `0 0 ${radius}px ${radius}px` }}
        >
          <div className="notch-content" ref={contentRef} style={{ width: target.w } as CSSProperties} data-kind={kind}>
            {props.children}
          </div>
        </div>
        {/* The sheet's content, hidden, at the sheet's width: measured before the sheet is drawn. */}
        {props.sheet !== null && (
          <div className="notch-sheet-measure" ref={sheetMeasureRef} style={{ width: SHEET_WIDTH }} aria-hidden="true">
            {props.sheet}
          </div>
        )}
        {/* Only once the shape has a sheet: by then the window has grown to hold it. */}
        {shape.sheet && (
          <div
            className={props.sheet !== null ? "notch-sheet on" : "notch-sheet"}
            ref={sheetRef}
            style={{ top: shape.h + SHEET_GAP, width: SHEET_WIDTH, maxHeight: sheetMax }}
          >
            {props.sheet}
          </div>
        )}
      </div>
    </div>
  );
}

function windowOf(shape: Shape): Size {
  return windowSizeFor({ width: shape.w, height: shape.h }, shape.sheet ? { width: SHEET_WIDTH, height: shape.sheetH } : null);
}

function sameShape(a: Shape, b: Shape): boolean {
  return a.w === b.w && a.h === b.h && a.sheet === b.sheet && a.sheetH === b.sheetH;
}
function sameSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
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
// measured there, and the notch keeps its one-row floor.
function observeHeight(element: HTMLElement | null, report: (height: number) => void): (() => void) | undefined {
  const ResizeObserverClass = (globalThis as { ResizeObserver?: Observer }).ResizeObserver;
  if (element === null || ResizeObserverClass === undefined) return undefined;
  const measure = (): void => report(Math.ceil(element.getBoundingClientRect().height));
  const observer = new ResizeObserverClass(measure);
  observer.observe(element);
  measure();
  return () => observer.disconnect();
}
