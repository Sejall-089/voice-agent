import { DAY_CODES, localNow, nextInWords, pastInWords, scheduleInWords, timeOfDay, WEEK, type LocalNow } from "./schedule.ts";
import { sendsInWords } from "./draft.ts";
import type { Routine, RoutineRun, RunOutcome } from "./RoutineStore.ts";

// What the Routines page shows of one routine (M47e). Main writes every word here, so the page works nothing out.

export interface RoutineItem {
  id: string;
  what: string;
  // "Every weekday at 9:00 AM"
  schedule: string;
  // "tomorrow at 9:00 AM", or null while paused.
  next: string | null;
  // "Asks you before each Slack message", or null when it only looks things up.
  asks: string | null;
  paused: boolean;
  // The last run in words, and whether it is something for her to do.
  last: { text: string; needsYou: boolean } | null;
  // For the fields of an edit: codes from DAY_CODES, and "HH:MM".
  days: string[];
  time: string;
}

// What the page sends for an edit. Main checks all of it (draft.ts settleDraft).
export interface RoutineEditFields {
  what: string;
  days: string[];
  time: string;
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
  missed: "skipped, because the app wasn't running that day",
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

export function routineItem(
  routine: Routine,
  now: LocalNow,
  runs: { last: RoutineRun | null; ranToday: boolean; waiting: boolean },
): RoutineItem {
  const { schedule } = routine;
  const sends = sendsInWords(routine.sends);
  return {
    id: routine.id,
    what: routine.what,
    schedule: scheduleInWords(schedule),
    next: nextInWords(routine, now, runs.ranToday)?.replace(/^(Today|Tomorrow|Next)/, (word) => word.toLowerCase()) ?? null,
    asks: sends === null ? null : `Asks you before each ${sends}`,
    paused: routine.paused,
    last: runs.last === null ? null : lastInWords(runs.last, now, runs.waiting),
    // Both run Monday to Sunday.
    days: DAY_CODES.filter((_, index) => schedule.days.includes(WEEK[index]!)),
    time: timeOfDay(schedule.time),
  };
}
