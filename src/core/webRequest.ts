import { asksForOwnLink, OPENER } from "./linkRequest.ts";
import { PAGE_READER, pastFillers, wordsOf } from "./pageRequest.ts";
import { keyWordsIn } from "./task/keyWords.ts";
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

// --- M45's live pass (Sejal, 2026-12-24, docs/M45-live-checklist.md F6, F10, F13 to F15) ---------------------------------
//
// More shapes of the same fault: what she asked for was an act, and the planner picked something that can't do it. Same
// terms as above: her own words decide, a task must really be able to run, and the task keeps every gate.

const startsWithAny = (words: readonly string[], at: number, phrases: readonly (readonly string[])[]): boolean =>
  phrases.some((phrase) => startsWith(words, at, phrase));

// The request's own words, and where they begin.
function request(instruction: string): { words: string[]; at: number } {
  const words = wordsOf(instruction);
  return { words, at: pastFillers(words) };
}

// F10. A plan that is only tasks, or that opens something and is then only tasks, is ONE task: it is what a task does.
// After `openTarget` her words must ask for an act (as R1); `openApp` needs no such check, because the app it opens is where
// the task then works. "task" alone in a plan is the same shape.
export function planIsOneTask(instruction: string, tools: readonly string[], taskRuns: boolean): boolean {
  const [first, ...rest] = tools;
  if (first === undefined || rest.some((tool) => tool !== TASK)) return false;
  // Whether or not one can run here: when it can't, `startTask` is what says why.
  if (first === TASK) return true;
  if (!taskRuns || rest.length === 0) return false;
  return first === APP_OPENER || (first === OPENER && opensThenActs(instruction));
}

export const APP_OPENER = "openApp";
// A task beside anything else in one plan (M44: a task is never a step). Said without the tool's name.
export const TASK_IN_A_PLAN = "I can't do that together with the rest in one go, so I didn't start. Ask me for one thing at a time.";

// F15. Her words BEGIN with the search and name the site, not the page: "search this site for lofi", "search here for
// lofi". "Search this page for the price" reads the page, so it is left alone.
const SITES: ReadonlySet<string> = new Set(["site", "website"]);
export function searchesTheSite(instruction: string): boolean {
  const { words, at } = request(instruction);
  if (!startsWithAny(words, at, SEARCH_VERBS)) return false;
  return words.includes("here") || words.some((word, i) => SCOPE_LEADS.has(word) && SITES.has(words[i + 1] ?? ""));
}

// F14 (her call, 2026-12-24). A plain "search for lofi" or "look up lofi", with nothing in it that says the web.
const WEB_WORDS: ReadonlySet<string> = new Set(["web", "internet", "online", "google", "bing", "net"]);
export function searchesPlainly(instruction: string): boolean {
  const { words, at } = request(instruction);
  return startsWithAny(words, at, SEARCH_VERBS) && !words.some((word) => WEB_WORDS.has(word));
}

// The sites a plain search stays on, by exact host: each has a search of its own that people mean when they are on it.
// Closed on purpose; anywhere else a plain search is the web's.
const SEARCHED_SITES: Readonly<Record<string, RegExp>> = {
  youtube: /^((www|m|music)\.)?youtube\.com$/,
  wikipedia: /^([a-z-]+\.)?(m\.)?wikipedia\.org$/,
  amazon: /^((www|m)\.)?amazon\.(com|in|co\.uk|ca|com\.au|de|fr|it|es|nl|pl|se|ie|co\.jp|com\.mx|com\.br|ae|sa|sg|com\.tr|com\.be|eg)$/,
  github: /^(www\.)?github\.com$/,
  reddit: /^((www|old|new|m)\.)?reddit\.com$/,
  spotify: /^open\.spotify\.com$/,
};
// Is the page in front one of them, and do her words not name another ("search YouTube for lofi", on Amazon)?
export function searchStaysOn(instruction: string, host: string | null | undefined): boolean {
  if (typeof host !== "string") return false;
  const words = wordsOf(instruction);
  const sites = Object.entries(SEARCHED_SITES);
  const here = sites.find(([, site]) => site.test(host.toLowerCase()))?.[0];
  return here !== undefined && !sites.some(([name]) => name !== here && words.includes(name));
}

