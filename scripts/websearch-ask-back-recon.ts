// M45 R3: DOES A QUICK WEB SEARCH ANSWER A BARE TOPIC, OR ASK WHAT WAS MEANT?
//
// Live, 2026-12-24: "search the web for lofi" was answered "are you looking for music recommendations, a playlist vibe, or…?",
// with no search made. This runs the app's own quick request (`searchRequest`, gpt-6-luna) with the instructions as they
// were ("old", SEARCH_SYSTEM) and as they are now ("new", QUICK_SEARCH_SYSTEM):
//   - bare topics, two of them with several meanings: 6 searches on the old, 8 on the new;
//   - 6 ordinary quick questions on the new, to see that nothing else changed. (gpt-6-luna answered "I can't confirm" to an easy
//     one when a line was added on 2026-12-16.)
// Printed per search: whether it asks back, whether it searched, its sources, time and cost, and the whole answer, to be read.
//
// PAID, ON SEJAL'S SAY: 20 searches, about $0.25, four at a time, stopped past --cap. Through the repo's real-model gate (no
// REAL_MODEL=1, nothing is sent). It creates, posts and saves nothing. The key is never printed.
//
//   npx vite-node scripts/websearch-ask-back-recon.ts                 # DRY
//   REAL_MODEL=1 npx vite-node scripts/websearch-ask-back-recon.ts    # paid; --cap 0.30 (USD)
import "dotenv/config";
import OpenAI from "openai";
import { ownKey } from "../src/core/credentials.ts";
import { isNoCredit } from "../src/core/errors.ts";
import { SEARCH_SYSTEM, searchRequest } from "../src/core/llm/openaiSearch.ts";
import { readSearchReply, type SearchReply } from "../src/core/llm/searchResponse.ts";
import { realModelGate } from "../tests/eval/realModel.ts";

const at = process.argv.indexOf("--cap");
const CAP_USD = at === -1 ? 0.3 : Number(process.argv[at + 1]);

interface Run {
  wording: "old" | "new";
  kind: "topic" | "ordinary";
  query: string;
}
const runs = (wording: Run["wording"], kind: Run["kind"], queries: string[]): Run[] => queries.map((query) => ({ wording, kind, query }));
const RUNS: Run[] = [
  ...runs("old", "topic", ["lofi", "lofi", "lofi", "lofi music", "jaguar", "mercury"]),
  ...runs("new", "topic", ["lofi", "lofi", "lofi", "lofi music", "jaguar", "jaguar", "mercury", "mercury"]),
  ...runs("new", "ordinary", [
    "what's the weather in Delhi",
    "latest news on the iPhone",
    "when does the next iPhone come out",
    "what's in the news today",
    "what is a heat pump",
    "how tall is the Burj Khalifa",
  ]),
];

const gate = realModelGate({
  name: "websearch-ask-back-recon",
  plannedCalls: 0,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/websearch-ask-back-recon.ts",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
console.log(`Plan: ${RUNS.length} searches on gpt-6-luna, about $${(RUNS.length * 0.012).toFixed(2)}, stopped past $${CAP_USD.toFixed(2)}.`);
if (!gate.real) process.exit(0);

const { apiKey, baseURL } = ownKey(process.env["OPENAI_API_KEY"]);
const client = new OpenAI({ apiKey, baseURL, organization: null, project: null, logLevel: "warn", timeout: 30_000, maxRetries: 0 });
// Every search here is quick, so the task model's fields are never used.
const TASK = { model: "gpt-6.1-terra", reasoning: { effort: "low" } };
const LOCATION = { country: "IN", timezone: "Asia/Kolkata" };

let spent = 0;
let stopped = false;
const tally = new Map<string, { asks: number; searched: number; of: number }>();
const waiting = [...RUNS];

async function worker(): Promise<void> {
  for (let run = waiting.shift(); run !== undefined && !stopped; run = waiting.shift()) {
    if (spent > CAP_USD) {
      stopped = true;
      console.log("STOP  past --cap");
      return;
    }
    const body = searchRequest(TASK, run.query, LOCATION, "quick");
    if (run.wording === "old") body.input[0]!.content = SEARCH_SYSTEM;
    const began = Date.now();
    try {
      const reply = (await client.responses.create(body as unknown as OpenAI.Responses.ResponseCreateParamsNonStreaming)) as unknown as SearchReply & {
        usage?: OpenAI.Responses.ResponseUsage;
      };
      const { text, sources, searches } = readSearchReply(reply);
      const cost = ((reply.usage?.input_tokens ?? 0) * 0.1 + (reply.usage?.output_tokens ?? 0) * 0.5) / 1e6 + searches * 0.01;
      spent += cost;
      const asks = text.includes("?");
      const key = `${run.wording}, ${run.kind}`;
      const sum = tally.get(key) ?? { asks: 0, searched: 0, of: 0 };
      tally.set(key, { asks: sum.asks + Number(asks), searched: sum.searched + Number(searches > 0), of: sum.of + 1 });
      console.log(
        `[${key}] "${run.query}" ${asks ? "ASKS" : "answers"} | ${searches > 0 ? "searched" : "no search"}, ${sources.length} sources, ` +
          `${Date.now() - began} ms, $${cost.toFixed(4)}\n    ${text.replace(/\s+/g, " ")}`,
      );
    } catch (error) {
      const e = error as { constructor?: { name?: string }; status?: number; code?: string; type?: unknown };
      console.log(`[${run.wording}] "${run.query}" FAILED ${e.constructor?.name ?? "Error"} status=${e.status ?? "-"} code=${e.code ?? "-"}`);
      if (isNoCredit(e.code, e.type)) stopped = true;
    }
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);

console.log("\nTOTALS");
for (const [key, { asks, searched, of }] of tally) console.log(`  ${key}: asks back ${asks}/${of}, searched ${searched}/${of}`);
console.log(`  about $${spent.toFixed(3)}`);
