// M45b: the tier of an act on a page's control, and the fields that are refused (docs/M45-plan.md, question 7;
// spec.md §2 "Added after v0 (M45)"). CODE FACTS ONLY: the page's structure (facts.ts) and fixed word lists. Nothing a
// page says can lower a tier: its words can only add a confirm.
import { containsPhrase, idWords, RISKY_NAMES, wordsOf } from "../task/riskyNames.ts";
import type { ControlAction } from "../task/types.ts";
import type { RefusedField, WebFacts } from "./types.ts";

// The web words, approved by Sejal with the plan (2026-12-18). Beside M44's list, which holds here too.
export const WEB_WORDS: readonly string[] = [
  // money
  "order",
  "checkout",
  "check out",
  "subscribe",
  "donate",
  "book",
  "reserve",
  "renew",
  "upgrade",
  // agreeing
  "confirm",
  "agree",
  "accept",
  "allow",
  "authorize",
  "approve",
  "consent",
  // public
  "publish",
  "share",
  "reply",
  "comment",
  "follow",
  "like",
  "vote",
  "invite",
  "repost",
  "upload",
  "tweet",
  // accounts
  "sign up",
  "register",
  "unsubscribe",
  "deactivate",
  "close account",
];

const PHRASES = [...RISKY_NAMES, ...WEB_WORDS].map((phrase) => ({ phrase, words: wordsOf(phrase) }));

type Named = { name: string; facts: Pick<WebFacts, "idAttr" | "nameAttr" | "ariaLabel"> };

// The risky phrase the control holds, or null: in its accessible name, its aria-label (which a page can override with
// aria-labelledby), its id or its name attribute ("place-order" on a button called "Next").
export function webRiskyWordIn(control: Named): string | null {
  const texts = [
    wordsOf(control.name),
    wordsOf(control.facts.ariaLabel),
    idWords(control.facts.idAttr),
    idWords(control.facts.nameAttr),
  ];
  return PHRASES.find(({ words }) => texts.some((text) => containsPhrase(text, words)))?.phrase ?? null;
}

export type WebRiskReason = "submits" | "downloads" | "word";

// Why an act on this control is confirmed, or null when it is `caution`. Setting a field's text presses nothing. An
// <option> is chosen through its <select>, so it clicks nothing and can send nothing.
export function webRiskOf(
  control: {
    name: string;
    facts: Pick<WebFacts, "idAttr" | "nameAttr" | "ariaLabel" | "submits" | "searches" | "downloads" | "waits" | "optionOf">;
  },
  action: ControlAction,
  // M45 F3: her own words ask for a search (`asksToSearch`). Never from a model: without it every send asks.
  searching = false,
): WebRiskReason | null {
  if (action === "value") return null;
  if (control.facts.optionOf === null) {
    if (control.facts.submits && !(searching && control.facts.searches && action === "invoke")) return "submits";
    if (control.facts.downloads) return "downloads";
    // M45 F4: a tick that only the form's own send makes count, whatever it is called ("I agree"). The send still asks.
    if (control.facts.waits && (action === "toggle" || action === "select")) return null;
  }
  return webRiskyWordIn(control) === null ? null : "word";
}

export function webTier(control: Parameters<typeof webRiskOf>[0], action: ControlAction, searching = false): "caution" | "dangerous" {
  return webRiskOf(control, action, searching) === null ? "caution" : "dangerous";
}

// Do her words ask for a search? Then pressing a search form's own button is what she asked for (her call, 2026-12-24).
export function asksToSearch(instruction: string): boolean {
  const words = wordsOf(instruction);
  return words.includes("search") || words.includes("find") || containsPhrase(words, ["look", "up"]);
}

// What she is told when a task is asked to touch a refused field. Fixed sentences.
export function fieldRefusalSentence(field: RefusedField): string {
  switch (field) {
    case "password":
      return "I never type into a password field. Fill that in yourself.";
    case "card":
      return "I never type card details. Fill that in yourself.";
    case "code":
      return "I never type a one-time code. Fill that in yourself.";
    case "file":
      return "I don't choose files to upload. Pick it yourself.";
  }
}
