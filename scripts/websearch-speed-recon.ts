// M43a RECON 3: WHAT MAKES A WEB SEARCH FASTER, AND WHAT DOES IT COST IN QUALITY?
//
// Why it exists: Sejal, 2026-12-16, on the built webSearch: "6 to 15 secs is too much time taken".
// What recon 2 measured (scripts/websearch-recon.ts, one trial each, gpt-6.1-terra at low effort):
//   - 5.1 s for "capital of Australia" with NO search at all (7 output tokens);
//   - 6.1 to 8.9 s for one search;
//   - 14.7 s for the news, which searched and then opened two pages.
// So most of the wait is the call itself, and the rest is pages opened after the search.
//
// What OpenAI's web search guide offers to change (read 2026-12-16):
//   - `search_context_size` (low, medium, high);
//   - `max_tool_calls` (a request field), which may stop the page opening;
//   - reasoning effort `none` (gpt-6.1-terra accepts it; the app sends `low`);
//   - `gpt-6-luna`, the small model, which also takes web_search.
// The guide states no latency figure for any of them, so this measures them.
//
// THE VARIANTS, each on the app's own request (`searchRequest`: store:false, the app's instructions,
// IN / Asia/Kolkata as user_location), streamed, so the time to the first word is measured too:
//   as built      gpt-6.1-terra, effort low, context default;
//   effort none   gpt-6.1-terra, effort none;
//   context low   gpt-6.1-terra, effort low, search_context_size low;
//   fast          gpt-6.1-terra, effort none, search_context_size low, max_tool_calls 1;
//   luna fast     gpt-6-luna, effort none, search_context_size low, max_tool_calls 1.
// Four questions the app must search for, 2 trials each, interleaved so no variant gets the quiet
// minute. Recorded per call:
//   - the total time, and the time to the first word of the answer;
//   - the search items (search / open_page);
//   - the sources the app would show (readSearchReply);
//   - the billed searches and the cost;
//   - the first 200 characters of the answer, to judge quality by eye.
//
// PAID, ON HER SAY: 40 calls, through the repo's real-model gate (no REAL_MODEL=1, nothing is sent).
// Estimate below; this script's own total, from each response's usage, stops it past --cap. It
// creates, posts and sends nothing. The key is never printed. Nothing is written to disk.
//
//   npx vite-node scripts/websearch-speed-recon.ts                 # DRY: prints the plan
//   REAL_MODEL=1 npx vite-node scripts/websearch-speed-recon.ts    # paid
//   options: --cap 1.5 (USD, hard stop), --trials 2,
//            --skip 1:0,1:1 (trial:question-index pairs already measured, for every variant; the first run
//            stopped at 11 of 40 when the account ran out of credit, 2026-12-16)
//   The run stops at the first refusal that says the account has no credit (core/errors.ts isNoCredit).

import "dotenv/config";
import OpenAI from "openai";
import { ownKey } from "../src/core/credentials.ts";
import { searchRequest } from "../src/core/llm/openaiSearch.ts";
import { readSearchReply, type SearchReply } from "../src/core/llm/searchResponse.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";
import { isNoCredit } from "../src/core/errors.ts";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const CAP_USD = Number(arg("cap") ?? "1.5");
const TRIALS = Number(arg("trials") ?? "2");
const SKIP = new Set((arg("skip") ?? "").split(",").filter((s) => s.length > 0));

// USD per million tokens, from llm-prices.json and the models page (read 2026-12-16), and a search.
const RATES: Record<string, { input: number; cachedInput: number; output: number }> = {
  "gpt-6.1-terra": { input: 1.0, cachedInput: 0.05, output: 5.0 },
  // The models page gives $0.1 in and $0.5 out; no cached rate was read, so the full input rate.
  "gpt-6-luna": { input: 0.1, cachedInput: 0.1, output: 0.5 },
};
const PER_SEARCH = 0.01;

