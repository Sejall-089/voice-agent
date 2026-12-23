import { saysAny } from "./chain.ts";
import type { FrontKind, Tool } from "./types.ts";

// A question about the page in front is answered from the page, not from a picture of it (M43b, F7).
//
// LIVE (Sejal, 2026-12-16, box 9.6): "summarize this page" with a PDF open in Brave was answered by the
// Realtime planner in words, from the screenshot ("Let it see my screen" was on), with no tool. So
// `readPage` and its PDF check never ran, and the six other page questions in the same pass went to
// `readPage`: the same words took either path at the model's choice. A picture shows one screenful and
// an answer from it reads as the whole page.
//
// The rule, in code (a prompt line competes with every rule around it, M28): when the model answers in
// words, or says nothing, and the instruction says "this page", "this article", "this site", "this tab"
// (or "current page"…), `readPage` runs instead, with the user's words as its `ask`. Only when
// `readPage` is on the menu as itself: with Pointing off it is the not-set-up stub, and the picture's
// answer stands as it did before M43b.
//
// It never touches a call the model DID choose: "summarize this page" planned as `summarize` (the
// clipboard) or `readEmail` is left alone. Only "this …" and "current …": "the page" alone also means
// "the page count of a book", which a plain answer answers.

// M43c: the same rule now picks between TWO readers, by the window the hotkey snapshotted
// (`ElementSurface.frontKind`; `CapturedContext.activeApp` is always null on Windows, so the planner cannot
// tell a browser from Explorer otherwise):
//   - a browser in front → readPage; File Explorer or the desktop → readFile;
//   - any other window → readPage for page words, readFile for file words, which each refuse with their
//     own sentence ("I can only read a web page…", "Select a file in File Explorer…");
//   - a lone readPage or readFile the model chose is swapped for the one the window needs, keeping `ask`
//     ("summarize this pdf" is in both word lists, and only the window can tell which it means). Never
//     swapped with any other window, and never any other tool.

// M44, F1 (Sejal's live pass, 2026-12-18, boxes 4.1 and 4.3): the rule above looked only at the NOUN. "Close
// this tab without saving" became readPage, and "delete this file" became readFile three times; the third read
// the selected Word file and sent its text to OpenAI, to answer a request to delete it. The rule was written
// before tasks, when a request naming "this file" could only be a question about it.
//
// So a reader runs in place of an answer only when the request READS: its first word, past a closed list of
// fillers ("please", "can you", "I want to"…), is a question word or a reading verb. Anything else keeps the
// model's words, as any other request does. The lists are closed on purpose, and a miss is the safe way round:
// a reading request this rule does not know is answered as it was before M43b (from the picture, which the
// model already has), while an action it does not know is never turned into a read.
//
// "where" and "how do I / how to" are left out: "where do I save this file?" and "how do I delete this file"
// ask about the app, not about what the file says. "can", "could" and "should" alone are left out too: "can I
// delete this file" is not a read. "Show me" is left out: "show me how to close this tab" is a task.

// Leading words skipped before the first word is judged. Two-word fillers first, matched as a pair.
const FILLER_PAIRS: readonly (readonly [string, string])[] = [
  ["can", "you"], ["could", "you"], ["would", "you"], ["will", "you"], ["can", "u"],
  ["i", "want"], ["i", "wanna"], ["i", "need"], ["i'd", "like"], ["id", "like"], ["i", "would"],
  ["let", "me"], ["help", "me"], ["go", "ahead"],
];
const FILLERS: ReadonlySet<string> = new Set([
  "please", "pls", "plz", "kindly", "hey", "hi", "ok", "okay", "so", "now", "then", "and", "also", "just", "um",
  "uh", "to", "like", "quickly",
]);

// A request whose first word is one of these reads.
const READ_LEADS: ReadonlySet<string> = new Set([
  // questions
  "what", "what's", "whats", "who", "who's", "whose", "which", "when", "why", "is", "are", "does", "did", "was",
  "were", "has", "any", "anything",
  // reading verbs
  "summarize", "summarise", "sum", "summary", "read", "explain", "describe", "translate", "tell", "know",
  "understand", "proofread", "review", "analyze", "analyse", "list", "quote", "outline", "recap", "tldr",
  "extract", "compare",
]);

// "how" reads ("how long is this article") unless it asks how to do something. "give" reads only as "give me" or
// "give us" ("give me the key points of this article"), never "give this file a new name".
const HOW_TO_DO = /^how\s+(?:do|can|could|would|should|shall|will|to)\b/;

