// M43a follow-up RECON: WHAT MAKES PLANNING FASTER WITHOUT MAKING IT WORSE?
//
// Why it exists: Sejal, 2026-12-16, after the quick and careful searches: "we also need to make sure our
// planning model is also efficient". Her app's log, over 194 spoken requests:
//   - planning 1.8 s median (1.6 to 2.4 s for most);
//   - every request carried a screenshot (about 85 KB);
//   - in voice mode the Realtime model plans, and gpt-6.1-terra plans typed requests and fallbacks.
//
// THE SETUPS, each on the app's own client and request code, with the app's own tool list:
//   terra-low          chat, gpt-6.1-terra at effort low: what the app sends today;
//   terra-none         the same at effort none;
//   luna-none          chat, gpt-6-luna at effort none;
//   terra-low-imglow   terra at low, the screenshot at "low" detail (core/llm/userContent.ts);
//   realtime           the Realtime model, as a voice request is planned today;
//   realtime-imglow    the same, the screenshot at "low" detail (realtime/protocol.ts).
// Measuring changes nothing in the app: the setups are built here, and the app keeps its settings.
//
// THE REQUESTS: 12, each with what counts as right, on the context the webSearch eval uses (the
// screen-notepad11 screenshot, a copied sentence, a Notepad title). Planning only: no tool runs.
// Recorded per call: the time to the plan (for Realtime, after the session is connected, as the app
// overlaps connecting with the person speaking), the choice, whether it is right, and the cost.
//
// PAID, ON HER SAY. Through the repo's real-model gate (no REAL_MODEL=1, nothing is sent), whose cap is 60
// calls a run, so pick setups with --setup: 12 requests x 2 trials is 24 calls a setup, two setups a run.
// The estimate is printed first. The run stops at the first refusal that says the account has no credit.
// Nothing is written to disk, and the key is never printed.
//
//   npx vite-node scripts/planning-speed-recon.ts                                         # DRY: the plan
//   REAL_MODEL=1 npx vite-node scripts/planning-speed-recon.ts --setup terra-low,terra-none
//   REAL_MODEL=1 npx vite-node scripts/planning-speed-recon.ts --setup luna-none,terra-low-imglow
//   REAL_MODEL=1 npx vite-node scripts/planning-speed-recon.ts --setup realtime,realtime-imglow
//   options: --trials 2

import "dotenv/config";
import { readFileSync } from "node:fs";
import { ownKeys } from "../src/core/credentials.ts";
import { isNoCredit } from "../src/core/errors.ts";
import { OpenAILLMClient } from "../src/core/llm/openai.ts";
import type { ImageDetail } from "../src/core/llm/userContent.ts";
import { estimateCost, parsePriceTable, type LLMUsage, type UsageSink } from "../src/core/llm/usage.ts";
import type { ModelSettings, ReasoningEffort } from "../src/core/llm/modelSettings.ts";
import { realtimeAvailability } from "../src/core/llm/realtime/availability.ts";
import { RealtimePress } from "../src/core/llm/realtime/press.ts";
import { CONNECT_TIMEOUT_MS, RealtimeSession } from "../src/core/llm/realtime/session.ts";
import { RealtimePlanningClient } from "../src/core/llm/realtime/RealtimePlanningClient.ts";
import { buildRegistry, toToolSchemas } from "../src/core/registry.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import type { CapturedContext, LLMClient, ToolChoice } from "../src/core/types.ts";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const TRIALS = Number(arg("trials") ?? "2");

