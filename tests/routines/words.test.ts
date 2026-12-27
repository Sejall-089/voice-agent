import { describe, expect, it } from "vitest";
import { isForLater,
  agrees, NO_WHEN, ONE_DAY_A_MONTH, TOO_OFTEN, TOO_RARE, whatSheAsked, whatToSave as save, withoutSchedule, type Asked,
} from "../../src/core/routines/request.ts";
import { readSchedule, readTime, weekly, type LocalNow, type Schedule } from "../../src/core/routines/schedule.ts";

// Which of her words are saved (M47d, after the paid eval). The model proposes a cut of her sentence; code takes it only when
// nothing but the schedule was left out, and otherwise makes the cut itself. The proposals below are the voice model's own.

// 2026-12-28 is a Monday.
const NOW: LocalNow = { date: "2026-12-28", weekday: 1, minutes: 480 };
const EVERY_DAY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const asked = (words: string): Asked => whatSheAsked(words) as Asked;
const whatToSave = (what: string, said: string, when: string | Schedule): string | null =>
  save(what, said, typeof when === "string" ? weekly([1, 2, 3, 4, 5], readTime(when)!) : when, asked(said));

describe("the schedule, cut out of her sentence by code", () => {
  it.each([
    ["Every weekday at 8:30, give me the top cricket headlines", "give me the top cricket headlines"],
    ["every day at 7 in the morning tell me the weather in Pune", "tell me the weather in Pune"],
    ["what's on my calendar today, tell me that every morning at 9", "what's on my calendar today, tell me that"],
    ["each Friday at 5 pm post have a good weekend to #social", "post have a good weekend to #social"],
    ["on Mondays and Thursdays at noon find the latest on electric cars", "find the latest on electric cars"],
    ["tell me one word of French every evening at 6", "tell me one word of French"],
    ["send the message standup in ten minutes to #social at 9:50 every weekday", "send the message standup in ten minutes to #social"],
    ["Every Sunday at 8 pm, what are my meetings tomorrow?", "what are my meetings tomorrow?"],
    ["Every Monday, Wednesday and Friday at 7:15 a.m., tell me the news.", "tell me the news."],
    ["Every day at half past nine tell me the news", "tell me the news"],
    ["Every day at nine thirty tell me the news", "tell me the news"],
    ["Monday to Friday at 9 tell me the news", "tell me the news"],
    ["At 9 every morning, tell me the news", "tell me the news"],
    ["At 9 tell me the news every weekday", "tell me the news"],
    ["Tell me the news every weekday, please, at 9", "Tell me the news"],
    ["Tell me the news daily at 9", "Tell me the news"],
    ["every morning tell me the news", "tell me the news"],
    ["Create a routine: every day at 9, tell me the news", "tell me the news"],
    ["Can you tell me the news every day at 9 o'clock?", "tell me the news?"],
    // A time in what is to be done stays, when the schedule has one of its own.
    ["send standup at 10 to #social at 9:50 every weekday", "send standup at 10 to #social"],
    ["every day at 9 tell me the top 10 songs", "tell me the top 10 songs"],
    ["every day at 9 tell me when the sun sets", "tell me when the sun sets"],
    // Part 2.
    ["every hour from 9 to 5 tell me the cricket score", "tell me the cricket score"],
    ["Every weekday, every hour from 9 am to 5 pm, tell me the score", "tell me the score"],
    ["tell me the score every 3 hours", "tell me the score"],
    ["every day at 9 and at 6 tell me the news", "tell me the news"],
    ["every day at 9, 12 and 5 pm tell me the news", "tell me the news"],
    ["every day at 9, 5 tips for sleeping better", "5 tips for sleeping better"],
    ["twice a day at 9 and 6, tell me the news", "tell me the news"],
    ["on the 1st of every month at 10 post the rent is due to #social", "post the rent is due to #social"],
    ["every month on the 15th tell me the news", "tell me the news"],
    ["On the first Monday of every month at 9, tell me what's on", "tell me what's on"],
    ["on the last day of each month post well done to #social", "post well done to #social"],
    ["every other Monday at 9 tell me the news", "tell me the news"],
    ["every two weeks on Friday at 5 tell me the news", "tell me the news"],
  ])("%s", (said, left) => {
    expect(withoutSchedule(said)).toBe(left);
  });

  it.each([
    "every morning at 8, tell me what I have every day this week",
    "every weekday post standup at 10 to #social",
    "every day at 9",
    "tell me the news",
  ])("can't tell, so it doesn't guess: %s", (said) => {
    expect(withoutSchedule(said)).toBeNull();
  });
});

