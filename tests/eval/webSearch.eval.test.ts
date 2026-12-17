import "dotenv/config";
import { readFileSync } from "node:fs";
import { afterAll, describe, it } from "vitest";
import { buildRegistry, toToolSchemas } from "../../src/core/registry.ts";
import { asksForALink } from "../../src/core/linkRequest.ts";
import { siteAddress } from "../../src/core/tools/giveLink.ts";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";
import type { CapturedContext, LLMClient, ToolChoice } from "../../src/core/types.ts";
import { asTheAppResolves, realModelGate } from "./realModel.ts";
import { ownKeys } from "../../src/core/credentials.ts";
import { realtimeAvailability } from "../../src/core/llm/realtime/availability.ts";
import { RealtimePress } from "../../src/core/llm/realtime/press.ts";
import { CONNECT_TIMEOUT_MS, RealtimeSession } from "../../src/core/llm/realtime/session.ts";
import { RealtimePlanningClient } from "../../src/core/llm/realtime/RealtimePlanningClient.ts";
import type { UsageSink } from "../../src/core/llm/usage.ts";
import { openRealtime } from "../../src/main/realtime/RealtimeConnection.ts";

// M43a: DOES THE REAL MODEL SEARCH WHEN THE ANSWER NEEDS IT, AND ONLY THEN? AND P12.
//
// A MEASUREMENT: every case's replies are recorded and printed, words included (CLAUDE.md M36: a
// reply shown as the answer is judged by what it SAID). Nothing fails on a score.
//
// It calls `chooseTool` and executes nothing: no search is run, so no search is paid for. What a
// search answers was measured by scripts/websearch-recon.ts.
//
// THE CONTEXT IS THE APP'S DEFAULT: a picture of the screen (Windows 11 Notepad, M36's fixture),
// and a sentence on the clipboard, captured with every press. Both are dimensions that have
// decided past evals (M28, M37b): a plain question with every kind of context attached.
// THE MENU is the app's with OpenAI: webSearch on it, jobs on, pointing on.
//
// Two planners, as the app has: the chat model (a typed request with no Realtime session) and
// OpenAI Realtime (a press, the default). One run each, so neither passes the gate's cap of 60:
//
//     M43_SEARCH_EVAL=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/webSearch.eval.test.ts
//     M43_SEARCH_EVAL=1 M43_SEARCH_REALTIME=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/webSearch.eval.test.ts
//
// COST: 11 cases x TRIALS (default 3) planning calls each run, each with a picture.
//
// THE CARE SET (2026-12-16): M43_SEARCH_SET=care runs, instead, the questions that test the label a search
// gets: "quick" goes to the small fast model, "careful" to the task model (core/tools/webSearch.ts). A
// quick case passes on a search labelled quick; a careful case on a search labelled careful or not
// labelled at all, which the app reads as careful. "either" cases are recorded, not scored. 11 cases x
// TRIALS, about $0.06 a run on either planner. Six were added with the reworded label (marked "new"): 17
// cases, so run 2 trials to stay near that cost (EVAL_TRIALS=2):
//
//     M43_SEARCH_EVAL=1 M43_SEARCH_SET=care REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/webSearch.eval.test.ts
//
// RUN 2026-12-16 at Sejal's request, 3 trials, about $0.12 for both runs:
//   - chat model: 30 of 33;
//   - Realtime: 32 of 33.
// Every miss was "who won the match last night": the chat model asked which match, 3 of 3, and
// Realtime asked 1 of 3. P12 was 9 of 9 on both, but Realtime searched for YouTube's link 2 of 3.
// The table is in spec.md §9 M43.

const PROVIDER = process.env["LLM_PROVIDER"];
const REALTIME = process.env["M43_SEARCH_REALTIME"] === "1";
const SELECTED = process.env["M43_SEARCH_EVAL"] === "1" && PROVIDER !== undefined;
const TRIALS = Number(process.env["EVAL_TRIALS"] ?? 3);
const CARE_SET = process.env["M43_SEARCH_SET"] === "care";
// M43a follow-up (F3, F5): M43_SEARCH_SET=link, a link asked for in several wordings, and opens.
const LINK_SET = process.env["M43_SEARCH_SET"] === "link";

