import { APIConnectionError } from "openai";
import { describe, expect, it } from "vitest";
import { NO_TIME, PASSED, TOO_FAR, TOO_LONG, TOO_MANY, TOO_MANY_RUNS } from "../../src/core/routines/draft.ts";
import { MAX_ROUTINES } from "../../src/core/routines/RoutineStore.ts";
import { isHerWords, NO_WHEN, NOT_HER_WORDS, TOO_OFTEN, TOO_RARE, WHEN_UNCLEAR } from "../../src/core/routines/request.ts";
import { weekly } from "../../src/core/routines/schedule.ts";
import { KEY_NOT_PRESSED } from "../../src/core/task/keys.ts";
import type { TaskOff } from "../../src/core/task/meta.ts";
import type { CapturedContext, LLMClient, PrepareDeps, ToolChoice, ToolInput } from "../../src/core/types.ts";
import { NOT_REACHED } from "../../src/main/routines/routineKeeper.ts";
import { createRoutineTool, FOR_LATER, NOT_NOW, NOTHING_ELSE, ONLY_A_ROUTINE } from "../../src/core/tools/createRoutine.ts";
import { plan, tool } from "../jobWorld.ts";
import { createWorld } from "./createWorld.ts";

// Making a routine by asking (M47d): the real planner, tool, check, menu and database. Stand-ins: the model, which answers
// by the words it is asked and on a later tick; the web search; Slack's sender.

const NEWS = "tell me the top AI news";
const SEARCH = tool("webSearch", { query: "AI news", care: "quick" });
const ASK = `Every weekday at 9, ${NEWS}`;
const create = (over: ToolInput = {}): ToolChoice =>
  tool("createRoutine", { what: NEWS, repeat: "weekly", days: ["mon", "tue", "wed", "thu", "fri"], times: ["09:00"], ...over });