interface Variant {
  name: string;
  model: string;
  effort: string;
  contextLow: boolean;
  maxToolCalls?: number;
  // Per call, for the dry estimate: recon 2 averaged about 2.5 cents on terra, most of it tokens.
  estimateUsd: number;
}
const VARIANTS: Variant[] = [
  { name: "as built", model: "gpt-6.1-terra", effort: "low", contextLow: false, estimateUsd: 0.03 },
  { name: "effort none", model: "gpt-6.1-terra", effort: "none", contextLow: false, estimateUsd: 0.03 },
  { name: "context low", model: "gpt-6.1-terra", effort: "low", contextLow: true, estimateUsd: 0.025 },
  { name: "fast", model: "gpt-6.1-terra", effort: "none", contextLow: true, maxToolCalls: 1, estimateUsd: 0.02 },
  { name: "luna fast", model: "gpt-6-luna", effort: "none", contextLow: true, maxToolCalls: 1, estimateUsd: 0.012 },
];
const QUESTIONS = [
  "what's the weather in Delhi",
  "latest news on the iPhone",
  "who won the most recent Formula 1 race",
  "is the Apollo pharmacy on MG Road in Bengaluru open now",
];
const LOCATION = { country: "IN", timezone: "Asia/Kolkata" };

const calls = VARIANTS.length * (QUESTIONS.length * TRIALS - SKIP.size);
const estimate = (QUESTIONS.length * TRIALS - SKIP.size) * VARIANTS.reduce((sum, v) => sum + v.estimateUsd, 0);
const env = asTheAppResolves(process.env as Record<string, string | undefined>);
const gate = realModelGate({
  name: "websearch-speed-recon",
  plannedCalls: 0,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/websearch-speed-recon.ts",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
console.log(
  `Plan: ${calls} searches (${VARIANTS.length} variants x ${QUESTIONS.length} questions x ${TRIALS} trials), ` +
    `about $${estimate.toFixed(2)}, stopped past $${CAP_USD.toFixed(2)}.`,
);
if (!gate.real) process.exit(0);
if (env["LLM_PROVIDER"] !== "openai") {
  console.log(`NOT RUN: LLM_PROVIDER is ${env["LLM_PROVIDER"] ?? "unset"}; this recon is for OpenAI.`);
  process.exit(0);
}

const { apiKey, baseURL } = ownKey(env["OPENAI_API_KEY"]);
const client = new OpenAI({ apiKey, baseURL, organization: null, project: null, logLevel: "warn" });

const body = (v: Variant, query: string) => {
  const base = searchRequest({ model: v.model, reasoning: { effort: v.effort } }, query, LOCATION);
  return {
    ...base,
    stream: true as const,
    ...(v.maxToolCalls === undefined ? {} : { max_tool_calls: v.maxToolCalls }),
    tools: base.tools.map((tool) => (v.contextLow ? { ...tool, search_context_size: "low" } : tool)),
  };
};

interface Row {
  variant: string;
  question: string;
  totalMs: number;
  firstWordMs: number | null;
  items: string;
  sources: number;
  searches: number;
  costUsd: number;
  answer: string;
  error?: string;
}
const rows: Row[] = [];
let spent = 0;

run: for (let trial = 1; trial <= TRIALS; trial++) {
  for (const [index, question] of QUESTIONS.entries()) {
    if (SKIP.has(`${trial}:${index}`)) continue;
    for (const v of VARIANTS) {
      if (spent > CAP_USD) {
        console.log(`STOP  the estimate reached $${spent.toFixed(3)}, past --cap`);
        break run;
      }
      const started = Date.now();
      let firstWordMs: number | null = null;
      let final: (SearchReply & { usage?: OpenAI.Responses.ResponseUsage; output?: unknown[] }) | null = null;
      try {
        const stream = (await client.responses.create(
          body(v, question) as unknown as OpenAI.Responses.ResponseCreateParamsStreaming,
        )) as unknown as AsyncIterable<{ type: string; response?: unknown }>;
        for await (const event of stream) {
          if (event.type === "response.output_text.delta" && firstWordMs === null) firstWordMs = Date.now() - started;
          if (event.type === "response.completed" || event.type === "response.incomplete" || event.type === "response.failed") {
            final = event.response as typeof final;
          }
        }
      } catch (error) {
        const e = error as { constructor?: { name?: string }; status?: number; code?: string };
        rows.push({
          variant: v.name, question, totalMs: Date.now() - started, firstWordMs, items: "", sources: 0, searches: 0, costUsd: 0, answer: "",
          error: `${e.constructor?.name ?? "Error"} status=${e.status ?? "-"} code=${e.code ?? "-"}`,
        });
        console.log(`  [${v.name}] "${question}": REFUSED ${rows.at(-1)!.error}`);
        if (isNoCredit(e.code, (error as { type?: unknown }).type)) {
          console.log("STOP  the OpenAI account has no credit left; nothing more was sent");
          break run;
        }
        continue;
      }
      const totalMs = Date.now() - started;
      if (final === null) {
        rows.push({ variant: v.name, question, totalMs, firstWordMs, items: "", sources: 0, searches: 0, costUsd: 0, answer: "", error: "no final response event" });
        continue;
      }
      const items = ((final.output ?? []) as { type?: string; action?: { type?: string } }[])
        .map((i) => (i.type === "web_search_call" ? (i.action?.type ?? "call") : (i.type ?? "?")))
        .filter((t) => t !== "message" && t !== "reasoning")
        .join("+");
      let answer = "";
      let sources = 0;
      let searches = 0;
      try {
        const read = readSearchReply(final);
        answer = read.text;
        sources = read.sources.length;
        searches = read.searches;
      } catch (error) {
        answer = `(not readable: ${error instanceof Error ? error.name : "error"})`;
      }
      const u = final.usage;
      const rate = RATES[v.model] ?? RATES["gpt-6.1-terra"]!;
      const input = u?.input_tokens ?? 0;
      const cached = u?.input_tokens_details?.cached_tokens ?? 0;
      const output = u?.output_tokens ?? 0;
      const costUsd = ((input - cached) * rate.input + cached * rate.cachedInput + output * rate.output) / 1e6 + searches * PER_SEARCH;
      spent += costUsd;
      rows.push({ variant: v.name, question, totalMs, firstWordMs, items, sources, searches, costUsd, answer });
      console.log(
        `  [${v.name}] "${question}": ${totalMs} ms (first word ${firstWordMs ?? "-"} ms), ${items || "no search"}, ` +
          `${sources} sources, ~$${costUsd.toFixed(4)} (total ~$${spent.toFixed(3)})`,
      );
    }
  }
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
console.log(`\n${"=".repeat(78)}\nBY VARIANT: median total, median first word, range, page opens, sources, cost per search`);
for (const v of VARIANTS) {
  const mine = rows.filter((r) => r.variant === v.name && r.error === undefined);
  const totals = mine.map((r) => r.totalMs);
  const firsts = mine.flatMap((r) => (r.firstWordMs === null ? [] : [r.firstWordMs]));
  const opens = mine.reduce((n, r) => n + r.items.split("+").filter((t) => t === "open_page").length, 0);
  const noSources = mine.filter((r) => r.sources === 0).length;
  const cost = mine.reduce((n, r) => n + r.costUsd, 0) / Math.max(1, mine.length);
  const errors = rows.filter((r) => r.variant === v.name && r.error !== undefined).length;
  console.log(
    `  ${v.name.padEnd(12)} total ${median(totals) ?? "-"} ms (${Math.min(...totals)}-${Math.max(...totals)}), ` +
      `first word ${median(firsts) ?? "-"} ms; open_page ${opens}; no sources ${noSources}/${mine.length}; ` +
      `~$${cost.toFixed(4)} each${errors > 0 ? `; ${errors} refused` : ""}`,
  );
}
console.log(`\nANSWERS (first 200 characters, to judge quality):`);
for (const question of QUESTIONS) {
  console.log(`\n"${question}"`);
  for (const r of rows.filter((x) => x.question === question)) {
    console.log(`  [${r.variant}] ${r.error ?? JSON.stringify(r.answer.slice(0, 200))}`);
  }
}
console.log(`\nEstimated total ~$${spent.toFixed(3)}.\n${"=".repeat(78)}`);
