// M44d, "Do it": the controls whose names make an act `dangerous` (docs/M44-plan.md, spec.md §2 "Added after v0
// (M44)"). An act on a control named here is confirmed in the app's own dialog first, whatever the model said and
// whatever its arguments: a tier is never taken from an argument (core/tools/task/act.ts reads this list, and only
// this list, through its RiskPolicy).
//
// A FIXED LIST IN CORE, IN ENGLISH. The display language is English or "Do it" is not offered (core/task/mode.ts):
// a list that could not match must fail closed, and here failing closed means "Show me" only.
//
// MATCHED AS WHOLE WORDS, case-insensitive, after `cleanName` (the same cleaning the model's list gets), on the
// control's name AND its automation id. Whole words because a substring would make "Deleted Items" (a folder to
// select) and "Repost" risky and, worse, would teach the list to be loose; a phrase like "Sign out" is matched as
// its words in order. The automation id because a name can be empty, translated, or chosen by a web page while the
// id says what the control is ("DeleteButton", "btnSend"): an id is split at its case changes, digits and
// separators into words first.
//
// Approved in the plan: Delete, Send, Buy, Pay, Purchase, Remove, Submit, Post, Sign out, Log out, Uninstall, Reset,
// Erase, Format, Discard, Don't save, Empty, Transfer, Install, Overwrite, Replace. Added in M44d, the same family
// as "Sign out" and safer only in the direction of more confirms: Sign off, Log off, Shut down, Restart.
import { cleanName } from "../screen/elements.ts";

export const RISKY_NAMES: readonly string[] = [
  "delete",
  "send",
  "buy",
  "pay",
  "purchase",
  "remove",
  "submit",
  "post",
  "sign out",
  "log out",
  "uninstall",
  "reset",
  "erase",
  "format",
  "discard",
  "don't save",
  "empty",
  "transfer",
  "install",
  "overwrite",
  "replace",
  "sign off",
  "log off",
  "shut down",
  "restart",
];

// The words of a name: lower case, curly apostrophes made straight, split on anything that is not a letter, a digit
// or an apostrophe. "Don’t Save" -> ["don't", "save"]; "Send/Receive" -> ["send", "receive"].
export function wordsOf(text: string): string[] {
  return cleanName(text)
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/^'+|'+$/g, ""))
    .filter((word) => word.length > 0);
}

// An automation id as words: "DeleteButton" -> "Delete Button", "btnSignOut2" -> "btn Sign Out 2",
// "remove_item" -> "remove item". An id written all in capitals ("SEND") stays one word.
export function idWords(id: string): string[] {
  const spaced = id
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .replace(/(\p{L})(\p{N})/gu, "$1 $2")
    .replace(/(\p{N})(\p{L})/gu, "$1 $2")
    .replace(/[_\-.]+/g, " ");
  return wordsOf(spaced);
}

// Also core/web/risk.ts (M45b): a page's controls are matched the same way, against this list and the web words.
export function containsPhrase(words: readonly string[], phrase: readonly string[]): boolean {
  for (let start = 0; start + phrase.length <= words.length; start += 1) {
    if (phrase.every((word, offset) => words[start + offset] === word)) return true;
  }
  return false;
}

const PHRASES: readonly (readonly string[])[] = RISKY_NAMES.map((name) => wordsOf(name));

// The risky phrase this control's name or automation id holds, or null. Returned (not just a boolean) so a test can
// say WHICH rule fired, and the confirm can be checked against the control it names.
export function riskyNameIn(name: string, automationId: string): string | null {
  const nameWords = wordsOf(name);
  const idWordList = idWords(automationId);
  for (const [index, phrase] of PHRASES.entries()) {
    if (containsPhrase(nameWords, phrase) || containsPhrase(idWordList, phrase)) return RISKY_NAMES[index]!;
  }
  return null;
}

export function isRiskyControl(control: { name: string; automationId: string }): boolean {
  return riskyNameIn(control.name, control.automationId) !== null;
}
