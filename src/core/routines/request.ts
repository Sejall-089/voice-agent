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

const tokens = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

// Is `what` made of her words, in her order? The model only cuts the schedule out of what she said: a word of its own, or
// one from the clipboard, the screen or a page, is not hers, and what is saved here runs by itself.
export function isHerWords(what: string, instruction: string): boolean {
  const wanted = tokens(what);
  if (wanted.length === 0) return false;
  let at = 0;
  for (const word of tokens(instruction)) if (word === wanted[at]) at += 1;
  return at === wanted.length;
}