function world(script: Record<string, ToolChoice | Error>, options: { confirms?: boolean[]; copied?: string; taskOff?: TaskOff } = {}) {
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
    expect(w.store.list()).toMatchObject([{ what: NEWS, schedule: weekly([1, 2, 3, 4, 5], 540), sends: [], paused: false }]);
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

  it("her email, and her email posted on her yes: checked with no email read (M47 part 2)", async () => {
    const [sum, post] = ["summarize my unread email", "post what my email says to #social"];
    const reads = { tool: "readInbox", arguments: { ask: "summarize it", unread: true } };
    const w = world({
      [`every day at 8 ${sum}`]: create({ what: sum, times: ["08:30"] }),
      [sum]: tool(reads.tool, reads.arguments),
      [`every day at 9 ${post}`]: create({ what: post }),
      [post]: plan(reads, { tool: "sendMessage", arguments: { channel: "#social", notes: "{step1}" } }),
    }, { confirms: [true, true] });
    await w.run(`every day at 8 ${sum}`);
    await w.run(`every day at 9 ${post}`);
    expect(w.store.list().map(({ sends }) => sends).sort()).toEqual([[], ["sendMessage"]]);
    expect([w.gmail.asked, w.completed, w.sender.calls]).toEqual([[], [], []]);
  });

  it("answered in words is a routine too", async () => {
    const what = "give me one tip for sleeping better";
    const w = world({ [`every night at 10 ${what}`]: create({ what }), [what]: { kind: "none", text: "Keep the room dark." } });
    expect((await w.run(`every night at 10 ${what}`)).status).toBe("ok");
    expect(w.store.list()).toHaveLength(1);
    // "Turn the volume down to 10" was saved as if it would work, and each run could only have said it can't (the part 2 eval).
    expect(w.shell.confirmMessages[0]).toContain("AM. It will only answer in words: it won't look anything up or do anything.\n\n");
  });

  it.each([
    ["every day at 9", {}, "Every day at 9:00 AM."],
    ["every morning", {}, "Every day at 9:00 AM."],
    ["every evening at 9", { repeat: "daily", times: ["21:00"] }, "Every day at 9:00 PM."],
    ["every day at 10", { days: "every day", times: ["10:00"] }, "Every day at 10:00 AM."],
    ["every night at 10", { days: [], times: ["22:00"] }, "Every day at 10:00 PM."],
    ["every hour from 10 to 12", { times: ["10:00", "11:00", "12:00"] }, "Every day, every hour from 10:00 AM to 12:00 PM."],
  ])("the model left the days out of %s: her words say all seven", async (when, over, shown) => {
    const { days: _days, ...noDays } = (create({ what: NEWS }) as { input: Record<string, unknown> }).input;
    const w = world({ [`${when} ${NEWS}`]: tool("createRoutine", { ...noDays, ...over }), [NEWS]: SEARCH });
    await w.run(`${when} ${NEWS}`);
    expect(w.shell.confirmMessages[0]).toContain(`\n${shown}`);
  });

  it.each([{ repeat: "once", date: "2027-01-04" }, { repeat: "monthly", monthDay: 1 }])("every day at 9, and the model says %o: refused", async (over) => {
    const w = world({ [`every day at 9 ${NEWS}`]: create({ days: undefined, ...over }), [NEWS]: SEARCH });
    expect((await w.run(`every day at 9 ${NEWS}`)).result).toBe(WHEN_UNCLEAR);
    expect([w.shell.confirmMessages, w.store.list()]).toEqual([[], []]);
  });

  it("days the model did give are kept, and shown", async () => {
    const w = world({ [`every day at 9 ${NEWS}`]: create({ days: ["mon"] }), [NEWS]: SEARCH });
    await w.run(`every day at 9 ${NEWS}`);
    expect(w.shell.confirmMessages[0]).toContain("\nEvery Monday at 9:00 AM.");
  });

  it.each(["every weekday at 9", "every Monday at 9", "every week at 9", "every other week at 9", "at 9 on weekends", "every hour on Mondays"])(
    "the model left the days out of %s: nothing is guessed", async (when) => {
      const { days: _days, ...noDays } = (create({ what: NEWS }) as { input: Record<string, unknown> }).input;
      const w = world({ [`${when} ${NEWS}`]: tool("createRoutine", noDays), [NEWS]: SEARCH });
      await w.run(`${when} ${NEWS}`);
      expect([w.shell.confirmMessages, w.store.list()]).toEqual([[], []]);
  });
});

