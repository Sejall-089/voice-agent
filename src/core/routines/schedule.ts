// When a routine runs (M47b; more than once a day, by the month, every other week and once only since M47 part 2): a rule that
// picks its days, and one or more times of day, on this PC's own clock.
//
// "IS IT DUE?" IS ASKED OF THE CLOCK ON THE WALL, never of a timer set for 9:00. A PC sleeps, its clock is moved, it
// travels, and daylight saving skips an hour; a check that only compares the date and time now with the routine's own
// is right after all of them. A SLOT is the local date and time a run is for ("2026-12-28 09:00"). A slot runs at most
// once (RoutineStore.claim), which is what makes a clock put back, or a new time zone, unable to run one twice.
//
// Everything here is text built from numbers. Nothing asks Intl: node and electron format dates differently
// (CLAUDE.md, M14).

// 0 is Sunday, as Date.getDay() has it.
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type Rule =
  // These weekdays, every `every` weeks. Weeks start on Monday, and are counted from the one `from` is in.
  // At least one day, no repeats, in week order from Monday (`readDays`).
  | { kind: "week"; days: readonly Weekday[]; every: number; from: string }
  // This day of every month. In a month too short to have it, its last day.
  | { kind: "month"; day: number }
  // The first (1) to fourth (4), or last (5), of a weekday in every month.
  | { kind: "nth"; nth: number; weekday: Weekday }
  // One date, and never again.
  | { kind: "once"; date: string };

export interface Schedule {
  rule: Rule;
  // Minutes after midnight, 0 to 1439: at least one, no repeats, earliest first (`readTimes`).
  times: readonly number[];
}

// Every week on these days.
export function weekly(days: readonly Weekday[], ...times: number[]): Schedule {
  return { rule: { kind: "week", days, every: 1, from: "" }, times };
}

// The clock on the wall.
export interface LocalNow {
  // "2026-12-28"
  date: string;
  weekday: Weekday;
  // Minutes after midnight.
  minutes: number;
}

