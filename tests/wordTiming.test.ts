import { describe, expect, it } from "vitest";
import {
  displayedWords,
  litCount,
  locateSentence,
  missAllowance,
  normalizeWord,
  wordPieces,
  wordTokens,
  wordSchedule,
} from "../src/core/notch/wordTiming.ts";

// M39b. Words lighting up as they are spoken (core/notch/wordTiming.ts).

describe("wordPieces", () => {
  it("keeps every character: joined, the pieces are the text", () => {
    const text = "  It runs\tfor 45 minutes.\n\nIt starts ";
    expect(wordPieces(text).map((p) => p.text).join("")).toBe(text);
    expect(wordPieces(text).filter((p) => p.kind === "word").map((p) => p.text)).toEqual([
      "It",
      "runs",
      "for",
      "45",
      "minutes.",
      "It",
      "starts",
    ]);
  });
});

describe("displayedWords: the words ResultText draws, in order", () => {
  it("drops list markers and bold markers, as the drawing does", () => {
    expect(displayedWords("Two steps:\n1. Read **the** email\n2. Send it")).toEqual([
      "Two",
      "steps:",
      "Read",
      "the",
      "email",
      "Send",
      "it",
    ]);
  });
  it("counts a link as one word", () => {
    expect(displayedWords("Filed: https://linear.app/team/issue/ABC-1 done")).toEqual([
      "Filed:",
      "https://linear.app/team/issue/ABC-1",
      "done",
    ]);
  });
});

describe("normalizeWord", () => {
  it("ignores case and punctuation", () => {
    expect(normalizeWord("**Monday**,")).toBe("monday");
    expect(normalizeWord("10:30")).toBe("1030");
    expect(normalizeWord("—")).toBe("");
  });
});

describe("locateSentence", () => {
  const shown = displayedWords("It runs for 45 minutes. It starts Monday at 10, in the same room.");

  it("finds the first sentence at the start", () => {
    expect(locateSentence(shown, "It runs for 45 minutes.", 0)).toEqual({ start: 0, end: 5 });
  });
  it("finds the second from where the first ended, not the first 'It'", () => {
    expect(locateSentence(shown, "It starts Monday at 10, in the same room.", 5)).toEqual({ start: 5, end: 14 });
  });
  it("is null for a sentence the answer does not have", () => {
    expect(locateSentence(shown, "Nothing like this at all.", 0)).toBeNull();
  });
  it("is null for a sentence with no words", () => {
    expect(locateSentence(shown, " — ", 0)).toBeNull();
  });
  it("passes over a list number the drawing does not show", () => {
    const list = displayedWords("Steps:\n1. Read the email\n2. Send it");
    // The spoken caption keeps "1."; the drawing shows the number as the list's, not a word.
    expect(locateSentence(list, "1. Read the email", 1)).toEqual({ start: 1, end: 4 });
  });
  it("gives up when more than two words are missing", () => {
    expect(locateSentence(shown, "It runs far far far for 45", 0)).toBeNull();
  });
});

