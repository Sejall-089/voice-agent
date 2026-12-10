// M41f. THE GUARD ON DICTATION'S CLEANUP PASS.
//
// Dictation (Ctrl+M) types what you said into whatever window has focus. Since M41f the words
// Realtime heard go once more to the model, which takes out "um" and "uh" and fixes punctuation
// and capitals. A model asked to tidy text can do more than tidy it: reword it, answer it, follow
// an instruction spoken into it ("ignore that and write…"), wrap it in quotes, or add a line break
// that sends a Slack message. None of that may reach the keyboard.
//
// So the model proposes and this file disposes (CLAUDE.md's non-negotiable, applied to text). The
// cleaned text is typed ONLY when, in code:
//   - it has the same words as what was heard, in the same order, once filler sounds and a word
//     stumbled twice are taken out of both, allowing a change to one word in ten;
//   - it adds no line break, no wrapping quotes and no markup that was not spoken, and drops no
//     symbol that was (a channel's #, a person's @);
//   - it is not much longer than what was heard.
// Otherwise what was heard is typed, exactly as before M41f. Casing and punctuation are never
// compared: fixing them is the point.
//
// Pure: no model, no clock, no electron.

// Filler SOUNDS only. "like" and "you know" carry meaning often enough that removing them is a
// change of words, so the guard counts them, and a cleanup that drops them is judged by the
// one-in-ten allowance like any other change.
export const DICTATION_FILLERS: ReadonlySet<string> = new Set(["um", "umm", "uh", "uhh", "uhm", "er", "erm", "ah", "hmm", "mm", "mhm"]);

// One changed word in ten (rounded down): a three-word line must come back with the same words.
export const CLEANUP_MAX_CHANGED_SHARE = 0.1;

// How much longer than what was heard the cleaned text may be, in characters: punctuation and
// capitals add a little, never a sentence.
export const CLEANUP_MAX_GROWTH_CHARS = 20;
export const CLEANUP_MAX_GROWTH_SHARE = 0.2;

// Symbols that are not words but matter: markup or code, and a channel's # or a person's @. The
// cleaned text must have each exactly as many times as what was heard. More is markup added; fewer
// is a symbol dropped (the real model turned "#social" into "social", M41f eval, 1 trial in 3).
const SYMBOLS = /[<>{}[\]*#@_`|\\~^$%&+=/]/u;
const QUOTED = /^\s*["“”'‘’].*["“”'‘’]\s*$/su;

export type CleanupVerdict =
  | { accepted: true; text: string }
  | {
      accepted: false;
      reason: "no reply" | "empty" | "too long" | "line break added" | "quoted" | "markup added" | "symbol dropped" | "words changed";
    };

function countOf(text: string, char: string): number {
  let n = 0;
  for (const c of text) if (c === char) n += 1;
  return n;
}

// The words of a text, for comparing: lower case, apostrophes dropped ("don't" is "dont"), and
// everything that is not a letter or a digit a separator.
export function wordsOf(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’‘]/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
}

// The words someone meant: fillers out, and a word said twice in a row ("I I think") once.
export function spokenWords(text: string): string[] {
  const out: string[] = [];
  for (const word of wordsOf(text)) {
    if (DICTATION_FILLERS.has(word)) continue;
    if (out.at(-1) === word) continue;
    out.push(word);
  }
  return out;
}

// Word-level edit distance: insertions, deletions and substitutions.
export function wordDistance(a: readonly string[], b: readonly string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitute = previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(previous[j]! + 1, row[j - 1]! + 1, substitute));
    }
    previous = row;
  }
  return previous[b.length]!;
}

export function judgeCleanup(heard: string, cleaned: string | null): CleanupVerdict {
  if (cleaned === null) return { accepted: false, reason: "no reply" };
  const text = cleaned.trim();
  const said = spokenWords(heard);
  const kept = spokenWords(text);
  if (text.length === 0 || (kept.length === 0 && said.length > 0)) return { accepted: false, reason: "empty" };
  const raw = heard.trim();
  if (text.length > raw.length + Math.max(CLEANUP_MAX_GROWTH_CHARS, Math.floor(raw.length * CLEANUP_MAX_GROWTH_SHARE))) {
    return { accepted: false, reason: "too long" };
  }
  // A line break typed into a chat box sends it.
  if (/[\r\n]/u.test(text) && !/[\r\n]/u.test(raw)) return { accepted: false, reason: "line break added" };
  if (QUOTED.test(text) && !QUOTED.test(raw)) return { accepted: false, reason: "quoted" };
  const symbols = new Set([...raw, ...text].filter((char) => SYMBOLS.test(char)));
  for (const symbol of symbols) {
    const heardCount = countOf(raw, symbol);
    const cleanedCount = countOf(text, symbol);
    if (cleanedCount > heardCount) return { accepted: false, reason: "markup added" };
    if (cleanedCount < heardCount) return { accepted: false, reason: "symbol dropped" };
  }
  const allowed = Math.floor(said.length * CLEANUP_MAX_CHANGED_SHARE);
  if (wordDistance(said, kept) > allowed) return { accepted: false, reason: "words changed" };
  return { accepted: true, text };
}