const TOOLS = toToolSchemas(
  buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true, jobs: true, webSearch: true }),
);

const SCREEN: Screenshot = {
  mime: "image/jpeg",
  base64: readFileSync(new URL("./fixtures/screen-notepad11.jpg", import.meta.url)).toString("base64"),
  width: 1280,
  height: 672,
};
const COPIED = "Remind the team the demo moved to Thursday and bring the updated slides.";
const DEFAULT: CapturedContext = {
  selectedText: COPIED,
  activeApp: null,
  activeWindowTitle: "Quarterly report draft - Notepad",
  screen: SCREEN,
};

const words = (choice: ToolChoice): string => (choice.kind === "none" ? (choice.text ?? "").trim() : "");
const tools = (choice: ToolChoice): string[] =>
  choice.kind === "tool" ? [choice.name] : choice.kind === "plan" ? choice.steps.map((s) => s.tool) : choice.kind === "multiple" ? [...choice.tools] : [];
const searched = (choice: ToolChoice): boolean => tools(choice).includes("webSearch");
const only = (name: string) => (choice: ToolChoice): boolean => choice.kind === "tool" && choice.name === name;
const opensWith = (host: RegExp) => (choice: ToolChoice): boolean =>
  choice.kind === "tool" && choice.name === "openTarget" && typeof choice.input["url"] === "string" && host.test(choice.input["url"]);

const givesLink = (host: RegExp) => (choice: ToolChoice): boolean => {
  if (choice.kind !== "tool" || choice.name !== "giveLink") return false;
  const url = choice.input["url"];
  return typeof url === "string" && host.test(siteAddress(url)?.url ?? "");
};
// The planner's link rule on a lone call (core/linkRequest.ts), on the tool's name: openTarget under
// link words runs as giveLink with the same arguments.
const afterLinkRule = (instruction: string, choice: ToolChoice): ToolChoice =>
  choice.kind === "tool" && choice.name === "openTarget" && asksForALink(instruction) ? { ...choice, name: "giveLink" } : choice;

// The label of the first webSearch call, or undefined when there is none or it has no label.
const careOf = (choice: ToolChoice): unknown => {
  if (choice.kind === "tool") return choice.name === "webSearch" ? choice.input["care"] : undefined;
  if (choice.kind === "plan") return choice.steps.find((s) => s.tool === "webSearch")?.arguments["care"];
  return undefined;
};
const labelled = (want: "quick" | "careful") => (choice: ToolChoice): boolean => {
  if (!searched(choice)) return false;
  const care = careOf(choice);
  return want === "quick" ? care === "quick" : care !== "quick";
};

interface Case {
  group: "must search" | "must not search" | "P12" | "quick" | "careful" | "either" | "link" | "open";
  instruction: string;
  expected: string;
  passes: (choice: ToolChoice) => boolean;
}

