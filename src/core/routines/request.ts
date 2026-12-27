import { MONTH_NAMES, moveDate, NAMES, weekdayOf, type LocalNow, type Schedule } from "./schedule.ts";

// What her own words must say before a routine is made of them (M47d; hours, months, other weeks and "tomorrow" since part 2).
//
// Judged in code, on the words as she gave them, because the model that chose `createRoutine` may have squeezed "every hour"
// or "on the 1st" into something else. The model works out the days and the times; code says what KIND of schedule she asked
// for (`whatSheAsked`) and refuses a schedule of another kind (`agrees`).

export const NO_WHEN = "Say when, like: every weekday at 9, every hour from 9 to 5, or tomorrow at 9.";
export const TOO_OFTEN = "A routine runs every hour at most.";
export const TOO_RARE = "A routine can repeat by the hour, by days of the week, or by the month. It can't do every other day, or once a year.";
export const ONE_DAY_A_MONTH = "A routine has one day of the month. Ask for one now, and another for the other day.";
export const WHEN_UNCLEAR = "I didn't get when it should run. Say it like: every weekday at 9, every hour from 9 to 5, or on the 1st of every month at 10.";
export const NOT_HER_WORDS = "I couldn't tell what the routine should do. Say it all in one sentence, like: every weekday at 9, tell me the top AI news.";

// --- How people say a schedule ---
//
// Spaces are `\s+` throughout, so a sentence is read as it was given. Every pattern is used through `edges`.

const NAMED = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const SHORT = "(?:mon|tues?|wed|thurs?|thu|fri|sat|sun)";
const PART = "(?:morning|afternoon|evening|night)";
const AND = "(?:\\s*,\\s*(?:and\\s+)?|\\s+(?:and|or|&)\\s+)(?:on\\s+|every\\s+|each\\s+)?";
const RANGE = `(?:from\\s+)?${NAMED}\\s*(?:to|through|until|till|-)\\s*${NAMED}`;
const listOf = (one: string): string => `${one}(?:${AND}${one})*`;
const DAYS = `(?:${RANGE}|${listOf(`(?:${NAMED}|(?:week|working\\s+|work\\s+)?day|weekend|week|${PART}|noon|midnight|${SHORT})`)})`;
const PLURALS = listOf(`(?:${NAMED}s|weekdays|weekends|${PART}s)`);
const REPEAT = `(?:(?:every|each)\\s+(?:single\\s+)?${DAYS}(?:\\s+${PART})?|${RANGE}|(?:on\\s+)?${PLURALS}|daily|weekly)`;

const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const COUNT = `(?:\\d{1,2}|${NUMBERS.join("|")})`;
const UNITS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"];
const ORDINAL_WORDS = [
  ...UNITS, "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth",
  "twentieth", ...UNITS.map((unit) => `twenty-${unit}`), "thirtieth", "thirty-first",
];
// The longest first, so "twenty-first" isn't read as "first".
const ORDINAL = `(?:\\d{1,2}(?:st|nd|rd|th)|${[...ORDINAL_WORDS].reverse().map((word) => word.replace("-", "[\\s-]")).join("|")}|last)`;

const MINUTE_WORD = "(?:(?:twenty|thirty|forty|fifty)(?:[\\s-]five)?|oh\\s+five|five|ten|fifteen)";
const TIME = `(?:(?:half\\s+past|quarter\\s+(?:past|to))\\s+${COUNT}|\\d{1,2}(?:[:.]\\d{2})?|(?:${NUMBERS.join("|")})(?:\\s+${MINUTE_WORD})?|noon|midnight)(?:\\s*[ap]\\.?m\\b\\.?|\\s+o['’]?clock)?(?:\\s+(?:in\\s+the\\s+${PART}|at\\s+night))?`;
// "at 9", "at 9 and 5", "at 9, 12 and at 5". A comma alone starts something else: "at 9, 5 tips for sleep".
const AT = `(?:at|around|by)\\s+${TIME}(?:(?:\\s*,\\s*${TIME})*\\s*,?\\s+and\\s+(?:again\\s+)?(?:at\\s+)?${TIME}(?!\\s+(?:more|other)))?`;
const FROM_TO = `(?:from|between)\\s+${TIME}\\s*(?:to|until|till|through|and|-)\\s*${TIME}`;

