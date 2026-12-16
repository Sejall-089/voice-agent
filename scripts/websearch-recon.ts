// M43a RECON: WHAT DOES OPENAI'S WEB SEARCH REALLY SEND BACK, ON THE MODEL THE APP RUNS?
//
// Written before any of webSearch is built, so the fixtures come from a real capture and not from
// the docs (CLAUDE.md: "Recon before fixtures", and "recon the failure shapes, not just the happy
// path"). The docs (read 2026-12-16) leave two things open, and this answers them:
//   - does gpt-6.1-terra take the `web_search` tool at all? The guide names only gpt-6.3-astra;
//   - does `store: false` work with it? The guide never mentions `store`.
// Recorded per case:
//   - the output items' types, in order;
//   - each web_search_call's status and action (type, and the query's field name, which the guide's
//     example and its prose disagree on);
//   - the message's url_citation annotations: their count, their fields, and whether start/end land
//     inside the text;
//   - `action.sources` when asked for with `include`;
//   - usage (input, cached, output, reasoning);
//   - the time taken.
//
// The cases:
//   1-3  searches the app must do (weather, news, a result);
//   4    a search that should find nothing;
//   5    a control the model should answer without searching, with the tool offered;
//   6    a refused key (free: OpenAI refuses it before any work). Only the error's class, status and
//        code are printed, never its message, which quotes the key (CLAUDE.md).
//
// PAID, ON HER SAY: five searches on the key in .env, through the repo's real-model gate (no
// REAL_MODEL=1, nothing is sent). Estimate: about 2.5 cents a search ($0.01 a call, plus the
// search's content tokens and the answer at gpt-6.1-terra's rates). This script's own total, from
// each response's usage, stops it past --cap. It creates, posts and sends nothing. The key is never
// printed.
//
//   npx vite-node scripts/websearch-recon.ts --out <dir>               # DRY: prints the plan
//   REAL_MODEL=1 npx vite-node scripts/websearch-recon.ts --out <dir>  # paid
//   options: --cap 0.25 (USD, hard stop)
//
// <dir> gets one JSON file per case: the whole response, for the fixtures. It holds text from web
// pages, so put it in a scratch folder, not the repo.

import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import OpenAI from "openai";
import { ownKey } from "../src/core/credentials.ts";
import { readModelSettings, settingsFor } from "../src/core/llm/modelSettings.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const OUT = arg("out");
const CAP_USD = Number(arg("cap") ?? "0.25");
if (!OUT) throw new Error("--out <dir> is required (a scratch folder: the captures hold web text)");

// gpt-6.1-terra's rates (llm-prices.json, read 2026-12-16) and the search call's price (OpenAI's
// pricing page, read 2026-12-16: "$10.00 / 1k calls + Search content tokens billed at model rates").
const PER_M = { input: 1.0, cachedInput: 0.05, output: 5.0 };
const PER_SEARCH = 0.01;

const CASES: { name: string; input: string; expect: "search" | "no search" }[] = [
  { name: "weather", input: "What's the weather in Delhi today?", expect: "search" },
  { name: "news", input: "What's the latest news about the iPhone?", expect: "search" },
  { name: "result", input: "Who won the most recent Formula 1 race?", expect: "search" },
  { name: "nothing", input: "What does the word 'zqxvmplorth' mean?", expect: "search" },
  { name: "control", input: "What is the capital of Australia?", expect: "no search" },
];

