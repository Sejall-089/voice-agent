// What her own words must say before a routine is made of them (M47d). Judged in code, on the words as she gave them,
// because the model that chose `createRoutine` may have squeezed "every hour" or "tomorrow at 9" into days and a time.

export const NOT_REPEATING = "A routine repeats, at one time on the days you choose, like every weekday at 9.";
export const TOO_OFTEN = "A routine runs at most once a day. I can't do every hour yet.";
export const TOO_RARE = "A routine runs on days of the week. I can't do every month or every other week yet.";
export const TWO_TIMES = "A routine has one time of day. Ask for one now, and another for the other time.";
export const NOT_HER_WORDS = "I couldn't tell what the routine should do. Say it all in one sentence, like: every weekday at 9, tell me the top AI news.";

const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const TOO_OFTEN_WORDS = /\b(?:hourly|every (?:\S+ )?(?:hours?|minutes?|mins?|seconds?)|every half (?:an )?hour|each (?:hour|minute)|(?:twice|two times|three times) (?:a|per|every) day)\b/;
const TOO_RARE_WORDS = /\b(?:monthly|yearly|annually|quarterly|fortnightly|biweekly|(?:every|each) (?:month|year|quarter|fortnight|other (?:day|week|month|year)|(?:\S+ )?(?:weeks|months|years|days)|second (?:day|week|month))|(?:first|second|third|fourth|last|1st|2nd|3rd|\d{1,2}th) (?:\S+ )?(?:day )?of (?:the|each|every) month)\b/;
const REPEATING = new RegExp(
  `\\b(?:daily|weekly|weekdays|weekends|(?:${DAY})s|(?:mornings|afternoons|evenings|nights)|(?:every|each) (?:single )?(?:day|week|weekday|weekend|working day|work day|morning|afternoon|evening|night|noon|midnight|${DAY}|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun))\\b`,
);
const CLOCK = "(?:\\d{1,2}(?::\\d{2})?(?: ?[ap]\\.?m\\.?)?|noon|midnight)";
const TWO_CLOCKS = new RegExp(`\\bat ${CLOCK},? and (?:at |again at )?${CLOCK}(?!\\S)`);

// Null when her words ask for something a routine can be, else what to tell her.
export function whyNotARoutine(instruction: string): string | null {
  const words = instruction.toLowerCase().replace(/\s+/g, " ").trim();
  if (TOO_OFTEN_WORDS.test(words)) return TOO_OFTEN;
  if (TOO_RARE_WORDS.test(words)) return TOO_RARE;
  if (!REPEATING.test(words)) return NOT_REPEATING;
  return TWO_CLOCKS.test(words) ? TWO_TIMES : null;
}

// --- Which of her words are saved ---
//
// The model proposes a cut of her sentence. The voice model often leaves the schedule in, or drops a word that mattered
// ("standup in ten minutes" became "standup": the M47 eval), and with a transcript it may not have the very words. So its
// cut is taken only when nothing but the schedule is missing from it, and otherwise code makes the cut. Either way what is
// saved is hers alone: a word of the model's own, or one from the clipboard, the screen or a page, can't get in.

