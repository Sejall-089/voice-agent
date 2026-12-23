// Which mode a task runs in (M44b). The model asks for "show" or "do"; CODE decides, and code can only ever turn
// "do" into "show" or refuse. "Do" is never chosen by code (docs/M44-plan.md, "Entry").
import type { PageRefusal } from "../web/pages.ts";
import { TAB_UNCLEAR } from "../web/pages.ts";
import type { TaskFacts, TaskMode } from "./types.ts";
import { notSetUpSentence } from "../setup.ts";
import { notHereSentence } from "./targets.ts";

// With Pointing off a task is not available at all (her answer: "Do it" comes with Pointing). M44e: the pointing
// card's own not-set-up sentence, so the reply and its "Turn on" button match every other Pointing-off reply.
export const TASK_NEEDS_POINTING = notSetUpSentence("pointing", false);

// Why "do" became "show", said once at the start.
export const SHOW_ONLY_BROWSER = "In this browser I can only show you the steps, not do them.";
// M45e. The extension is told of no private window, and of no window of a profile it isn't in: which of the two it is
// can't be known.
export const SHOW_ONLY_UNSEEN =
  "This window is private, or in a profile without the Voice Agent extension, so I can only show you the steps, not do them.";
// M45d. The pages nothing is ever done in (core/web/pages.ts).
export const SHOW_ONLY_PAGE: Readonly<Record<PageRefusal, string>> = {
  private: "In a private window I can only show you the steps, not do them.",
  "browser-page": "On the browser's own pages I can only show you the steps, not do them.",
  "google-account": "On Google's account pages I can only show you the steps, not do them.",
  "extension-store": "In an extension store I can only show you the steps, not do them.",
};
export const SHOW_ONLY_LANGUAGE = "With Windows in a language other than English I can only show you the steps.";

// Words that ask to be shown or taught, whatever the model chose. Whole words, any case. "how do I" and "how can
// I" and "where do I" ask how, never for it to be done.
const SHOW_WORDS =
  /\b(show me|walk me through|teach me|guide me|how (do|can|would|should) i|how to|where (do|can|is|are)|where's)\b/i;

export function asksToBeShown(instruction: string): boolean {
  return SHOW_WORDS.test(instruction);
}

// M44 F11. A task asked for while the Voice Agent window was in front: the same fixed words as an act refused there.
export const NOT_IN_OWN_WINDOWS = notHereSentence("own");

// `setUp`: the refusal is Pointing being off, so the reply carries the pointing card's "Turn on" button.
export type ModeDecision =
  | { kind: "run"; mode: TaskMode; note: string | null }
  | { kind: "refuse"; sentence: string; setUp: boolean };

export function decideMode(requested: TaskMode, instruction: string, facts: TaskFacts): ModeDecision {
  if (!facts.pointing) return { kind: "refuse", sentence: TASK_NEEDS_POINTING, setUp: true };
  // Before "show" too: the window she meant is ours, and the one behind it is not what she asked about.
  if (facts.ownInFront) return { kind: "refuse", sentence: NOT_IN_OWN_WINDOWS, setUp: false };
  if (requested === "show" || asksToBeShown(instruction)) return { kind: "run", mode: "show", note: null };
  const { browser } = facts;
  switch (browser) {
    case "none":
    case "page":
    // M45f. A browser without the extension: done through UI Automation, with a risky name or id confirmed.
    case "plain":
    case "blank":
      break;
    case "unclear":
      return { kind: "refuse", sentence: TAB_UNCLEAR, setUp: false };
    case "unreached":
      return { kind: "run", mode: "show", note: SHOW_ONLY_BROWSER };
    case "unseen":
      return { kind: "run", mode: "show", note: SHOW_ONLY_UNSEEN };
    default:
      return { kind: "run", mode: "show", note: SHOW_ONLY_PAGE[browser] };
  }
  if (!facts.english) return { kind: "run", mode: "show", note: SHOW_ONLY_LANGUAGE };
  return { kind: "run", mode: "do", note: null };
}
