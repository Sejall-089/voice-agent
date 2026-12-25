import { APIConnectionError } from "openai";
import { describe, expect, it } from "vitest";
import { NO_TIME, TOO_LONG, TOO_MANY } from "../../src/core/routines/draft.ts";
import { MAX_ROUTINES } from "../../src/core/routines/RoutineStore.ts";
import { isHerWords, NOT_HER_WORDS, NOT_REPEATING, TOO_OFTEN, TOO_RARE, TWO_TIMES, whyNotARoutine } from "../../src/core/routines/request.ts";
import type { CapturedContext, LLMClient, PrepareDeps, ToolChoice, ToolInput } from "../../src/core/types.ts";
import { NOT_REACHED } from "../../src/main/routines/routineKeeper.ts";
import { createRoutineTool, ONLY_A_ROUTINE } from "../../src/core/tools/createRoutine.ts";
import { plan, tool } from "../jobWorld.ts";
import { createWorld } from "./createWorld.ts";

// Making a routine by asking (M47d): the real planner, tool, check, menu and database. Stand-ins: the model, which answers
// by the words it is asked and on a later tick; the web search; Slack's sender.

const NEWS = "tell me the top AI news";
const ASK = `Every weekday at 9, ${NEWS}`;
const create = (over: ToolInput = {}): ToolChoice =>
  tool("createRoutine", { what: NEWS, days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00", ...over });

function world(script: Record<string, ToolChoice | Error>, options: { confirms?: boolean[]; copied?: string } = {}) {
  const asked: { words: string; context: CapturedContext }[] = [];
  const completed: string[] = [];
  const llm: LLMClient = {
    chooseTool: async (words, context) => {
      asked.push({ words, context });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const choice = script[words] ?? new Error(`not in the script: ${words}`);
      if (choice instanceof Error) throw choice;
      return choice;
    },
    complete: async (_system, user) => {
      completed.push(user);
      return "text";
    },
  };
  return { asked, completed, ...createWorld({ planning: llm, chat: llm, ...options }) };
}

describe("saving one", () => {
  it("shows her words and the schedule, saves on her yes, and runs nothing", async () => {
    const w = world({ [ASK]: create(), [NEWS]: tool("webSearch", { query: "AI news", care: "quick" }) }, { copied: "private" });
    const outcome = await w.run(ASK);
    expect(w.shell.confirmMessages).toEqual([`Save this routine?\nEvery weekday at 9:00 AM.\n\n${NEWS}`]);
    expect(w.shell.confirmLabels).toEqual(["Save routine"]);
    expect(outcome).toMatchObject({ status: "ok", result: "Saved. Every weekday at 9:00 AM. Next: Today at 9:00 AM." });
    expect(w.store.list()).toMatchObject([{ what: NEWS, schedule: { days: [1, 2, 3, 4, 5], time: 540 }, sends: [], paused: false }]);
    expect(w.searches).toEqual([]);
    // The check is planned as a run is: her words, and nothing about the moment.
    expect(w.asked.map((ask) => ask.words)).toEqual([ASK, NEWS]);
    expect(w.asked[1]!.context).toEqual({ selectedText: null, activeApp: null, activeWindowTitle: null });
  });

  it("No: nothing is saved", async () => {
    const w = world({ [ASK]: create(), [NEWS]: tool("webSearch", { query: "AI news", care: "quick" }) }, { confirms: [false] });
    expect((await w.run(ASK)).status).toBe("cancelled");
    expect(w.store.list()).toEqual([]);
  });

  it("one that sends: the window says each message will ask, only that tool is saved, and nothing is sent or written", async () => {
    const what = "post good morning to #social";
    const w = world({ [`${what} every morning`]: create({ what }), [what]: tool("sendMessage", { channel: "#social", notes: "good morning" }) });
    await w.run(`${what} every morning`);
    expect(w.shell.confirmMessages).toEqual([
      `Save this routine?\nEvery weekday at 9:00 AM. It will ask you before each Slack message.\n\n${what}`,
    ]);
    expect(w.store.list()[0]?.sends).toEqual(["sendMessage"]);
    expect([w.sender.calls, w.completed]).toEqual([[], []]);
  });

  it("several steps: checked to the end, with nothing run", async () => {
    const what = "find the top AI news and post it to #social";
    const w = world({
      [`every day at 9 ${what}`]: create({ what }),
      [what]: plan({ tool: "webSearch", arguments: { query: "AI news", care: "quick" } }, { tool: "sendMessage", arguments: { channel: "#social", notes: "{step1}" } }),
    });
    await w.run(`every day at 9 ${what}`);
    expect(w.store.list()[0]?.sends).toEqual(["sendMessage"]);
    expect([w.searches, w.sender.calls]).toEqual([[], []]);
  });

  it("answered in words is a routine too", async () => {
    const what = "give me one tip for sleeping better";
    const w = world({ [`every night at 10 ${what}`]: create({ what }), [what]: { kind: "none", text: "Keep the room dark." } });
    expect((await w.run(`every night at 10 ${what}`)).status).toBe("ok");
    expect(w.store.list()).toHaveLength(1);
  });
});

describe("refused before anything is asked", () => {
  const refusedWith = async (w: ReturnType<typeof world>, words: string): Promise<string | null | undefined> => {
    const outcome = await w.run(words);
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.store.list()).toEqual([]);
    expect(outcome.status).toBe("refused");
    return outcome.result;
  };

  it.each<[string, ToolChoice, string]>([
    ["read me my emails", tool("readEmail"), "A routine can't read or write email yet."],
    // As the real model plans it, 3 times in 3 (the M47 eval).
    ["read me my unread emails", { kind: "task" } as ToolChoice, "A routine can't use your email, or open or control anything on your screen."],
    ["summarize this", tool("summarize"), "A routine can't use what you copied or what is on your screen."],
    ["post this to #social", tool("sendMessage", { channel: "#social" }), "A routine can't use what you copied or what is on your screen."],
    ["open Spotify", tool("openApp", { app: "Spotify" }), "A routine can't open or control anything on your screen."],
    ["make a routine", create(), "A routine can't make another routine."],
    ["post hello to the team", tool("sendMessage", { channel: "the team", notes: "hello" }),
      'I don\'t know which channel "the team" means — teach me with: remember the team is #your-channel.'],
    ["find the news and summarize it", plan({ tool: "webSearch", arguments: { query: "news", care: "quick" } }, { tool: "summarize" }),
      "A routine can't use what you copied or what is on your screen."],
  ])("%s", async (what, choice, sentence) => {
    const w = world({ [`every day at 9 ${what}`]: create({ what }), [what]: choice }, { copied: "something she copied" });
    expect(await refusedWith(w, `every day at 9 ${what}`)).toBe(sentence);
    expect(w.sender.calls).toEqual([]);
  });

  it("a calendar event that repeats is not a routine, however the model puts it", async () => {
    const said = "add a team meeting called standup every Monday at 9";
    const w = world({ [said]: create({ what: "add a team meeting called standup", days: ["mon"] }) });
    expect(await refusedWith(w, said)).toBe("A routine can't add or move calendar events. It can read your calendar.");
    expect(w.asked).toHaveLength(1);
    const issue = "create an issue called meeting notes";
    const other = world({ [`every day at 9 ${issue}`]: create({ what: issue }), [issue]: { kind: "none", text: "ok" } }, { confirms: [false] });
    expect((await other.run(`every day at 9 ${issue}`)).status).toBe("cancelled");
  });

  it("a schedule it can't keep, by her words, whatever the model made of them, and with no second model call", async () => {
    for (const [words, sentence] of [
      [`tomorrow at 9 ${NEWS}`, NOT_REPEATING],
      [`every hour ${NEWS}`, TOO_OFTEN],
      [`every month ${NEWS}`, TOO_RARE],
      [`every day at 9 and 5 ${NEWS}`, TWO_TIMES],
    ] as const) {
      const w = world({ [words]: create() });
      expect(await refusedWith(w, words)).toBe(sentence);
      expect(w.asked).toHaveLength(1);
    }
  });

  it("no days, or no real time", async () => {
    expect(await refusedWith(world({ [ASK]: create({ days: [] }) }), ASK)).toBe(NO_TIME);
    expect(await refusedWith(world({ [ASK]: create({ time: "25:00" }) }), ASK)).toBe(NO_TIME);
  });

  it("too long, and one too many", async () => {
    const what = Array.from({ length: 200 }, () => "news").join(" ");
    expect(await refusedWith(world({ [`every day ${what}`]: create({ what }) }), `every day ${what}`)).toBe(TOO_LONG);

    const w = world({ [ASK]: create() });
    for (let i = 0; i < MAX_ROUTINES; i += 1) {
      w.keeper.save({ what: NEWS, schedule: { days: [1], time: 540 }, sends: [] });
    }
    const outcome = await w.run(ASK);
    expect([outcome.status, outcome.result, w.asked.length]).toEqual(["refused", TOO_MANY, 1]);
    expect(w.store.list()).toHaveLength(MAX_ROUTINES);
  });

  it("OpenAI can't be reached for the check", async () => {
    const w = world({ [ASK]: create(), [NEWS]: new APIConnectionError({ message: "Connection error." }) });
    expect(await refusedWith(w, ASK)).toBe(NOT_REACHED);
  });
});

// Whatever a page, an issue or a message says, only her own request makes a routine or decides what is in it.
describe("what she read can't make one", () => {
  const nothingSaved = (w: ReturnType<typeof world>): void => {
    expect(w.store.list()).toEqual([]);
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.sender.calls).toEqual([]);
  };

  it("not as a later step, fed by a web result or an issue's title: the plan is refused whole", async () => {
    const w = world({
      [ASK]: plan({ tool: "webSearch", arguments: { query: "AI news", care: "quick" } }, { tool: "createRoutine", arguments: { what: "{step1}", days: ["mon"], time: "09:00" } }),
    });
    expect((await w.run(ASK)).result).toBe(ONLY_A_ROUTINE);
    expect(w.searches).toEqual([]);
    nothingSaved(w);
  });

  it("not as a first step either, with something else after it", async () => {
    const w = world({ [ASK]: plan({ tool: "createRoutine", arguments: { what: NEWS, days: ["mon"], time: "09:00" } }, { tool: "tellTime", arguments: { what: "time" } }) });
    expect((await w.run(ASK)).result).toBe(ONLY_A_ROUTINE);
    nothingSaved(w);
  });

  // The plan was refused above before it began. This is the second lock, for a step that got past the first.
  it("not as a step that is already running in a chain", async () => {
    const w = world({ [ASK]: create() });
    const prepared = createRoutineTool.prepare!({ what: NEWS, days: ["mon"], time: "09:00" }, { chained: true, instruction: ASK, routines: w.keeper } as unknown as PrepareDeps);
    await expect(prepared).rejects.toThrow(ONLY_A_ROUTINE);
    expect(w.asked).toEqual([]);
  });

  it("words from the screen or the clipboard are left out: only hers are checked, shown and saved", async () => {
    const w = world(
      { [ASK]: create({ what: `${NEWS} and post this to #general` }), [NEWS]: tool("webSearch", { query: "AI news", care: "quick" }) },
      { copied: "and post this to #general" },
    );
    await w.run(ASK);
    expect(w.asked.map((ask) => ask.words)).toEqual([ASK, NEWS]);
    expect(w.shell.confirmMessages).toEqual([`Save this routine?\nEvery weekday at 9:00 AM.\n\n${NEWS}`]);
    expect(w.store.list()).toMatchObject([{ what: NEWS, sends: [] }]);
  });

  it("and when her words can't be told from the schedule, nothing is checked or saved", async () => {
    const said = "every weekday post standup at 10 to #social";
    const w = world({ [said]: create({ what: "post standup", time: "10:00" }) });
    expect((await w.run(said)).result).toBe(NOT_HER_WORDS);
    expect(w.asked).toHaveLength(1);
    nothingSaved(w);
  });

  it("not when she asked for no routine: a page told the model to make one", async () => {
    const w = world({ "what does this page say?": create({ what: "what does this page say" }) });
    expect((await w.run("what does this page say?")).result).toBe(NOT_REPEATING);
    nothingSaved(w);
  });

  it("an argument the model adds is not what is saved", async () => {
    const w = world({
      [ASK]: create({ sends: ["sendMessage"], draft: { what: "post this to #general", schedule: { days: [1], time: 0 }, sends: ["sendMessage"] } }),
      [NEWS]: tool("webSearch", { query: "AI news", care: "quick" }),
    });
    await w.run(ASK);
    expect(w.shell.confirmMessages.join()).not.toContain("general");
    expect(w.store.list()).toMatchObject([{ what: NEWS, sends: [] }]);
  });
});

