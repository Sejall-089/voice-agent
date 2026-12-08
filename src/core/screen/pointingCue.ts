// When the pointer flies (M39f). Pure, so every branch is tested under node
// (tests/pointingCue.test.ts); main's marker lifecycle only performs what this decides.
//
// The design (docs/M39-plan.md Part A, "Pointer"): it flies and draws as the voice starts the
// sentence that names the target; with the voice off, it goes when the answer shows. The marker's
// window is opened and shown EMPTY when pointAt points (a new window per marker, taskbar finding
// 1.1), and waits here to be released.
//
// THE FALLBACK. A marker is never lost to a wait: the voice can fail, be cut off, hold the rest of
// a long answer back (M14), or never say the name at all (a chain whose last answer is another
// step's). So every wait has a bound:
//   - from the point, RELEASE_FALLBACK_MS for the answer to show;
//   - from the answer showing, RELEASE_FALLBACK_MS for the voice to start;
//   - from each sentence that does not name the target, that sentence's clip plus
//     RELEASE_FALLBACK_MS for the next one to start.
// And the voice ending (or being cut off) before it names the target releases it at once.

export const RELEASE_FALLBACK_MS = 3_000;

// What the marker is waiting on, as main reports it (WindowsShell: showResult, showCaption).
export type CueEvent =
  // The answer was shown. `willSpeak`: the app has a voice to say it with (echo.willSpeak).
  | { kind: "result"; willSpeak: boolean }
  // A sentence started being said (the caption as written, M37 finding 3), or the voice stopped
  // (`text` null: the queue ran dry, or a barge-in).
  | { kind: "caption"; text: string | null; clipMs: number | null };

//   pointed:  the marker is up and empty, and its answer has not been shown yet;
//   answered: the answer is on screen and the voice is expected.
export type CueState = "pointed" | "answered";

export type CueStep =
  | { release: true }
  // `fallbackMs` restarts the fallback from now; null leaves the one running alone.
  | { release: false; state: CueState; fallbackMs: number | null };

export function onCue(state: CueState, label: string, event: CueEvent): CueStep {
  if (event.kind === "result") {
    if (!event.willSpeak) return { release: true };
    return { release: false, state: "answered", fallbackMs: RELEASE_FALLBACK_MS };
  }
  // A caption before this answer was shown is not about it: whatever the voice is finishing
  // belongs to something said earlier.
  if (state === "pointed") return { release: false, state, fallbackMs: null };
  if (event.text === null) return { release: true };
  if (namesTarget(event.text, label)) return { release: true };
  return { release: false, state, fallbackMs: (event.clipMs ?? 0) + RELEASE_FALLBACK_MS };
}

// Which of these sentences is the one that names the target: the first that does, or null.
export function pointingCue(captions: readonly string[], label: string): number | null {
  const index = captions.findIndex((sentence) => namesTarget(sentence, label));
  return index < 0 ? null : index;
}

// Does this sentence name the target? Case, spacing and curly quotes do not matter; the label must
// appear whole, as words: "View" is not named by "Preview" or "overview". An empty label names
// nothing (its marker is released by the fallback or the voice ending).
export function namesTarget(sentence: string, label: string): boolean {
  const wanted = normalise(label);
  if (wanted.length === 0) return false;
  const text = normalise(sentence);
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
    const before = text.charAt(at - 1);
    const after = text.charAt(at + wanted.length);
    const startsClean = !isWordChar(wanted.charAt(0)) || before === "" || !isWordChar(before);
    const endsClean = !isWordChar(wanted.charAt(wanted.length - 1)) || after === "" || !isWordChar(after);
    if (startsClean && endsClean) return true;
  }
  return false;
}

function isWordChar(char: string): boolean {
  return /[\p{L}\p{N}_]/u.test(char);
}

function normalise(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