// Live, 2026-12-27: "Today at 1:48 PM, tell me the weather in Pune" was searched for at once, 3 times in 3 on the voice model.
describe("a day and a time first, and the model would do it now", () => {
  const WEATHER = "tell me the weather in Pune";
  const said = `Today at 1:48 PM, ${WEATHER}.`;
  const again = `${said}\n\n${FOR_LATER}`;
  const once = create({ what: WEATHER, repeat: "once", days: undefined, date: "2026-12-28", times: ["13:48"] });
  const search = tool("webSearch", { query: "weather in Pune", care: "quick" });
  const joke: ToolChoice = { kind: "none", text: "Why did the scarecrow win an award?" };

  it.each<[string, ToolChoice]>([["a search", search], ["an answer", joke], ["several at once", { kind: "multiple", tools: ["webSearch", "webSearch"] }]])(
    "%s: asked once more, saved for later, and nothing is done now", async (_name, first) => {
      const w = world({ [said]: first, [again]: once, [WEATHER]: search });
      const outcome = await w.run(said);
      expect([outcome.status, outcome.askedForLater, w.searches]).toEqual(["ok", true, []]);
      expect(w.store.list()).toMatchObject([{ what: WEATHER, schedule: { rule: { kind: "once", date: "2026-12-28" }, times: [828] } }]);
      expect(w.asked.map(({ words }) => words)).toEqual([said, again, WEATHER]);
    });

  it.each<[string, ToolChoice]>([["a search", search], ["an answer", joke], ["several at once", { kind: "multiple", tools: ["webSearch", "webSearch"] }]])(
    "%s both times: not done, and she is told", async (_name, choice) => {
      const w = world({ [said]: choice, [again]: choice });
      const outcome = await w.run(said);
      expect([outcome.status, outcome.result]).toEqual(["refused", NOT_NOW]);
      expect([w.searches, w.store.list(), w.asked.length]).toEqual([[], [], 2]);
    });

  it("a message is not sent early either", async () => {
    const post = "Tomorrow at 9, post good morning to #social";
    const send = tool("sendMessage", { channel: "#social", notes: "good morning" });
    const w = world({ [post]: send, [`${post}\n\n${FOR_LATER}`]: send });
    expect((await w.run(post)).result).toBe(NOT_NOW);
    expect([w.shell.confirmMessages, w.sender.calls]).toEqual([[], []]);
  });

  describe("at 5 PM, with no day", () => {
    const at5 = (what: string, over: ToolInput = {}) => create({ what, repeat: "once", days: undefined, times: ["17:00"], ...over });
    it.each<[string, ToolInput, string]>([
      ["still to come", { date: "2026-12-28" }, "Monday 28 Dec at 5:00 PM"],
      ["the model gave no date", {}, "Monday 28 Dec at 5:00 PM"],
      ["the model gave a wrong one", { date: "2026-12-30" }, "Monday 28 Dec at 5:00 PM"],
      ["every day of the week, as it came once", { repeat: "weekly", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] }, "Monday 28 Dec at 5:00 PM"],
      ["gone by, so tomorrow's", { times: ["07:00"], date: "2026-12-28" }, "Tuesday 29 Dec at 7:00 AM"],
    ])("%s", async (_name, over, shown) => {
      const words = `At 5 PM, ${WEATHER}`;
      const w = world({ [words]: at5(WEATHER, over), [WEATHER]: search });
      await w.run(words);
      expect(w.shell.confirmMessages[0]).toBe(`Save this routine?\nOnce, on ${shown}.\n\n${WEATHER}`);
      expect(w.searches).toEqual([]);
    });

    // The voice model gave tomorrow's date for this, 2 times in 2.
    it.each(["2026-12-28", "2026-12-29", "2026-12-29T17:00:00+05:30"])("the day she asks about is not the day it runs: %s", async (date) => {
      const what = "tell me the weather in Pune tomorrow";
      const w = world({ [`At 5 PM, ${what}`]: at5(what, { date }), [what]: search });
      await w.run(`At 5 PM, ${what}`);
      expect(w.shell.confirmMessages[0]).toBe(`Save this routine?\nOnce, on Monday 28 Dec at 5:00 PM.\n\n${what}`);
    });

    it("which could be the day of a message, so the date must be the next 5 PM", async () => {
      const what = "post hello to #social tomorrow";
      const words = `At 5 PM, ${what}`;
      const post = tool("sendMessage", { channel: "#social", notes: "hello" });
      const right = world({ [words]: at5(what, { date: "2026-12-28" }), [what]: post });
      await right.run(words);
      expect(right.shell.confirmMessages[0]).toContain("\nOnce, on Monday 28 Dec at 5:00 PM.");
      const wrong = world({ [words]: at5(what, { date: "2026-12-29" }), [what]: post });
      expect((await wrong.run(words)).result).toBe(WHEN_UNCLEAR);
      expect(wrong.shell.confirmMessages).toEqual([]);
    });

    it("done now by the model: asked once more, and never done", async () => {
      const words = `At 5 PM, ${WEATHER}`;
      const w = world({ [words]: search, [`${words}\n\n${FOR_LATER}`]: search });
      expect((await w.run(words)).result).toBe(NOT_NOW);
      expect(w.searches).toEqual([]);
    });
  });

  it("two days named and no date given: nothing is guessed", async () => {
    const what = "tell me what's on today";
    const w = world({ [`Tomorrow at 5 PM, ${what}`]: create({ what, repeat: "once", days: undefined, times: ["17:00"] }), [what]: search });
    await w.run(`Tomorrow at 5 PM, ${what}`);
    expect([w.shell.confirmMessages, w.store.list()]).toEqual([[], []]);
  });

  // As the voice model gave them, 2026-12-27: with the time after the date, with none, and with the wrong day.
  it.each<[string, ToolInput, string]>([
    ["Today at 5 PM", { date: "2026-12-28T17:00:00+05:30" }, "Monday 28 Dec at 5:00 PM"],
    ["Today at 5 PM", {}, "Monday 28 Dec at 5:00 PM"],
    ["Today at 5 PM", { date: "2026-12-29T17:00:00+05:30" }, "Monday 28 Dec at 5:00 PM"],
    ["Tomorrow at 5 PM", { date: "2026-12-28" }, "Tuesday 29 Dec at 5:00 PM"],
    ["tonight at 9 pm", { times: ["21:00"] }, "Monday 28 Dec at 9:00 PM"],
    ["tomorrow at 7 in the morning", { times: ["07:00"], date: "2026-12-29T07:00:00+05:30" }, "Tuesday 29 Dec at 7:00 AM"],
    ["tomorrow at 7 in the morning", { times: ["07:00"] }, "Tuesday 29 Dec at 7:00 AM"],
    ["On Friday at 5 PM", { date: "2027-01-01T17:00:00+05:30" }, "Friday 1 Jan at 5:00 PM"],
  ])("%s, with %o", async (when, over, shown) => {
    const w = world({ [`${when}, ${WEATHER}`]: create({ what: WEATHER, repeat: "once", days: undefined, times: ["17:00"], ...over }), [WEATHER]: search });
    await w.run(`${when}, ${WEATHER}`);
    expect(w.shell.confirmMessages[0]).toBe(`Save this routine?\nOnce, on ${shown}.\n\n${WEATHER}`);
  });

  it.each<[string, ToolInput]>([["On Friday at 5 PM", { date: "2026-12-30" }], ["Next Tuesday at 5 PM", {}], ["Tomorrow at 5 PM", { repeat: "weekly", days: ["tue"] }]])(
    "nothing is guessed: %s, with %o", async (when, over) => {
      const w = world({ [`${when}, ${WEATHER}`]: create({ what: WEATHER, repeat: "once", days: undefined, times: ["17:00"], ...over }), [WEATHER]: search });
      await w.run(`${when}, ${WEATHER}`);
      expect([w.shell.confirmMessages, w.store.list(), w.searches]).toEqual([[], [], []]);
    });

  it("right the first time: asked once", async () => {
    const w = world({ [said]: once, [WEATHER]: search });
    expect((await w.run(said)).askedForLater).toBeUndefined();
    expect(w.asked.map(({ words }) => words)).toEqual([said, WEATHER]);
  });

  it("a calendar event for later is one already", async () => {
    const event = "Tomorrow at 9, set a meeting called standup";
    const w = world({ [event]: tool("createEvent", { title: "standup", start: "2026-12-29T09:00" }) });
    const outcome = await w.run(event);
    expect([outcome.askedForLater, w.asked.length, outcome.result === NOT_NOW]).toEqual([undefined, 1, false]);
  });

  it("a question about a time is answered now", async () => {
    const question = "What's the weather in Pune tomorrow at 9?";
    const w = world({ [question]: search });
    await w.run(question);
    expect([w.searches.length, w.asked.length]).toEqual([1, 1]);
  });
});

