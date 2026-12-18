// Which mode a task runs in (M44b). The model asks for "show" or "do"; CODE decides, and code can only ever turn
// "do" into "show" or refuse. "Do" is never chosen by code (docs/M44-plan.md, "Entry").
import type { TaskFacts, TaskMode } from "./types.ts";
import { notSetUpSentence } from "../setup.ts";

// With Pointing off a task is not available at all (her answer: "Do it" comes with Pointing). M44e: the pointing
// card's own not-set-up sentence, so the reply and its "Turn on" button match every other Pointing-off reply.
export const TASK_NEEDS_POINTING = notSetUpSentence("pointing", false);

// Why "do" became "show", said once at the start.
export const SHOW_ONLY_BROWSER = "In a browser I can only show you the steps, not do them.";
export const SHOW_ONLY_LANGUAGE = "With Windows in a language other than English I can only show you the steps.";

// Words that ask to be shown or taught, whatever the model chose. Whole words, any case. "how do I" and "how can
// I" and "where do I" ask how, never for it to be done.
const SHOW_WORDS =
  /\b(show me|walk me through|teach me|guide me|how (do|can|would|should) i|how to|where (do|can|is|are)|where's)\b/i;

export function asksToBeShown(instruction: string): boolean {
  return SHOW_WORDS.test(instruction);
}

export type ModeDecision =
  | { kind: "run"; mode: TaskMode; note: string | null }
  | { kind: "refuse"; sentence: string };

export function decideMode(requested: TaskMode, instruction: string, facts: TaskFacts): ModeDecision {
  if (!facts.pointing) return { kind: "refuse", sentence: TASK_NEEDS_POINTING };
  if (requested === "show" || asksToBeShown(instruction)) return { kind: "run", mode: "show", note: null };
  if (facts.browserInFront) return { kind: "run", mode: "show", note: SHOW_ONLY_BROWSER };
  if (!facts.english) return { kind: "run", mode: "show", note: SHOW_ONLY_LANGUAGE };
  return { kind: "run", mode: "do", note: null };
}