// M39i pass 2, finding 1.5: the answer did not roll as it was read, because not one word lit. The
// voice said the sentence with its punctuation rewritten, and whole-word comparison lost its place
// at the first rewritten word. The text is the live answer as the job store kept it; the caption
// is what captionsFor produced for it (the spoken form: the sentence was cut for speech, so it is
// not the written one).
describe("locateSentence: a sentence the voice said with its punctuation rewritten", () => {
  const LIVE =
    "Tests: 5080 pass (143 skipped) and the typecheck is clean; mutation pass broke 15 new rules one at a time—two " +
    "unnoticed were covered by added tests and one redundant check was removed; Notch page script updated for M39i ran " +
    "on a test build passing 432 of 434 checks and its pictures prompted four fixes (listening first 280 px wide, " +
    "folded row showed a scrollbar) while the two failures stem from how the script sends messages not the app.";
  const CAPTION =
    "Tests: 5080 pass, 143 skipped and the typecheck is clean; mutation pass broke 15 new rules one at a time, two " +
    "unnoticed were covered by added tests and one redundant check was removed; Notch page script updated for M39i ran " +
    "on a test build.";
  const words = displayedWords(LIVE);

  it("finds it, to the word the voice stopped on", () => {
    const found = locateSentence(words, CAPTION, 0);
    expect(found).not.toBeNull();
    expect(found!.start).toBe(0);
    expect(words[found!.end - 1]).toBe("build");
  });
  it("counts a drawn word holding two said words ('time—two') as one word", () => {
    // The precondition the old rule failed on: the drawing has it as ONE word.
    expect(words).toContain("time—two");
    expect(locateSentence(words, "one at a time, two unnoticed were covered", 0)).toEqual({
      start: words.indexOf("one"),
      end: words.indexOf("covered") + 1,
    });
  });
  it("finds a short sentence whose drawn words are joined by dashes, which only splitting can", () => {
    // Five said tokens, two misses allowed: as whole words the drawing has "fastcheapgood", and
    // none of the sentence's first three words is there to start from.
    const drawn = displayedWords("Fast—cheap—good, pick two.");
    expect(drawn).toHaveLength(3);
    expect(locateSentence(drawn, "Fast, cheap, good, pick two.", 0)).toEqual({ start: 0, end: 3 });
  });
  it("matches '(143 skipped)' said as ', 143 skipped'", () => {
    expect(locateSentence(words, "5080 pass, 143 skipped and the typecheck", 0)).toEqual({ start: 1, end: 8 });
  });
  it("passes over a URL's path when the voice says only its host", () => {
    const drawn = displayedWords("Opened https://github.com/sejal/voice-agent/pulls in your browser just now.");
    expect(locateSentence(drawn, "Opened github.com in your browser just now.", 0)).toEqual({ start: 0, end: drawn.length });
  });
  it("does not pass over a drawn word's rest when the said word is not right after it", () => {
    // "432/434" said "432 of 434": "of" is a missing said word, and 434 still lines up.
    const drawn = displayedWords("It passed 432/434 checks on a test build today.");
    expect(locateSentence(drawn, "It passed 432 of 434 checks on a test build today.", 0)).toEqual({ start: 0, end: drawn.length });
  });
  it("does not find the app's own 'There's more.' at the 's' of a drawn word's", () => {
    // Live probe, same answer: "There's more." lit the answer to its end and rolled it there.
    const drawn = displayedWords("It returned the word’s rectangle but couldn’t be tried in Notepad.");
    expect(drawn).toContain("word’s");
    expect(locateSentence(drawn, "There's more.", 0)).toBeNull();
    expect(locateSentence(drawn, "Want me to read the rest?", 0)).toBeNull();
  });
  it("allows more misses in a longer sentence, never unlimited", () => {
    expect(missAllowance(7)).toBe(2);
    expect(missAllowance(40)).toBe(7);
    const long = displayedWords("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen");
    // Sixteen tokens: four may miss. Five said words the drawing lacks is not this sentence.
    expect(
      locateSentence(long, "one two three four x five six seven y eight nine z ten eleven w twelve thirteen", 0),
    ).not.toBeNull();
    expect(
      locateSentence(long, "one two three four x five six seven y eight nine z ten eleven w twelve v thirteen", 0),
    ).toBeNull();
  });
  it("splits a word into its letter and digit runs", () => {
    expect(wordTokens("time—two")).toEqual(["time", "two"]);
    expect(wordTokens("(143")).toEqual(["143"]);
    expect(wordTokens("432/434")).toEqual(["432", "434"]);
    expect(wordTokens("—")).toEqual([]);
    expect(wordTokens("**Monday**,")).toEqual(["monday"]);
  });
});

describe("wordSchedule: each word's start by its share of the characters", () => {
  it("starts at 0 and splits the clip by length", () => {
    // weights 2, 4, 4 of 10 over 1000 ms
    expect(wordSchedule(["It", "runs", "long"], 1000)).toEqual([0, 200, 600]);
  });
  it("lights everything at once for a clip of no length", () => {
    expect(wordSchedule(["a", "b"], 0)).toEqual([0, 0]);
    expect(wordSchedule(["a", "b"], Number.NaN)).toEqual([0, 0]);
  });
});

describe("litCount", () => {
  const range = { start: 5, end: 8 };
  const schedule = [0, 300, 700];
  it("lights every word before the sentence, and its first word at once", () => {
    expect(litCount(range, schedule, 0)).toBe(6);
  });
  it("lights each word as its time comes", () => {
    expect(litCount(range, schedule, 299)).toBe(6);
    expect(litCount(range, schedule, 300)).toBe(7);
    expect(litCount(range, schedule, 10_000)).toBe(8);
  });
});