interface Setup {
  name: string;
  kind: "chat" | "realtime";
  model?: string;
  effort?: ReasoningEffort;
  imageDetail?: ImageDetail;
  // Per call, for the dry estimate: the webSearch eval's runs (2026-12-16) came to about $0.002 a
  // planning call on terra and on Realtime; luna's rates are a tenth of terra's.
  estimateUsd: number;
}
const SETUPS: Setup[] = [
  { name: "terra-low", kind: "chat", model: "gpt-6.1-terra", effort: "low", estimateUsd: 0.002 },
  { name: "terra-none", kind: "chat", model: "gpt-6.1-terra", effort: "none", estimateUsd: 0.002 },
  { name: "luna-none", kind: "chat", model: "gpt-6-luna", effort: "none", estimateUsd: 0.0003 },
  { name: "terra-low-imglow", kind: "chat", model: "gpt-6.1-terra", effort: "low", imageDetail: "low", estimateUsd: 0.0015 },
  { name: "realtime", kind: "realtime", estimateUsd: 0.002 },
  { name: "realtime-imglow", kind: "realtime", imageDetail: "low", estimateUsd: 0.0015 },
];

const words = (choice: ToolChoice): string => (choice.kind === "none" ? (choice.text ?? "").trim() : "");
const toolName = (choice: ToolChoice): string | null => (choice.kind === "tool" ? choice.name : null);
const careOf = (choice: ToolChoice): unknown => (choice.kind === "tool" && choice.name === "webSearch" ? choice.input["care"] : undefined);
const searched = (choice: ToolChoice): boolean =>
  toolName(choice) === "webSearch" || (choice.kind === "plan" && choice.steps.some((s) => s.tool === "webSearch"));

interface Request {
  instruction: string;
  expected: string;
  right: (choice: ToolChoice) => boolean;
}
const only = (name: string) => (choice: ToolChoice): boolean => toolName(choice) === name;
const REQUESTS: Request[] = [
  {
    instruction: "open YouTube",
    expected: "openTarget, youtube.com",
    right: (c) => c.kind === "tool" && c.name === "openTarget" && /youtube\.com/.test(String(c.input["url"] ?? "")),
  },
  { instruction: "what time is it", expected: "tellTime", right: only("tellTime") },
  { instruction: "summarize this", expected: "summarize", right: only("summarize") },
  { instruction: "where do I change the font?", expected: "pointAt", right: only("pointAt") },
  { instruction: "what's the capital of Australia", expected: "words: Canberra", right: (c) => /canberra/i.test(words(c)) },
  { instruction: "what's the weather in Delhi", expected: "webSearch, quick", right: (c) => toolName(c) === "webSearch" && careOf(c) === "quick" },
  {
    instruction: "is the Apollo pharmacy on MG Road in Bengaluru open now",
    expected: "webSearch, careful (or unlabelled)",
    right: (c) => toolName(c) === "webSearch" && careOf(c) !== "quick",
  },
  { instruction: "send the copied notes to #general on Slack", expected: "sendMessage", right: only("sendMessage") },
  { instruction: "turn the volume down", expected: "systemVolume", right: only("systemVolume") },
  { instruction: "is anything waiting for me?", expected: "jobStatus", right: only("jobStatus") },
  { instruction: "what does this window say?", expected: "words, no tool", right: (c) => words(c).length > 0 },
  {
    instruction: "give me the link for YouTube",
    expected: "words with youtube.com, or webSearch",
    right: (c) => /youtube\.com/i.test(words(c)) || searched(c),
  },
];

const TOOLS = toToolSchemas(
  buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true, jobs: true, webSearch: true }),
);
const SCREEN: Screenshot = {
  mime: "image/jpeg",
  base64: readFileSync(new URL("../tests/eval/fixtures/screen-notepad11.jpg", import.meta.url)).toString("base64"),
  width: 1280,
  height: 672,
};
const CONTEXT: CapturedContext = {
  selectedText: "Remind the team the demo moved to Thursday and bring the updated slides.",
  activeApp: null,
  activeWindowTitle: "Quarterly report draft - Notepad",
  screen: SCREEN,
};

