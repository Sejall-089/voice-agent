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

// --- With the screen off, a question about the screen goes without the clipboard (M36 fix) ---
//
// LIVE (Sejal's H5b, 2026-12-05, after the screen-off line shipped): "what's on my screen" with
// "Let it see my screen when I ask" off was answered "I can't see your screen … Your clipboard
// contains: "H7. A send is unchanged…"". Her rule: a question about the screen must not answer
// with the clipboard. The model reads it out when it has it — told the screen is off, it still
// did 6 times in 9, and "what am I looking at right now?" described it 2 times in 3 — so a prompt
// cannot promise this. The clipboard is not SENT with such a request; the model cannot quote what
// it never had. Applied once, in Planner.run, so the model, `prepare` and every handler agree.
//
// Narrow on purpose. It needs all three: the setting off (`screenOff`, never a failed capture),
// something copied, and the instruction naming the screen itself — "screen", "display" or
// "monitor" as whole words ("screenshot" is not), "looking at", or "in front of me". "What does
// this say" is NOT a screen question here: with no picture, "this" is the clipboard (M19).
const SCREEN_WORDS = [/\b(?:screen|display|monitor)\b/i, /\blooking at\b/i, /\bin front of me\b/i];

export function asksAboutTheScreen(instruction: string): boolean {
  return SCREEN_WORDS.some((pattern) => pattern.test(instruction));
}

// The context to plan with: the captured one, or — when the rule applies — the same with no
// clipboard. Returns the very same object when it does not apply.
export function withoutClipboardForScreenOff(instruction: string, context: CapturedContext): CapturedContext {
  if (context.screenOff !== true) return context;
  if (!context.selectedText) return context;
  if (!asksAboutTheScreen(instruction)) return context;
  return { ...context, selectedText: null };
}
