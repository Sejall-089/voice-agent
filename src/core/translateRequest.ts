import { pastFillers, wordsOf } from "./pageRequest.ts";

// "Translate what I copied into French" (the 50-task test, 2026-12-27). Planned three ways in three tries: `rewrite` with the tone "French",
// which translates it; `summarize`, which gave back an English summary; and an empty answer. `rewrite` is the tool that translates copied
// text, so a lone `summarize` for a request that says "translate" and names a language runs it instead (core/planner.ts).
//
// The language has to be one of these. A name the list lacks changes nothing: the model's own choice runs, as before.
const LANGUAGES: ReadonlySet<string> = new Set([
  "arabic", "bengali", "bulgarian", "cantonese", "chinese", "croatian", "czech", "danish", "dutch", "english", "finnish", "french", "german",
  "greek", "gujarati", "hebrew", "hindi", "hungarian", "indonesian", "irish", "italian", "japanese", "kannada", "korean", "latin", "malay",
  "malayalam", "mandarin", "marathi", "nepali", "norwegian", "persian", "polish", "portuguese", "punjabi", "romanian", "russian", "serbian",
  "slovak", "spanish", "swahili", "swedish", "tamil", "telugu", "thai", "turkish", "ukrainian", "urdu", "vietnamese", "welsh",
]);

// The language a request to translate names, as a word with a capital ("French"), or null when it isn't one or names none.
export function translatesInto(instruction: string): string | null {
  const words = wordsOf(instruction);
  if (words[pastFillers(words)] !== "translate") return null;
  const language = words.filter((word, index) => LANGUAGES.has(word) && ["into", "to", "in"].includes(words[index - 1] ?? "")).at(-1);
  return language === undefined ? null : language.charAt(0).toUpperCase() + language.slice(1);
}
