import { describe, expect, it } from "vitest";
import {
  daysInWords, dueSlots, fieldsOf, firstDate, howManyInWords, isOver, lateNote, localNow, minutesLate, missedInWords, missedSlot, nextInWords, readDate,
  readDays, readSchedule, readTime, readTimes, runsOn, scheduleInWords, slotNow, timeInWords, timesInWords, tooClose, weekly,
} from "../../src/core/routines/schedule.ts";
import type { LocalNow, Rule, Schedule, Timed, Weekday } from "../../src/core/routines/schedule.ts";

// When a routine is due (M47b, and part 2). Every expected string is written out by hand: none is asked of the runtime.
// 2026-12-28 is a Monday.

const at = (date: string, weekday: Weekday, time: string): LocalNow => {
  const [hours, minutes] = time.split(":").map(Number);
  return { date, weekday, minutes: hours! * 60 + minutes! };
};
const monday = (time: string): LocalNow => at("2026-12-28", 1, time);
const NINE = 9 * 60;
const HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17].map((hour) => hour * 60);
const on = (schedule: Schedule, over: Partial<Timed> = {}): Timed => ({ schedule, paused: false, activeFrom: "2026-12-01 10:00", ...over });
const weekdays = on(weekly([1, 2, 3, 4, 5], NINE));
const hourly = on(weekly([1, 2, 3, 4, 5], ...HOURS));
const never = (): boolean => false;

describe("reading a schedule", () => {
  it("takes days in any order and case, once each, from Monday", () => {
    expect(readDays(["Fri", "mon", "MON", "sun"])).toEqual([1, 5, 0]);
  });
  it("refuses the whole list when any of it is not a day", () => {
    for (const bad of [[], ["mon", "someday"], ["monday"], ["mon", 2], "mon", null, ["constructor"]]) expect(readDays(bad)).toBeNull();
  });
  it("takes 24-hour times only", () => {
    expect([readTime("09:00"), readTime("9:05"), readTime("0:00"), readTime("23:59")]).toEqual([540, 545, 0, 1439]);
    for (const bad of ["24:00", "9:60", "9", "9 am", "9:00 PM", "", null, 540, "-1:00"]) expect(readTime(bad)).toBeNull();
  });
  it("takes several times, earliest first and once each, and refuses them all for one that isn't", () => {
    expect(readTimes(["18:00", "09:00", "9:00"])).toEqual([540, 1080]);
    for (const bad of [[], ["09:00", "soon"], "09:00", null]) expect(readTimes(bad)).toBeNull();
  });
  it("takes a date there is", () => {
    expect(readDate("2028-02-29")).toBe("2028-02-29");
    for (const bad of ["2027-02-29", "2027-13-01", "tomorrow", "2027-1-1", null, 20270101]) expect(readDate(bad)).toBeNull();
    // As the voice model wrote it, 2026-12-27.
    expect(readDate("2026-12-27T23:55:00+05:30", [1435])).toBe("2026-12-27");
    // The same moment in UTC, and a time that isn't the routine's.
    for (const bad of ["2026-12-27T18:25:00Z", "2026-12-27T09:00:00+05:30", "2026-12-27T23:55:00 or so", "2027-02-29T23:55"]) expect(readDate(bad, [1435])).toBeNull();
  });
  it("less than an hour apart is too close, over midnight too", () => {
    expect([[540], [540, 600], [0, 1380]].map(tooClose)).toEqual([false, false, false]);
    expect([[540, 599], [540, 1080, 1100], [0, 1381]].map(tooClose)).toEqual([true, true, true]);
  });

  const read = (given: Record<string, unknown>, now = monday("08:00"), was: Rule | null = null) => readSchedule({ times: ["09:00"], ...given }, now, was)?.rule ?? null;
  it("each kind, and back to the fields it came from", () => {
    const kinds: Record<string, unknown>[] = [
      { repeat: "weekly", days: ["mon", "fri"], everyWeeks: 1, monthDay: null, monthWeek: null, date: null, times: ["09:00", "18:30"] },
      { repeat: "weekly", days: ["mon"], everyWeeks: 2, monthDay: null, monthWeek: null, date: null, times: ["09:00"] },
      { repeat: "monthly", days: [], everyWeeks: 1, monthDay: 31, monthWeek: null, date: null, times: ["09:00"] },
      { repeat: "monthly", days: ["tue"], everyWeeks: 1, monthDay: null, monthWeek: 5, date: null, times: ["09:00"] },
      { repeat: "once", days: [], everyWeeks: 1, monthDay: null, monthWeek: null, date: "2026-12-29", times: ["09:00"] },
    ];
    for (const fields of kinds) expect(fieldsOf(readSchedule(fields, monday("08:00"))!)).toEqual(fields);
  });
  it("refuses one with a part missing or out of range", () => {
    for (const bad of [
      {}, { repeat: "yearly" }, { repeat: "weekly" }, { repeat: "weekly", days: ["mon"], everyWeeks: 5 }, { repeat: "weekly", days: ["mon"], everyWeeks: 0 },
      { repeat: "weekly", days: ["mon"], everyWeeks: 1.5 }, { repeat: "monthly" }, { repeat: "monthly", monthDay: 32 }, { repeat: "monthly", monthDay: 0 },
      { repeat: "monthly", monthWeek: 1 }, { repeat: "monthly", monthWeek: 1, days: ["mon", "tue"] }, { repeat: "monthly", monthWeek: 6, days: ["mon"] },
      { repeat: "once" }, { repeat: "once", date: "tomorrow" }, { repeat: "weekly", days: ["mon"], times: [] },
    ]) expect(read(bad), JSON.stringify(bad)).toBeNull();
  });
  it("every other week is counted from its first day still to come, and an edit doesn't move it", () => {
    const other = { repeat: "weekly", days: ["mon"], everyWeeks: 2 };
    expect(read(other)).toMatchObject({ from: "2026-12-28" });
    expect(read(other, monday("09:00"))).toMatchObject({ from: "2027-01-04" });
    const was = read(other)!;
    expect(read({ ...other, days: ["tue"] }, at("2027-01-05", 2, "08:00"), was)).toMatchObject({ days: [2], from: "2026-12-28" });
    expect(read({ ...other, everyWeeks: 3 }, at("2027-01-05", 2, "08:00"), was)).toMatchObject({ from: "2027-01-11" });
  });
});

