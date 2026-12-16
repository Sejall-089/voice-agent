import { saysAny } from "./chain.ts";
import type { Tool } from "./types.ts";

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

export const PAGE_READER = "readPage";

const PAGE_WORDS = [
  "this page", "this article", "this site", "this website", "this webpage", "this web page", "this tab",
  "this pdf", "this blog", "this post",
  "current page", "current article", "current site", "current website", "current tab",
];

export function asksAboutThePage(instruction: string): boolean {
  return saysAny(instruction, PAGE_WORDS);
}

// The tool to run in place of a plain answer, or null to keep the answer.
export function pageInsteadOfAnswer(instruction: string, menu: readonly Tool[]): Tool | null {
  if (!asksAboutThePage(instruction)) return null;
  const reader = menu.find((tool) => tool.name === PAGE_READER);
  if (reader === undefined || reader.notSetUp !== undefined) return null;
  return reader;
}
