import type { ActionLogEntry } from "./types.ts";

// The turns before the previous one, for follow-up questions (M36).
//
// Before M36 the model saw ONE earlier turn, for corrections ("no, I meant…"). Talking about a
// screen is a conversation — "what's this error?", "how do I fix it?", "and the other one?" — so
// up to two more go with it, older first. The previous turn itself is still chosen by the
// planner's own rules (core/planner.ts `decide`) and rendered as it always was; this only adds
// what came before it, and only when there IS a previous turn: a follow-up to nothing is not one.

// How many turns before the previous one may go along.
export const EARLIER_TURNS_MAX = 2;

// How many rows to read to find them. A chain writes one row per step, so a three-step chain
// alone is three rows; this leaves room for two such chains and the previous turn.
export const EARLIER_TURNS_FETCH = 10;

// M47 part 2. The rows with an email's words in them, without the words: a request is planned by a model that is shown the
// turns before it, and an email must not reach the model that picks what to do. Her own request stays, so "and the one from
// Priya?" can still be understood and her email read again. A chain's rows share an instruction, and any of them may hold
// what an earlier one read.
export const WORDS_LEFT_OUT = "(Shown to the user. You are not shown it: it has words from their email.)";

export function withoutStrangersWords(recent: readonly ActionLogEntry[], isStrangers: (tool: string) => boolean): ActionLogEntry[] {
  const strangers = (row: ActionLogEntry): boolean => row.tool !== null && isStrangers(row.tool);
  return recent.map((row) => {
    if (!strangers(row) && !recent.some((other) => strangers(other) && other.instruction === row.instruction)) return row;
    return { ...row, arguments: strangers(row) ? row.arguments : null, result: row.result === null ? null : WORDS_LEFT_OUT };
  });
}

// The turns a planning call is sent: the previous one, and up to EARLIER_TURNS_MAX before it.
//
// The previous turn is the last row the user was in front of, unless it is older than
// `maxAgeMs` (M32) or `withheld` says the model must not see it; a timestamp that cannot be read
// is not judged stale. Earlier turns go only with a previous one: a follow-up to nothing is not
// one. Moved here from the planner at M38b, unchanged, so that the island's history thread can
// mark the turns a follow-up can use by calling the same code the planner does.
export function followUpTurns(
  recent: readonly ActionLogEntry[],
  now: number,
  maxAgeMs: number,
  withheld: (entry: ActionLogEntry) => boolean,
): { previous: ActionLogEntry | null; earlier: ActionLogEntry[] } {
  const last = recent.at(-1) ?? null;
  const stale = last !== null && now - Date.parse(last.ts) > maxAgeMs;
  const previous = last !== null && (stale || withheld(last)) ? null : last;
  const earlier = previous === null ? [] : selectEarlierTurns(recent, previous, now, maxAgeMs, withheld);
  return { previous, earlier };
}

// From the recent rows (oldest first, as ActionLog.getRecent gives them), the turns before
// `previous`:
//   - only rows strictly BEFORE `previous` in the list, and none of the steps of `previous`'s own
//     instruction (a chain's earlier steps are the same turn, not an earlier one);
//   - one row per turn: consecutive rows with the same instruction are a chain's steps, and the
//     last of them stands for the turn;
//   - none older than `maxAgeMs` before `now` (the previous turn's own age rule, M32), and none
//     whose timestamp cannot be read;
//   - none that `withheld` says must not be shown to the model (the refusal kinds the previous
//     turn already leaves out, for the same reasons);
//   - at most EARLIER_TURNS_MAX, the most recent ones, returned oldest first.
export function selectEarlierTurns(
  recent: readonly ActionLogEntry[],
  previous: ActionLogEntry,
  now: number,
  maxAgeMs: number,
  withheld: (entry: ActionLogEntry) => boolean,
): ActionLogEntry[] {
  const at = recent.lastIndexOf(previous);
  const before = (at >= 0 ? recent.slice(0, at) : []).slice();
  // Drop the previous instruction's own earlier steps.
  while (before.length > 0 && before[before.length - 1]!.instruction === previous.instruction) before.pop();

  const turns: ActionLogEntry[] = [];
  for (let i = 0; i < before.length; i += 1) {
    const row = before[i]!;
    const next = before[i + 1];
    if (next !== undefined && next.instruction === row.instruction) continue; // a chain step
    turns.push(row);
  }

  return turns
    .filter((row) => {
      const ts = Date.parse(row.ts);
      return Number.isFinite(ts) && now - ts <= maxAgeMs && !withheld(row);
    })
    .slice(-EARLIER_TURNS_MAX);
}
