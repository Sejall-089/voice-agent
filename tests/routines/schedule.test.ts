import { describe, expect, it } from "vitest";
import {
  daysInWords, dueSlot, isLate, lateNote, localNow, missedSlot, nextInWords, readDays, readTime, scheduleInWords, slotNow, timeInWords,
} from "../../src/core/routines/schedule.ts";
import type { LocalNow, Timed, Weekday } from "../../src/core/routines/schedule.ts";

// When a routine is due (M47b). Every expected string is written out by hand: none is asked of the runtime.
// 2026-12-28 is a Monday.

const at = (date: string, weekday: Weekday, time: string): LocalNow => {
  const [hours, minutes] = time.split(":").map(Number);
  return { date, weekday, minutes: hours! * 60 + minutes! };
};
const monday = (time: string): LocalNow => at("2026-12-28", 1, time);
const NINE = 9 * 60;
const weekdays: Timed = { schedule: { days: [1, 2, 3, 4, 5], time: NINE }, paused: false, activeFrom: "2026-12-01 10:00" };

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

  it("puts the two together", () => expect(scheduleInWords(weekdays.schedule)).toBe("Every weekday at 9:00 AM"));
});

describe("is it due?", () => {
  it("not a minute before, then from its minute to the end of the day", () => {
    expect(dueSlot(weekdays, monday("08:59"))).toBeNull();
    for (const time of ["09:00", "11:00", "23:59"]) expect(dueSlot(weekdays, monday(time))).toBe("2026-12-28 09:00");
  });
  it("never on a day she didn't choose", () => {
    expect(dueSlot(weekdays, at("2026-12-27", 0, "10:00"))).toBeNull();
  });
  it("the next morning asks for that day's slot, never yesterday's", () => {
    expect(dueSlot(weekdays, at("2026-12-29", 2, "08:00"))).toBeNull();
    expect(dueSlot(weekdays, at("2026-12-29", 2, "09:30"))).toBe("2026-12-29 09:00");
  });
  it("made, edited or resumed after today's time: not until the next one", () => {
    expect(dueSlot({ ...weekdays, activeFrom: "2026-12-28 09:30" }, monday("10:00"))).toBeNull();
    // Made in the very minute it names.
    expect(dueSlot({ ...weekdays, activeFrom: "2026-12-28 09:00" }, monday("09:00"))).toBeNull();
    expect(dueSlot({ ...weekdays, activeFrom: "2026-12-28 08:59" }, monday("09:00"))).toBe("2026-12-28 09:00");
  });
  it("paused: never", () => expect(dueSlot({ ...weekdays, paused: true }, monday("09:00"))).toBeNull());
  it("a time daylight saving skipped is due at the next minute there is", () => {
    // 01:59 is followed by 03:00.
    expect(dueSlot({ ...weekdays, schedule: { days: [1], time: 150 } }, monday("03:00"))).toBe("2026-12-28 02:30");
  });
});

describe("the run that was missed", () => {
  it("is the latest slot before today, over a weekend and a month's end", () => {
    expect(missedSlot(weekdays, monday("08:00"))).toBe("2026-12-25 09:00");
    expect(missedSlot(weekdays, at("2027-01-01", 5, "08:00"))).toBe("2026-12-31 09:00");
  });
  it("a weekly one finds last week's, on its own day too", () => {
    expect(missedSlot({ ...weekdays, schedule: { days: [1], time: NINE } }, monday("08:00"))).toBe("2026-12-21 09:00");
  });
  it("none before it was made, and none while paused", () => {
    expect(missedSlot({ ...weekdays, activeFrom: "2026-12-25 09:00" }, monday("08:00"))).toBeNull();
    expect(missedSlot({ ...weekdays, paused: true }, monday("08:00"))).toBeNull();
  });
});

describe("late, and next", () => {
  it("more than five minutes after its time is late", () => {
    expect(isLate(weekdays.schedule, monday("09:05"))).toBe(false);
    expect(isLate(weekdays.schedule, monday("09:06"))).toBe(true);
    expect(lateNote(weekdays.schedule)).toBe("Late: this was for 9:00 AM.");
  });
  it("says when it runs next", () => {
    expect(nextInWords(weekdays, monday("08:00"), false)).toBe("Today at 9:00 AM");
    expect(nextInWords(weekdays, monday("08:00"), true)).toBe("Tomorrow at 9:00 AM");
    expect(nextInWords(weekdays, at("2027-01-01", 5, "10:00"), true)).toBe("Monday at 9:00 AM");
    expect(nextInWords({ ...weekdays, schedule: { days: [1], time: NINE } }, monday("10:00"), true)).toBe("Next Monday at 9:00 AM");
    expect(nextInWords({ ...weekdays, activeFrom: "2026-12-28 10:00" }, monday("10:00"), false)).toBe("Tomorrow at 9:00 AM");
    expect(nextInWords({ ...weekdays, paused: true }, monday("08:00"), false)).toBeNull();
  });
});

describe("the clock on the wall", () => {
  it("is this PC's own date, day and time, zero-padded", () => {
    const now = localNow(new Date(2027, 0, 3, 9, 5, 59).getTime());
    expect(now).toEqual({ date: "2027-01-03", weekday: 0, minutes: 545 });
    expect(slotNow(now)).toBe("2027-01-03 09:05");
  });
});
