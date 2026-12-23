import { OPENER } from "./linkRequest.ts";
import { pastFillers, wordsOf } from "./pageRequest.ts";
import type { FrontKind } from "./types.ts";

// A request to act on a site must not be cut down to opening it, or to a web search (M45 eval, R1 and R2).
//
// MEASURED (2026-12-23, tests/eval/webTask.eval.test.ts): the Realtime planner sent "go to YouTube and search for lofi"
// to `openTarget` 6 of 6 (the site opens and the search is dropped, with nothing said), and once as a plan
// `openTarget > task`, which validation refuses. It sent "search this site for otters" to `webSearch` 5 of 6: the web is
// searched, not the site. The chat model sends all of them to `task`. Wording in the prompt and the tools' descriptions
// was tried and moved nothing past noise (spec.md §9 M45), so this is the deterministic half, as F5's link rule is.
//
// Both rules only turn the model's pick into a task when her OWN words ask for an act there, and only when a task can
// really run (Pointing on, OpenAI: the planner's `tasks`), never the not-set-up stub. The task is then an ordinary task:
// every step through `runStep`, a submit, a risky name or `openSite`'s rules asking first. A miss is the safe way round:
// the site just opens, or the web is searched, as before.

export const WEB_SEARCHER = "webSearch";
export const TASK = "task";

// The first words, past the fillers: a request to open or go to something.
const OPEN_LEADS: readonly (readonly string[])[] = [
  ["open"], ["go", "to"], ["goto"], ["visit"], ["launch"], ["pull", "up"], ["take", "me", "to"], ["head", "to"],
  ["navigate", "to"], ["browse", "to"],
];

// After "and" (or "and then"): an act. A closed list: a read ("and tell me what's trending") is not a task, and "open
// YouTube and Spotify" names no act.
const ACT_VERBS: readonly (readonly string[])[] = [
  ["search"], ["look", "up"], ["find"], ["play"], ["watch"], ["open"], ["click"], ["press"], ["type"], ["fill"], ["enter"],
  ["turn"], ["switch"], ["change"], ["set"], ["tick"], ["untick"], ["check"], ["select"], ["choose"], ["pick"], ["add"],
  ["scroll"], ["sign"], ["subscribe"], ["go", "to"],
];

const startsWith = (words: readonly string[], at: number, phrase: readonly string[]): boolean =>
  phrase.every((word, i) => words[at + i] === word);

// Whether her words open something and then ask for an act there.
export function opensThenActs(instruction: string): boolean {
  const words = wordsOf(instruction);
  const at = pastFillers(words);
  const lead = OPEN_LEADS.find((phrase) => startsWith(words, at, phrase));
  if (lead === undefined) return false;
  for (let i = at + lead.length + 1; i < words.length; i += 1) {
    if (words[i] !== "and") continue;
    const next = words[i + 1] === "then" ? i + 2 : i + 1;
    if (ACT_VERBS.some((verb) => startsWith(words, next, verb))) return true;
  }
  return false;
}

// R1: a lone `openTarget` to run as a task instead.
export function taskInsteadOfOpen(instruction: string, chosen: string, taskRuns: boolean): boolean {
  return taskRuns && chosen === OPENER && opensThenActs(instruction);
}

// R1's plan shape: exactly `openTarget` then `task` (names already canonical), under the same words.
export function chainOpensThenTask(instruction: string, steps: readonly { tool: string }[], taskRuns: boolean): boolean {
  return taskRuns && steps.length === 2 && steps[0]?.tool === OPENER && steps[1]?.tool === TASK && opensThenActs(instruction);
}

const SEARCH_VERBS: readonly (readonly string[])[] = [["search"], ["look", "up"]];
const SCOPE_LEADS: ReadonlySet<string> = new Set(["this", "the", "current"]);
const SCOPES: ReadonlySet<string> = new Set(["site", "website", "page", "webpage", "tab"]);

// Whether her words search the site or page in front: "search this site for otters", "search here for lofi", "look up
// otters on this page". "search the web for…" and "search for the weather" name no site.
export function searchesThisSite(instruction: string): boolean {
  const words = wordsOf(instruction);
  const searches = words.some((_, i) => SEARCH_VERBS.some((verb) => startsWith(words, i, verb)));
  if (!searches) return false;
  if (words.includes("here")) return true;
  return words.some((word, i) => SCOPE_LEADS.has(word) && SCOPES.has(words[i + 1] ?? ""));
}

// R2: a lone `webSearch` to run as a task instead. Only with a browser in front: with no site there, "this site" names
// nothing a task could search.
export function taskInsteadOfSearch(instruction: string, chosen: string, front: FrontKind, taskRuns: boolean): boolean {
  return taskRuns && chosen === WEB_SEARCHER && front === "browser" && searchesThisSite(instruction);
}
