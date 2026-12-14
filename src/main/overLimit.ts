import type { ResultLook } from "../core/notch/look.ts";
import { limitReachedSentence } from "../core/spend.ts";
import { toSpokenLine } from "../core/speech.ts";

// M42d. The monthly limit, at the press: before the microphone, the screenshot or OpenAI. Both hotkeys,
// a line typed into the open notch and "Ask again" go through it. A job already running is never
// stopped by it, so the month can end a little over.

export interface OverLimitDeps {
  spend: { limit(): number | null; reached(): boolean };
  shell: { showResult(text: string, look?: ResultLook): void };
  speech: { speak(text: string): void } | null;
  now?: () => number;
  log?: (line: string) => void;
}

// A held hotkey repeats: the sentence is shown and said once for one press.
const REPEAT_MS = 2000;

// True when the limit is reached, and then it has said so.
export function createOverLimit(deps: OverLimitDeps): (who: string) => boolean {
  const now = deps.now ?? Date.now;
  let lastAt = Number.NEGATIVE_INFINITY;
  return (who) => {
    const limit = deps.spend.limit();
    if (limit === null || !deps.spend.reached()) return false;
    const at = now();
    const repeat = at - lastAt < REPEAT_MS;
    lastAt = at;
    if (repeat) return true;
    (deps.log ?? console.log)(`[main] ${who} refused - the monthly limit is reached`);
    const sentence = limitReachedSentence(limit);
    deps.shell.showResult(sentence, { kind: "overLimit" });
    deps.speech?.speak(toSpokenLine(sentence));
    return true;
  };
}