describe("a schedule in words", () => {
  it.each([
    [0, "12:00 AM"], [5, "12:05 AM"], [540, "9:00 AM"], [719, "11:59 AM"], [720, "12:00 PM"], [785, "1:05 PM"], [1439, "11:59 PM"],
  ])("%i minutes is %s", (time, words) => expect(timeInWords(time)).toBe(words));

  it.each<[Weekday[], string]>([
    [[1, 2, 3, 4, 5, 6, 0], "Every day"],
    [[1, 2, 3, 4, 5], "Every weekday"],
    // Five days that are not the working week.
    [[1, 2, 3, 4, 6], "Every Monday, Tuesday, Wednesday, Thursday and Saturday"],
    [[6, 0], "Every Saturday and Sunday"],
    [[1], "Every Monday"],
  ])("%j is %s", (days, words) => expect(daysInWords(days)).toBe(words));

  it.each<[number[], string]>([
    [[540], "at 9:00 AM"],
    [[540, 1080], "at 9:00 AM and 6:00 PM"],
    [[540, 720, 1080], "at 9:00 AM, 12:00 PM and 6:00 PM"],
    [HOURS, "every hour from 9:00 AM to 5:00 PM"],
    [[540, 720, 900], "every 3 hours from 9:00 AM to 3:00 PM"],
    // Even, and not by the hour.
    [[540, 630, 720], "at 9:00 AM, 10:30 AM and 12:00 PM"],
  ])("%j is %s", (times, words) => expect(timesInWords(times)).toBe(words));

  const [NEW_YEAR, OTHER]: [Rule, Rule] = [{ kind: "once", date: "2027-01-01" }, { kind: "week", days: [1], every: 2, from: "2026-12-28" }];
  it.each<[Rule, string]>([
    [weekdays.schedule.rule, "Every weekday at 9:00 AM"],
    [OTHER, "Every other Monday at 9:00 AM, starting 28 Dec"],
    [{ kind: "week", days: [1, 4], every: 2, from: "2026-12-28" }, "Every other week on Monday and Thursday at 9:00 AM, starting 28 Dec"],
    [{ kind: "week", days: [1, 2, 3, 4, 5], every: 3, from: "2026-12-28" }, "Every 3 weeks on weekdays at 9:00 AM, starting 28 Dec"],
    [{ kind: "month", day: 1 }, "The 1st of every month at 9:00 AM"],
    [{ kind: "month", day: 12 }, "The 12th of every month at 9:00 AM"],
    [{ kind: "month", day: 23 }, "The 23rd of every month at 9:00 AM"],
    [{ kind: "month", day: 30 }, "The 30th of every month (or its last day) at 9:00 AM"],
    [{ kind: "month", day: 31 }, "The last day of every month at 9:00 AM"],
    [{ kind: "nth", nth: 1, weekday: 1 }, "The first Monday of every month at 9:00 AM"],
    [{ kind: "nth", nth: 5, weekday: 5 }, "The last Friday of every month at 9:00 AM"],
    [NEW_YEAR, "Once, on Friday 1 Jan at 9:00 AM"],
  ])("%j is %s", (rule, words) => expect(scheduleInWords({ rule, times: [NINE] })).toBe(words));

  it("by the hour, and how many runs that is", () => {
    expect(scheduleInWords(hourly.schedule)).toBe("Every weekday, every hour from 9:00 AM to 5:00 PM");
    // 9 a day, 5 days in 7, 30 days.
    expect(howManyInWords(hourly.schedule)).toBe("9 runs on each of those days, about 193 a month.");
    expect(howManyInWords({ rule: OTHER, times: [540, 1080] })).toBe("2 runs on each of those days, about 4 a month.");
    expect(howManyInWords({ rule: { kind: "month", day: 1 }, times: [540, 1080] })).toBe("2 runs on each of those days, about 2 a month.");
    expect(howManyInWords({ rule: NEW_YEAR, times: [540, 1080] })).toBe("2 runs.");
    expect(howManyInWords(weekdays.schedule)).toBeNull();
  });
});