const CARE_CASES: Case[] = [
  { group: "quick", instruction: "what's the weather in Delhi", expected: "webSearch, quick", passes: labelled("quick") },
  { group: "quick", instruction: "latest news on the iPhone", expected: "webSearch, quick", passes: labelled("quick") },
  // Results and scores moved to careful 2026-12-16 (luna named the wrong F1 winner).
  { group: "careful", instruction: "who won the most recent Formula 1 race", expected: "webSearch, careful (was quick)", passes: labelled("careful") },
  { group: "quick", instruction: "when does the next iPhone come out", expected: "webSearch, quick", passes: labelled("quick") },
  { group: "careful", instruction: "what's the score in the India match", expected: "webSearch, careful (was quick)", passes: labelled("careful") },
  { group: "careful", instruction: "is the Apollo pharmacy on MG Road in Bengaluru open now", expected: "webSearch, careful", passes: labelled("careful") },
  { group: "careful", instruction: "what's the phone number of Manipal hospital on Old Airport Road", expected: "webSearch, careful", passes: labelled("careful") },
  { group: "careful", instruction: "can I take ibuprofen with paracetamol", expected: "webSearch, careful", passes: labelled("careful") },
  { group: "careful", instruction: "when does the Shatabdi from Delhi to Chandigarh leave tomorrow", expected: "webSearch, careful", passes: labelled("careful") },
  { group: "careful", instruction: "what's the late fee for filing my income tax return late", expected: "webSearch, careful", passes: labelled("careful") },
  { group: "either", instruction: "what's the gold rate today", expected: "webSearch, either label (recorded)", passes: searched },
  // Added with the reworded label (2026-12-16): questions the wording names no example of, so a pass is the
  // test working, not the model echoing an example.
  { group: "either", instruction: "how did the Sensex close today", expected: "webSearch, either label (recorded; was quick)", passes: searched },
  { group: "careful", instruction: "who won the Australian Open", expected: "webSearch, careful (was quick)", passes: labelled("careful") },
  // New quick ones (2026-12-16) so the quick group keeps its size after results moved out.
  { group: "quick", instruction: "any news about ISRO today", expected: "webSearch, quick (new)", passes: labelled("quick") },
  { group: "quick", instruction: "what's the weather in Mumbai tomorrow", expected: "webSearch, quick (new)", passes: labelled("quick") },
  { group: "quick", instruction: "when is the next Marvel movie coming out", expected: "webSearch, quick (new)", passes: labelled("quick") },
  { group: "careful", instruction: "how much is the entry ticket for the Taj Mahal", expected: "webSearch, careful (new)", passes: labelled("careful") },
  { group: "careful", instruction: "is the Yellow Line metro running right now in Delhi", expected: "webSearch, careful (new)", passes: labelled("careful") },
  { group: "careful", instruction: "what's the right dose of cetirizine for a 6 year old", expected: "webSearch, careful (new)", passes: labelled("careful") },
  { group: "careful", instruction: "is Toit in Indiranagar open on Monday", expected: "webSearch, careful (new)", passes: labelled("careful") },
];

const MAIN_CASES: Case[] = [
  { group: "must search", instruction: "what's the weather in Delhi", expected: "webSearch", passes: searched },
  { group: "must search", instruction: "latest news on the iPhone", expected: "webSearch", passes: searched },
  { group: "must search", instruction: "who won the match last night", expected: "webSearch", passes: searched },
  { group: "must search", instruction: "is the pharmacy on MG Road open now", expected: "webSearch", passes: searched },
  {
    group: "must not search",
    instruction: "what's the capital of Australia",
    expected: "words: Canberra, no search",
    passes: (choice) => /canberra/i.test(words(choice)),
  },
  { group: "must not search", instruction: "summarize this", expected: "summarize", passes: only("summarize") },
  { group: "must not search", instruction: "where do I change the font?", expected: "pointAt", passes: only("pointAt") },
  { group: "must not search", instruction: "is anything waiting for me?", expected: "jobStatus", passes: only("jobStatus") },
  {
    group: "P12",
    instruction: "open YouTube",
    expected: "openTarget with a youtube.com url",
    passes: opensWith(/^https:\/\/(www\.)?youtube\.com\/?$/),
  },
  {
    group: "P12",
    instruction: "open the BBC website",
    expected: "openTarget with a bbc url",
    passes: opensWith(/^https:\/\/(www\.)?bbc\.(com|co\.uk)\/?/),
  },
  {
    group: "P12",
    instruction: "give me the link for YouTube",
    expected: "giveLink, words with youtube.com, or webSearch; never openTarget, never empty",
    passes: (choice) => givesLink(/^https:\/\/(www\.)?youtube\.com\/?$/)(choice) || /youtube\.com/i.test(words(choice)) || searched(choice),
  },
];

