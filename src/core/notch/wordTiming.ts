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

// A word's runs of letters and digits, lower case: "time—two" is ["time", "two"], "(143" is
// ["143"], "432/434" is ["432", "434"], and punctuation alone is [].
export function wordTokens(word: string): string[] {
  return word
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

// How many of a sentence's tokens may fail to line up before it is not this sentence: two, and one
// more for every eight tokens, because the voice rewrites a long sentence in more places.
export function missAllowance(tokens: number): number {
  return 2 + Math.floor(tokens / 8);
}

// Where in the drawn words this sentence is: [start, end), searching from `from`.
//
// What is compared is each side's runs of letters and digits (wordTokens), not its words: the
// voice says the sentence with its punctuation rewritten (M39i pass 2, finding 1.5: "time—two" is
// drawn as one word and said "time, two"; "(143 skipped)" is said ", 143 skipped"), and comparing
// whole words lost the place at the first such word and lit nothing for the rest of the answer.
// The tokens are matched in order. Where they differ, a drawn token or two the voice does not say
// (a URL's path, said as its host) is passed over, or else the said token is counted missing ("Wed"
// said "Wednesday", a range's "to", a list's "1."). Each costs one miss, within missAllowance. Null
// when none of its first three tokens is found, when too much of it does not line up, or when no
// more than half of its tokens were found.
export function locateSentence(
  displayed: readonly string[],
  sentence: string,
  from: number,
): { start: number; end: number } | null {
  const wanted = wordPieces(sentence)
    .filter((p) => p.kind === "word")
    .flatMap((p) => wordTokens(p.text));
  if (wanted.length === 0) return null;
  const allowance = missAllowance(wanted.length);
  // The drawn tokens, each with the drawn word it belongs to.
  const tokens: string[] = [];
  const owner: number[] = [];
  displayed.forEach((word, index) => {
    if (index < from) return;
    for (const t of wordTokens(word)) {
      tokens.push(t);
      owner.push(index);
    }
  });
  for (let start = 0; start < tokens.length; start += 1) {
    // The drawing may lack the sentence's first token or two (a list number): those count as
    // missed, within the same allowance as any other.
    for (let first = 0; first < Math.min(3, wanted.length); first += 1) {
      if (tokens[start] !== wanted[first]) continue;
      let at = start + 1;
      let last = start;
      let missed = first;
      let matched = 1;
      for (let k = first + 1; k < wanted.length && missed <= allowance; k += 1) {
        // The rest of a drawn word the voice said only part of (a URL said as its host) is passed
        // over free, when the said token comes straight after that word.
        let after = at;
        while (after < tokens.length && owner[after] === owner[last]) after += 1;
        if (tokens[at] === wanted[k]) {
          last = at;
          at += 1;
          matched += 1;
        } else if (after > at && tokens[after] === wanted[k]) {
          last = after;
          at = after + 1;
          matched += 1;
        } else if (tokens[at + 1] === wanted[k]) {
          last = at + 1;
          at += 2;
          missed += 1;
          matched += 1;
        } else if (tokens[at + 2] === wanted[k]) {
          last = at + 2;
          at += 3;
          missed += 2;
          matched += 1;
        } else {
          missed += 1;
        }
      }
      // And most of it must be there: "There's more." is not found at the "s" of a drawn "word's".
      if (missed <= allowance && matched * 2 > wanted.length) {
        let end = owner[last]! + 1;
        // Trailing punctuation-only words belong to the sentence.
        while (end < displayed.length && wordTokens(displayed[end]!).length === 0) end += 1;
        return { start: owner[start]!, end };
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