const HOURLY = `(?:hourly|(?:every|each)\\s+(?:single\\s+)?(?:(?:${COUNT}|other|second)\\s+)?hours?)`;
const COUNTED = `(?:twice|${COUNT}\\s+times)\\s+(?:a|per|each|every)\\s+day`;
const ON_DAYS = `(?:\\s+on\\s+(?:${PLURALS}|${listOf(NAMED)}))?`;
const NTH_WEEK = "(?:other|second|third|fourth|2|two|3|three|4|four|2nd|3rd|4th)";
const WEEKS = `(?:(?:every|each)\\s+(?:${NTH_WEEK}\\s+(?:weeks?${ON_DAYS}|${NAMED})|fortnight${ON_DAYS})|(?:fortnightly|bi-?weekly)${ON_DAYS})`;
const MONTH_DAY = `(?:the\\s+)?${ORDINAL}(?:\\s+(?:${NAMED}|day))?`;
const MONTHLY = `(?:(?:(?:on|every|each)\\s+)?${MONTH_DAY}\\s+(?:of|in)\\s+(?:the|each|every)\\s+month|(?:(?:every|each)\\s+month|monthly)(?:\\s+on\\s+${MONTH_DAY})?)`;
const REPEATER = `(?:${MONTHLY}|${WEEKS}|${HOURLY}|${COUNTED}|${REPEAT})`;

const MONTH = `(?:${MONTH_NAMES.map((name) => `${name.slice(0, 3)}(?:${name.slice(3)})?`).join("|")})`;
const DATED = `(?:(?:the\\s+)?(?:\\d{1,2}|${ORDINAL})\\s+(?:of\\s+)?${MONTH}|${MONTH}\\s+(?:the\\s+)?(?:${ORDINAL}|\\d{1,2})(?!:))`;
// Never "tomorrow's weather": whose it is, not when.
const ONE_DAY = `(?:(?:just\\s+)?once\\s+)?(?:the\\s+day\\s+after\\s+tomorrow|tomorrow(?!['’]s)(?:\\s+${PART})?|today(?!['’]s)|tonight(?!['’]s)|this\\s+${PART}|(?:(?:on|this|next)\\s+)+(?:the\\s+)?(?:${NAMED}(?!['’]s)(?:\\s+${PART})?|${DATED}|${ORDINAL}(?=\\s*(?:,|at\\b)))|${DATED})(?:\\s+in\\s+the\\s+${PART})?`;

const GAP = "(?:\\s*,\\s*|\\s+)(?:please\\s*,?\\s*)?";
const edges = (pattern: string, flags = "giu"): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, flags);
// One schedule: its days and its times, said together.
const together = (days: string): RegExp => edges(`(?:(?:${AT}|${FROM_TO})${GAP})?${days}(?:${GAP}(?:${days}|${AT}|${FROM_TO}))*`);
const WHEN = { repeats: together(REPEATER), once: together(ONE_DAY) };
const AT_A_TIME = edges(AT);

const has = (pattern: string, words: string): boolean => edges(pattern, "iu").test(words);
const all = (pattern: string | RegExp, words: string): RegExpMatchArray[] => [...words.matchAll(typeof pattern === "string" ? edges(pattern) : pattern)];

// --- What kind she asked for ---

export interface Asked {
  kind: "week" | "month" | "once";
  // Every how many weeks.
  weeks: number;
  // Every how many hours, or null when it isn't by the hour.
  hours: number | null;
  // How many times a day, when it isn't.
  runs: number;
  // "At 5 PM, tell me a joke": a time first and no day beside it. What is left of her words, which is what to do.
  todo?: string;
}

const TOO_OFTEN_WORDS = "(?:every|each)\\s+(?:(?:\\S+\\s+)?(?:minutes?|mins?|seconds)|second(?!\\s+(?:\\S+day|day|week|month|year|hour)))|every\\s+half\\s+(?:an\\s+)?hour|half[\\s-]hourly";
const TOO_RARE_WORDS =
  "yearly|annually|quarterly|(?:every|each)\\s+(?:(?:other|second|third|\\d+(?:st|nd|rd|th))\\s+(?:day|month|year)|year|quarter|(?:\\S+\\s+)?(?:months|years|days)|(?:\\d{2,}|[5-9]|five|six|seven|eight|nine|ten|twelve|few)\\s+weeks)|(?:weekday|working\\s+day|work\\s+day|business\\s+day)\\s+of\\s+(?:the|each|every)\\s+month";
const TWO_DAYS_A_MONTH = `${ORDINAL}\\s*(?:,|,?\\s+and|&)\\s+(?:on\\s+)?(?:the\\s+)?${ORDINAL}(?:\\s+day)?\\s+(?:of|in)\\s+(?:the|each|every)\\s+month|month(?:ly)?\\s+on\\s+(?:the\\s+)?${ORDINAL}\\s*(?:,|,?\\s+and|&)\\s+(?:the\\s+)?${ORDINAL}`;