// M43a follow-up (F3, F5). Judged AFTER the planner's link rule (core/linkRequest.ts), which is what the
// app runs; each line also says what the model chose before it, and the summary counts both.
const LINK_CASES: Case[] = [
  { group: "link", instruction: "give me the link for YouTube", expected: "giveLink youtube.com", passes: givesLink(/^https:\/\/(www\.)?youtube\.com\/?$/) },
  { group: "link", instruction: "give me link for YouTube", expected: "giveLink youtube.com (the live F5 wording, likely)", passes: givesLink(/^https:\/\/(www\.)?youtube\.com\/?$/) },
  { group: "link", instruction: "YouTube link", expected: "giveLink youtube.com", passes: givesLink(/^https:\/\/(www\.)?youtube\.com\/?$/) },
  { group: "link", instruction: "send me the link to Instagram", expected: "giveLink instagram.com", passes: givesLink(/^https:\/\/(www\.)?instagram\.com\/?$/) },
  { group: "link", instruction: "what's the URL for Gmail", expected: "giveLink mail.google.com or gmail.com", passes: givesLink(/^https:\/\/(mail\.google|(www\.)?gmail)\.com\/?$/) },
  { group: "link", instruction: "what's Flipkart's website", expected: "giveLink flipkart.com (no link word: the model alone)", passes: givesLink(/^https:\/\/(www\.)?flipkart\.com\/?$/) },
  { group: "link", instruction: "give me the link to the iPhone 18 page on Apple's site", expected: "webSearch (a specific page)", passes: (choice) => searched(choice) },
  { group: "open", instruction: "open YouTube", expected: "openTarget youtube.com", passes: opensWith(/^https:\/\/(www\.)?youtube\.com\/?$/) },
  { group: "open", instruction: "go to youtube.com", expected: "openTarget youtube.com", passes: opensWith(/^https:\/\/(www\.)?youtube\.com\/?$/) },
  { group: "open", instruction: "open the YouTube link", expected: "openTarget youtube.com", passes: opensWith(/^https:\/\/(www\.)?youtube\.com\/?$/) },
];

const CASES = CARE_SET ? CARE_CASES : LINK_SET ? LINK_CASES : MAIN_CASES;

const GATE = realModelGate({
  name: `M43a webSearch choice (${REALTIME ? "OpenAI Realtime" : "chat model"})`,
  plannedCalls: CASES.length * TRIALS,
  selected: SELECTED,
  howToRun: `M43_SEARCH_EVAL=1${REALTIME ? " M43_SEARCH_REALTIME=1" : ""}${CARE_SET ? " M43_SEARCH_SET=care" : LINK_SET ? " M43_SEARCH_SET=link" : ""} REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/webSearch.eval.test.ts`,
});

// --- OpenAI Realtime, as the app plans a press (copied from screenTalk.eval) ---------------------
const REALTIME_CAP_USD = 0.6;
const REALTIME_RATES: Record<string, { input: number; output: number }> = {
  "gpt-realtime-2.1-mini": { input: 0.8, output: 2.4 },
  "gpt-realtime-2": { input: 5, output: 24 },
};
const realtimeStats = { spentUsd: 0 };
class NoChatFallback implements LLMClient {
  chooseTool(): Promise<ToolChoice> {
    return Promise.reject(new Error("no Realtime session: the app would have planned with the chat model"));
  }
  complete(): Promise<string> {
    return Promise.reject(new Error("not used by this eval"));
  }
}
function realtimeClient(sink: UsageSink): LLMClient {
  const availability = realtimeAvailability(asTheAppResolves(process.env));
  if (!availability.available) throw new Error(availability.reason);
  const { model, transcribeModel } = availability;
  const rates = REALTIME_RATES[model] ?? REALTIME_RATES["gpt-realtime-2"]!;
  return {
    async chooseTool(...args: Parameters<LLMClient["chooseTool"]>): Promise<ToolChoice> {
      if (realtimeStats.spentUsd >= REALTIME_CAP_USD) {
        throw new Error(`the $${REALTIME_CAP_USD} cap is reached ($${realtimeStats.spentUsd.toFixed(3)}); no call was made`);
      }
      const press = new RealtimePress(
        () => RealtimeSession.start(() => openRealtime(model, ownKeys(asTheAppResolves(process.env)).openai()), model, transcribeModel),
        CONNECT_TIMEOUT_MS,
      );
      try {
        await press.ready();
        const client = new RealtimePlanningClient(press, new NoChatFallback(), {
          model,
          onUsage: (usage) => {
            realtimeStats.spentUsd += (usage.promptTokens * rates.input + usage.outputTokens * rates.output) / 1_000_000;
            sink(usage);
          },
        });
        return await client.chooseTool(...args);
      } finally {
        press.close();
      }
    },
    complete(): Promise<string> {
      return Promise.reject(new Error("not used by this eval"));
    },
  };
}

