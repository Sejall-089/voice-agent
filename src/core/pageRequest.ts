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
  return offered(menu, readerOfWindow(front) ?? (page ? PAGE_READER : FILE_READER));
}

// The reader to run in place of the one the model chose, or null to keep its choice.
export function readerForWindow(chosen: string, front: FrontKind, menu: readonly Tool[]): Tool | null {
  if (chosen !== PAGE_READER && chosen !== FILE_READER) return null;
  const wanted = readerOfWindow(front);
  return wanted === null || wanted === chosen ? null : offered(menu, wanted);
}

export function isReader(name: string): boolean {
  return name === PAGE_READER || name === FILE_READER;
}
