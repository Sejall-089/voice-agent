import { UserFixableError } from "../errors.ts";
import { CALENDAR_CHANGES } from "./menu.ts";
import { MAX_ROUTINES, ROUTINE_WORDS_MAX } from "./RoutineStore.ts";
import { readDays, readTime, type Schedule } from "./schedule.ts";

// A routine on its way to being saved: from her words by `createRoutine`, or from the Routines page. Both come through
// `settleDraft`, so nothing is saved that was not checked.

export interface RoutineDraft {
  what: string;
  schedule: Schedule;
  // What the check found its words need to send. Never an argument, a model's or the page's.
  sends: readonly string[];
}

export type RoutineCheck = { ok: true; sends: readonly string[] } | { ok: false; sentence: string };

export type RoutineSaved = { ok: true; next: string | null } | { ok: false; sentence: string };

// The app's routines as a tool or the page sees them (main/routines/).
export interface RoutineKeeper {
  full(): boolean;
  // Plan these words as a run would, and run nothing. Throws when the model can't be reached.
  check(what: string): Promise<RoutineCheck>;
  save(draft: RoutineDraft): RoutineSaved;
}

export const NO_ROUTINES_HERE = "Routines aren't available here.";
export const TOO_MANY = `You have ${MAX_ROUTINES} routines, which is the most there can be. Delete one on the Routines page first.`;
export const TOO_LONG = `That is too long for a routine. Keep it under ${ROUTINE_WORDS_MAX} characters.`;
export const NO_WORDS = "Say what the routine should do.";
export const NO_TIME = "I didn't get which days, or what time. Say them, like: every weekday at 9.";

// "Add a meeting called standup every Monday at 9" (the M47 eval): the voice model made a routine of it, and the check let it
// through, since the model answers it with a question. Every Monday it would have asked nobody when the meeting is.
const ADDS_AN_EVENT =
  /^(?:please )?(?:add|create|schedule|book|set up|put|make|arrange) (?:(?:a|an|the|my|our|new|weekly|daily|team|recurring|repeating|calendar) )*(?:meeting|event|appointment)\b/i;

// Throws a UserFixableError with the sentence for her. `isNew`: an edit doesn't need room for one more.
export async function settleDraft(
  keeper: Pick<RoutineKeeper, "full" | "check">,
  given: { what: unknown; days: unknown; time: unknown },
  isNew: boolean,
): Promise<RoutineDraft> {
  const days = readDays(given.days);
  const time = readTime(given.time);
  if (days === null || time === null) throw new UserFixableError(NO_TIME);
  const what = typeof given.what === "string" ? given.what.replace(/\s+/g, " ").trim() : "";
  if (what === "") throw new UserFixableError(NO_WORDS);
  if (what.length > ROUTINE_WORDS_MAX) throw new UserFixableError(TOO_LONG);
  if (ADDS_AN_EVENT.test(what)) throw new UserFixableError(CALENDAR_CHANGES);
  if (isNew && keeper.full()) throw new UserFixableError(TOO_MANY);
  const checked = await keeper.check(what);
  if (!checked.ok) throw new UserFixableError(checked.sentence);
  return { what, schedule: { days, time }, sends: checked.sends };
}

const SENDS_IN_WORDS: Readonly<Record<string, string>> = {
  sendMessage: "Slack message",
  linear__create_issue: "new Linear issue",
  github__create_issue: "new GitHub issue",
};

// "Slack message and each new Linear issue", after "before each". Null when it only looks things up.
export function sendsInWords(sends: readonly string[]): string | null {
  return sends.length === 0 ? null : sends.map((name) => SENDS_IN_WORDS[name] ?? "message").join(" and each ");
}

// "It will ask you before each Slack message.", or null.
export function asksInWords(sends: readonly string[]): string | null {
  const each = sendsInWords(sends);
  return each === null ? null : `It will ask you before each ${each}.`;
}