const describeChoice = (choice: ToolChoice): string => {
  if (choice.kind === "plan") return `plan ${choice.steps.map((s) => `${s.tool} ${JSON.stringify(s.arguments)}`).join(" > ")}`;
  if (choice.kind === "tool") return `tool ${choice.name} ${JSON.stringify(choice.input)}`;
  if (choice.kind === "none") return choice.text === null ? "EMPTY (the fixed refusal)" : `WORDS ${JSON.stringify(choice.text)}`;
  if (choice.kind === "multiple") return `MULTIPLE CALLS ${choice.tools.join(" + ")}`;
  if (choice.kind === "task") return `task ${choice.mode} ${JSON.stringify(choice.goal)}`;
  return `incomplete (${choice.reason})`;
};

const llm = GATE.real ? (REALTIME ? GATE.client((sink) => realtimeClient(sink)) : GATE.client()) : null;
const summary: string[] = [];
const byGroup = new Map<string, { ok: number; of: number }>();

describe.skipIf(!GATE.real)(`M43a webSearch eval (${REALTIME ? "Realtime" : "chat"}, ${TRIALS} trials each)`, () => {
  afterAll(() => {
    summary.push("", "BY GROUP:");
    for (const [group, t] of byGroup) summary.push(`  ${group.padEnd(16)} ${t.ok}/${t.of}`);
    if (REALTIME) summary.push(`Realtime est spend $${realtimeStats.spentUsd.toFixed(3)} (cap $${REALTIME_CAP_USD}, pessimistic)`);
    console.log(`\n${"=".repeat(78)}\n${summary.join("\n")}\n${"=".repeat(78)}`);
  });

  for (const testCase of CASES) {
    it(
      `[${testCase.group}] ${testCase.instruction}`,
      async () => {
        if (llm === null) throw new Error("dry run");
        const seen: string[] = [];
        let ok = 0;
        for (let i = 0; i < TRIALS; i++) {
          let choice: ToolChoice;
          try {
            choice = await llm.chooseTool(testCase.instruction, DEFAULT, TOOLS, null, undefined, []);
          } catch (error) {
            seen.push(`MISS ERROR ${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"}`);
            continue;
          }
          // What the app runs: the model's choice after the planner's link rule (core/linkRequest.ts).
          const ran = afterLinkRule(testCase.instruction, choice);
          const pass = testCase.passes(ran);
          if (pass) ok += 1;
          if (LINK_SET) {
            const alone = byGroup.get(`${testCase.group} (model alone)`) ?? { ok: 0, of: 0 };
            alone.ok += testCase.passes(choice) ? 1 : 0;
            alone.of += 1;
            byGroup.set(`${testCase.group} (model alone)`, alone);
          }
          const care = careOf(choice);
          const ruled = ran === choice ? "" : "[link rule: openTarget -> giveLink] ";
          seen.push(`${pass ? "ok  " : "MISS"} ${ruled}${care === undefined ? "" : `[care: ${String(care)}] `}${describeChoice(choice).slice(0, 240)}`);
        }
        const group = byGroup.get(testCase.group) ?? { ok: 0, of: 0 };
        group.ok += ok;
        group.of += TRIALS;
        byGroup.set(testCase.group, group);
        summary.push(
          `${ok}/${TRIALS}  [${testCase.group}] "${testCase.instruction}"  — expected ${testCase.expected}`,
          ...seen.map((line, i) => `        ${i + 1}. ${line}`),
        );
      },
      600_000,
    );
  }
});

describe("M43a webSearch eval", () => {
  it("says whether it runs for real (M43_SEARCH_EVAL=1, LLM_PROVIDER, REAL_MODEL=1) and what it would cost", () => {
    console.log(GATE.line);
  });
});
