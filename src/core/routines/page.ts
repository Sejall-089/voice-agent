import { fieldsOf, localNow, nextInWords, pastInWords, scheduleInWords, slotInWords, type LocalNow, type ScheduleFields } from "./schedule.ts";
import { sendsInWords } from "./draft.ts";
import type { Routine, RoutineRun, RunOutcome } from "./RoutineStore.ts";

// What the Routines page shows of one routine (M47e). Main writes every word here, so the page works nothing out.

export interface RoutineItem {
  id: string;
  what: string;
  // "Every weekday at 9:00 AM"
  schedule: string;
  // "tomorrow at 9:00 AM", or null while paused and when it is over.
  next: string | null;
  // "Asks you before each Slack message", or null when it only looks things up.
  asks: string | null;
  paused: boolean;
  // The last run in words, and whether it is something for her to do.
  last: { text: string; needsYou: boolean } | null;
  // For the fields of an edit.
  when: ScheduleFields;
}

// What the page sends for an edit. Main checks all of it (draft.ts).
export interface RoutineEditFields {
  what: string;
  when: ScheduleFields;
}

export type RoutineReply = { ok: true } | { ok: false; sentence: string };

export const WAITING_FOR_YOU = "Waiting for your yes in the notch";
export const RUNNING_NOW = "Running now";

const ENDED: Readonly<Record<Exclude<RunOutcome, "running">, string>> = {
  done: "done",
  failed: "it didn't work",
  cancelled: "cancelled",
  expired: "it waited for your yes for a day, and nothing was sent",
  replaced: "replaced by the next run before you answered",
  interrupted: "cut off when the app closed",
  missed: "skipped, because the app wasn't running then",
  "over-limit": "skipped, because this month's spending limit was reached",
  "still-running": "skipped, because the run before it was still going",
};

export function lastInWords(run: RoutineRun, now: LocalNow, waiting: boolean): { text: string; needsYou: boolean } {
  if (waiting) return { text: WAITING_FOR_YOU, needsYou: true };
  if (run.outcome === "running") return { text: RUNNING_NOW, needsYou: false };
  // A missed one was written down on a later day: its own day is in its slot.
  const [date = "", time = ""] = run.slot.split(" ");
  const at = localNow(run.at);
  const when =
    run.outcome === "missed"
      ? pastInWords(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), now)
      : pastInWords(at.date, at.minutes, now);
  return { text: `Last run: ${when}, ${ENDED[run.outcome]}`, needsYou: false };
}

// In the middle of a sentence.
const inside = (when: string): string => when.replace(/^(Today|Tomorrow|Next)/, (word) => word.toLowerCase());

// What quitting loses, or null when nothing is due.
export function quittingLoses(next: string | null, now: LocalNow): string | null {
  return next === null ? null : `Your next routine is ${/^\d/.test(slotInWords(next, now)) ? "on " : ""}${inside(slotInWords(next, now))}, and it won't run while Voice Agent is closed.`;
}

export function routineItem(
  routine: Routine,
  now: LocalNow,
  runs: { last: RoutineRun | null; hasRun: (slot: string) => boolean; waiting: boolean },
): RoutineItem {
  const { schedule } = routine;
  const sends = sendsInWords(routine.sends);
  const next = nextInWords(routine, now, runs.hasRun);
  return {
    id: routine.id,
    what: routine.what,
    schedule: scheduleInWords(schedule),
    next: next === null ? null : inside(next),
    asks: sends === null ? null : `Asks you before each ${sends}`,
    paused: routine.paused,
    last: runs.last === null ? null : lastInWords(runs.last, now, runs.waiting),
    when: fieldsOf(schedule),
  };
}
