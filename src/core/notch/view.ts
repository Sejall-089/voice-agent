// M39b. Which state the notch is in, from what the page has been told.
//
// The bar used to stack every indicator it had (a question, a waveform, "thinking…", the status
// line, the heard line, the caption, the result) one under another, each shown when its own
// condition held. The notch shows ONE state at a time (docs/M39-plan.md, Part A), so the
// conditions have an order, decided here, in one place a test can reach:
//
//   0. dictation (M39c): Ctrl+M types into another app, and the bar is only its indicator. It is
//      never up at the same time as a question, a run or a chain (dictate.ts blocks the hotkey
//      for all of them), so first is simply where it is checked;
//   1. a question the app is waiting on (amber): the user is what it waits for;
//   2. the microphone: listening, or stopped at the 90 s cap;
//   2b. (M39e) the island's own job waiting at the confirm window: "Waiting for your OK" (amber,
//      it needs you). Never at the same time as a question or the microphone (both are refused
//      while a confirm is up); above the steps, because a chain's step is what is waiting;
//   3. a chain's steps, while the chain runs;
//   4. a result, drawn by its look (answer, error, can't do, not set up, first run); a long answer
//      is still an answer, rolling in three lines (M39i);
//   5. the narration of what it is about to do, in words; (M39i) a narration drawn as the pointer
//      icon is not a line of words, so the notch stays as it was, thinking with the icon;
//   6. working: thinking, or writing down what was said (M39i: no words for that, F3);
//   7. otherwise, typing.
//
// Pure: no DOM, no electron.

import type { NotchKind } from "./shape.ts";
import type { NotchEcho } from "./look.ts";
import type { StepsView } from "./steps.ts";
import type { DictationView } from "./dictation.ts";

export type BarVoice = "idle" | "recording" | "stopped" | "transcribing";

export interface NotchInputs {
  voice: BarVoice;
  thinking: boolean;
  question: string | null;
  status: string | null;
  steps: StepsView | null;
  echo: NotchEcho | null;
  // M39i (F4). The window is being read for pointing (`notify` with the pointing icon): thinking,
  // with the pointer icon where the ear was. Optional, as `waiting` is.
  reading?: boolean;
  // M39c. Dictation's state, from its last view until the bar is shown or reset.
  dictation: DictationView | null;
  // M39e. The confirm window is up for this island's own job (`commandbar:confirm-waiting`).
  // Optional so a caller that has no confirm (the history thread's tests) need not say so.
  waiting?: boolean;
}

export function notchKind(inputs: NotchInputs): NotchKind {
  if (inputs.dictation !== null) return "dictation";
  if (inputs.question !== null) return "ask";
  if (inputs.voice === "recording") return "listening";
  if (inputs.voice === "stopped") return "stopped";
  if (inputs.waiting === true) return "waiting";
  if (inputs.steps !== null) return "steps";
  if (inputs.echo !== null) {
    switch (inputs.echo.look.kind) {
      case "answer":
        return "answer";
      case "error":
        return "error";
      case "cantDo":
        return "cantDo";
      case "notSetUp":
      // M42d. The same row: a mark, the sentence and a button.
      case "overLimit":
      // M42f.
      case "update":
      // M43c part 2: the sentence and "Choose a file…".
      case "chooseFile":
        return "notSetUp";
      case "firstRun":
        return "firstRun";
    }
  }
  if (inputs.status !== null) return "status";
  if (inputs.reading === true || inputs.thinking || inputs.voice === "transcribing") return "thinking";
  return "typing";
}

// What the five bars do in a state: follow the microphone (teal), ripple (violet), or fade out.
export type BarsMode = "listening" | "thinking" | "off";
export function barsMode(kind: NotchKind, speaking: boolean): BarsMode {
  if (kind === "listening" || kind === "stopped") return "listening";
  if (speaking) return "off";
  if (kind === "thinking" || kind === "status" || kind === "steps") return "thinking";
  return "off";
}

// AN ANSWER LONGER THAN ABOUT THREE LINES ROLLS (Part A: "Short answers (up to ~3 lines) sit
// inside the black notch"; M39i, F7: a longer one shows three lines at a time, rolling up as they
// are spoken, its last line fading while there is more, and a click opens it in place). The page
// measures the answer as drawn at the notch's text
// width and passes its height; three lines at the notch's line height, with a little slack for a
// list's spacing, is the limit. Where nothing can be measured (a test's DOM does no layout) the
// height is 0, and the answer is estimated from its text instead: every paragraph or list item
// takes at least a line, and a line holds about CHARS_PER_LINE characters.
// M39i: the answer is larger than the question (15 px on a 22 px line), set apart from it.
export const ANSWER_LINE_HEIGHT = 22;
export const ANSWER_MAX_LINES = 3;
export const CHARS_PER_LINE = 60;

export function answerIsLong(text: string, measuredHeight: number): boolean {
  if (Number.isFinite(measuredHeight) && measuredHeight > 0) {
    return measuredHeight > ANSWER_LINE_HEIGHT * ANSWER_MAX_LINES + 6;
  }
  const lines = text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.trim().length / CHARS_PER_LINE)), 0);
  return lines > ANSWER_MAX_LINES;
}