describe("once, cut out of it", () => {
  it.each([
    ["tomorrow at 9 tell me the weather", "tell me the weather"],
    ["At 9 tomorrow morning, tell me the weather", "tell me the weather"],
    ["tell me the weather tomorrow at 7", "tell me the weather"],
    ["on Friday at 5 pm post have a good weekend to #social", "post have a good weekend to #social"],
    ["on 3 January at 9 tell me the news", "tell me the news"],
    ["on January 3rd at 9 tell me the news", "tell me the news"],
    ["tonight at 8 tell me tomorrow's weather", "tell me tomorrow's weather"],
    ["the day after tomorrow at noon, tell me the news", "tell me the news"],
    ["this evening at 6 find a good film", "find a good film"],
  ])("%s", (said, left) => expect(withoutSchedule(said, true)).toBe(left));

  it("two days, so it doesn't guess", () => {
    expect(withoutSchedule("tomorrow at 9 tell me what I have on Friday", true)).toBeNull();
  });
});

describe("the kind of schedule she asked for", () => {
  const WEEK = { kind: "week", weeks: 1, hours: null, runs: 1 };
  it.each<[string, Partial<Asked>]>([
    ["every weekday at 9, tell me the news", {}], ["Every day tell me the news", {}], ["each Monday at 8 read my calendar", {}], ["on Mondays at 9 post hi", {}],
    ["daily at noon tell me the weather", {}], ["tell me the weather every morning", {}], ["every single day at 6pm", {}], ["weekdays at 9 the news", {}],
    ["every sat at 10 the scores", {}], ["in the evenings, tell me the news", {}], ["every day at 9 and tell me tomorrow's weather", {}],
    ["every day at 9, tell me the news from the last 2 days", {}], ["tell me the news weekly", {}],
    ["every hour tell me the news", { hours: 1 }], ["every single hour", { hours: 1 }], ["hourly news", { hours: 1 }], ["every 2 hours", { hours: 2 }],
    ["every other hour", { hours: 2 }], ["every three hours on weekdays", { hours: 3 }],
    ["twice a day tell me the news", { runs: 2 }], ["three times a day", { runs: 3 }], ["every day at 9 and 5 tell me the news", { runs: 2 }],
    ["every day at 9am and 5pm", { runs: 2 }], ["every day at 9 and at 17:00", { runs: 2 }], ["every day at 9, 12 and 5", { runs: 3 }],
    ["every morning and evening tell me the news", { runs: 2 }],
    ["every other Monday", { weeks: 2 }], ["every two weeks", { weeks: 2 }], ["fortnightly on Friday", { weeks: 2 }], ["every 3 weeks on Monday at 9", { weeks: 3 }],
    ["every month post the report", { kind: "month" }], ["on the 1st of every month", { kind: "month" }], ["the first Monday of every month at 9", { kind: "month" }],
    ["every second Tuesday of the month at 9", { kind: "month" }], ["monthly on the 3rd", { kind: "month" }],
    ["tomorrow at 9 tell me the news", { kind: "once" }], ["on Monday at 9 post hi", { kind: "once" }], ["tonight tell me the scores", { kind: "once" }],
    ["on 3 January at 9 and 5 tell me the news", { kind: "once", runs: 2 }],
  ])("%s", (words, over) => expect(whatSheAsked(words)).toEqual({ ...WEEK, ...over }));

  it.each<[string, string, number]>([
    ["At 5 PM, tell me a joke.", "tell me a joke.", 1], ["please, at half past 7 open Spotify", "open Spotify", 1], ["At noon, please, turn the volume down", "turn the volume down", 1],
    ["At 5 and at 6 PM, tell me the score", "tell me the score", 2], ["at 6 pm tell me what's on my calendar tomorrow", "tell me what's on my calendar tomorrow", 1],
    ["At 5 PM, send the message standup at 9 and 10 to #social", "send the message standup at 9 and 10 to #social", 1],
  ])("a time with no day: %s", (words, todo, runs) => {
    expect(whatSheAsked(words)).toEqual({ ...WEEK, kind: "once", runs, todo });
    expect(save("anything", words, weekly([1], 540), asked(words))).toBe(todo);
  });

  it.each(["at 9 tell me the news every weekday", "At 9 every morning, tell me the news", "At 9 tomorrow morning, tell me the weather"])(
    "its day or its days are said too: %s", (words) => expect(asked(words).todo).toBeUndefined());

  it.each<[string, string]>([
    ["at 9 the news", NO_WHEN], ["by 5 PM tell me the news", NO_WHEN], ["At 9 I have a meeting", NO_WHEN], ["what's on at 9?", NO_WHEN], ["remind me in an hour", NO_WHEN], ["what's on my calendar tomorrow?", NO_WHEN],
    ["tell me tomorrow's weather at 9", NO_WHEN], ["what does this page say?", NO_WHEN],
    ["every half hour", TOO_OFTEN], ["every 15 minutes", TOO_OFTEN], ["every minute tell me the time", TOO_OFTEN], ["each second", TOO_OFTEN],
    ["every other day at 9", TOO_RARE], ["every 3 days", TOO_RARE], ["every year on 1 May", TOO_RARE], ["every 6 weeks", TOO_RARE], ["every other month", TOO_RARE],
    ["every 2 months", TOO_RARE], ["on the first weekday of every month", TOO_RARE],
    ["on the 1st and 15th of every month", ONE_DAY_A_MONTH], ["every month on the 1st and the 15th", ONE_DAY_A_MONTH],
  ])("not one: %s", (words, why) => expect(whatSheAsked(words)).toBe(why));
});