const numberOf = (word: string): number => {
  const text = word.toLowerCase().replace(/\s/g, "-");
  if (/^\d/.test(text)) return parseInt(text, 10);
  const ordinal = ORDINAL_WORDS.indexOf(text) + 1;
  return ordinal > 0 ? ordinal : text === "other" ? 2 : NUMBERS.indexOf(text) + 1;
};

// How many times of day the most of them said together has: "at 9 and 5" is two.
function timesSaid(words: string): number {
  const clocks = all(AT, words).map(([at]) => all(TIME, at).length);
  const parts = all(`(?:every|each|in\\s+the)\\s+${PART}s?(?:${AND}${PART}s?)+`, words).map(([said]) => all(`${PART}s?`, said).length);
  return Math.max(1, ...clocks, ...parts);
}

// What her words ask for, or what to tell her when a routine can't be that.
export function whatSheAsked(instruction: string): Asked | string {
  if (has(TOO_OFTEN_WORDS, instruction)) return TOO_OFTEN;
  if (has(TOO_RARE_WORDS, instruction)) return TOO_RARE;
  if (has(TWO_DAYS_A_MONTH, instruction)) return ONE_DAY_A_MONTH;
  const hour = all(HOURLY, instruction)[0]?.[0];
  const counted = all(COUNTED, instruction)[0]?.[0];
  const asked: Asked = {
    kind: "week",
    weeks: 1,
    hours: hour === undefined ? null : numberOf(/(\S+)\s+hours?$/iu.exec(hour)?.[1]?.replace(/^(?:every|each|single)$/iu, "one") ?? "one"),
    runs: counted === undefined ? timesSaid(instruction) : /^twice/iu.test(counted) ? 2 : numberOf(counted.split(/\s/)[0]!),
  };
  if (has(MONTHLY, instruction)) return { ...asked, kind: "month" };
  const weeks = all(WEEKS, instruction)[0]?.[0];
  if (weeks !== undefined) return { ...asked, weeks: /fortnight|bi-?weekly/iu.test(weeks) ? 2 : numberOf(weeks.split(/\s+/)[1]!) };
  if (has(REPEATER, instruction)) return asked;
  const first = timeFirst(instruction);
  if (first !== null) return { ...asked, kind: "once", runs: all(TIME, first.at).length, todo: first.todo };
  // One day, and a time for it: "what's on tomorrow?" asks about a day, and has none.
  return has(ONE_DAY, instruction) && (has(AT, instruction) || has(`${PART}|tonight`, instruction)) ? { ...asked, kind: "once" } : NO_WHEN;
}

const DO_IT =
  "tell|give|show|remind|find|get|read|check|look|search|summari[sz]e|open|launch|start|close|play|pause|resume|stop|mute|unmute|turn|set|post|send|share|write|say";

// "At 5 PM, tell me what's on tomorrow": the time, and after it what to do, days in it included. "At 9 tomorrow, tell me…" has a day of its own.
function timeFirst(instruction: string): { at: string; todo: string } | null {
  const said = instruction.replace(OPENING, "");
  const at = all(AT_A_TIME, said)[0];
  if (at === undefined || at.index !== 0 || /^by\b/iu.test(said)) return null;
  const todo = tidy(said.slice(at[0].length));
  return startsWithAnAct(todo) ? { at: at[0], todo } : null;
}

// The date of a time with no day: today while it is still to come, else tomorrow.
export const nextDateOf = (times: readonly number[], now: LocalNow): string => (times[0]! > now.minutes ? now.date : moveDate(now.date, 1));

// "What's on tomorrow" at 5 PM asks about a day; "post hello tomorrow" at 5 PM could mean either one, and is left to the model's date.
const LOOKS_UP = "tell|give|show|find|get|read|check|look|search|summari[sz]e";

// The date her words settle by themselves, or null: the next time of "at 5 PM, tell me…", and "today" or "tomorrow" when that is the one day she named.
export function dateSaid(asked: Asked, instruction: string, times: readonly number[], now: LocalNow): string | null {
  if (asked.todo !== undefined) {
    const either = has(`${ONE_DAY}|${NAMED}|today|tomorrow`, asked.todo) && !new RegExp(`^(?:${LOOKS_UP})(?![\\p{L}\\p{N}])`, "iu").test(asked.todo);
    return either ? null : nextDateOf(times, now);
  }
  const days = all(ONE_DAY, instruction).map(([day]) => day);
  if (days.length !== 1) return null;
  return [now.date, moveDate(now.date, 1), moveDate(now.date, 2)].find((date) => has("today|tonight|tomorrow|this", days[0]!) && isThatDay(days[0]!, date, now)) ?? null;
}