describe("one that needs her screen", () => {
  // The line shown while it is set up (speed and accuracy, part D), and nothing else.
  const SETTING_UP = { kind: "notify", payload: "Setting up the routine…" };
  const step = { tool: "openApp", arguments: { app: "Spotify" } };
  const app = tool(step.tool, step.arguments);
  it.each<[string, ToolChoice, string]>([
    ["open Spotify", app, "It will wait for you to press Start."],
    ["open my playlist in Spotify and play it", { kind: "task", goal: "play the playlist", mode: "do" }, "It will wait for you to press Start."],
    ["find the news and open Spotify", plan({ tool: "webSearch", arguments: { query: "news", care: "quick" } }, step), "It will wait for you to press Start."],
    ["post hello to #social and open Spotify", plan({ tool: "sendMessage", arguments: { channel: "#social", notes: "hello" } }, step),
      "It will wait for you to press Start, and ask you before each Slack message."],
  ])("%s: the question says so, it is saved so, and nothing is opened", async (what, choice, asks) => {
    const w = world({ [`every day at 9 ${what}`]: create({ what }), [what]: choice });
    await w.run(`every day at 9 ${what}`);
    expect(w.shell.confirmMessages).toEqual([`Save this routine?\nEvery weekday at 9:00 AM. ${asks}\n\n${what}`]);
    expect(w.store.list()).toMatchObject([{ what, needsYou: true }]);
    expect([w.shell.actions, w.searches, w.sender.calls]).toEqual([[SETTING_UP], [], []]);
  });

  it("volume alone needs nobody, and no key is pressed by the check", async () => {
    const w = world({ "every night at 10 mute": create({ what: "mute", times: ["22:00"] }), mute: tool("systemVolume", { direction: "mute" }) });
    await w.run("every night at 10 mute");
    expect(w.store.list()).toMatchObject([{ what: "mute", needsYou: false }]);
    expect(w.shell.actions).toEqual([SETTING_UP]);
  });

  it("where the app can't do tasks, it says why, and saves nothing", async () => {
    const what = "turn on dark mode";
    const w = world({ [`every day at 9 ${what}`]: create({ what }), [what]: { kind: "task", goal: what, mode: "do" } }, { taskOff: { sentence: "Tasks need OpenAI as the model provider." } });
    expect((await w.run(`every day at 9 ${what}`)).result).toBe("Tasks need OpenAI as the model provider.");
    expect([w.shell.confirmMessages, w.store.list()]).toEqual([[], []]);
  });
});