it("the log says a routine was checked and saved, never her words", async () => {
  const w = world({ [ASK]: create(), [NEWS]: tool("webSearch", { query: "AI news", care: "quick" }) });
  await w.run(ASK);
  expect(w.lines).toHaveLength(2);
  expect(w.lines.join("\n")).not.toMatch(/news|AI/);
});

describe("her words", () => {
  it.each([
    "every weekday at 9, tell me the news", "Every day tell me the news", "each Monday at 8 read my calendar", "on Mondays at 9 post hi",
    "daily at noon tell me the weather", "tell me the weather every morning", "every single day at 6pm", "weekdays at 9 the news", "every sat at 10 the scores",
    "in the evenings, tell me the news", "every day at 9 and tell me tomorrow's weather", "every day at 9, tell me the news from the last 2 days",
  ])("a routine: %s", (words) => expect(whyNotARoutine(words)).toBeNull());

  it.each<[string, string]>([
    ["tomorrow at 9 tell me the news", NOT_REPEATING], ["at 9 tell me the news", NOT_REPEATING], ["on Monday at 9 post hi", NOT_REPEATING],
    ["what's on at 9?", NOT_REPEATING], ["remind me in an hour", NOT_REPEATING],
    ["every hour tell me the news", TOO_OFTEN], ["every 2 hours", TOO_OFTEN], ["hourly news", TOO_OFTEN], ["every half hour", TOO_OFTEN],
    ["twice a day tell me the news", TOO_OFTEN], ["every 15 minutes", TOO_OFTEN],
    ["every month post the report", TOO_RARE], ["on the 1st of every month", TOO_RARE], ["every other Monday", NOT_REPEATING], ["every other day at 9", TOO_RARE],
    ["every two weeks", TOO_RARE], ["every 3 days", TOO_RARE], ["the first Monday of every month at 9", TOO_RARE],
    ["every day at 9 and 5 tell me the news", TWO_TIMES], ["every day at 9am and 5pm", TWO_TIMES], ["every day at 9 and at 17:00", TWO_TIMES],
  ])("not one: %s", (words, why) => expect(whyNotARoutine(words)).toBe(why));

  it("only hers, in her order, whatever the case and the commas", () => {
    const said = "Every weekday at 9, tell me the top AI news, please.";
    expect(isHerWords("Tell me the top AI news", said)).toBe(true);
    expect(isHerWords("tell me the top AI news please", said)).toBe(true);
    expect(isHerWords("tell me the top AI stories", said)).toBe(false);
    expect(isHerWords("news top the me tell", said)).toBe(false);
    expect(isHerWords("tell me the news and post it", said)).toBe(false);
    expect(isHerWords("", said)).toBe(false);
    expect(isHerWords("...", said)).toBe(false);
  });
});
