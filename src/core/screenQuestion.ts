import { saysAny } from "./chain.ts";
import type { ActionLogEntry, CapturedContext, Tool } from "./types.ts";

// A question about the screen must not become an edit of the clipboard (M36 fix).
//
// LIVE (2026-12-04, the real app, gpt-5-mini): "what does this chart say?" with a chart on screen
// and 106 characters on the clipboard planned `rewrite`. It reworded what the person had copied
// and put the rewrite over it — `reversible`, so unnarrated, and the app keeps no copy. With the
// clipboard empty the same question was answered from the screenshot. The cause was the M19 verb
// rule in CHOOSE_SYSTEM, written before screenshots existed, which sends "this" to the clipboard.
//
// The prompt now says a question about something named on screen is about the screen. A prompt
// rule competes with every other rule (M28), so this is the deterministic half, and it is narrow
// on purpose: it stops the ONE tool that overwrites the clipboard, and only when
//   - a screenshot went with the request (no picture: the clipboard is the only "this" there is),
//   - the instruction is a question by its FIRST word (voice transcripts often lose the "?", and
//     "can you rewrite this?" — a request phrased politely — does not start with a wh-word), and
//   - the instruction says none of the words the tool declares it is asked for by (`askedForBy`,
//     M30), so "what would this sound like rewritten formally?" still runs.
// A chain is already covered: a chained `rewrite` never touches the clipboard (M29), and an
// unasked step before a create is refused by `checkUnaskedSteps` (M30).

// The tool this guards. Named here, not flagged on the tool, because it is the only one with the
// side effect: summarize and the rest only show text.
export const CLIPBOARD_REWRITER = "rewrite";

const QUESTION_WORDS = ["what", "what's", "whats", "where", "where's", "wheres", "why", "which", "who", "who's", "how", "how's"];

export function isScreenQuestion(instruction: string): boolean {
  const first = instruction.trim().toLowerCase().replace(/[’`]/g, "'").split(/[\s,?!.]+/)[0] ?? "";
  return QUESTION_WORDS.includes(first);
}

export const SCREEN_QUESTION_NOT_REWRITE =
  "I didn't change your clipboard — that sounded like a question about your screen. Ask again, " +
  "or say \"rewrite\" if you meant the text you copied.";

// Whether a lone call to `tool` must be refused as a screen question that would rewrite the
// clipboard.
export function rewritesForAScreenQuestion(
  instruction: string,
  context: Pick<CapturedContext, "screen">,
  tool: Pick<Tool, "name" | "askedForBy">,
): boolean {
  if (tool.name !== CLIPBOARD_REWRITER) return false;
  if (!context.screen) return false;
  if (!isScreenQuestion(instruction)) return false;
  return !saysAny(instruction, tool.askedForBy ?? []);
}

// Kept out of the next planning call's previous turn, like the other refusals that are advice to
// the person rather than context for the model.
export function isScreenQuestionRefusal(entry: Pick<ActionLogEntry, "status" | "tool" | "result">): boolean {
  return entry.status === "refused" && entry.tool === null && entry.result === SCREEN_QUESTION_NOT_REWRITE;
}