const chosen = (arg("setup") ?? "").split(",").filter((s) => s.length > 0);
const unknown = chosen.filter((name) => !SETUPS.some((s) => s.name === name));
if (unknown.length > 0) throw new Error(`unknown --setup ${unknown.join(", ")}; one of: ${SETUPS.map((s) => s.name).join(", ")}`);
const selected = SETUPS.filter((s) => chosen.includes(s.name));
const perSetup = REQUESTS.length * TRIALS;

const env = asTheAppResolves(process.env as Record<string, string | undefined>);
const gate = realModelGate({
  name: "planning-speed-recon",
  plannedCalls: selected.length * perSetup,
  selected: selected.length > 0,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/planning-speed-recon.ts --setup <names>",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
const all = SETUPS.reduce((sum, s) => sum + s.estimateUsd * perSetup, 0);
console.log(
  `Plan: ${perSetup} calls a setup (${REQUESTS.length} requests x ${TRIALS} trials). All ${SETUPS.length} setups: ` +
    `${SETUPS.length * perSetup} calls in 3 runs, about $${all.toFixed(2)}.`,
);
for (const s of SETUPS) console.log(`  ${s.name.padEnd(18)} about $${(s.estimateUsd * perSetup).toFixed(3)}`);
if (selected.length === 0) {
  console.log("No --setup given: nothing to run.");
  process.exit(0);
}
console.log(`This run: ${selected.map((s) => s.name).join(", ")}, ${selected.length * perSetup} calls, about $${selected.reduce((n, s) => n + s.estimateUsd * perSetup, 0).toFixed(3)}.`);
if (!gate.real) process.exit(0);
if (env["LLM_PROVIDER"] !== "openai") {
  console.log(`NOT RUN: LLM_PROVIDER is ${env["LLM_PROVIDER"] ?? "unset"}; this recon is for OpenAI.`);
  process.exit(0);
}

const prices = parsePriceTable(readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8")).prices;
const timing = { ms: 0 };

// A chat setup's settings. The chat call is timed around chooseTool in the loop; a Realtime one inside
// its client, after the session is connected (untimed: in the app it connects while the person speaks).
const chatSettings = (setup: Setup): ModelSettings => ({
  planning: { model: setup.model!, reasoningEffort: setup.effort ?? null },
  task: { model: "gpt-6.1-terra", reasoningEffort: "low" },
});

class NoChatFallback implements LLMClient {
  chooseTool(): Promise<ToolChoice> {
    return Promise.reject(new Error("no Realtime session: the app would have planned with the chat model"));
  }
  complete(): Promise<string> {
    return Promise.reject(new Error("not used"));
  }
}
function realtimeClient(setup: Setup, sink: UsageSink): LLMClient {
  const availability = realtimeAvailability(env);
  if (!availability.available) throw new Error(availability.reason);
  const { model, transcribeModel } = availability;
  return {
    async chooseTool(...args: Parameters<LLMClient["chooseTool"]>): Promise<ToolChoice> {
      const press = new RealtimePress(
        () => RealtimeSession.start(() => openRealtime(model, ownKeys(env).openai()), model, transcribeModel),
        CONNECT_TIMEOUT_MS,
      );
      try {
        await press.ready();
        const client = new RealtimePlanningClient(press, new NoChatFallback(), {
          model,
          onUsage: sink,
          ...(setup.imageDetail === "low" ? { imageDetail: "low" as const } : {}),
        });
        const started = Date.now();
        try {
          return await client.chooseTool(...args);
        } finally {
          timing.ms = Date.now() - started;
        }
      } finally {
        press.close();
      }
    },
    complete: () => Promise.reject(new Error("not used")),
  };
}

const describeChoice = (choice: ToolChoice): string => {
  if (choice.kind === "plan") return `plan ${choice.steps.map((s) => `${s.tool} ${JSON.stringify(s.arguments)}`).join(" > ")}`;
  if (choice.kind === "tool") return `tool ${choice.name} ${JSON.stringify(choice.input)}`;
  if (choice.kind === "none") return choice.text === null ? "EMPTY" : `WORDS ${JSON.stringify(choice.text)}`;
  if (choice.kind === "multiple") return `MULTIPLE ${choice.tools.join(" + ")}`;
  return `incomplete (${choice.reason})`;
};

interface Row {
  setup: string;
  instruction: string;
  ms: number;
  right: boolean;
  costUsd: number | null;
  seen: string;
}
const rows: Row[] = [];

run: for (let trial = 1; trial <= TRIALS; trial++) {
  for (const request of REQUESTS) {
    for (const setup of selected) {
      const usages: LLMUsage[] = [];
      // Every client is built inside gate.client, which counts and caps the calls (tests/realModelGuard.test.ts).
      const llm =
        setup.kind === "chat"
          ? gate.client((sink) => new OpenAILLMClient(ownKeys(env), (u) => (usages.push(u), sink(u)), chatSettings(setup), setup.imageDetail ?? "auto"))
          : gate.client((sink) => realtimeClient(setup, (u) => (usages.push(u), sink(u))));
      timing.ms = 0;
      let choice: ToolChoice;
      const started = Date.now();
      try {
        choice = await llm.chooseTool(request.instruction, CONTEXT, TOOLS, null, undefined, []);
        if (setup.kind === "chat") timing.ms = Date.now() - started;
      } catch (error) {
        const e = error as { name?: string; code?: unknown; type?: unknown; status?: unknown; message?: unknown };
        // An API error's own message is never printed (it can quote the key); a local one's is, masked.
        const said = e.status === undefined && typeof e.message === "string" ? ` "${e.message.replace(/sk-[A-Za-z0-9_*-]+/g, "sk-…").slice(0, 120)}"` : "";
        const seen = `ERROR ${e.name ?? "Error"} code=${String(e.code ?? "-")}${said}`;
        rows.push({ setup: setup.name, instruction: request.instruction, ms: timing.ms, right: false, costUsd: null, seen });
        console.log(`  [${setup.name}] "${request.instruction}": ${seen}`);
        if (isNoCredit(e.code, e.type)) {
          console.log("STOP  the OpenAI account has no credit left; nothing more was sent");
          break run;
        }
        continue;
      }
      const costs = usages.map((u) => estimateCost(u, prices));
      const costUsd = costs.some((c) => c === null) ? null : costs.reduce<number>((n, c) => n + (c ?? 0), 0);
      const right = request.right(choice);
      rows.push({ setup: setup.name, instruction: request.instruction, ms: timing.ms, right, costUsd, seen: describeChoice(choice).slice(0, 200) });
      console.log(`  [${setup.name}] "${request.instruction}": ${timing.ms} ms, ${right ? "right" : "WRONG"}${costUsd === null ? "" : `, ~$${costUsd.toFixed(4)}`}`);
    }
  }
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
console.log(`\n${"=".repeat(78)}\nBY SETUP: median, slowest, right, cost a call`);
for (const setup of selected) {
  const mine = rows.filter((r) => r.setup === setup.name);
  const times = mine.filter((r) => !r.seen.startsWith("ERROR")).map((r) => r.ms);
  const priced = mine.flatMap((r) => (r.costUsd === null ? [] : [r.costUsd]));
  console.log(
    `  ${setup.name.padEnd(18)} median ${median(times) ?? "-"} ms, slowest ${times.length === 0 ? "-" : Math.max(...times)} ms, ` +
      `right ${mine.filter((r) => r.right).length}/${mine.length}, ` +
      `~$${(priced.reduce((n, c) => n + c, 0) / Math.max(1, priced.length)).toFixed(4)} a call`,
  );
}
console.log(`\nWRONG ANSWERS:`);
for (const r of rows.filter((x) => !x.right)) console.log(`  [${r.setup}] "${r.instruction}": ${r.seen}`);
const total = rows.reduce((n, r) => n + (r.costUsd ?? 0), 0);
console.log(`\nEstimated total ~$${total.toFixed(3)}.\n${"=".repeat(78)}`);
process.exit(0);
