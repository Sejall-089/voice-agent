import { describe, expect, it } from "vitest";
import {
  displayedWords,
  litCount,
  locateSentence,
  normalizeWord,
  wordPieces,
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