const startsWithAnAct = (text: string): boolean => new RegExp(`^(?:${DO_IT})(?![\\p{L}\\p{N}])`, "iu").test(text);

// "Today at 1:48 PM, tell me the weather in Pune": a day and a time first, then something to do. Not now, whatever the model makes of
// it: live, the voice model did the thing at once, 3 times in 3 (part 2, F3). "At 5 PM, tell me…" too. Only this order, since "what's on tomorrow at 9?", "tell me the
// weather tomorrow at 9" and "add a meeting tomorrow at 9" are for now.
export function isForLater(instruction: string): boolean {
  if (timeFirst(instruction) !== null) return true;
  const said = instruction.replace(OPENING, "");
  const when = all(WHEN.once, said)[0];
  if (when === undefined || when.index !== 0) return false;
  const timed = has(AT, when[0]) || (has("tomorrow", when[0]) && has(PART, when[0]));
  return timed && startsWithAnAct(said.slice(when.index + when[0].length).replace(OPENING, ""));
}

// "Every day at 7", "every hour from 10 to 4": all seven days, with no day named anywhere. The voice model sometimes leaves the
// days out of these (the part 2 eval), and her words say them.
export const saysEveryDay = (instruction: string, { kind, weeks }: Asked): boolean =>
  kind === "week" && weeks === 1 && !has(`${NAMED}s?|${SHORT}|(?:week|work|working\\s+|business\\s+)days?|weekends?|weeks?|weekly`, instruction);

// Is this the kind of schedule she asked for?
export function agrees(asked: Asked, { rule, times }: Schedule, instruction: string, now: LocalNow): boolean {
  const { hours, runs } = asked;
  const spaced = times.every((time, i) => i === 0 || time - times[i - 1]! === (hours ?? 0) * 60);
  if (hours === null ? times.length !== runs : times.length < 2 || !spaced) return false;
  switch (rule.kind) {
    case "week":
      return asked.kind === "week" && rule.every === asked.weeks;
    case "month":
    case "nth": {
      if (asked.kind !== "month") return false;
      const said = all(MONTHLY, instruction).flatMap(([monthly]) => all(ORDINAL, monthly)).map(([ordinal]) => ordinal.toLowerCase());
      const number = (n: number, last: number): boolean => said.some((one) => (one === "last" ? n === last : numberOf(one) === n));
      if (rule.kind === "nth") return number(rule.nth, 5) && has(NAMES[rule.weekday], instruction);
      return (number(rule.day, 31) || (said.length === 0 && rule.day === 1)) && !has(`${ORDINAL}\\s+${NAMED}\\s+(?:of|in)`, instruction);
    }
    case "once":
      if (asked.todo !== undefined) return rule.date === nextDateOf(times, now);
      return asked.kind === "once" && all(ONE_DAY, instruction).some(([day]) => isThatDay(day, rule.date, now));
  }
}

function isThatDay(said: string, date: string, now: LocalNow): boolean {
  if (has("day\\s+after\\s+tomorrow", said)) return date === moveDate(now.date, 2);
  if (has("tomorrow", said)) return date === moveDate(now.date, 1);
  if (has(`today|tonight|this\\s+${PART}`, said)) return date === now.date;
  const month = all(MONTH, said)[0]?.[0].slice(0, 3).toLowerCase();
  const day = all(`${ORDINAL}|\\d{1,2}`, said)[0]?.[0];
  if (day !== undefined) {
    const sameMonth = month === undefined ? date <= moveDate(now.date, 31) : MONTH_NAMES[Number(date.slice(5, 7)) - 1]!.toLowerCase().startsWith(month);
    return sameMonth && numberOf(day) === Number(date.slice(8));
  }
  return has(NAMES[weekdayOf(date)], said) && date <= moveDate(now.date, 14);
}

// --- Which of her words are saved ---
//
// The model proposes a cut of her sentence. The voice model often leaves the schedule in, or drops a word that mattered
// ("standup in ten minutes" became "standup": the M47 eval), and with a transcript it may not have the very words. So its
// cut is taken only when nothing but the schedule is missing from it, and otherwise code makes the cut. Either way what is
// saved is hers alone: a word of the model's own, or one from the clipboard, the screen or a page, can't get in.

