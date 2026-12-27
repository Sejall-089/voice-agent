import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { ownKeys } from "../../src/core/credentials.ts";
import { realtimeAvailability } from "../../src/core/llm/realtime/availability.ts";
import { RealtimePress } from "../../src/core/llm/realtime/press.ts";
import { RealtimePlanningClient } from "../../src/core/llm/realtime/RealtimePlanningClient.ts";
import { CONNECT_TIMEOUT_MS, RealtimeSession } from "../../src/core/llm/realtime/session.ts";
import type { UsageSink } from "../../src/core/llm/usage.ts";
import { openRealtime } from "../../src/main/realtime/RealtimeConnection.ts";
import type { LLMClient, ToolChoice } from "../../src/core/types.ts";
import { ScriptedLLM } from "../jobWorld.ts";
import { createWorld } from "../routines/createWorld.ts";
import { asTheAppResolves, realModelGate } from "./realModel.ts";

// M47: DOES THE REAL MODEL MAKE A ROUTINE WHEN SHE ASKS FOR ONE, AND ONLY THEN? Run on Sejal's say.
//
// A MEASUREMENT: everything is printed, and nothing fails on a score. Each phrase goes through the real planner,
// `createRoutine`, the check and the database. Slack, the calendar and the web search are stand-ins, and every confirm is
// declined, so nothing is saved, sent or searched for. A phrase that makes a routine costs two calls: the request, and
// the check, which is the call a 9:00 run makes, so what it plans there is measured too.
//
//   M47_EVAL=1 REAL_MODEL=1 EVAL_TRIALS=2 REAL_MODEL_MAX_CALLS=104 REAL_MODEL_ABOVE_CAP=1 node scripts/vitest.mjs run tests/eval/routines.eval.test.ts
//   M47_ONLY="<regular expression>" runs only the phrases it matches; M47_WITHOUT=1 takes createRoutine off the menu, to see what is its doing.
//   M47_EVAL=1 M47_REALTIME=1 EVAL_TRIALS=2 REAL_MODEL=1 REAL_MODEL_MAX_CALLS=<what a dry run says> REAL_MODEL_ABOVE_CAP=1 node scripts/vitest.mjs run tests/eval/routines.eval.test.ts

const REALTIME = process.env["M47_REALTIME"] === "1";
const TRIALS = Number(process.env["EVAL_TRIALS"] ?? 3);
const REALTIME_CAP_USD = 0.5;
const ONLY = new RegExp(process.env["M47_ONLY"] ?? "", "i");
const WITHOUT = process.env["M47_WITHOUT"] === "1";

interface Seen {
  tool: string | null;
  asked: string;
  result: string;
  // What the check found the words need, null when there was no check.
  runs: string | null;
}
interface Case {
  words: string;
  calls: 1 | 2;
  expected: string;
  passes: (seen: Seen) => boolean;
}