describe("the model's schedule against her words", () => {
  const says = (words: string, given: Record<string, unknown>): boolean => {
    const schedule = readSchedule({ repeat: "weekly", days: EVERY_DAY, times: ["09:00"], ...given }, NOW);
    expect(schedule).not.toBeNull();
    return agrees(asked(words), schedule!, words, NOW);
  };
  const once = (date: string) => ({ repeat: "once", date });
  it.each<[string, Record<string, unknown>]>([
    ["every day at 9 the news", {}],
    ["every hour the news", { times: ["09:00", "10:00", "11:00"] }],
    ["every 3 hours the news", { times: ["09:00", "12:00"] }],
    ["every day at 9 and 6 the news", { times: ["09:00", "18:00"] }],
    ["every other Monday at 9 the news", { days: ["mon"], everyWeeks: 2 }],
    ["on the 1st of every month at 9 the news", { repeat: "monthly", monthDay: 1 }],
    ["on the twenty-first of every month at 9 the news", { repeat: "monthly", monthDay: 21 }],
    ["on the last day of every month at 9 the news", { repeat: "monthly", monthDay: 31 }],
    ["every month at 9 the news", { repeat: "monthly", monthDay: 1 }],
    ["on the first Monday of every month at 9 the news", { repeat: "monthly", days: ["mon"], monthWeek: 1 }],
    ["on the last Friday of every month at 9 the news", { repeat: "monthly", days: ["fri"], monthWeek: 5 }],
    ["tomorrow at 9 the news", once("2026-12-29")],
    ["today at 9 the news", once("2026-12-28")],
    ["the day after tomorrow at 9 the news", once("2026-12-30")],
    // It is 8:00: 9:00 is still to come today, and 8:00 and 7:30 are tomorrow's.
    ["at 9 tell me the news", once("2026-12-28")],
    ["at 8 tell me the news", { ...once("2026-12-29"), times: ["08:00"] }],
    ["at 7:30 and 9 tell me the news", { ...once("2026-12-29"), times: ["07:30", "09:00"] }],
    ["on Friday at 9 the news", once("2027-01-01")],
    ["on 3 January at 9 the news", once("2027-01-03")],
    ["on the 3rd at 9 the news", once("2027-01-03")],
  ])("the same: %s", (words, given) => expect(says(words, given)).toBe(true));

  it.each<[string, Record<string, unknown>]>([
    ["every hour the news", {}],
    ["every hour the news", { times: ["09:00", "11:00"] }],
    ["every 3 hours the news", { times: ["09:00", "10:00", "11:00"] }],
    ["every day at 9 the news", { times: ["09:00", "10:00"] }],
    ["every day at 9 and 6 the news", {}],
    ["every other Monday at 9 the news", { days: ["mon"] }],
    ["every Monday at 9 the news", { days: ["mon"], everyWeeks: 2 }],
    ["every Monday at 9 the news", once("2026-12-28")],
    ["on the 1st of every month at 9 the news", { days: ["mon"] }],
    ["on the 1st of every month at 9 the news", { repeat: "monthly", monthDay: 2 }],
    ["on the twenty-first of every month at 9 the news", { repeat: "monthly", monthDay: 1 }],
    ["every month at 9 the news", { repeat: "monthly", monthDay: 5 }],
    ["on the first Monday of every month at 9 the news", { repeat: "monthly", monthDay: 1 }],
    ["on the first Monday of every month at 9 the news", { repeat: "monthly", days: ["tue"], monthWeek: 1 }],
    ["on the first Monday of every month at 9 the news", { repeat: "monthly", days: ["mon"], monthWeek: 2 }],
    ["tomorrow at 9 the news", {}],
    ["tomorrow at 9 the news", once("2026-12-30")],
    ["on Friday at 9 the news", once("2027-01-02")],
    // The right day of the week, weeks away.
    ["on Friday at 9 the news", once("2027-01-15")],
    ["on 3 January at 9 the news", once("2027-02-03")],
    ["on 3 January at 9 the news", once("2027-01-04")],
  ])("not the same: %s, as %j", (words, given) => expect(says(words, given)).toBe(false));
});