const env = asTheAppResolves(process.env as Record<string, string | undefined>);
const task = settingsFor(readModelSettings("openai", env), "summarize");
const gate = realModelGate({
  name: "websearch-recon",
  plannedCalls: 0,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/websearch-recon.ts --out <dir>",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
console.log(
  `Plan: ${CASES.length} searches on ${task.model}` +
    (task.reasoningEffort ? ` (effort ${task.reasoningEffort})` : "") +
    `, about $${(CASES.length * 0.025).toFixed(2)}, stopped past $${CAP_USD.toFixed(2)}; then one refused key (free).`,
);
if (!gate.real) process.exit(0);
if (env["LLM_PROVIDER"] !== "openai") {
  console.log(`NOT RUN: LLM_PROVIDER is ${env["LLM_PROVIDER"] ?? "unset"}; this recon is for OpenAI.`);
  process.exit(0);
}
mkdirSync(OUT, { recursive: true });

const sdk = (apiKey: string): OpenAI =>
  new OpenAI({ apiKey, baseURL: ownKey(apiKey).baseURL, organization: null, project: null, logLevel: "warn" });
const client = sdk(ownKey(env["OPENAI_API_KEY"]).apiKey);

const request = (input: string) => ({
  model: task.model,
  ...(task.reasoningEffort ? { reasoning: { effort: task.reasoningEffort } } : {}),
  store: false,
  max_output_tokens: 4096,
  tools: [{ type: "web_search" as const }],
  include: ["web_search_call.action.sources" as const],
  input: [{ role: "user" as const, content: input }],
});

type Item = Record<string, unknown>;
let spent = 0;
let failures = 0;
const note = (ok: boolean, line: string): void => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${line}`);
};

for (const c of CASES) {
  if (spent > CAP_USD) {
    console.log(`STOP  the estimate reached $${spent.toFixed(3)}, past --cap; ${c.name} not run`);
    break;
  }
  console.log(`\n== ${c.name}: "${c.input}" (expected: ${c.expect})`);
  const started = Date.now();
  let response: OpenAI.Responses.Response;
  try {
    response = (await client.responses.create(request(c.input))) as OpenAI.Responses.Response;
  } catch (error) {
    const e = error as { constructor?: { name?: string }; status?: number; code?: string; type?: string };
    note(false, `refused: ${e.constructor?.name ?? "Error"} status=${e.status ?? "-"} code=${e.code ?? "-"} type=${e.type ?? "-"}`);
    continue;
  }
  const ms = Date.now() - started;
  writeFileSync(join(OUT, `${c.name}.json`), JSON.stringify(response, null, 2));

  const items = response.output as unknown as Item[];
  console.log(`  ${ms} ms, status ${response.status}, output items: ${items.map((i) => String(i["type"])).join(", ")}`);
  const calls = items.filter((i) => i["type"] === "web_search_call");
  for (const call of calls) {
    const action = (call["action"] ?? {}) as Item;
    const sources = Array.isArray(action["sources"]) ? (action["sources"] as Item[]) : null;
    console.log(
      `  web_search_call: status=${String(call["status"])} action.type=${String(action["type"])} action keys=[${Object.keys(action).join(", ")}]` +
        (sources ? ` sources=${sources.length} (keys of the first: ${Object.keys(sources[0] ?? {}).join(", ")})` : ""),
    );
  }
  const message = items.find((i) => i["type"] === "message");
  const part = ((message?.["content"] as Item[] | undefined) ?? []).find((p) => p["type"] === "output_text");
  const text = typeof part?.["text"] === "string" ? (part["text"] as string) : "";
  const annotations = ((part?.["annotations"] as Item[] | undefined) ?? []).filter((a) => a["type"] === "url_citation");
  const inside = annotations.every((a) => {
    const s = a["start_index"], e = a["end_index"];
    return typeof s === "number" && typeof e === "number" && s >= 0 && s <= e && e <= text.length;
  });
  const hosts = [...new Set(annotations.map((a) => { try { return new URL(String(a["url"])).hostname; } catch { return "(not a URL)"; } }))];
  const nonHttps = annotations.filter((a) => !String(a["url"]).startsWith("https://")).length;
  console.log(
    `  text: ${text.length} chars; url_citation: ${annotations.length}` +
      (annotations[0] ? ` (fields: ${Object.keys(annotations[0]).join(", ")})` : "") +
      `; offsets inside the text: ${inside}; not https: ${nonHttps}; hosts: ${hosts.join(", ") || "none"}`,
  );
  const u = response.usage;
  const input = u?.input_tokens ?? 0;
  const cached = u?.input_tokens_details?.cached_tokens ?? 0;
  const output = u?.output_tokens ?? 0;
  const reasoning = u?.output_tokens_details?.reasoning_tokens ?? 0;
  // Billed searches come from `tool_usage.web_search.num_requests`, not from counting web_search_call
  // items: the first real run saw 3 items (a search and two open_page) billed as 1 request.
  const toolUsage = (response as unknown as { tool_usage?: { web_search?: { num_requests?: number } } }).tool_usage;
  const billed = toolUsage?.web_search?.num_requests ?? calls.length;
  const cost = ((input - cached) * PER_M.input + cached * PER_M.cachedInput + output * PER_M.output) / 1e6 + billed * PER_SEARCH;
  spent += cost;
  console.log(`  usage: input ${input} (cached ${cached}), output ${output} (reasoning ${reasoning}); billed searches ${billed}; ~$${cost.toFixed(4)} (total ~$${spent.toFixed(3)})`);
  note(c.expect === "search" ? calls.length > 0 : calls.length === 0, `${c.name}: ${calls.length} search call(s), as expected: ${c.expect}`);
}

console.log(`\n== refused key (free)`);
try {
  await sdk("sk-recon-not-a-real-key").responses.create(request("test"));
  note(false, "a made-up key was accepted");
} catch (error) {
  const e = error as { constructor?: { name?: string }; status?: number; code?: string; type?: string };
  note(true, `refused: ${e.constructor?.name ?? "Error"} status=${e.status ?? "-"} code=${e.code ?? "-"} type=${e.type ?? "-"}`);
}

console.log(`\nEstimated total ~$${spent.toFixed(3)}. Captures in ${OUT}.`);
console.log(failures === 0 ? "ALL AS EXPECTED" : `${failures} NOT AS EXPECTED (see above)`);