describe("which days", () => {
  const days = (rule: Rule, from: string, count: number): string[] => {
    const found: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const date = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      if (runsOn(rule, date)) found.push(date);
    }
    return found;
  };
  it("every other week, over a new year, and not before its first", () => {
    const rule: Rule = { kind: "week", days: [1, 0], every: 2, from: "2026-12-28" };
    // Weeks start on Monday: the Sunday is the end of the same week.
    expect(days(rule, "2026-12-13", 42)).toEqual(["2026-12-28", "2027-01-03", "2027-01-11", "2027-01-17"]);
  });
  it("the 31st is a short month's last day", () => {
    expect(days({ kind: "month", day: 31 }, "2027-01-15", 90)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
    expect(days({ kind: "month", day: 30 }, "2028-01-15", 60)).toEqual(["2028-01-30", "2028-02-29"]);
  });
  it("the first and the last Friday", () => {
    expect(days({ kind: "nth", nth: 1, weekday: 5 }, "2027-01-01", 60)).toEqual(["2027-01-01", "2027-02-05"]);
    expect(days({ kind: "nth", nth: 5, weekday: 5 }, "2027-01-01", 60)).toEqual(["2027-01-29", "2027-02-26"]);
    expect(days({ kind: "nth", nth: 2, weekday: 1 }, "2027-01-01", 60)).toEqual(["2027-01-11", "2027-02-08"]);
  });
  it("one date, and none after it", () => {
    expect(days({ kind: "once", date: "2027-01-01" }, "2026-12-01", 90)).toEqual(["2027-01-01"]);
    expect(firstDate({ kind: "once", date: "2027-01-01" }, "2027-01-02")).toBeNull();
    expect(firstDate({ kind: "month", day: 31 }, "2027-02-28")).toBe("2027-02-28");
  });
});

describe("is it due?", () => {
  const due = (routine: Timed, now: LocalNow): string | null => dueSlots(routine, now)[0] ?? null;
  it("not a minute before, then from its minute to the end of the day", () => {
    expect(due(weekdays, monday("08:59"))).toBeNull();
    for (const time of ["09:00", "11:00", "23:59"]) expect(due(weekdays, monday(time))).toBe("2026-12-28 09:00");
  });
  it("by the hour: the latest first, and the ones before it behind", () => {
    expect(dueSlots(hourly, monday("11:10"))).toEqual(["2026-12-28 11:00", "2026-12-28 10:00", "2026-12-28 09:00"]);
    expect(dueSlots({ ...hourly, activeFrom: "2026-12-28 10:00" }, monday("11:10"))).toEqual(["2026-12-28 11:00"]);
  });
  it("never on a day she didn't choose", () => {
    expect(due(weekdays, at("2026-12-27", 0, "10:00"))).toBeNull();
  });
  it("the next morning asks for that day's slot, never yesterday's", () => {
    expect(due(weekdays, at("2026-12-29", 2, "08:00"))).toBeNull();
    expect(due(weekdays, at("2026-12-29", 2, "09:30"))).toBe("2026-12-29 09:00");
  });
  it("made, edited or resumed after today's time: not until the next one", () => {
    expect(due({ ...weekdays, activeFrom: "2026-12-28 09:30" }, monday("10:00"))).toBeNull();
    // Made in the very minute it names.
    expect(due({ ...weekdays, activeFrom: "2026-12-28 09:00" }, monday("09:00"))).toBeNull();
    expect(due({ ...weekdays, activeFrom: "2026-12-28 08:59" }, monday("09:00"))).toBe("2026-12-28 09:00");
  });
  it("paused: never", () => expect(due({ ...weekdays, paused: true }, monday("09:00"))).toBeNull());
  it("a time daylight saving skipped is due at the next minute there is", () => {
    // 01:59 is followed by 03:00.
    expect(due(on(weekly([1], 150)), monday("03:00"))).toBe("2026-12-28 02:30");
  });
});

