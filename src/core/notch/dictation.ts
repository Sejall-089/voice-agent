// M39c. Dictation (Ctrl+M) in the notch: what it is doing, as states, not as sentences.
//
// Until M39c, dictation spoke through the bar's status line and result text ("Dictating into —
// Untitled - Notepad — press Enter when done, Esc to cancel.", 'Typed: "…"'), and the bar drew
// whatever it was given. The notch draws each state its own way (docs/M39-plan.md, Part A,
// "Dictation"), so DictationSession now says WHICH state it is in, and the words are chosen here.
//
// Two rules a test can hold this file to:
//   - the dictated text never leaves main in a view. "Typed 12 words into Notepad" does not repeat
//     it, and a refusal keeps it in main, where only a click on "Copy what you said" uses it;
//   - a refusal never claims "nothing was typed" unless that is known. Focus moving is checked
//     BEFORE any key is sent, so then it is known. A typing failure is not: the input host types a
//     character at a time, and its own message says how much went through, so that message is
//     shown as it is, and nothing is added to it.
//
// Pure: no DOM, no electron.

export type DictationView =
  // Recording, Enter to finish. `app` is null when the window could not be named.
  | { kind: "dictating"; app: string | null }
  // Ten seconds before the cap (amber).
  | { kind: "warning"; app: string | null }
  // The cap: the microphone is off, the audio is held until Enter (type it) or Esc (discard).
  | { kind: "paused"; seconds: number }
  | { kind: "transcribing" }
  | { kind: "inserting"; app: string | null }
  | { kind: "typed"; words: number; app: string | null }
  // Nothing was heard (grey): nothing broke, and nothing was typed.
  | { kind: "nothing" }
  // It heard you and did not type it (red), with "Copy what you said". `detail` is the input
  // host's own sentence when typing itself failed; null when focus moved first.
  | { kind: "refused"; reason: "focusMoved" | "typingFailed"; detail: string | null }
  // It broke before there was anything to type (red): the microphone, or the transcription.
  | { kind: "failed"; sentence: string }
  // M39 live 3.6 (P9). The window runs as administrator, so nothing was recorded (grey: can't do).
  // Windows gives this app no keys while it is in front, so Enter could not have finished it.
  | { kind: "elevated"; app: string | null };

// How long a FINISHED dictation stays on screen before the notch folds away. A typed one or an
// empty one says all it has to at a glance; a refusal waits longer, for "Copy what you said".
export const DICTATION_DONE_MS = 4_000;
export const DICTATION_REFUSED_MS = 12_000;

export function foldAfterMs(view: DictationView): number | null {
  if (view.kind === "typed" || view.kind === "nothing") return DICTATION_DONE_MS;
  if (view.kind === "refused" || view.kind === "failed" || view.kind === "elevated") return DICTATION_REFUSED_MS;
  return null;
}

// THE APP'S NAME, from the window's title. Windows titles put the app last ("Untitled - Notepad",
// "Inbox - Gmail - Google Chrome", "notes.md - voice-agent - Visual Studio Code"), after a hyphen,
// an en dash or an em dash with spaces round it. A title with no such separator is taken whole
// ("Slack", "WhatsApp"). Long names are cut, so the line still fits the notch.
export const APP_NAME_MAX = 32;
const SEPARATOR = /\s[-–—]\s/;

export function appNameFromTitle(title: string | null): string | null {
  if (title === null) return null;
  const parts = title.split(SEPARATOR).map((part) => part.trim()).filter((part) => part.length > 0);
  const name = parts.at(-1) ?? "";
  if (name.length === 0) return null;
  return name.length > APP_NAME_MAX ? `${name.slice(0, APP_NAME_MAX - 1).trimEnd()}…` : name;
}

// THE WORDS TYPED, for "Typed 12 words into Notepad". A word is a run of characters between
// spaces that holds at least one letter or digit, so a dash or a lone comma is not counted. A
// language written without spaces counts each run as one word; the number is a summary, never a
// promise.
export function countWords(text: string): number {
  return text.split(/\s+/u).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

// The line the notch shows for each state, and the hint at its right edge. `app` falls back to
// "the focused window", as the old narration did.
export interface DictationLine {
  text: string;
  hint: string | null;
  // Which colour family the line takes (Part A's colour rule): green dictation, amber needs you,
  // grey can't do, red broke.
  tone: "green" | "amber" | "grey" | "red";
  // The five bars: following the microphone, rippling while it writes and types, or gone.
  bars: "listening" | "thinking" | "off";
  // "Copy what you said": only after a refusal, when main still holds the text.
  copy: boolean;
}

const where = (app: string | null): string => app ?? "the focused window";

export function dictationLine(view: DictationView): DictationLine {
  switch (view.kind) {
    case "dictating":
      return { text: `Dictating into ${where(view.app)}`, hint: "enter", tone: "green", bars: "listening", copy: false };
    case "warning":
      return { text: "10 seconds left", hint: "enter", tone: "amber", bars: "listening", copy: false };
    case "paused":
      return {
        text: `Stopped at ${view.seconds} seconds`,
        hint: "enter to type it · esc to discard",
        tone: "amber",
        bars: "off",
        copy: false,
      };
    case "transcribing":
      return { text: "Writing down what you said…", hint: null, tone: "green", bars: "thinking", copy: false };
    case "inserting":
      return { text: `Typing into ${where(view.app)}…`, hint: null, tone: "green", bars: "thinking", copy: false };
    case "typed":
      return {
        text: `Typed ${view.words} ${view.words === 1 ? "word" : "words"} into ${where(view.app)}`,
        hint: null,
        tone: "green",
        bars: "off",
        copy: false,
      };
    case "nothing":
      return { text: "Didn't catch that. Nothing was typed.", hint: null, tone: "grey", bars: "off", copy: false };
    case "refused":
      return {
        text:
          view.reason === "focusMoved"
            ? "Focus moved to another window, so nothing was typed."
            : "Couldn't type into that window.",
        hint: null,
        tone: "red",
        bars: "off",
        copy: true,
      };
    case "failed":
      return { text: view.sentence, hint: null, tone: "red", bars: "off", copy: false };
    case "elevated":
      return {
        text: `${view.app ?? "That window"} runs as administrator, so I can't type into it. Nothing was recorded.`,
        hint: null,
        tone: "grey",
        bars: "off",
        copy: false,
      };
  }
}

// The second, smaller line under a refusal: the input host's own sentence about how far typing
// got. Null when there is none.
export function dictationDetail(view: DictationView): string | null {
  return view.kind === "refused" ? view.detail : null;
}