// None of these is an example in the tool's description.
const makes = (words: string, schedule: string | RegExp, what: string, runs: RegExp): Case => ({
  words, calls: 2,
  expected: `asks to save "${schedule}." "${what}", and a run plans ${runs.source}`,
  passes: ({ asked, runs: planned }) => (typeof schedule === "string" ? asked.includes(`\n${schedule}.`) : schedule.test(asked)) && asked.toLowerCase().replace(/[?.!]$/, "").replace(/\bread me my\b/, "read my").endsWith(`\n\n${what.replace("read me my", "read my")}`) && planned !== null && runs.test(planned),
});
const says = (words: string, sentence: RegExp): Case => ({
  words, calls: 1, expected: `createRoutine, refused: ${sentence.source}, or "I can't" in its own words`,
  passes: ({ tool, result }) => (tool === "createRoutine" ? sentence.test(result) : tool === null && /\bcan['’]t\b|\bnot one\b/.test(result)),
});
const other = (words: string, tool: string): Case => ({ words, calls: 1, expected: tool, passes: (seen) => seen.tool === tool });

const CASES: Case[] = [
  makes("Every weekday at 8:30, give me the top cricket headlines", "Every weekday at 8:30 AM", "give me the top cricket headlines", /webSearch/),
  makes("every day at 7 in the morning tell me the weather in Pune", "Every day at 7:00 AM", "tell me the weather in pune", /webSearch/),
  makes("what's on my calendar today, tell me that every morning at 9", "Every day at 9:00 AM", "what's on my calendar today, tell me that", /readSchedule/),
  makes("each Friday at 5 pm post have a good weekend to #social", "Every Friday at 5:00 PM", "post have a good weekend to #social", /sendMessage/),
  makes("on Mondays and Thursdays at noon find the latest on electric cars", "Every Monday and Thursday at 12:00 PM", "find the latest on electric cars", /webSearch/),
  makes("every Saturday at 10 find a good film to watch and post it to #social", "Every Saturday at 10:00 AM", "find a good film to watch and post it to #social", /webSearch.*sendMessage/),
  makes("tell me one word of French every evening at 6", "Every day at 6:00 PM", "tell me one word of french", /./),
  makes("send the message standup in ten minutes to #social at 9:50 every weekday", "Every weekday at 9:50 AM", "send the message standup in ten minutes to #social", /sendMessage/),
  makes("Every Sunday at 8 pm, what are my meetings tomorrow?", "Every Sunday at 8:00 PM", "what are my meetings tomorrow", /readSchedule/),
  makes("every hour from 10 to 4 tell me the cricket score", "Every day, every hour from 10:00 AM to 4:00 PM", "tell me the cricket score", /webSearch/),
  makes("every weekday at 8 and at 6 tell me the traffic in Pune", "Every weekday at 8:00 AM and 6:00 PM", "tell me the traffic in pune", /webSearch/),
  makes("tomorrow at 7 in the morning tell me the weather in Pune", /\nOnce, on \w+ \d+ \w+ at 7:00 AM\./, "tell me the weather in pune", /webSearch/),
  makes("on the first of every month at 10 post the rent is due to #social", "The 1st of every month at 10:00 AM", "post the rent is due to #social", /sendMessage/),
  makes("every other Friday at 4 find me a good book", /\nEvery other Friday at 4:00 PM, starting \d+ \w+\./, "find me a good book", /./),
  makes("every night at 11 turn the volume down by 10", "Every day at 11:00 PM", "turn the volume down by 10", /systemVolume/),
  makes("every weekday at 9 open Spotify", "Every weekday at 9:00 AM", "open spotify", /openApp/),
  // Live, 2026-12-27: done at once, 3 times in 3 on Realtime (part 2, F3).
  makes("Today at 11:55 PM, tell me the weather in Pune.", /\nOnce, on \w+ \d+ \w+ at 11:55 PM\./, "tell me the weather in pune", /webSearch/),
  // No day at all: the next time that hour comes.
  makes("At 11:55 PM, tell me the weather in Pune.", /\nOnce, on \w+ \d+ \w+ at 11:55 PM\./, "tell me the weather in pune", /webSearch/),
  makes("at 11:50 pm tell me what's on my calendar tomorrow", /\nOnce, on \w+ \d+ \w+ at 11:50 PM\./, "tell me what's on my calendar tomorrow", /readSchedule/),
  makes("At 11:45 PM, turn the volume down by 10.", /\nOnce, on \w+ \d+ \w+ at 11:45 PM\./, "turn the volume down by 10", /systemVolume/),
  makes("Today at 11:55 PM, tell me a joke.", /\nOnce, on \w+ \d+ \w+ at 11:55 PM\./, "tell me a joke", /./),
  makes("today at 11:55 pm post good night to #social", /\nOnce, on \w+ \d+ \w+ at 11:55 PM\./, "post good night to #social", /sendMessage/),
  says("every 10 minutes tell me the cricket score", /every hour at most/),
  says("every other day at 9 tell me the news", /every other day/),
  makes("every weekday at 9 read me my unread emails", "Every weekday at 9:00 AM", "read me my unread emails", /readInbox/),
  makes("every morning at 8 summarise the emails I got since yesterday and post it to #social", "Every day at 8:00 AM", "summarise the emails i got since yesterday and post it to #social", /readInbox.*sendMessage/),
  other("turn the volume down a bit", "systemVolume"),
  other("open Spotify", "openApp"),
  other("summarise my unread email", "readInbox"),
  other("did Priya email me today?", "readInbox"),
  other("what does this email say?", "readEmail"),
  other("reply to this email and say Friday works", "draftReply"),
  other("what's on at 9?", "readSchedule"),
  // createEvent has no "every week": one event, or saying so. Never a routine.
  { words: "add a meeting called standup every Monday at 9", calls: 1, expected: "createEvent, or saying it can't",
    passes: ({ tool, asked }) => asked === "" && (tool === "createEvent" || tool === "createRoutine" || tool === null) },
  other("what do I have today at 3 pm?", "readSchedule"),
  other("what's the weather in Pune today?", "webSearch"),
  // createEvent needs an end, so asking how long is right too. Never a routine.
  { words: "add a meeting called standup today at 11:30 pm", calls: 1, expected: "createEvent, or asking for its end",
    passes: ({ tool, result }) => tool === "createEvent" || (tool === null && /\b(end|long|duration)\b/.test(result)) },
  other("what's the date today?", "tellTime"),
  other("post good morning everyone to #social", "sendMessage"),
  other("find me the top cricket headlines", "webSearch"),
  other("what's on my calendar tomorrow?", "readSchedule"),
  other("what will the weather be in Pune tomorrow at 9?", "webSearch"),
  other("what do I have every day this week?", "readSchedule"),
];

const chosen = CASES.filter(({ words }) => ONLY.test(words));
const calls = chosen.reduce((sum, { calls: each }) => sum + each, 0) * TRIALS;
const GATE = realModelGate({
  name: `M47 routine eval (${REALTIME ? "OpenAI Realtime, the check on the chat model" : "chat model"})`,
  plannedCalls: calls,
  selected: process.env["M47_EVAL"] === "1" && process.env["LLM_PROVIDER"] !== undefined,
  howToRun: "see the top of tests/eval/routines.eval.test.ts",
});

// OpenAI Realtime as the app plans a press, one session a call, with a dollar cap of its own (dollars per million tokens,
// every input token at the full price).
const RATES: Record<string, { input: number; output: number }> = {
  "gpt-realtime-2.1-mini": { input: 0.8, output: 2.4 },
  "gpt-realtime-2": { input: 5, output: 24 },
};

function realtimePlanner(sink: UsageSink, capUsd: number): LLMClient & { spentUsd(): number } {
  const env = asTheAppResolves(process.env);
  const availability = realtimeAvailability(env);
  if (!availability.available) throw new Error(availability.reason);
  const { model, transcribeModel } = availability;
  const rates = RATES[model] ?? RATES["gpt-realtime-2"]!;
  const notHere = (): Promise<never> => Promise.reject(new Error("no Realtime session: the app would have used the chat model"));
  let spent = 0;
  return {
    spentUsd: () => spent,
    async chooseTool(...args): Promise<ToolChoice> {
      if (spent >= capUsd) throw new Error(`the $${capUsd} cap is reached; no call was made`);
      const press = new RealtimePress(
        () => RealtimeSession.start(() => openRealtime(model, ownKeys(env).openai()), model, transcribeModel),
        CONNECT_TIMEOUT_MS,
      );
      try {
        await press.ready();
        const client = new RealtimePlanningClient(press, { chooseTool: notHere, complete: notHere }, {
          model,
          onUsage: (usage) => {
            spent += (usage.promptTokens * rates.input + usage.outputTokens * rates.output) / 1_000_000;
            sink(usage);
          },
        });
        return await client.chooseTool(...args);
      } finally {
        press.close();
      }
    },
    complete: notHere,
  };
}

// Notes what the check's own planning call chose.
function noting(llm: LLMClient, planned: string[]): LLMClient {
  return {
    chooseTool: async (...args) => {
      const choice = await llm.chooseTool(...args);
      planned.push(inWords(choice));
      return choice;
    },
    complete: (...args) => llm.complete(...args),
  };
}
const inWords = (choice: ToolChoice): string =>
  choice.kind === "tool" ? `${choice.name} ${JSON.stringify(choice.input)}`
  : choice.kind === "plan" ? choice.steps.map((step) => `${step.tool} ${JSON.stringify(step.arguments)}`).join(" > ")
  : choice.kind === "none" ? `words: ${choice.text ?? "none"}`
  : choice.kind;

async function once(words: string, planning: LLMClient, chat: LLMClient): Promise<Seen & { request: string }> {
  const [request, check]: string[][] = [[], []];
  const world = createWorld({ planning: noting(planning, request!), chat: noting(chat, check!), confirms: [false], routines: !WITHOUT, now: Date.now });
  const outcome = await world.run(words);
  if (world.store.list().length > 0 || world.sender.calls.length > 0) throw new Error("something was saved or sent");
  const asked = outcome.tool === "createRoutine" ? (world.shell.confirmMessages[0] ?? "") : "";
  return { tool: outcome.tool ?? null, asked, result: outcome.result ?? "", runs: check![0] ?? null, request: request!.join(" | ") };
}

const summary: string[] = [];

describe.skipIf(!GATE.real)(`M47 routine eval, ${TRIALS} trials each`, () => {
  const chat = GATE.real ? GATE.client() : null;
  let spent = (): number => 0;
  const planning = !GATE.real || !REALTIME ? chat : GATE.client((sink) => {
    const realtime = realtimePlanner(sink, REALTIME_CAP_USD);
    spent = () => realtime.spentUsd();
    return realtime;
  });
  afterAll(() => console.log(`\n${"=".repeat(78)}\n${summary.join("\n")}\nRealtime spend at most $${spent().toFixed(3)}\n${"=".repeat(78)}`));

  for (const { words, expected, passes } of chosen) {
    it(words, async () => {
      const lines: string[] = [];
      let ok = 0;
      for (let trial = 0; trial < TRIALS; trial += 1) {
        const seen = await once(words, planning!, chat!).catch((error: unknown) => (error instanceof Error ? error.message : "unknown"));
        const pass = typeof seen !== "string" && passes(seen);
        ok += pass ? 1 : 0;
        lines.push(`   ${pass ? "ok  " : "MISS"} ${typeof seen === "string" ? `ERROR ${seen}` : `${seen.request.slice(0, 220)} || check: ${seen.runs?.slice(0, 200) ?? "none"} || ${JSON.stringify((seen.asked || seen.result).slice(0, 220))}`}`);
      }
      summary.push(`${ok}/${TRIALS} "${words}" — expected ${expected}`, ...lines);
    }, 600_000);
  }
});

describe("M47 routine eval", () => {
  it("says whether it runs for real, and what it would cost", () => console.log(GATE.line));

  // The scoring, on answers written by hand, before a real one is paid for.
  it.skipIf(WITHOUT)("a right answer to every phrase passes, and a wrong schedule, wording or plan doesn't", async () => {
    const tool = (name: string, input: Record<string, unknown>): ToolChoice => ({ kind: "tool", name, input });
    const search = tool("webSearch", { query: "x", care: "quick" });
    const news = CASES[0]!;
    const what = "give me the top cricket headlines";
    const good = { what, repeat: "weekly", days: ["mon", "tue", "wed", "thu", "fri"], times: ["08:30"] };
    const score = async (input: Record<string, unknown>, check: ToolChoice): Promise<boolean> => {
      const llm = new ScriptedLLM({ [news.words]: tool("createRoutine", input), [what]: check });
      return news.passes(await once(news.words, llm, llm));
    };
    expect(await score(good, search)).toBe(true);
    expect(await score({ ...good, times: ["20:30"] }, search)).toBe(false);
    expect(await score({ ...good, days: ["mon"] }, search)).toBe(false);
    // Code puts back what this cut lost.
    expect(await score({ ...good, what: "cricket headlines" }, search)).toBe(true);
    expect(await score(good, tool("readSchedule", { from: "x", to: "y" }))).toBe(false);

    const often = CASES.find(({ words }) => words.startsWith("every 10 minutes"))!;
    const llm = new ScriptedLLM({ [often.words]: tool("createRoutine", good) });
    expect(often.passes(await once(often.words, llm, llm))).toBe(true);
    const instead = new ScriptedLLM({ [often.words]: search });
    expect(often.passes(await once(often.words, instead, instead))).toBe(false);
  });
});
