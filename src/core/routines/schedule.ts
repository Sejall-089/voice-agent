// When a routine runs (M47b): the weekdays she chose and one time of day, on this PC's own clock.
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

export interface Schedule {
  // At least one, no repeats, in week order from Monday (`readDays`).
  days: readonly Weekday[];
  // Minutes after midnight, 0 to 1439.
  time: number;
}

// The clock on the wall.
export interface LocalNow {
  // "2026-12-28"
  date: string;
  weekday: Weekday;
  // Minutes after midnight.
  minutes: number;
}

const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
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

// --- In words ---

export function timeInWords(time: number): string {
  const hours = Math.floor(time / 60);
  return `${hours % 12 === 0 ? 12 : hours % 12}:${two(time % 60)} ${hours < 12 ? "AM" : "PM"}`;
}

export function daysInWords(days: readonly Weekday[]): string {
  const has = (day: Weekday): boolean => days.includes(day);
  if (WEEK.every(has)) return "Every day";
  if (days.length === 5 && !has(0) && !has(6)) return "Every weekday";
  const names = WEEK.filter(has).map((day) => NAMES[day]);
  const last = names.pop() ?? "";
  return `Every ${names.length === 0 ? last : `${names.join(", ")} and ${last}`}`;
}

// "09:00": what `readTime` reads back.
export function timeOfDay(time: number): string {
  return `${two(Math.floor(time / 60))}:${two(time % 60)}`;
}

// "Every weekday at 9:00 AM"
export function scheduleInWords(schedule: Schedule): string {
  return `${daysInWords(schedule.days)} at ${timeInWords(schedule.time)}`;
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

// Today's slot, once its time has come: whether it has already run is the store's to say. Only ever today's: a run
// missed yesterday is `missedSlot`'s, and never runs.
export function dueSlot(routine: Timed, now: LocalNow): string | null {
  const { schedule } = routine;
  if (routine.paused || !schedule.days.includes(now.weekday) || now.minutes < schedule.time) return null;
  const slot = slotAt(now.date, schedule.time);
  return slot > routine.activeFrom ? slot : null;
}

// The latest slot before today, for the page's "missed" line, or null when it had none.
export function missedSlot(routine: Timed, now: LocalNow): string | null {
  if (routine.paused) return null;
  for (let back = 1; back <= 7; back += 1) {
    if (!routine.schedule.days.includes(((now.weekday - back + 7) % 7) as Weekday)) continue;
    const slot = slotAt(moveDate(now.date, -back), routine.schedule.time);
    return slot > routine.activeFrom ? slot : null;
  }
  return null;
}

// How late a run starting now is, in minutes. A tick is up to 30 seconds after the time, and a run may wait for another
// routine's: that is not late.
export const LATE_AFTER_MINUTES = 5;
export function isLate(schedule: Schedule, now: LocalNow): boolean {
  return now.minutes - schedule.time > LATE_AFTER_MINUTES;
}

export function lateNote(schedule: Schedule): string {
  return `Late: this was for ${timeInWords(schedule.time)}.`;
}

// "Today at 9:00 AM", "Tomorrow at 9:00 AM", "Monday at 9:00 AM", or null while paused. `ranToday`: today's slot is taken.
export function nextInWords(routine: Timed, now: LocalNow, ranToday: boolean): string | null {
  if (routine.paused) return null;
  const { schedule } = routine;
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const day = ((now.weekday + ahead) % 7) as Weekday;
    if (!schedule.days.includes(day)) continue;
    if (ahead === 0 && (ranToday || slotAt(now.date, schedule.time) <= routine.activeFrom)) continue;
    const when = ahead === 0 ? "Today" : ahead === 1 ? "Tomorrow" : ahead === 7 ? `Next ${NAMES[day]}` : NAMES[day];
    return `${when} at ${timeInWords(schedule.time)}`;
  }
  return null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

// "today at 9:00 AM", "yesterday at 10:00 PM", "Tuesday at 9:00 AM", "3 Dec at 9:00 AM": a time that has been.
export function pastInWords(date: string, time: number, now: LocalNow): string {
  const back = [0, 1, 2, 3, 4, 5, 6].find((days) => moveDate(now.date, -days) === date);
  const day =
    back === 0 ? "today"
    : back === 1 ? "yesterday"
    : back !== undefined ? NAMES[(now.weekday - back + 7) % 7]
    : `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
  return `${day} at ${timeInWords(time)}`;
}

// Under the question of a run that waited: when its message was written.
export function preparedNote(preparedAt: number, now: number): string {
  const then = localNow(preparedAt);
  const days = then.date === localNow(now).date ? "" : "yesterday ";
  return `Prepared ${days}at ${timeInWords(then.minutes)}.`;
}

// Calendar days only, in UTC, where every day has 24 hours.
function moveDate(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
}