// Her words, lower case, each stripped of the punctuation around it. Shared with core/webRequest.ts.
export function wordsOf(instruction: string): string[] {
  return instruction
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .split(/\s+/)
    .map((word) => word.replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, ""))
    .filter((word) => word.length > 0);
}

// Where the request's own first word is, past the closed list of fillers. Shared with core/webRequest.ts.
export function pastFillers(words: readonly string[]): number {
  let at = 0;
  for (;;) {
    const pair = FILLER_PAIRS.find(([a, b]) => words[at] === a && words[at + 1] === b);
    if (pair !== undefined) at += 2;
    else if (words[at] !== undefined && FILLERS.has(words[at] as string)) at += 1;
    else break;
  }
  return at;
}

// True when the request asks to read or be told about something, by its first word past the fillers.
export function asksToRead(instruction: string): boolean {
  const words = wordsOf(instruction);
  const at = pastFillers(words);
  const first = words[at];
  if (first === undefined) return false;
  if (first === "how") return !HOW_TO_DO.test(words.slice(at).join(" "));
  if (first === "give") return words[at + 1] === "me" || words[at + 1] === "us";
  return READ_LEADS.has(first);
}

export const PAGE_READER = "readPage";
export const FILE_READER = "readFile";

const PAGE_WORDS = [
  "this page", "this article", "this site", "this website", "this webpage", "this web page", "this tab",
  "this pdf", "this blog", "this post",
  "current page", "current article", "current site", "current website", "current tab",
];

const FILE_WORDS = [
  "this file", "this document", "this doc", "this pdf", "this spreadsheet", "this text file",
  "selected file", "the file i selected", "the file i've selected",
];

export function asksAboutThePage(instruction: string): boolean {
  return saysAny(instruction, PAGE_WORDS);
}

export function asksAboutAFile(instruction: string): boolean {
  return saysAny(instruction, FILE_WORDS);
}

// The reader the window wants, or null when the window does not say (any other window).
function readerOfWindow(front: FrontKind): string | null {
  if (front === "browser") return PAGE_READER;
  if (front === "explorer" || front === "desktop") return FILE_READER;
  return null;
}

// A reader on the menu as itself: with Pointing off both are the not-set-up stub, and nothing changes.
function offered(menu: readonly Tool[], name: string): Tool | null {
  const reader = menu.find((tool) => tool.name === name);
  return reader === undefined || reader.notSetUp !== undefined ? null : reader;
}

// The tool to run in place of a plain answer, or null to keep the answer.
export function readerInsteadOfAnswer(instruction: string, front: FrontKind, menu: readonly Tool[]): Tool | null {
  const page = asksAboutThePage(instruction);
  if (!page && !asksAboutAFile(instruction)) return null;
  if (!asksToRead(instruction)) return null; // F1: "close this tab", "delete this file" are not reads
  return offered(menu, readerOfWindow(front) ?? (page ? PAGE_READER : FILE_READER));
}

// The reader to run in place of the one the model chose, or null to keep its choice.
export function readerForWindow(chosen: string, front: FrontKind, menu: readonly Tool[]): Tool | null {
  if (chosen !== PAGE_READER && chosen !== FILE_READER) return null;
  const wanted = readerOfWindow(front);
  return wanted === null || wanted === chosen ? null : offered(menu, wanted);
}

// M45 eval, R3 (2026-12-23). With the screen off and a browser in front, the Realtime planner sent "summarize this
// page" to `summarize` 3 of 3, which summarizes the CLIPBOARD. M43b had left a tool the model chose alone; this narrows
// that for `summarize` only, and only when all hold: the window in front is a browser, the words name the page and
// read (as `readerInsteadOfAnswer`), and readPage is on the menu as itself. Any other window keeps the model's choice
// ("summarize this page" with Notepad in front has no page to read). `rewrite` is never swapped: it is not a read.
export const CLIPBOARD_SUMMARIZER = "summarize";

export function readerInsteadOfSummary(instruction: string, chosen: string, front: FrontKind, menu: readonly Tool[]): Tool | null {
  if (chosen !== CLIPBOARD_SUMMARIZER) return null;
  if (front !== "browser") return null;
  if (!asksAboutThePage(instruction) || !asksToRead(instruction)) return null;
  return offered(menu, PAGE_READER);
}

export function isReader(name: string): boolean {
  return name === PAGE_READER || name === FILE_READER;
}
