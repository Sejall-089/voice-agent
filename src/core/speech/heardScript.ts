// F7 (M38 live pass, Sejal 2026-12-07): a spoken "what is this?" came back from
// gpt-4o-mini-transcribe as "これは何ですか?", though the session asks for English
// (`language: "en"`, protocol.ts). The language setting is a bias, not a guarantee: others report
// the same model returning short clips translated into another language.
//
// What a heard line is written in, decided from its letters alone (never its meaning):
//   - "none":  no letters at all (silence, "", "?", "123");
//   - "latin": every letter is Latin script: English, and "café", "Zoë", "naïve";
//   - "other": at least one letter in any other script (Japanese, Chinese, Cyrillic, Greek...).
// ANY non-Latin letter counts, not a majority: a reply half-translated ("what is これ") is as
// untrustworthy as a whole one, and the cost of a false "other" is only that the computer's own
// whisper hears the recording again.
//
// This is also what the log records about a heard line, in place of the line itself.

export type HeardScript = "none" | "latin" | "other";

const LETTER = /\p{L}/gu;
const LATIN = /^\p{Script=Latin}$/u;

export function heardScript(text: string): HeardScript {
  const letters = text.match(LETTER);
  if (letters === null) return "none";
  return letters.every((letter) => LATIN.test(letter)) ? "latin" : "other";
}

// The log's description of a heard line: its length and script, never its words.
export function describeHeard(text: string): string {
  return `${[...text].length} chars, ${heardScript(text)}`;
}