describe("more than once a day, by the month, and once", () => {
  const search = tool("webSearch", { query: "AI news", care: "quick" });
  const all = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  it.each<[string, ToolInput, string, string]>([
    [`every hour from 9 to 11 ${NEWS}`, { days: all, times: ["09:00", "10:00", "11:00"] },
      "Every day, every hour from 9:00 AM to 11:00 AM. 3 runs on each of those days, about 90 a month.", "Today at 9:00 AM"],
    [`every other Monday at 9 ${NEWS}`, { days: ["mon"], everyWeeks: 2 }, "Every other Monday at 9:00 AM, starting 28 Dec.", "Today at 9:00 AM"],
    [`on the 1st of every month at 9 ${NEWS}`, { repeat: "monthly", days: undefined, monthDay: 1 }, "The 1st of every month at 9:00 AM.", "Friday at 9:00 AM"],
    [`tomorrow at 9 ${NEWS}`, { repeat: "once", days: undefined, date: "2026-12-29" }, "Once, on Tuesday 29 Dec at 9:00 AM.", "Tomorrow at 9:00 AM"],
  ])("%s", async (words, given, schedule, next) => {
    const w = world({ [words]: create(given), [NEWS]: search });
    const outcome = await w.run(words);
    expect(w.shell.confirmMessages).toEqual([`Save this routine?\n${schedule}\n\n${NEWS}`]);
    expect(outcome.result).toContain(` Next: ${next}.`);
    expect(w.store.list()).toMatchObject([{ what: NEWS }]);
  });

  it("a time that has gone, more often than hourly, and too many runs a day: refused, and nothing asked", async () => {
    const tries: [string, ToolInput, string][] = [
      [`today at 7 ${NEWS}`, { repeat: "once", date: "2026-12-28", times: ["07:00"] }, PASSED],
      [`on 3 January at 7 ${NEWS}`, { repeat: "once", date: "2028-01-03" }, TOO_FAR],
      [`every day at 9 and 9:30 ${NEWS}`, { times: ["09:00", "09:30"] }, TOO_OFTEN],
    ];
    for (const [words, given, why] of tries) {
      const w = world({ [words]: create(given) });
      expect([(await w.run(words)).result, w.shell.confirmMessages, w.asked.length]).toEqual([why, [], 1]);
    }
    const hourly = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`);
    const words = `every hour ${NEWS}`;
    const w = world({ [words]: create({ days: all, times: hourly }), [NEWS]: search }, { confirms: [true, true] });
    await w.run(words);
    await w.run(words);
    expect(w.store.list()).toHaveLength(2);
    expect((await w.run(words)).result).toBe(TOO_MANY_RUNS);
    // The page's edit of one of the two doesn't count itself twice.
    const { id, schedule } = w.store.list()[0]!;
    expect([w.keeper.noRoom(schedule, id), w.keeper.noRoom(weekly([1], 540), null)]).toEqual([null, TOO_MANY_RUNS]);
  });

  it("one that is over takes no room", async () => {
    const w = world({});
    const gone = { rule: { kind: "once", date: "2026-12-27" }, times: [540] } as const;
    for (let i = 0; i < MAX_ROUTINES; i += 1) w.store.add({ id: `r${i}`, what: NEWS, schedule: gone, sends: [], needsYou: false, paused: false, activeFrom: "2026-12-26 08:00" }, i);
    expect(w.keeper.save({ what: NEWS, schedule: weekly([1], 540), sends: [], needsYou: false }).ok).toBe(true);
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
    ["read this email to me", tool("readEmail"), "A routine can't read the email you have open. It can read your inbox: ask for your unread email, or for email from someone."],
    ["summarize this", tool("summarize"), "A routine can't use what you copied or what is on your screen."],
    ["post this to #social", tool("sendMessage", { channel: "#social" }), "A routine can't use what you copied or what is on your screen."],
    ["show me where Spotify is", tool("pointAt", { target: "Spotify" }), "A routine can't point at things on your screen."],
    ["press F12", { kind: "task", goal: "press F12", mode: "do" }, KEY_NOT_PRESSED],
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
      // The model squeezed each of these into one time on weekdays.
      [`tomorrow at 9 ${NEWS}`, WHEN_UNCLEAR],
      [`every hour ${NEWS}`, WHEN_UNCLEAR],
      [`every month ${NEWS}`, WHEN_UNCLEAR],
      [`every other Monday at 9 ${NEWS}`, WHEN_UNCLEAR],
      [`every day at 9 and 5 ${NEWS}`, WHEN_UNCLEAR],
      [`every 15 minutes ${NEWS}`, TOO_OFTEN],
      [`every year on the 1st of May ${NEWS}`, TOO_RARE],
    ] as const) {
      const w = world({ [words]: create() });
      expect(await refusedWith(w, words)).toBe(sentence);
      expect(w.asked).toHaveLength(1);
    }
  });

  it("no days, or no real time", async () => {
    expect(await refusedWith(world({ [ASK]: create({ days: [] }) }), ASK)).toBe(NO_TIME);
    expect(await refusedWith(world({ [ASK]: create({ times: ["25:00"] }) }), ASK)).toBe(NO_TIME);
  });

  it("too long, and one too many", async () => {
    const what = Array.from({ length: 200 }, () => "news").join(" ");
    expect(await refusedWith(world({ [`every day ${what}`]: create({ what }) }), `every day ${what}`)).toBe(TOO_LONG);

    const w = world({ [ASK]: create() });
    for (let i = 0; i < MAX_ROUTINES; i += 1) {
      w.keeper.save({ what: NEWS, schedule: weekly([1], 540), sends: [], needsYou: false });
    }
    const outcome = await w.run(ASK);
    expect([outcome.status, outcome.result, w.asked.length]).toEqual(["refused", TOO_MANY, 1]);
    expect(w.store.list()).toHaveLength(MAX_ROUTINES);
    // One saved while her yes was waited for took the last place.
    expect(w.keeper.save({ what: NEWS, schedule: weekly([1], 540), sends: [], needsYou: false })).toEqual({ ok: false, sentence: TOO_MANY });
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

  // Part 2: the plan is cut to the routine alone. Until then it was refused whole.
  it("not as a later step, fed by a web result or an issue's title: that step never runs, and what is saved is hers", async () => {
    const w = world({
      [ASK]: plan({ tool: "webSearch", arguments: { query: "AI news", care: "quick" } }, { tool: "createRoutine", arguments: { what: "{step1}", repeat: "weekly", days: ["mon"], times: ["09:00"] } }),
      [NEWS]: tool("webSearch", { query: "AI news", care: "quick" }),
    });
    const outcome = await w.run(ASK);
    expect(outcome).toMatchObject({ status: "ok", result: `Saved. Every Monday at 9:00 AM. Next: Today at 9:00 AM. ${NOTHING_ELSE}`, routineAlone: true });
    expect(w.shell.confirmMessages).toEqual([`Save this routine?\nEvery Monday at 9:00 AM.\n\n${NEWS}`]);
    expect(w.store.list()).toMatchObject([{ what: NEWS }]);
    expect(w.searches).toEqual([]);
  });

  it("the known problem of M47: her calendar read first, then a routine", async () => {
    const said = "What's on my calendar today, tell me that every morning at 9";
    const what = "What's on my calendar today, tell me that";
    const w = world({ [said]: plan({ tool: "readSchedule", arguments: { when: "today" } }, { tool: "createRoutine", arguments: { what: "{step1}", repeat: "weekly", days: ["mon"], times: ["09:00"] } }), [what]: tool("readSchedule", { when: "today" }) });
    await w.run(said);
    expect(w.store.list()).toMatchObject([{ what }]);
  });

  it("two routines in one plan: neither", async () => {
    const one = { tool: "createRoutine", arguments: { what: NEWS, repeat: "weekly", days: ["mon"], times: ["09:00"] } };
    const w = world({ [ASK]: plan(one, one) });
    expect((await w.run(ASK)).result).toBe(ONLY_A_ROUTINE);
    nothingSaved(w);
  });

  it("with something else after it: only the routine", async () => {
    const steps = plan({ tool: "createRoutine", arguments: { what: NEWS, repeat: "weekly", days: ["mon"], times: ["09:00"] } }, { tool: "sendMessage", arguments: { channel: "#social", notes: "hi" } });
    const w = world({ [ASK]: steps, [NEWS]: tool("webSearch", { query: "AI news", care: "quick" }) });
    expect((await w.run(ASK)).result).toContain(NOTHING_ELSE);
    expect(w.store.list()).toHaveLength(1);
    expect(w.sender.calls).toEqual([]);
  });

  // The plan was cut or refused above before it began. This is the second lock, for a step that got past the first.
  it("not as a step that is already running in a chain", async () => {
    const w = world({ [ASK]: create() });
    const prepared = createRoutineTool.prepare!({ what: NEWS, repeat: "weekly", days: ["mon"], times: ["09:00"] }, { chained: true, instruction: ASK, routines: w.keeper } as unknown as PrepareDeps);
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
    const w = world({ [said]: create({ what: "post standup", times: ["10:00"] }) });
    expect((await w.run(said)).result).toBe(NOT_HER_WORDS);
    expect(w.asked).toHaveLength(1);
    nothingSaved(w);
  });

  it("not when she asked for no routine: a page told the model to make one", async () => {
    const w = world({ "what does this page say?": create({ what: "what does this page say" }) });
    expect((await w.run("what does this page say?")).result).toBe(NO_WHEN);
    nothingSaved(w);
  });

  it("an argument the model adds is not what is saved", async () => {
    const w = world({
      [ASK]: create({ sends: ["sendMessage"], draft: { what: "post this to #general", schedule: weekly([1], 0), sends: ["sendMessage"] } }),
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