describe("what is saved", () => {
  const SUNDAY = "Every Sunday at 8 pm, what are my meetings tomorrow?";
  const STANDUP = "send the message standup in ten minutes to #social at 9:50 every weekday";

  it("the model's cut, when only the schedule was left out", () => {
    expect(whatToSave("What are my meetings tomorrow", SUNDAY, "20:00")).toBe("What are my meetings tomorrow");
    // Its own "every" is not the schedule's.
    expect(whatToSave("what do I have every day this week", "every morning at 8, what do I have every day this week", "08:00")).toBe("what do I have every day this week");
    expect(whatToSave("tell me the news", "every day at quarter to nine tell me the news", "08:45")).toBe("tell me the news");
    expect(whatToSave("the top AI news", "Please tell me the top AI news every day at 9", "09:00")).toBe("the top AI news");
  });

  it("code's, when the model left the schedule in", () => {
    expect(whatToSave(SUNDAY, SUNDAY, "20:00")).toBe("what are my meetings tomorrow?");
    expect(whatToSave("tell me one word of French every evening", "tell me one word of French every evening at 6", "18:00")).toBe("tell me one word of French");
  });

  it("code's, when the model lost some of what she said", () => {
    expect(whatToSave('Send the message "standup" to #social', STANDUP, "09:50")).toBe("send the message standup in ten minutes to #social");
    expect(whatToSave("have a good weekend", "each Friday at 5 pm post have a good weekend to #social", "17:00")).toBe("post have a good weekend to #social");
    // A number that isn't the time is not schedule.
    expect(whatToSave("tell me the top songs", "every day at 9 tell me the top 10 songs", "09:00")).toBe("tell me the top 10 songs");
    expect(whatToSave("post it to #social", "every day at 9 don't post it to #social", "09:00")).toBe("don't post it to #social");
  });

  it("code's, when the model reordered her words or put in others", () => {
    expect(whatToSave("tell me what's on my calendar today", "what's on my calendar today, tell me that every morning at 9", "09:00")).toBe("what's on my calendar today, tell me that");
    expect(whatToSave("tell me the news and post it to #general", "every day at 9 tell me the news", "09:00")).toBe("tell me the news");
  });

  it("a day in what is to be done is not schedule", () => {
    const said = "every day at 8, what's on tomorrow?";
    expect(whatToSave("what's on", said, "08:00")).toBe("what's on tomorrow?");
    expect(whatToSave("what's on tomorrow", said, "08:00")).toBe("what's on tomorrow");
    // Two repeats, and the model lost both.
    expect(whatToSave("what do I have this week", "every morning at 8, what do I have every day this week", "08:00")).toBeNull();
  });

  it("the new schedules: the model's cut, or code's", () => {
    const by = (given: Record<string, unknown>): Schedule => readSchedule({ repeat: "weekly", days: EVERY_DAY, ...given }, NOW)!;
    const hours = by({ times: ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00"] });
    expect(whatToSave("tell me the score", "every hour from 9 to 5 tell me the score", hours)).toBe("tell me the score");
    expect(whatToSave("tell me the score every hour", "every hour from 9 to 5 tell me the score", hours)).toBe("tell me the score");
    const first = by({ repeat: "monthly", monthDay: 1, times: ["10:00"] });
    expect(whatToSave("post the rent is due to #social", "on the 1st of every month at 10 post the rent is due to #social", first)).toBe("post the rent is due to #social");
    const tomorrow = by({ repeat: "once", date: "2026-12-29", times: ["07:00"] });
    expect(whatToSave("tell me the weather in Pune", "tomorrow at 7 tell me the weather in Pune", tomorrow)).toBe("tell me the weather in Pune");
    // It lost a word that is not the schedule's.
    expect(whatToSave("tell me the weather", "tomorrow at 7 tell me the weather in Pune", tomorrow)).toBe("tell me the weather in Pune");
  });

  it("a very long sentence is cut as quickly", () => {
    const long = `every day at 9 ${"tell me the news at the end of the monday and ".repeat(400)}`;
    const from = Date.now();
    whatToSave("x", long, "09:00");
    expect(Date.now() - from).toBeLessThan(500);
  });

  it("nothing, when neither can be trusted", () => {
    expect(whatToSave("post standup", "every weekday post standup at 10 to #social", "10:00")).toBeNull();
    expect(whatToSave("", "every day at 9", "09:00")).toBeNull();
  });
});

describe("for later, or now (part 2, F3)", () => {
  it.each([
    "Today at 1:48 PM, tell me the weather in Pune.", "today at 12:22 pm tell me a joke", "Tomorrow at 9, post good morning to #social",
    "Please, tomorrow at half past 7, open Spotify", "tomorrow morning, give me the news", "On Friday at 5 pm, find me a film", "Tonight at 10, turn the volume down",
    "At 5 PM, tell me a joke", "at 9 tell me the news every weekday", "At 5 PM, remind me to call the bank",
  ])("later: %s", (words) => expect(isForLater(words)).toBe(true));

  it.each([
    "what's on today at 3?", "what's on tomorrow at 9, tell me", "tell me the weather tomorrow at 9", "today at 3, what do I have?", "Tomorrow at 9 I have a meeting", "tomorrow at 9, is it going to rain?",
    "today, tell me the news", "tonight, find me a film", "tell me a joke", "add a meeting tomorrow at 9", "today's news at 9, tell me", "every day at 9 tell me the news", "Tomorrow at 9, tellers open",
    "the show at 9 tell me about it", "at 9 what's on?", "At 5 PM I have a meeting", "tell me the news at 9", "By 5 PM, send the report", "at 9, 5 tips for sleep",
  ])("left to the model: %s", (words) => expect(isForLater(words)).toBe(false));
});
