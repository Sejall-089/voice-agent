import { describe, expect, it } from "vitest";
import { whatToSave, withoutSchedule } from "../../src/core/routines/request.ts";

// Which of her words are saved (M47d, after the paid eval). The model proposes a cut of her sentence; code takes it only when
// nothing but the schedule was left out, and otherwise makes the cut itself. The proposals below are the voice model's own.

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
