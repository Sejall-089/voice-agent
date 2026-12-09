// M39i (live finding F7). How far a long answer has rolled up.
//
// The light sheet under a slim notch is gone (Sejal: "for long ans the light sheet doesn't look
// good"). A long answer shows at most three lines inside the notch; as the voice reads it, the
// line being spoken stays the LAST of the three, so the text rolls up a line at a time; while
// there is more below, that last line fades out (`more`); a click opens it in place. With no
// voice nothing rolls: the first three lines show, the last faded, until it is opened.
//
// Pure: the page measures and calls this. Whole lines only, so a line is never cut in half at
// the top, and never back up: a word lit late (a sentence the voice skipped back over) does not
// pull the text down again.

export interface RollInputs {
  // The answer's whole height, and the window onto it (three lines, or one when folded).
  fullHeight: number;
  viewHeight: number;
  lineHeight: number;
  // Where the last word spoken ends, from the answer's top; null while nothing is being read
  // (no voice, or it has finished): the text stays where it is.
  spokenBottom: number | null;
  // Where it had rolled to before.
  previous: number;
}

export interface Roll {
  offset: number;
  // There is more below the window: its last line fades, and a click opens it.
  more: boolean;
}

export function rollAnswer(inputs: RollInputs): Roll {
  const { fullHeight, viewHeight, lineHeight } = inputs;
  if (!(fullHeight > viewHeight + 1) || !(viewHeight > 0)) return { offset: 0, more: false };
  const last = Math.max(0, fullHeight - viewHeight);
  let offset = Math.max(0, Math.min(last, inputs.previous));
  if (inputs.spokenBottom !== null && Number.isFinite(inputs.spokenBottom)) {
    const wanted = Math.max(0, inputs.spokenBottom - viewHeight);
    const line = lineHeight > 0 ? lineHeight : 1;
    const snapped = Math.min(last, Math.ceil(wanted / line - 0.01) * line);
    offset = Math.max(offset, snapped);
  }
  return { offset, more: offset + viewHeight < fullHeight - 1 };
}
