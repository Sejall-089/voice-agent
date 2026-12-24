// The keys plan (docs/keys-plan.md): did HER OWN WORDS ask to save, close or paste? Then the key for it doesn't ask, once.
// Read from her request only, never from the goal a model wrote or anything on the screen. A miss asks, as before.
import { pastFillers, wordsOf } from "../pageRequest.ts";

export interface KeyWords {
  save: boolean;
  paste: boolean;
  // One tab or file, or the whole window.
  close: "no" | "tab" | "window";
}

const NEGATED: ReadonlySet<string> = new Set(["don't", "dont", "not", "never", "without", "no", "avoid"]);
const QUESTIONS: ReadonlySet<string> = new Set(["how", "what", "what's", "why", "when", "where", "who", "which", "is", "are", "does", "did"]);

// What may follow "save": nothing, or a word that means what she has open. Not "save money".
const SAVED: ReadonlySet<string> = new Set([
  "it", "this", "that", "the", "my", "these", "those", "everything", "all", "both", "as", "file", "document", "doc", "changes", "work",
]);
const TRAILING: ReadonlySet<string> = new Set(["now", "please", "too", "again", "after", "afterwards", "for", "me", "then", "down", "first"]);
const THIS: ReadonlySet<string> = new Set(["it", "this", "that", "everything", "all"]);
const DETERMINERS: ReadonlySet<string> = new Set(["the", "my", "this", "that", "all", "every", "a", "an", "these", "those", "your"]);
const WHOLE: ReadonlySet<string> = new Set(["window", "app", "application", "program"]);
const ONE: ReadonlySet<string> = new Set(["tab", "tabs", "file", "document", "doc"]);
// Closed with Escape or their own button, never by closing the window; and "close to me", "close friends".
const NOT_A_WINDOW: ReadonlySet<string> = new Set([
  "menu", "dialog", "popup", "pop-up", "panel", "sidebar", "pane", "box", "notification", "message", "banner", "ad", "page", "account", "door", "screen",
  "fullscreen", "mode", "deal", "to", "by", "enough", "ones", "one", "friend", "friends", "up", "tag", "bracket",
]);

function closes(after: readonly string[]): KeyWords["close"] {
  const words = [...after];
  while (words.length > 0 && TRAILING.has(words[words.length - 1]!)) words.pop();
  if (words.some((word) => NOT_A_WINDOW.has(word))) return "no";
  if (words.every((word) => THIS.has(word))) return "window";
  const last = words[words.length - 1]!;
  if (WHOLE.has(last)) return "window";
  if (ONE.has(last)) return "tab";
  // A name: "close Notepad", "quit Google Chrome". "The recipe" is not one.
  return !DETERMINERS.has(words[0]!) && words.length <= 3 ? "window" : "no";
}

// The requests in her words: each clause, cut again at "and" and "then". What she quoted is something to type or press. A
// "don't" holds for the rest of its clause ("don't save and close"), which at worst asks.
function requests(instruction: string): string[][] {
  const plain = instruction.replace(/[\u2018\u2019]/g, "'").replace(/["\u201c][^"\u201c\u201d]*["\u201d]|(?<![\w'])'[^']*'(?!\w)/g, " x ");
  return plain.split(/[,;:!?\n]+|\.(?=\s|$)/).flatMap((clause) => {
    const words = wordsOf(clause);
    if (QUESTIONS.has(words[pastFillers(words)] ?? "")) return [];
    const parts: string[][] = [[]];
    for (const word of words) {
      if (word === "and" || word === "then") parts.push([]);
      else parts[parts.length - 1]!.push(word);
    }
    const negated = parts.findIndex((part) => part.some((word) => NEGATED.has(word)));
    // "Close without saving" is still a request to close.
    const upTo = negated === -1 ? parts : [...parts.slice(0, negated), parts[negated]!.slice(0, parts[negated]!.findIndex((word) => NEGATED.has(word)))];
    return upTo.map((part) => part.slice(pastFillers(part))).filter((part) => part.length > 0);
  });
}

export function keyWordsIn(instruction: string): KeyWords {
  const found: KeyWords = { save: false, paste: false, close: "no" };
  for (const [verb, ...after] of requests(instruction)) {
    if (verb === "save" && (after.length === 0 || SAVED.has(after[0]!) || TRAILING.has(after[0]!))) found.save = true;
    if (verb === "paste") found.paste = true;
    if (["close", "quit", "exit"].includes(verb!)) {
      const what = closes(after);
      if (what !== "no" && found.close !== "window") found.close = what;
    }
  }
  return found;
}

type Wish = "save" | "paste" | "close";
const WISH_OF: Readonly<Record<string, Wish>> = { "Ctrl+S": "save", "Ctrl+V": "paste", "Ctrl+W": "close", "Alt+F4": "close", "Ctrl+Q": "close" };

// One task's: one request covers one press.
export class KeyWishes {
  private readonly words: KeyWords;
  private readonly used = new Set<Wish>();

  constructor(instruction: string) {
    this.words = keyWordsIn(instruction);
  }

  allows(label: string): boolean {
    const wish = WISH_OF[label];
    if (wish === undefined || this.used.has(wish)) return false;
    // "Close the tab" is no request to close the whole window.
    if (wish === "close") return this.words.close === "window" || (this.words.close === "tab" && label === "Ctrl+W");
    return this.words[wish];
  }

  use(label: string): void {
    const wish = WISH_OF[label];
    if (wish !== undefined) this.used.add(wish);
  }
}
