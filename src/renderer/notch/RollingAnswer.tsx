import { useLayoutEffect, useRef, useState } from "react";
import { ResultText } from "../ResultText.tsx";
import type { ResultSource } from "../../core/resultLinks.ts";
import { ANSWER_LINE_HEIGHT, ANSWER_MAX_LINES } from "../../core/notch/view.ts";
import { rollAnswer } from "../../core/notch/roll.ts";

// M39i (live finding F7). A long answer inside the notch: at most `lines` lines, rolling up as the
// voice reads them (core/notch/roll.ts decides how far), the last line fading while there is more.
// A click opens the whole answer in place (`onExpand`): the notch grows down, to its ceiling, and
// scrolls past it. The light sheet this replaces is gone.
//
// The click never takes the keyboard from the box (mousedown is not let through), so typing the
// next instruction still works after opening it. Keyed by the answer where it is used, so a new
// answer starts at its top.
export function RollingAnswer(props: {
  text: string;
  lit: number | undefined;
  lines?: number;
  // The page's own judgement that it is longer than the window (answerIsLong): what stands in for
  // the measurement where nothing is laid out (a test's DOM).
  long?: boolean;
  expanded?: boolean;
  onExpand?: () => void;
  // M43a. The pages a search answer cited (ResultText).
  sources?: readonly ResultSource[];
}): JSX.Element {
  const lines = props.lines ?? ANSWER_MAX_LINES;
  const viewHeight = lines * ANSWER_LINE_HEIGHT;
  const innerRef = useRef<HTMLDivElement>(null);
  const [roll, setRoll] = useState({ offset: 0, more: false });
  const offsetRef = useRef(0);

  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (inner === null || props.expanded === true) return;
    const box = inner.getBoundingClientRect();
    let spokenBottom: number | null = null;
    if (props.lit !== undefined) {
      const words = inner.querySelectorAll<HTMLElement>(".w");
      const last = words[Math.max(0, props.lit - 1)];
      if (last !== undefined) spokenBottom = last.getBoundingClientRect().bottom - box.top;
    }
    // jsdom does no layout: every height is 0. Then nothing rolls, and whether there is more is the
    // page's estimate from the text.
    const next =
      box.height > 0
        ? rollAnswer({ fullHeight: box.height, viewHeight, lineHeight: ANSWER_LINE_HEIGHT, spokenBottom, previous: offsetRef.current })
        : { offset: 0, more: props.long === true };
    offsetRef.current = next.offset;
    if (next.offset !== roll.offset || next.more !== roll.more) setRoll(next);
  });

  const expanded = props.expanded === true;
  const opener = !expanded && roll.more && props.onExpand !== undefined;
  return (
    <div
      className={["rolling", expanded ? "open" : "", roll.more && !expanded ? "more" : "", opener ? "opener" : ""].filter(Boolean).join(" ")}
      style={expanded ? undefined : { maxHeight: viewHeight }}
      data-lines={lines}
      aria-expanded={props.onExpand !== undefined ? expanded : undefined}
      onMouseDown={(e) => {
        if (opener) e.preventDefault();
      }}
      onClick={opener ? () => props.onExpand?.() : undefined}
    >
      <div
        className="rolling-inner"
        ref={innerRef}
        style={expanded ? undefined : { transform: `translateY(${-roll.offset}px)` }}
      >
        <ResultText text={props.text} lit={props.lit} {...(props.sources === undefined ? {} : { sources: props.sources })} />
      </div>
    </div>
  );
}