// F6b. An act on the page in front, by her first word. Some words are an act by themselves; others only with something on
// the page named after them ("print the recipe", never "print money", "open the archive", never "open YouTube").
const ALWAYS_ACTS: readonly (readonly string[])[] = [["press"], ["click"], ["tick"], ["untick"]];
const ACTS_ON: readonly (readonly string[])[] = [
  ["open"], ["print"], ["fill"], ["fill", "in"], ["fill", "out"], ["select"], ["choose"], ["turn", "on"], ["turn", "off"],
];
const POINTED: ReadonlySet<string> = new Set(["the", "this", "that"]);
export function asksForAPageAct(instruction: string): boolean {
  const { words, at } = request(instruction);
  if (startsWithAny(words, at, ALWAYS_ACTS)) return words[at + 1] !== undefined;
  if (ACTS_ON.some((verb) => startsWith(words, at, verb) && POINTED.has(words[at + verb.length] ?? ""))) return true;
  const end = words.length - 1;
  return words[at] === "add" && words[end - 2] === "to" && ["my", "the"].includes(words[end - 1]!) && ["basket", "cart"].includes(words[end]!);
}

// F6a. Her first word asks for an act of any kind. Used only where the tool the model picked has just REFUSED, so what is
// replaced is a refusal. Never for something of her own ("open my dashboard"): that refusal says how to teach it.
const LOOKS: ReadonlySet<string> = new Set(["search", "look", "find", "watch"]);
export function asksForAnAct(instruction: string): boolean {
  const { words, at } = request(instruction);
  if (words[at + 1] === undefined || LOOKS.has(words[at]!) || asksForOwnLink(instruction)) return false;
  return startsWithAny(words, at, ACT_VERBS) || startsWithAny(words, at, [["print"], ["launch"]]);
}

// F13a. To be shown HOW is to be walked through it, not pointed at one thing. "Where is…" and "how do I…" point once.
const TEACH_LEADS: readonly (readonly string[])[] = [["show", "me", "how", "to"], ["show", "me", "how", "i"], ["walk", "me", "through"], ["teach", "me"], ["guide", "me"]];
export function asksToBeWalkedThrough(instruction: string): boolean {
  const { words, at } = request(instruction);
  return startsWithAny(words, at, TEACH_LEADS);
}

// Why a task ran in place of what the model picked (PlannerOutcome.taskInstead).
export type TaskInstead = "open" | "search" | "several" | "site" | "act" | "shown" | "refused" | "paste";

export const POINTER = "pointAt";

// The one place the lone-call rules are put together. `chosen` is null when the model answered in words. The site rule
// (F14) needs the page's address, so it is the planner's to ask last (`needsSite`, `searchStaysOn`).
export function taskInsteadOf(instruction: string, chosen: string | null, front: FrontKind): { why: TaskInstead; mode: "show" | "do" } | null {
  if (chosen !== null && taskInsteadOfOpen(instruction, chosen, true)) return { why: "open", mode: "do" };
  if (chosen === POINTER && asksToBeWalkedThrough(instruction)) return { why: "shown", mode: "show" };
  if (chosen === null && keyWordsIn(instruction).paste) return { why: "paste", mode: "do" };
  if (front !== "browser") return null;
  if (chosen !== null && taskInsteadOfSearch(instruction, chosen, front, true)) return { why: "search", mode: "do" };
  if (chosen !== null && chosen !== PAGE_READER) return null;
  if (searchesTheSite(instruction)) return { why: "search", mode: "do" };
  return asksForAPageAct(instruction) ? { why: "act", mode: "do" } : null;
}

// Whether words alone, with no tool, could be one of these: the window in front is read only then. "Paste what I copied" was
// answered with what was copied (her live look, 2026-12-24, 3.3), in any window.
export function mayBeATask(instruction: string): boolean {
  return keyWordsIn(instruction).paste || searchesTheSite(instruction) || asksForAPageAct(instruction);
}

export function needsSite(instruction: string, chosen: string, front: FrontKind): boolean {
  return chosen === WEB_SEARCHER && front === "browser" && searchesPlainly(instruction);
}

// F6a: may a refusal of this tool become a task?
export function actsAfterRefusal(instruction: string, chosen: string, front: FrontKind): boolean {
  return (chosen === OPENER || chosen === POINTER) && front === "browser" && asksForAnAct(instruction);
}

// R2: a lone `webSearch` to run as a task instead. Only with a browser in front: with no site there, "this site" names
// nothing a task could search.
export function taskInsteadOfSearch(instruction: string, chosen: string, front: FrontKind, taskRuns: boolean): boolean {
  return taskRuns && chosen === WEB_SEARCHER && front === "browser" && searchesThisSite(instruction);
}
