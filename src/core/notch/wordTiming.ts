// M39b. Words lighting up as the voice says them.
//
// The agreed design: an answer is drawn grey while the voice is about to read it, and each word
// turns white as it is spoken, and stays white. There is no sentence highlight and no separate
// caption line (Sejal, 2026-12-08: a whole-sentence highlight "doesn't look good").
//
// The voice is played one sentence at a time (M37b), and main knows each clip's length before it
// plays (playbackLimit.ts wavDurationMs). So each sentence comes with its clip's length, and its
// words are timed by their share of its characters: a long word takes longer to say than a short
// one. That is an estimate, not the engine's own timing, and it is close enough to read along.
//
// Which words a sentence is: the caption is the sentence AS WRITTEN (core/speech.ts captionsFor),
// so it is found in the drawn answer by its words, in order, from where the last one ended.
// Words are compared without case or punctuation, so "**Monday**," in the text and "Monday" in
// the caption match. A sentence that cannot be found lights nothing; when the voice stops,
// everything is lit.
//
// The drawn words are counted here, from the same pieces ResultText draws (formatResult, then
// formatInline, then splitResultLinks, then wordPieces), in the same order, so the n-th word here
// is the n-th word on screen. A link is one word.

import { formatInline, formatResult } from "../resultFormat.ts";
import { splitResultLinks } from "../resultLinks.ts";

export type WordPiece = { kind: "word"; text: string } | { kind: "space"; text: string };

// A run of text as words and the whitespace between them, nothing dropped: joining the pieces
// gives the text back exactly.
export function wordPieces(text: string): WordPiece[] {
  const pieces: WordPiece[] = [];
  for (const match of text.matchAll(/(\s+)|(\S+)/g)) {
    if (match[1] !== undefined) pieces.push({ kind: "space", text: match[1] });
    else if (match[2] !== undefined) pieces.push({ kind: "word", text: match[2] });
  }
  return pieces;
}

// Every word ResultText draws for this text, in order.
export function displayedWords(text: string): string[] {
  const words: string[] = [];
  const leaf = (piece: string): void => {
    for (const part of splitResultLinks(piece)) {
      if (part.kind === "link") words.push(part.url);
      else for (const w of wordPieces(part.text)) if (w.kind === "word") words.push(w.text);
    }
  };
  const inline = (piece: string): void => {
    for (const part of formatInline(piece)) leaf(part.text);
  };
  for (const block of formatResult(text)) {
    if (block.kind === "text") inline(block.text);
    else for (const item of block.items) inline(item.text);
  }
  return words;
}

// A word as compared: lower case, letters and digits only. Punctuation alone compares as "".
export function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

// Where in the drawn words this sentence is: [start, end), searching from `from`. Its words are
// matched in order; drawn words that are only punctuation are passed over, and so are up to two
// of the sentence's words the drawing does not have (a list's "1." is drawn as a number, not a
// word). Null when its first word cannot be found, or too much of it is missing.
export function locateSentence(
  displayed: readonly string[],
  sentence: string,
  from: number,
): { start: number; end: number } | null {
  const wanted = wordPieces(sentence)
    .filter((p) => p.kind === "word")
    .map((p) => normalizeWord(p.text))
    .filter((w) => w.length > 0);
  if (wanted.length === 0) return null;
  const norm = displayed.map(normalizeWord);
  for (let start = Math.max(0, from); start < norm.length; start += 1) {
    // The drawing may lack the sentence's first word or two (a list number): those count as
    // skipped, within the same allowance as any other.
    for (let first = 0; first < Math.min(3, wanted.length); first += 1) {
      if (norm[start] !== wanted[first]) continue;
      let at = start + 1;
      let skipped = first;
      for (let k = first + 1; k < wanted.length && skipped <= 2; k += 1) {
        while (at < norm.length && norm[at] === "") at += 1;
        if (at < norm.length && norm[at] === wanted[k]) at += 1;
        else skipped += 1;
      }
      if (skipped <= 2) {
        // Trailing punctuation-only words belong to the sentence.
        while (at < norm.length && norm[at] === "") at += 1;
        return { start, end: at };
      }
    }
  }
  return null;
}

// When each of these words starts, in ms from the start of the clip, by its share of the
// characters. The first is at 0. A clip of no length lights them all at once.
export function wordSchedule(words: readonly string[], clipMs: number): number[] {
  const weights = words.map((w) => Math.max(1, w.length));
  const total = weights.reduce((sum, w) => sum + w, 0);
  const ms = Number.isFinite(clipMs) && clipMs > 0 ? clipMs : 0;
  let before = 0;
  return weights.map((w) => {
    const at = total === 0 ? 0 : (before / total) * ms;
    before += w;
    return at;
  });
}

// How many drawn words are lit, `elapsed` ms into the clip of the sentence at [start, end):
// every word before the sentence, and each of its words whose time has come.
export function litCount(range: { start: number; end: number }, schedule: readonly number[], elapsed: number): number {
  let lit = range.start;
  for (let k = 0; k < range.end - range.start; k += 1) {
    if ((schedule[k] ?? 0) <= elapsed) lit = range.start + k + 1;
    else break;
  }
  return lit;
}