export const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
] as const;
// The order a week is read out in.
export const WEEK: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];
const DAY_WORDS: Readonly<Record<string, Weekday>> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
export const DAY_CODES: readonly string[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const two = (n: number): string => String(n).padStart(2, "0");

export function localNow(ms: number): LocalNow {
  const at = new Date(ms);
  return {
    date: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`,
    weekday: at.getDay() as Weekday,
    minutes: at.getHours() * 60 + at.getMinutes(),
  };
}

// --- Reading what a model or the page sent ---

// The days, or null when any of it is not a day. Never "the ones I understood": a schedule missing a day she asked for
// must be refused, not saved.
export function readDays(value: unknown): Weekday[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const days = new Set<Weekday>();
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    const word = entry.trim().toLowerCase();
    if (!Object.hasOwn(DAY_WORDS, word)) return null;
    days.add(DAY_WORDS[word] as Weekday);
  }
  return WEEK.filter((day) => days.has(day));
}

// "09:00", "9:05", "23:59", or null. 24-hour only: which half of the day "9" meant is the model's to say, and the
// confirm reads it back as AM or PM.
export function readTime(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours > 23 || minutes > 59 ? null : hours * 60 + minutes;
}

// Runs of one routine are at least this far apart: her call, every hour at most (2026-12-25).
export const LEAST_APART_MINUTES = 60;

// The times, earliest first and once each, or null when any of it is not a time.
export function readTimes(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const times = new Set<number>();
  for (const entry of value) {
    const time = readTime(entry);
    if (time === null) return null;
    times.add(time);
  }
  return [...times].sort((a, b) => a - b);
}

// Is any run less than an hour after the one before it? The last of one day and the first of the next count too.
export function tooClose(times: readonly number[]): boolean {
  if (times.length < 2) return false;
  return times.some((time, i) => (i === 0 ? time + 1440 - times[times.length - 1]! : time - times[i - 1]!) < LEAST_APART_MINUTES);
}

// "2027-02-28", when there is such a day, or null. The voice model often writes the time after it ("2027-02-28T23:55:00+05:30"): taken only when
// that is one of the routine's own `times`, so that a date given in another time zone isn't read as hers.
export function readDate(value: unknown, times: readonly number[] = []): string | null {
  const [, date, clock] = (typeof value === "string" ? /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(value) : null) ?? [];
  if (date === undefined || (clock !== undefined && !times.includes(readTime(clock) ?? -1))) return null;
  const at = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === date ? date : null;
}

// A schedule as a model or the Routines page sends it, and as the page gets it back. Codes from DAY_CODES, "HH:MM", "YYYY-MM-DD".
export interface ScheduleFields {
  repeat: "weekly" | "monthly" | "once";
  // weekly: its days. monthly with `monthWeek`: the one weekday.
  days: string[];
  // weekly: 1 is every week, 2 every other, up to 4.
  everyWeeks: number;
  // monthly: 1 to 31 (the last day), or null when it goes by `monthWeek`: 1 to 4, or 5 for the last.
  monthDay: number | null;
  monthWeek: number | null;
  date: string | null;
  times: string[];
}

const whole = (value: unknown, least: number, most: number): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= least && value <= most ? value : null;

// Null when any part it needs is missing or not what it should be. `was`: the rule being edited, whose weeks go on being
// counted from where they were.
export function readSchedule(given: Readonly<Record<string, unknown>>, now: LocalNow, was: Rule | null = null): Schedule | null {
  const times = readTimes(given["times"]);
  const rule = times === null ? null : readRule(given, times, now, was);
  return times === null || rule === null ? null : { rule, times };
}

function readRule(given: Readonly<Record<string, unknown>>, times: readonly number[], now: LocalNow, was: Rule | null): Rule | null {
  const days = readDays(given["days"]);
  switch (given["repeat"]) {
    case "weekly": {
      const every = given["everyWeeks"] == null ? 1 : whole(given["everyWeeks"], 1, 4);
      if (days === null || every === null) return null;
      if (every === 1) return { kind: "week", days, every, from: "" };
      if (was?.kind === "week" && was.every === every) return { kind: "week", days, every, from: was.from };
      // Counted from its first day still to come.
      const start = times[times.length - 1]! > now.minutes ? now.date : moveDate(now.date, 1);
      return { kind: "week", days, every, from: firstDate({ kind: "week", days, every: 1, from: "" }, start) ?? start };
    }
    case "monthly": {
      if (given["monthWeek"] != null) {
        const nth = whole(given["monthWeek"], 1, 5);
        return nth === null || days?.length !== 1 ? null : { kind: "nth", nth, weekday: days[0]! };
      }
      const day = whole(given["monthDay"], 1, 31);
      return day === null ? null : { kind: "month", day };
    }
    case "once": {
      const date = readDate(given["date"], times);
      return date === null ? null : { kind: "once", date };
    }
    default:
      return null;
  }
}

export function fieldsOf({ rule, times }: Schedule): ScheduleFields {
  // Both run Monday to Sunday.
  const codes = (days: readonly Weekday[]): string[] => DAY_CODES.filter((_, i) => days.includes(WEEK[i]!));
  return {
    repeat: rule.kind === "week" ? "weekly" : rule.kind === "once" ? "once" : "monthly",
    days: rule.kind === "week" ? codes(rule.days) : rule.kind === "nth" ? codes([rule.weekday]) : [],
    everyWeeks: rule.kind === "week" ? rule.every : 1,
    monthDay: rule.kind === "month" ? rule.day : null,
    monthWeek: rule.kind === "nth" ? rule.nth : null,
    date: rule.kind === "once" ? rule.date : null,
    times: times.map(timeOfDay),
  };
}

// --- In words ---

export function timeInWords(time: number): string {
  const hours = Math.floor(time / 60);
  return `${hours % 12 === 0 ? 12 : hours % 12}:${two(time % 60)} ${hours < 12 ? "AM" : "PM"}`;
}

export function daysInWords(days: readonly Weekday[]): string {
  const has = (day: Weekday): boolean => days.includes(day);
  if (WEEK.every(has)) return "Every day";
  if (days.length === 5 && !has(0) && !has(6)) return "Every weekday";
  return `Every ${listInWords(WEEK.filter(has).map((day) => NAMES[day]))}`;
}

// "09:00": what `readTime` reads back.
export function timeOfDay(time: number): string {
  return `${two(Math.floor(time / 60))}:${two(time % 60)}`;
}

const listInWords = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

// "at 9:00 AM", "at 9:00 AM and 6:00 PM", "every hour from 9:00 AM to 5:00 PM", "every 3 hours from ...".
export function timesInWords(times: readonly number[]): string {
  const [first = 0, second = 0] = times;
  const step = second - first;
  const even = times.length > 2 && step % 60 === 0 && times.every((time, i) => i === 0 || time - times[i - 1]! === step);
  if (!even) return `at ${listInWords(times.map(timeInWords))}`;
  const each = step === 60 ? "every hour" : `every ${step / 60} hours`;
  return `${each} from ${timeInWords(first)} to ${timeInWords(times[times.length - 1]!)}`;
}

const ORDINALS = ["first", "second", "third", "fourth", "last"] as const;
const nth = (n: number): string => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

// "28 Dec"
const dayAndMonth = (date: string): string => `${Number(date.slice(8))} ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]!.slice(0, 3)}`;

// "Every weekday at 9:00 AM", "Every other Monday at 9:00 AM, starting 28 Dec", "Once, on Tuesday 29 Dec at 9:00 AM"
export function scheduleInWords({ rule, times }: Schedule): string {
  const at = timesInWords(times);
  // "Every weekday at 9:00 AM", and "Every weekday, every hour from ...".
  const when = at.startsWith("at ") ? ` ${at}` : `, ${at}`;
  switch (rule.kind) {
    case "week": {
      if (rule.every === 1) return `${daysInWords(rule.days)}${when}`;
      const days = daysInWords(rule.days).replace(/^Every /, "");
      const every = rule.every === 2 ? "Every other week" : `Every ${rule.every} weeks`;
      const on = rule.every === 2 && rule.days.length === 1 ? `Every other ${days}` : `${every} on ${days === "day" ? "every day" : days === "weekday" ? "weekdays" : days}`;
      return `${on}${when}, starting ${dayAndMonth(rule.from)}`;
    }
    case "month":
      if (rule.day === 31) return `The last day of every month${when}`;
      return `The ${nth(rule.day)} of every month${rule.day > 28 ? " (or its last day)" : ""}${when}`;
    case "nth":
      return `The ${ORDINALS[rule.nth - 1]} ${NAMES[rule.weekday]} of every month${when}`;
    case "once":
      return `Once, on ${NAMES[weekdayOf(rule.date)]} ${dayAndMonth(rule.date)}${when}`;
  }
}

// How often that is, when it is more than once on a day: what it costs is hers to see before she says yes. Null otherwise.
export function howManyInWords({ rule, times }: Schedule): string | null {
  if (times.length < 2) return null;
  if (rule.kind === "once") return `${times.length} runs.`;
  const daysAMonth = rule.kind === "week" ? (rule.days.length * 30) / (7 * rule.every) : 1;
  return `${times.length} runs on each of those days, about ${Math.round(times.length * daysAMonth)} a month.`;
}

// --- Slots ---

// Zero-padded throughout, so two slots compare as text in the order they happen.
export function slotAt(date: string, time: number): string {
  return `${date} ${timeOfDay(time)}`;
}

// The slot of the minute it is now: what a new, edited or resumed routine starts after.
export function slotNow(now: LocalNow): string {
  return slotAt(now.date, now.minutes);
}

export interface Timed {
  schedule: Schedule;
  paused: boolean;
  // Only slots after this one are its own: when it was saved, last edited, or resumed.
  activeFrom: string;
}

// Is this one of the rule's days?
export function runsOn(rule: Rule, date: string): boolean {
  switch (rule.kind) {
    case "week": {
      if (!rule.days.includes(weekdayOf(date))) return false;
      if (rule.every === 1) return true;
      const weeks = daysBetween(mondayOf(rule.from), mondayOf(date)) / 7;
      return weeks >= 0 && weeks % rule.every === 0;
    }
    case "month":
      return Number(date.slice(8)) === Math.min(rule.day, daysInMonth(date));
    case "nth": {
      if (weekdayOf(date) !== rule.weekday) return false;
      const day = Number(date.slice(8));
      return rule.nth === 5 ? day + 7 > daysInMonth(date) : Math.ceil(day / 7) === rule.nth;
    }
    case "once":
      return date === rule.date;
  }
}

// Today's slots whose time has come, latest first. Only the first is ever run: after a morning asleep an hourly one runs
// once, not five times, and the others are written down as missed. Whether one has already run is the store's to say.
// Only ever today's: a run missed yesterday is `missedSlot`'s, and never runs.
export function dueSlots(routine: Timed, now: LocalNow): string[] {
  const { rule, times } = routine.schedule;
  if (routine.paused || !runsOn(rule, now.date)) return [];
  return times
    .filter((time) => time <= now.minutes)
    .map((time) => slotAt(now.date, time))
    .filter((slot) => slot > routine.activeFrom)
    .reverse();
}

// Further than any rule's next or last day: every fourth week is 28 days, a fifth-week month 35.
const FAR_DAYS = 62;

// The latest slot before today, for the page's "missed" line, or null when it had none.
export function missedSlot(routine: Timed, now: LocalNow): string | null {
  if (routine.paused) return null;
  const { rule, times } = routine.schedule;
  const last = times[times.length - 1]!;
  // A PC can be off for longer than the search below looks back.
  if (rule.kind === "once") return rule.date < now.date && slotAt(rule.date, last) > routine.activeFrom ? slotAt(rule.date, last) : null;
  for (let back = 1; back <= FAR_DAYS; back += 1) {
    const date = moveDate(now.date, -back);
    if (!runsOn(rule, date)) continue;
    return slotAt(date, last) > routine.activeFrom ? slotAt(date, last) : null;
  }
  return null;
}

const minutesOf = (slot: string): number => readTime(slot.slice(11)) ?? 0;

// How late a run starting now is, in minutes. A tick is up to 30 seconds after the time, so one minute is not late. Two are: it was 5 until Sejal
// woke her PC 4 minutes after one was due, and nothing said it was late (part 2, F4).
export const LATE_AFTER_MINUTES = 1;
export function minutesLate(slot: string, now: LocalNow): number {
  const late = now.minutes - minutesOf(slot);
  return late > LATE_AFTER_MINUTES ? late : 0;
}

export function lateNote(slot: string): string {
  return `Late: this was for ${timeInWords(minutesOf(slot))}.`;
}

export function missedInWords(slot: string, now: LocalNow): string {
  return `This was for ${pastInWords(slot.slice(0, 10), minutesOf(slot), now)}, and the app wasn't running. It didn't run.`;
}

// The first date from today on that the rule picks, or null when there is none left.
export function firstDate(rule: Rule, today: string): string | null {
  if (rule.kind === "once") return rule.date >= today ? rule.date : null;
  for (let ahead = 0; ahead <= FAR_DAYS; ahead += 1) if (runsOn(rule, moveDate(today, ahead))) return moveDate(today, ahead);
  return null;
}

// The next slot it will run at, or null while paused and when none is left. `taken`: has that slot been dealt with?
export function nextSlot(routine: Timed, now: LocalNow, taken: (slot: string) => boolean): string | null {
  if (routine.paused) return null;
  const { rule, times } = routine.schedule;
  const due = dueSlots(routine, now)[0];
  for (let date = firstDate(rule, now.date); date !== null; date = firstDate(rule, moveDate(date, 1))) {
    const ahead = daysBetween(now.date, date);
    const time = times.find((time) => {
      const slot = slotAt(date!, time);
      // One whose time has just come is still next until its run is claimed.
      return slot > routine.activeFrom && (ahead > 0 || time > now.minutes || slot === due) && !taken(slot);
    });
    if (time !== undefined) return slotAt(date, time);
    // A clock put back can leave every slot of a day taken. Far enough ahead there is nothing to say.
    if (ahead > 366) return null;
  }
  return null;
}

// "Today at 9:00 AM", "Tomorrow at 9:00 AM", "Monday at 9:00 AM", "1 Feb at 9:00 AM".
export function slotInWords(slot: string, now: LocalNow): string {
  const date = slot.slice(0, 10);
  const ahead = daysBetween(now.date, date);
  const day = NAMES[weekdayOf(date)];
  const when = ahead === 0 ? "Today" : ahead === 1 ? "Tomorrow" : ahead < 7 ? day : ahead === 7 ? `Next ${day}` : dayAndMonth(date);
  return `${when} at ${timeInWords(minutesOf(slot))}`;
}

export function nextInWords(routine: Timed, now: LocalNow, taken: (slot: string) => boolean): string | null {
  const slot = nextSlot(routine, now, taken);
  return slot === null ? null : slotInWords(slot, now);
}

// A once-only routine whose last time has come: it never runs again.
export function isOver({ rule, times }: Schedule, now: LocalNow): boolean {
  return rule.kind === "once" && slotAt(rule.date, times[times.length - 1]!) <= slotNow(now);
}

// "today at 9:00 AM", "yesterday at 10:00 PM", "Tuesday at 9:00 AM", "3 Dec at 9:00 AM": a time that has been.
export function pastInWords(date: string, time: number, now: LocalNow): string {
  const back = [0, 1, 2, 3, 4, 5, 6].find((days) => moveDate(now.date, -days) === date);
  const day =
    back === 0 ? "today"
    : back === 1 ? "yesterday"
    : back !== undefined ? NAMES[(now.weekday - back + 7) % 7]
    : dayAndMonth(date);
  return `${day} at ${timeInWords(time)}`;
}

// Under the question of a run that waited: when its message was written.
export function preparedNote(preparedAt: number, now: number): string {
  const then = localNow(preparedAt);
  const days = then.date === localNow(now).date ? "" : "yesterday ";
  return `Prepared ${days}at ${timeInWords(then.minutes)}.`;
}

// Calendar days only, in UTC, where every day has 24 hours.
export function moveDate(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
}

export function weekdayOf(date: string): Weekday {
  return new Date(`${date}T00:00:00Z`).getUTCDay() as Weekday;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const mondayOf = (date: string): string => moveDate(date, -((weekdayOf(date) + 6) % 7));

function daysInMonth(date: string): number {
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();
}