const NAMED = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const SHORT = "(?:mon|tues?|wed|thurs?|thu|fri|sat|sun)";
const PART = "(?:morning|afternoon|evening|night)";
const AND = "(?:\\s*,\\s*(?:and\\s+)?|\\s+(?:and|or|&)\\s+)(?:on\\s+|every\\s+|each\\s+)?";
const RANGE = `(?:from\\s+)?${NAMED}\\s*(?:to|through|until|till|-)\\s*${NAMED}`;
const listOf = (one: string): string => `${one}(?:${AND}${one})*`;
const REPEAT = `(?:(?:every|each)\\s+(?:single\\s+)?(?:${RANGE}|${listOf(`(?:${NAMED}|(?:week|working\\s+|work\\s+)?day|weekend|week|${PART}|noon|midnight|${SHORT})`)})(?:\\s+${PART})?|${RANGE}|(?:on\\s+)?${listOf(`(?:${NAMED}s|weekdays|weekends|${PART}s)`)}|daily)`;
const HOUR_WORD = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
const MINUTE_WORD = "(?:(?:twenty|thirty|forty|fifty)(?:[\\s-]five)?|oh\\s+five|five|ten|fifteen)";
const TIME = `(?:(?:half\\s+past|quarter\\s+(?:past|to))\\s+(?:\\d{1,2}|${HOUR_WORD})|\\d{1,2}(?:[:.]\\d{2})?|${HOUR_WORD}(?:\\s+${MINUTE_WORD})?|noon|midnight)(?:\\s*[ap]\\.?m\\b\\.?|\\s+o['’]?clock)?(?:\\s+(?:in\\s+the\\s+${PART}|at\\s+night))?`;
const AT = `(?:at|around|by)\\s+${TIME}`;
const GAP = "(?:\\s*,\\s*|\\s+)(?:please\\s*,?\\s*)?";
const edges = (pattern: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, "giu");
const WHEN = edges(`${AT}${GAP}${REPEAT}|${REPEAT}(?:${GAP}${AT})?`);
const REPEATS = edges(REPEAT);
const AT_A_TIME = edges(AT);
const HAS_TIME = new RegExp(`(?:${AT})$|^(?:${AT})`, "iu");
const OPENING = /^(?:[\s,:;.–-]|(?:please|hey|ok(?:ay)?|(?:can|could|would) you|i(?:['’]d like| want| would like) you to|(?:make|create|add|set up|save) (?:me )?an? (?:new )?routine(?: (?:to|that|which|for))?)(?=[\s,:;.–-]|$))+/iu;
const CLOSING = /(?:[\s,:;–-]|(?<=[\s,])please)+(?=[?.!]*$)/iu;

const tidy = (text: string): string => text.replace(OPENING, "").replace(CLOSING, "").replace(/\s+/g, " ").replace(/ ([,?.!])/g, "$1").trim();

// Her sentence with its one schedule taken out. Null when there isn't exactly one, or a time could be either the
// schedule's or part of what is to be done ("every weekday post standup at 10 to #social").
export function withoutSchedule(instruction: string): string | null {
  const found = [...instruction.matchAll(WHEN)];
  const when = found[0];
  if (when === undefined || found.length !== 1) return null;
  let left = tidy(`${instruction.slice(0, when.index)} ${instruction.slice(when.index + when[0].length)}`);
  if (!HAS_TIME.test(when[0])) {
    const times = [...left.matchAll(AT_A_TIME)];
    const time = times[0];
    if (times.length > 1) return null;
    if (time !== undefined) {
      const [before, after] = [tidy(left.slice(0, time.index)), tidy(left.slice(time.index + time[0].length))];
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
  ("every each single on at in the and or to from through until till by around o clock oclock am pm a m p half past quarter oh daily " +
    "please hey ok okay can could would you i d want like make create add set up save an new routine that which for tell me").split(" "),
);
const DAY_OR_PART = new RegExp(`^(?:${NAMED}s?|${SHORT}|days?|weeks?|weekdays?|weekends?|working|work|${PART}s?|noon|midnight)$`);
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15,
  twenty: 20, thirty: 30, forty: 40, fifty: 50,
};

function onlyScheduleMissing(what: string, instruction: string, time: string): boolean {
  const [hour = NaN, minute = NaN] = time.split(":").map(Number);
  const inTheTime = new Set([hour, hour % 12 || 12, minute, Math.floor(minute / 10) * 10, minute % 10]);
  const kept = tokens(what);
  return tokens(instruction).every((word) => {
    const at = kept.indexOf(word);
    if (at !== -1) return kept.splice(at, 1).length === 1;
    const number = /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[word];
    if (number !== undefined) return inTheTime.has(number);
    return MAY_GO.has(word.replace(/^(\d+)(?=[ap]m$)/, "")) || DAY_OR_PART.test(word);
  });
}

// The words to save, from the model's cut of what she said or from code's. Null: tell her to say it again. `time`: the model's.
export function whatToSave(what: string, instruction: string, time: string): string | null {
  // "Every morning, what do I have every day this week?" has two, and one of them stays.
  const repeats = (text: string): number => [...text.matchAll(REPEATS)].length;
  if (repeats(what) < repeats(instruction) && isHerWords(what, instruction) && onlyScheduleMissing(what, instruction, time)) return what;
  return withoutSchedule(instruction);
}