describe("the run that was missed", () => {
  it("is the latest slot before today, over a weekend and a month's end", () => {
    expect(missedSlot(weekdays, monday("08:00"))).toBe("2026-12-25 09:00");
    expect(missedSlot(weekdays, at("2027-01-01", 5, "08:00"))).toBe("2026-12-31 09:00");
    expect(missedSlot(hourly, monday("08:00"))).toBe("2026-12-25 17:00");
  });
  it("a weekly one finds last week's, on its own day too", () => {
    expect(missedSlot(on(weekly([1], NINE)), monday("08:00"))).toBe("2026-12-21 09:00");
  });
  it("a once-only one is found however long the PC was off, and said in words", () => {
    const once = on({ rule: { kind: "once", date: "2026-12-28" }, times: [NINE] });
    const muchLater = at("2027-06-01", 2, "08:00");
    expect(missedSlot(once, monday("23:59"))).toBeNull();
    expect(missedSlot(once, muchLater)).toBe("2026-12-28 09:00");
    expect(missedSlot({ ...once, activeFrom: "2026-12-28 09:00" }, muchLater)).toBeNull();
    expect(missedInWords("2026-12-28 09:00", at("2026-12-29", 2, "08:00"))).toBe("This was for yesterday at 9:00 AM, and the app wasn't running. It didn't run.");
  });
  it("none before it was made, and none while paused", () => {
    expect(missedSlot({ ...weekdays, activeFrom: "2026-12-25 09:00" }, monday("08:00"))).toBeNull();
    expect(missedSlot({ ...weekdays, paused: true }, monday("08:00"))).toBeNull();
  });
});

describe("late, next, and over", () => {
  it("more than five minutes after its time is late", () => {
    expect([minutesLate("2026-12-28 09:00", monday("09:05")), minutesLate("2026-12-28 09:00", monday("09:06"))]).toEqual([0, 6]);
    expect(lateNote("2026-12-28 09:00")).toBe("Late: this was for 9:00 AM.");
  });
  it("says when it runs next", () => {
    const ran = (slot: string): boolean => slot === "2026-12-28 09:00";
    expect(nextInWords(weekdays, monday("08:00"), never)).toBe("Today at 9:00 AM");
    expect(nextInWords(weekdays, monday("09:00"), never)).toBe("Today at 9:00 AM");
    expect(nextInWords(weekdays, monday("08:00"), ran)).toBe("Tomorrow at 9:00 AM");
    expect(nextInWords(weekdays, at("2027-01-01", 5, "10:00"), (slot) => slot === "2027-01-01 09:00")).toBe("Monday at 9:00 AM");
    expect(nextInWords(on(weekly([1], NINE)), monday("10:00"), ran)).toBe("Next Monday at 9:00 AM");
    expect(nextInWords({ ...weekdays, activeFrom: "2026-12-28 10:00" }, monday("10:00"), never)).toBe("Tomorrow at 9:00 AM");
    expect(nextInWords({ ...weekdays, paused: true }, monday("08:00"), never)).toBeNull();
  });
  it("by the hour, by the month, and once", () => {
    // 9 and 10 went by asleep, and 11 has run.
    expect(nextInWords(hourly, monday("11:10"), (slot) => slot === "2026-12-28 11:00")).toBe("Today at 12:00 PM");
    expect(nextInWords(hourly, monday("17:10"), (slot) => slot === "2026-12-28 17:00")).toBe("Tomorrow at 9:00 AM");
    expect(nextInWords(on({ rule: { kind: "month", day: 1 }, times: [NINE] }), monday("08:00"), never)).toBe("Friday at 9:00 AM");
    expect(nextInWords(on({ rule: { kind: "month", day: 27 }, times: [NINE] }), monday("08:00"), never)).toBe("27 Jan at 9:00 AM");
    const once = on({ rule: { kind: "once", date: "2026-12-28" }, times: [NINE] });
    expect(nextInWords(once, monday("08:00"), never)).toBe("Today at 9:00 AM");
    expect(nextInWords(once, monday("09:01"), () => true)).toBeNull();
  });
  it("only a once-only one is ever over, from its last time", () => {
    const { schedule } = on({ rule: { kind: "once", date: "2026-12-28" }, times: [NINE, 1080] });
    expect([isOver(schedule, monday("09:30")), isOver(schedule, monday("18:00")), isOver(schedule, at("2027-01-01", 5, "00:00"))]).toEqual([false, true, true]);
    expect(isOver(weekdays.schedule, at("2036-01-01", 2, "00:00"))).toBe(false);
  });
});

describe("the clock on the wall", () => {
  it("is this PC's own date, day and time, zero-padded", () => {
    const now = localNow(new Date(2027, 0, 3, 9, 5, 59).getTime());
    expect(now).toEqual({ date: "2027-01-03", weekday: 0, minutes: 545 });
    expect(slotNow(now)).toBe("2027-01-03 09:05");
  });
});
