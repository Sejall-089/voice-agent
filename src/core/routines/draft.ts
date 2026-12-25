import { UserFixableError } from "../errors.ts";
import { CALENDAR_CHANGES } from "./menu.ts";
import { MAX_ROUTINES, MAX_RUNS_A_DAY, ROUTINE_WORDS_MAX } from "./RoutineStore.ts";
import { TOO_OFTEN } from "./request.ts";
import { isOver, moveDate, readSchedule, tooClose, type LocalNow, type Rule, type Schedule } from "./schedule.ts";

// A routine on its way to being saved: from her words by `createRoutine`, or from the Routines page. Both come through
// `settleDraft`, so nothing is saved that was not checked.

export interface RoutineDraft {
  what: string;
  schedule: Schedule;
  // What the check found its words need to send. Never an argument, a model's or the page's.
  sends: readonly string[];
  // And whether they need her screen: a run then waits for her Start.
  needsYou: boolean;
  // Its check used no tool at all: each run is an answer in words, or a sentence saying it can't.
  onlyWords: boolean;
}

export type RoutineCheck = { ok: true; sends: readonly string[]; needsYou: boolean; onlyWords: boolean } | { ok: false; sentence: string };

export type RoutineSaved = { ok: true; next: string | null } | { ok: false; sentence: string };

// The app's routines as a tool or the page sees them (main/routines/).
export interface RoutineKeeper {
  // The clock on the wall, which "tomorrow" is counted from.
  now(): LocalNow;
  // What stops one with this schedule being saved, or null. `editing`: the id of the one it takes the place of.
  noRoom(schedule: Schedule, editing: string | null): string | null;
  // Plan these words as a run would, and run nothing. Throws when the model can't be reached.
  check(what: string): Promise<RoutineCheck>;
  save(draft: RoutineDraft): RoutineSaved;
}

export const NO_ROUTINES_HERE = "Routines aren't available here.";
export const TOO_MANY = `You have ${MAX_ROUTINES} routines, which is the most there can be. Delete one on the Routines page first.`;
export const TOO_LONG = `That is too long for a routine. Keep it under ${ROUTINE_WORDS_MAX} characters.`;
export const NO_WORDS = "Say what the routine should do.";
export const NO_TIME = "I didn't get which days, or what time. Say them, like: every weekday at 9.";
export const TOO_MANY_RUNS = `Your routines would run more than ${MAX_RUNS_A_DAY} times a day, which is the most there can be. Choose fewer times, or delete one on the Routines page first.`;
export const PASSED = "That time has already passed. Say a later one.";
export const TOO_FAR = "That is more than a year away. Choose a sooner date.";

// "Add a meeting called standup every Monday at 9" (the M47 eval): the voice model made a routine of it, and the check let it
// through, since the model answers it with a question. Every Monday it would have asked nobody when the meeting is.
const ADDS_AN_EVENT =
  /^(?:please )?(?:add|create|schedule|book|set up|put|make|arrange) (?:(?:a|an|the|my|our|new|weekly|daily|team|recurring|repeating|calendar) )*(?:meeting|event|appointment)\b/i;

// The schedule a model or the page sent, or a UserFixableError with the sentence for her.
export function settleSchedule(given: Readonly<Record<string, unknown>>, now: LocalNow, was: Rule | null = null): Schedule {
  const schedule = readSchedule(given, now, was);
  if (schedule === null) throw new UserFixableError(NO_TIME);
  if (tooClose(schedule.times)) throw new UserFixableError(TOO_OFTEN);
  if (isOver(schedule, now)) throw new UserFixableError(PASSED);
  if (schedule.rule.kind === "once" && schedule.rule.date > moveDate(now.date, 366)) throw new UserFixableError(TOO_FAR);
  return schedule;
}

// Throws a UserFixableError with the sentence for her.
export async function settleDraft(
  keeper: Pick<RoutineKeeper, "noRoom" | "check">,
  given: { what: unknown; schedule: Schedule },
  editing: string | null,
): Promise<RoutineDraft> {
  const what = typeof given.what === "string" ? given.what.replace(/\s+/g, " ").trim() : "";
  if (what === "") throw new UserFixableError(NO_WORDS);
  if (what.length > ROUTINE_WORDS_MAX) throw new UserFixableError(TOO_LONG);
  if (ADDS_AN_EVENT.test(what)) throw new UserFixableError(CALENDAR_CHANGES);
  const full = keeper.noRoom(given.schedule, editing);
  if (full !== null) throw new UserFixableError(full);
  const checked = await keeper.check(what);
  if (!checked.ok) throw new UserFixableError(checked.sentence);
  return { what, schedule: given.schedule, sends: checked.sends, needsYou: checked.needsYou, onlyWords: checked.onlyWords };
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

export const ONLY_WORDS = "It will only answer in words: it won't look anything up or do anything.";

// "It will ask you before each Slack message.", or null when it runs with nobody there.
export function asksInWords({ sends, needsYou, onlyWords }: Pick<RoutineDraft, "sends" | "needsYou"> & { onlyWords?: boolean }): string | null {
  if (onlyWords) return ONLY_WORDS;
  const each = sendsInWords(sends);
  if (!needsYou) return each === null ? null : `It will ask you before each ${each}.`;
  return `It will wait for you to press Start${each === null ? "" : `, and ask you before each ${each}`}.`;
}