const OPENING = /^(?:[\s,:;.–-]|(?:please|hey|ok(?:ay)?|(?:can|could|would) you|i(?:['’]d like| want| would like) you to|(?:make|create|add|set up|save) (?:me )?an? (?:new )?routine(?: (?:to|that|which|for))?)(?=[\s,:;.–-]|$))+/iu;
const CLOSING = /(?:[\s,:;–-]|(?<=[\s,])please)+(?=[?.!]*$)/iu;

const tidy = (text: string): string => text.replace(OPENING, "").replace(CLOSING, "").replace(/\s+/g, " ").replace(/ ([,?.!])/g, "$1").trim();

// Her sentence with its one schedule taken out. Null when there isn't exactly one, or a time could be either the
// schedule's or part of what is to be done ("every weekday post standup at 10 to #social").
export function withoutSchedule(instruction: string, once = false): string | null {
  const found = all(once ? WHEN.once : WHEN.repeats, instruction);
  const when = found[0];
  if (when === undefined || found.length !== 1) return null;
  let left = tidy(`${instruction.slice(0, when.index)} ${instruction.slice(when.index! + when[0].length)}`);
  if (!has(`${AT}|${HOURLY}`, when[0])) {
    const times = all(AT_A_TIME, left);
    const time = times[0];
    if (times.length > 1) return null;
    if (time !== undefined) {
      const [before, after] = [tidy(left.slice(0, time.index)), tidy(left.slice(time.index! + time[0].length))];
      if (/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) return null;
      left = tidy(`${before} ${after}`);
    }
  }
  return /[\p{L}\p{N}]/u.test(left) ? left : null;
}

const tokens = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// Is `what` made of her words, in her order?
export function isHerWords(what: string, instruction: string): boolean {
  const wanted = tokens(what);
  if (wanted.length === 0) return false;
  let at = 0;
  for (const word of tokens(instruction)) if (word === wanted[at]) at += 1;
  return at === wanted.length;
}

// What may be missing from the model's cut: how a schedule is said, and how a request is opened.
const MAY_GO = new Set(
  ("every each single on at in the and or to from through until till by around o clock oclock am pm a m p half past quarter oh daily weekly " +
    "please hey ok okay can could would you i d want like make create add set up save an new routine that which for tell me").split(" "),
);
const DAY_OR_PART = new RegExp(`^(?:${NAMED}s?|${SHORT}|days?|weeks?|weekdays?|weekends?|working|work|${PART}s?|noon|midnight)$`);
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  ...Object.fromEntries(NUMBERS.map((word, i) => [word, i + 1])), fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};

function onlyScheduleMissing(what: string, instruction: string, { rule, times }: Schedule, asked: Asked): boolean {
  // Only what was said together as the schedule: "tomorrow" in "every day at 8, what's on tomorrow?" is not.
  const schedule = new Set(all(asked.kind === "once" ? WHEN.once : WHEN.repeats, instruction).flatMap(([when]) => tokens(when)));
  const numbers = new Set(
    times.flatMap((time) => [Math.floor(time / 60), Math.floor(time / 60) % 12 || 12, time % 60, Math.floor((time % 60) / 10) * 10, time % 10]),
  );
  for (const n of [asked.hours, asked.runs, asked.weeks]) if (n !== null && n > 1) numbers.add(n);
  if (rule.kind === "once") numbers.add(Number(rule.date.slice(8)));
  const kept = tokens(what);
  return tokens(instruction).every((word) => {
    const at = kept.indexOf(word);
    if (at !== -1) return kept.splice(at, 1).length === 1;
    const number = /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[word];
    if (number !== undefined) return numbers.has(number);
    return MAY_GO.has(word.replace(/^(\d+)(?=[ap]m$)/, "")) || DAY_OR_PART.test(word) || (schedule.has(word) && !tokens(what).includes(word));
  });
}

// The words to save, from the model's cut of what she said or from code's. Null: tell her to say it again.
export function whatToSave(what: string, instruction: string, schedule: Schedule, asked: Asked): string | null {
  if (asked.todo !== undefined) return asked.todo;
  const once = asked.kind === "once";
  // "Every morning, what do I have every day this week?" has two, and one of them stays.
  const said = (text: string): number => all(once ? WHEN.once : WHEN.repeats, text).length;
  if (said(what) === said(instruction) - 1 && isHerWords(what, instruction) && onlyScheduleMissing(what, instruction, schedule, asked)) return what;
  return withoutSchedule(instruction, once);
}
