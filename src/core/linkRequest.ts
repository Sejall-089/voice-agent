import { saysAny } from "./chain.ts";
import type { PlannedStep, Tool } from "./types.ts";

// A request FOR a link must not open the site (M43a follow-up, F5).
//
// LIVE (Sejal, 2026-12-16, box 4.1): spoken "give me the link for YouTube" (heard as 25 characters,
// so likely "give me link for YouTube") was planned by the Realtime model as `openTarget`, and YouTube
// opened. The only thing against it was a line in openTarget's description, and the eval had tried one
// phrase. A prompt line competes with every other rule (M28), so this is the deterministic half.
//
// It only ever NARROWS: a lone `openTarget` becomes `giveLink`, with the same `target` and `url`, which
// shows the link and opens nothing. It never turns showing into opening and never changes the url; an
// address giveLink refuses gets giveLink's own sentence, and the site is not opened instead. It needs:
//   - a link word in the instruction ("link", "url", "address"), and
//   - no open word ("open", "go to", "launch", "pull up", "take me", "visit", …): "open the YouTube
//     link" still opens it.
// A chain holding an `openTarget` step under the same words is refused instead (`LINK_NOT_OPENED`):
// chains are rare here, and one plain refusal is safer than rewriting a plan.

export const OPENER = "openTarget";
export const LINK_GIVER = "giveLink";

const LINK_WORDS = ["link", "links", "url", "urls", "web address", "address"];
const OPEN_WORDS = ["open", "opens", "opening", "go to", "goto", "launch", "pull up", "take me", "visit", "browse", "navigate"];

// Whether the words ask for a link and do not ask to open anything.
export function asksForALink(instruction: string): boolean {
  return saysAny(instruction, LINK_WORDS) && !saysAny(instruction, OPEN_WORDS);
}

// The tool to run instead of `tool` for this instruction: giveLink, when `tool` is openTarget and the
// words ask for a link, and giveLink is on this run's menu. Otherwise null: run `tool` as chosen.
export function linkInsteadOfOpen(
  instruction: string,
  tool: Pick<Tool, "name">,
  menu: readonly Tool[],
): Tool | null {
  if (tool.name !== OPENER) return null;
  if (!asksForALink(instruction)) return null;
  return menu.find((candidate) => candidate.name === LINK_GIVER) ?? null;
}

export const LINK_NOT_OPENED =
  "I didn't open it: that sounded like a request for the link. Ask again, or say \"open\" if you meant to open it.";

// F6 (Sejal's re-watch, 2026-12-16, box 8.5): "give me link of my dashboard" was planned as giveLink with
// a guessed `https://github.com/dashboard`. A page, so it was refused, but with "ask me to search for that
// page", which points the wrong way; and a guessed site ROOT would have been shown as a chip. A link to
// something of the user's own is never given, whatever address the model wrote: giveLink only vouches for
// public sites. "Teach me" is not offered, because a taught address is a page, which giveLink refuses;
// openTarget is what uses one.
const OWN_WORDS = ["my", "our", "mine", "ours"];

export function asksForOwnLink(instruction: string): boolean {
  return saysAny(instruction, OWN_WORDS);
}

export const OWN_LINK_NOT_GIVEN =
  "I can only give links to public sites, not your own pages. If you've taught me one, say \"open\" and its name.";

// Whether a call of `toolName` must be refused as a link to the user's own page.
export function givesOwnLink(instruction: string, toolName: string): boolean {
  return toolName === LINK_GIVER && asksForOwnLink(instruction);
}

// Whether a plan of several steps must be refused: it opens a site, and the words asked for a link.
export function chainOpensAskedLink(instruction: string, steps: readonly Pick<PlannedStep, "tool">[]): boolean {
  return steps.some((step) => step.tool === OPENER) && asksForALink(instruction);
}
