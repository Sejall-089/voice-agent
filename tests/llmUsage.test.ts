import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { call, reply, says, usage } from "./fakes/openaiReply.ts";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import {
  UsageTracker,
  createUsageLog,
  estimateCost,
  formatUsageLine,
  parsePriceTable,
  usageFromRealtime,
  type LLMUsage,
  type PriceTable,
  type RealtimeUsageBlock,
} from "../src/core/llm/usage.ts";
import { PROVIDER_MODELS, REALTIME_MODELS, TRANSCRIBE_MODELS } from "../src/core/llm/modelSettings.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../src/core/planner.ts";
import type {
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  Tool,
  ToolChoice,
  ToolSchema,
} from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";

// USAGE LOGGING: what each model call used, what it was for, and what it probably cost.
//
// No network and no key: each vendor SDK is mocked (as in tests/llm-truncation.test.ts), and the
// mocked responses carry a `usage` block in the SHAPE THE SDK'S OWN TYPES DECLARE —
// `input_tokens_details.cached_tokens` and `output_tokens_details.reasoning_tokens` for
// OpenAI (node_modules/openai/resources/responses/responses.d.ts), `cache_read_input_tokens` for
// Anthropic. What a live response's numbers look like is a live fact; what the code does with a
// block of that shape is not, and is what is pinned here.
//
// THE OTHER HALF OF THE CLAIM IS "NO BEHAVIOUR CHANGE": the request sent to the SDK is compared
// with and without a sink, and the label is checked never to reach it.

const { openaiCreate, anthropicCreate } = vi.hoisted(() => ({
  openaiCreate: vi.fn(),
  anthropicCreate: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class {
    responses = { create: openaiCreate };
  },
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: anthropicCreate };
  },
}));

const { OpenAILLMClient } = await import("../src/core/llm/openai.ts");
const { AnthropicLLMClient } = await import("../src/core/llm/anthropic.ts");

const CONTEXT: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: null };
const TOOLS: ToolSchema[] = [
  { name: "summarize", description: "Summarize the selected text", inputSchema: { type: "object", properties: {} } },
];

// A planning call the way the bill describes one: a prompt that is mostly cached, and an output
// that is mostly reasoning around a tool call a few dozen tokens long.
const OPENAI_TOOL_CALL = reply([call("summarize")], { usage: usage({ input: 6800, cached: 6500, output: 912, reasoning: 832 }) });

const PRICES: PriceTable = {
  "gpt-5": { input: 1.25, cachedInput: 0.125, output: 10 },
};

beforeEach(() => {
  openaiCreate.mockReset();
  anthropicCreate.mockReset();
});

describe("OpenAI client — what a call reports", () => {
  it("reports a planning call's prompt, cached, reasoning and output tokens", async () => {
    openaiCreate.mockResolvedValue(OPENAI_TOOL_CALL);
    const seen: LLMUsage[] = [];

    const choice = await new OpenAILLMClient("sk-test", (usage) => seen.push(usage)).chooseTool(
      "summarize this",
      CONTEXT,
      TOOLS,
      null,
    );

    expect(choice).toEqual({ kind: "tool", name: "summarize", input: {} });
    expect(seen).toEqual([
      {
        purpose: "planning",
        model: "gpt-6.1-terra",
        promptTokens: 6800,
        cachedTokens: 6500,
        reasoningTokens: 832,
        outputTokens: 912,
      },
    ]);
  });

  it("labels a call with the purpose it was given", async () => {
    openaiCreate.mockResolvedValue(OPENAI_TOOL_CALL);
    const seen: LLMUsage[] = [];
    const client = new OpenAILLMClient("sk-test", (usage) => seen.push(usage));

    await client.chooseTool("summarize this", CONTEXT, TOOLS, null, "retry");

    expect(seen.map((usage) => usage.purpose)).toEqual(["retry"]);
  });

  it("reports a complete() call under its own label, and unlabelled as 'complete'", async () => {
    openaiCreate.mockResolvedValue(reply([says(" a summary ")], { usage: usage({ input: 420, output: 310, reasoning: 192 }) }));
    const seen: LLMUsage[] = [];
    const client = new OpenAILLMClient("sk-test", (usage) => seen.push(usage));

    expect(await client.complete("system", "user", "summarize")).toBe("a summary");
    await client.complete("system", "user");

    expect(seen).toEqual([
      { purpose: "summarize", model: "gpt-6.1-terra", promptTokens: 420, cachedTokens: 0, reasoningTokens: 192, outputTokens: 310 },
      { purpose: "complete", model: "gpt-6.1-terra", promptTokens: 420, cachedTokens: 0, reasoningTokens: 192, outputTokens: 310 },
    ]);
  });

  it("sends the SAME request with a sink as without one, and never sends the label", async () => {
    // Pinned clock: the request carries "Current time", and two calls a millisecond apart
    // must not differ for that reason.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-14T10:00:00Z"));
    try {
      openaiCreate.mockResolvedValue(OPENAI_TOOL_CALL);

      await new OpenAILLMClient("sk-test").chooseTool("summarize this", CONTEXT, TOOLS, null);
      await new OpenAILLMClient("sk-test", () => undefined).chooseTool("summarize this", CONTEXT, TOOLS, null, "retry");
      await new OpenAILLMClient("sk-test").complete("system", "user");
      await new OpenAILLMClient("sk-test", () => undefined).complete("system", "user", "format");

      const sent = openaiCreate.mock.calls.map((call) => call[0] as Record<string, unknown>);
      expect(sent[1]).toEqual(sent[0]);
      expect(sent[3]).toEqual(sent[2]);
      for (const request of sent) {
        expect(JSON.stringify(request)).not.toMatch(/purpose|"retry"|"format"/);
        // No setting is changed by this work: the model, and no reasoning effort.
        expect(request["model"]).toBe("gpt-6.1-terra");
        expect(request).not.toHaveProperty("reasoning");
      }
      expect(sent[0]?.["max_output_tokens"]).toBe(8192);
      expect(sent[2]?.["max_output_tokens"]).toBe(4096);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports nothing — not a row of zeros — when the response has no usage block", async () => {
    openaiCreate.mockResolvedValue({ ...OPENAI_TOOL_CALL, usage: undefined });
    const sink = vi.fn();

    await new OpenAILLMClient("sk-test", sink).chooseTool("summarize this", CONTEXT, TOOLS, null);

    expect(sink).not.toHaveBeenCalled();
  });

  it("still returns the model's answer when the sink throws", async () => {
    openaiCreate.mockResolvedValue(OPENAI_TOOL_CALL);
    const client = new OpenAILLMClient("sk-test", () => {
      throw new Error("the log is broken");
    });

    await expect(client.chooseTool("summarize this", CONTEXT, TOOLS, null)).resolves.toEqual({
      kind: "tool",
      name: "summarize",
      input: {},
    });
  });

  it("reports nothing for a call that failed — there is no usage to report", async () => {
    openaiCreate.mockRejectedValue(new Error("connection reset"));
    const sink = vi.fn();

    await expect(new OpenAILLMClient("sk-test", sink).complete("system", "user")).rejects.toThrow("connection reset");
    expect(sink).not.toHaveBeenCalled();
  });
});

describe("Anthropic client — what a call reports", () => {
  it("adds cache reads back into the prompt, and reports no reasoning figure", async () => {
    anthropicCreate.mockResolvedValue({
      stop_reason: "tool_use",
      content: [{ type: "tool_use", name: "summarize", input: {} }],
      // `input_tokens` EXCLUDES cached tokens on this API.
      usage: { input_tokens: 300, output_tokens: 64, cache_read_input_tokens: 6500, cache_creation_input_tokens: null },
    });
    const seen: LLMUsage[] = [];

    await new AnthropicLLMClient("sk-ant-test", (usage) => seen.push(usage)).chooseTool(
      "summarize this",
      CONTEXT,
      TOOLS,
      null,
    );

    expect(seen).toEqual([
      {
        purpose: "planning",
        model: "claude-sonnet-4-6",
        promptTokens: 6800,
        cachedTokens: 6500,
        reasoningTokens: null,
        outputTokens: 64,
      },
    ]);
  });

  it("reports a complete() call under its label", async () => {
    anthropicCreate.mockResolvedValue({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "a reply" }],
      usage: { input_tokens: 120, output_tokens: 40 },
    });
    const seen: LLMUsage[] = [];

    await new AnthropicLLMClient("sk-ant-test", (usage) => seen.push(usage)).complete("system", "user", "compose");

    expect(seen).toEqual([
      { purpose: "compose", model: "claude-sonnet-4-6", promptTokens: 120, cachedTokens: 0, reasoningTokens: null, outputTokens: 40 },
    ]);
  });
});

describe("the planner labels its two planning calls", () => {
  // The first answer is several tool calls at once, so the planner asks exactly once more.
  class LabelLLM implements LLMClient {
    public readonly purposes: (string | undefined)[] = [];
    constructor(private readonly answers: ToolChoice[]) {}

    async chooseTool(
      _instruction: string,
      _context: CapturedContext,
      _tools: ToolSchema[],
      _previousTurn: ActionLogEntry | null,
      purpose?: string,
    ): Promise<ToolChoice> {
      this.purposes.push(purpose);
      // A later tick, as a network call is.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const answer = this.answers[this.purposes.length - 1];
      if (answer === undefined) throw new Error("chooseTool called more often than scripted");
      return answer;
    }

    complete(): Promise<string> {
      return Promise.resolve("");
    }
  }

  const tool: Tool = {
    name: "readThing",
    description: "readThing",
    inputSchema: { type: "object", properties: {}, required: [] },
    risk: "safe",
    background: "ok",
    planPhrase: "run a test step",
    handler: (): Promise<string> => Promise.resolve("read"),
  };

  it("the first call carries no label (planning); the multi-call retry is labelled 'retry'", async () => {
    const llm = new LabelLLM([
      { kind: "multiple", tools: ["readThing", "readThing"] },
      { kind: "tool", name: "readThing", input: {} },
    ]);
    const planner = new Planner(
      llm,
      new MockShell({ context: CONTEXT }),
      [tool],
      new NoopMemoryResolver(),
      new InMemoryActionLog(),
    );

    const outcome = await planner.run("read the thing twice");

    expect(outcome.status).toBe("ok");
    expect(llm.purposes).toEqual([undefined, "retry"]);
  });
});

describe("estimated cost", () => {
  const planning: LLMUsage = {
    purpose: "planning",
    model: "gpt-5",
    promptTokens: 6800,
    cachedTokens: 6500,
    reasoningTokens: 832,
    outputTokens: 912,
  };

  it("bills cached input at its own rate, and reasoning once (it is inside output)", () => {
    // 300 uncached x 1.25 + 6500 cached x 0.125 + 912 output x 10, per million.
    expect(estimateCost(planning, PRICES)).toBeCloseTo((375 + 812.5 + 9120) / 1_000_000, 10);
  });

  it("is null for a model with no price — never a guess", () => {
    expect(estimateCost({ ...planning, model: "gpt-9" }, PRICES)).toBeNull();
  });

  it("keeps a session total, and says when part of it had no price", () => {
    const tracker = new UsageTracker(PRICES);
    tracker.record(planning);
    tracker.record({ ...planning, purpose: "retry" });
    const third = tracker.record({ ...planning, model: "gpt-9", reasoningTokens: null });

    expect(third.costUsd).toBeNull();
    expect(third.session).toEqual({
      calls: 3,
      promptTokens: 20400,
      cachedTokens: 19500,
      reasoningTokens: 1664,
      outputTokens: 2736,
      costUsd: expect.closeTo(0.020615, 8) as number,
      unpricedCalls: 1,
    });
  });

  it("writes one line per call: purpose, model, the four counts, the cost, the session", () => {
    const tracker = new UsageTracker(PRICES);
    expect(formatUsageLine(tracker.record(planning))).toBe(
      "planning gpt-5: prompt 6800 (cached 6500), output 912 (reasoning 832), est $0.0103" +
        " | session: 1 call, output 912, est $0.0103",
    );
    expect(formatUsageLine(tracker.record({ ...planning, model: "gpt-9", reasoningTokens: null }))).toBe(
      "planning gpt-9: prompt 6800 (cached 6500), output 912 (reasoning n/a), est no price for this model" +
        " | session: 2 calls, output 1824, est $0.0103 + 1 unpriced",
    );
  });
});

describe("the price table is data", () => {
  it("reads prices per model and ignores anything else in the file", () => {
    const parsed = parsePriceTable(
      JSON.stringify({ _note: "x", models: { "gpt-5": { input: 1.25, cachedInput: 0.125, output: 10 } } }),
    );
    expect(parsed).toEqual({ prices: PRICES, problems: [] });
  });

  it("drops a broken entry, names it, and keeps the rest", () => {
    const parsed = parsePriceTable(
      JSON.stringify({
        models: {
          "gpt-5": { input: 1.25, cachedInput: 0.125, output: 10 },
          "gpt-5-mini": { input: "0.25", output: 2 },
          negative: { input: -1, cachedInput: 0, output: 1 },
        },
      }),
    );
    expect(parsed.prices).toEqual(PRICES);
    // M40 added "or perMinute alone" to the sentence: a duration-billed model's price.
    expect(parsed.problems).toEqual([
      'the price for "gpt-5-mini" needs numeric input, cachedInput and output, or perMinute alone',
      'the price for "negative" needs numeric input, cachedInput and output, or perMinute alone',
    ]);
  });

  it("never throws: a missing, unreadable or shapeless table is no prices and one problem", () => {
    expect(parsePriceTable(null)).toEqual({ prices: {}, problems: ["no price table was found"] });
    expect(parsePriceTable("{ not json")).toEqual({ prices: {}, problems: ["the price table is not valid JSON"] });
    expect(parsePriceTable("[]").problems).toEqual(['the price table has no "models" object']);
  });

  it("the committed llm-prices.json loads clean and prices both providers' models", () => {
    const text = readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8");
    const { prices, problems } = parsePriceTable(text);
    expect(problems).toEqual([]);
    expect(Object.keys(prices)).toEqual(expect.arrayContaining(["gpt-6.1-terra", "claude-sonnet-4-6"]));
  });

  it("a changed price changes the estimate with no code change", () => {
    const usage: LLMUsage = { purpose: "planning", model: "gpt-5", promptTokens: 0, cachedTokens: 0, reasoningTokens: 0, outputTokens: 1_000_000 };
    const doubled = parsePriceTable(JSON.stringify({ models: { "gpt-5": { input: 1.25, cachedInput: 0.125, output: 20 } } }));
    expect(estimateCost(usage, PRICES)).toBe(10);
    expect(estimateCost(usage, doubled.prices)).toBe(20);
  });
});

describe("the app's usage log", () => {
  it("logs each call with a running session total", () => {
    const lines: string[] = [];
    const sink = createUsageLog(JSON.stringify({ models: PRICES }), (line) => lines.push(line));
    const usage: LLMUsage = { purpose: "planning", model: "gpt-5", promptTokens: 6800, cachedTokens: 6500, reasoningTokens: 832, outputTokens: 912 };

    sink(usage);
    sink({ ...usage, purpose: "format", outputTokens: 400, reasoningTokens: 320 });

    expect(lines).toEqual([
      "planning gpt-5: prompt 6800 (cached 6500), output 912 (reasoning 832), est $0.0103 | session: 1 call, output 912, est $0.0103",
      "format gpt-5: prompt 6800 (cached 6500), output 400 (reasoning 320), est $0.0052 | session: 2 calls, output 1312, est $0.0155",
    ]);
  });

  it("says once that the table is missing, and still logs the calls without a cost", () => {
    const lines: string[] = [];
    const sink = createUsageLog(null, (line) => lines.push(line));

    sink({ purpose: "planning", model: "gpt-5", promptTokens: 10, cachedTokens: 0, reasoningTokens: 0, outputTokens: 5 });

    expect(lines).toEqual([
      "usage: no price table was found (llm-prices.json) — costs may be missing",
      "planning gpt-5: prompt 10 (cached 0), output 5 (reasoning 0), est no price for this model | session: 1 call, output 5, est $0.0000 + 1 unpriced",
    ]);
  });
});

// M40. The transcription models after gpt-4o-mini-transcribe report `{"type":"duration","seconds":N}`
// (M40b's paid recon: every one of 285 transcriptions on the three new models, whole seconds 2 to
// 15), and OpenAI prices them by the minute. The shapes below are what recon recorded, written out
// here as literals.
describe("a transcription billed by duration (M40)", () => {
  const DURATION = { type: "duration", seconds: 15 };
  const TOKENS = { type: "tokens", total_tokens: 28, input_tokens: 20, input_token_details: { text_tokens: 1, audio_tokens: 19 }, output_tokens: 8 };
  const MIXED: PriceTable = {
    "gpt-transcribe": { perMinute: 0.0045 },
    "gpt-4o-mini-transcribe": { input: 1.25, cachedInput: 1.25, output: 5 },
  };

  it("reads seconds of audio from a duration usage, with no tokens", () => {
    expect(usageFromRealtime("transcribe", "gpt-transcribe", DURATION)).toEqual({
      purpose: "transcribe",
      model: "gpt-transcribe",
      promptTokens: 0,
      cachedTokens: 0,
      reasoningTokens: null,
      outputTokens: 0,
      audioSeconds: 15,
    });
  });

  it("still reads the token form, with no seconds", () => {
    const usage = usageFromRealtime("transcribe", "gpt-4o-mini-transcribe", TOKENS);
    expect(usage).toMatchObject({ promptTokens: 20, outputTokens: 8 });
    expect(usage).not.toHaveProperty("audioSeconds");
  });

  it("a duration with no usable seconds is no usage, not a free call", () => {
    expect(usageFromRealtime("transcribe", "gpt-transcribe", { type: "duration" })).toBeNull();
    expect(usageFromRealtime("transcribe", "gpt-transcribe", { type: "duration", seconds: -1 })).toBeNull();
    expect(usageFromRealtime("transcribe", "gpt-transcribe", { type: "duration", seconds: Number.NaN })).toBeNull();
  });

  it("is priced by the minute; tokens by the token; a mismatch is no price, never a guess", () => {
    const seconds = usageFromRealtime("transcribe", "gpt-transcribe", DURATION)!;
    expect(estimateCost(seconds, MIXED)).toBeCloseTo((15 / 60) * 0.0045, 12);
    const tokens = usageFromRealtime("transcribe", "gpt-4o-mini-transcribe", TOKENS)!;
    expect(estimateCost(tokens, MIXED)).toBeCloseTo((20 * 1.25 + 8 * 5) / 1_000_000, 12);
    expect(estimateCost({ ...tokens, model: "gpt-transcribe" }, MIXED)).toBeNull();
    expect(estimateCost({ ...seconds, model: "gpt-4o-mini-transcribe" }, MIXED)).toBeNull();
  });

  it("the table takes perMinute alone, and refuses it mixed with token prices", () => {
    const parsed = parsePriceTable(
      JSON.stringify({
        models: {
          "gpt-transcribe": { perMinute: 0.0045 },
          both: { perMinute: 0.01, input: 1, cachedInput: 1, output: 1 },
          neither: { perMinute: "0.01" },
        },
      }),
    );
    expect(parsed.prices).toEqual({ "gpt-transcribe": { perMinute: 0.0045 } });
    expect(parsed.problems).toEqual([
      'the price for "both" needs numeric input, cachedInput and output, or perMinute alone',
      'the price for "neither" needs numeric input, cachedInput and output, or perMinute alone',
    ]);
  });

  it("the committed llm-prices.json prices every transcription model the app can use", () => {
    const { prices, problems } = parsePriceTable(readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8"));
    expect(problems).toEqual([]);
    expect(prices["gpt-transcribe"]).toEqual({ perMinute: 0.0045 });
    expect(prices["gpt-live-transcribe"]).toEqual({ perMinute: 0.017 });
    expect(prices["gpt-realtime-whisper"]).toEqual({ perMinute: 0.017 });
    expect(prices["gpt-4o-mini-transcribe"]).toEqual({ input: 1.25, cachedInput: 1.25, output: 5 });
  });

  it("the log line says the seconds and the cost, and the session total includes it", () => {
    const lines: string[] = [];
    const sink = createUsageLog(JSON.stringify({ models: { ...PRICES, ...MIXED } }), (line) => lines.push(line));
    sink(usageFromRealtime("transcribe", "gpt-transcribe", { type: "duration", seconds: 60 })!);
    sink({ purpose: "planning", model: "gpt-5", promptTokens: 10, cachedTokens: 0, reasoningTokens: 0, outputTokens: 5 });
    expect(lines[0]).toBe("transcribe gpt-transcribe: audio 60 s, est $0.0045 | session: 1 call, output 0, est $0.0045");
    expect(lines[1]).toMatch(/^planning gpt-5: prompt 10 \(cached 0\), output 5 \(reasoning 0\), est \$0\.0001 \| session: 2 calls, output 5, est \$0\.0046$/);
  });
});

// M42d. The parts of the input with a price of their own.
describe("pictures and cache writes", () => {
  const price = { input: 1, cachedInput: 0.1, output: 10, imageInput: 5, cachedImageInput: 0.5, cacheWrite: 2 };
  const M = 1_000_000;
  const base: LLMUsage = { purpose: "planning", model: "m", promptTokens: 0, cachedTokens: 0, reasoningTokens: null, outputTokens: 0 };
  const cost = (usage: Partial<LLMUsage>, table: PriceTable = { m: price }) => estimateCost({ ...base, ...usage }, table);

  it("every input token is billed once, at its own rate", () => {
    // 10M in: 4M cached (1M of it picture), 6M new (2M picture, 3M written to the cache, 1M plain).
    expect(cost({ promptTokens: 10 * M, cachedTokens: 4 * M, imageTokens: 3 * M, cachedImageTokens: M, cacheWriteTokens: 3 * M })).toBeCloseTo(
      3 * 0.1 + 1 * 0.5 + 2 * 5 + 3 * 2 + 1 * 1, 10);
  });

  it("a model with no rate of its own for them bills them as any other input", () => {
    const plain = { m: { input: 1, cachedInput: 0.1, output: 10 } };
    expect(cost({ promptTokens: 2 * M, imageTokens: M, cacheWriteTokens: M }, plain)).toBeCloseTo(2, 10);
  });

  it("counts that don't add up never bill a token twice or below nothing", () => {
    expect(cost({ promptTokens: M, imageTokens: 9 * M, cacheWriteTokens: 9 * M })).toBeCloseTo(5, 10);
    expect(cost({ promptTokens: M, cachedTokens: M, imageTokens: M, cachedImageTokens: 0 })).toBeCloseTo(0.1, 10);
  });

  it("a RECORDED Realtime reply with a screenshot: its 323 picture tokens, at the committed prices", () => {
    const recorded = JSON.parse(readFileSync(new URL("./fixtures/realtime/oob-chart.json", import.meta.url), "utf8")) as {
      events: { response?: { usage?: RealtimeUsageBlock } }[];
    };
    const block = recorded.events.map((event) => event.response?.usage).filter((usage) => usage != null).at(-1)!;
    const usage = usageFromRealtime("planning", "gpt-realtime-2.1-mini", block)!;
    expect(usage).toMatchObject({ promptTokens: 6097, cachedTokens: 0, outputTokens: 224, imageTokens: 323 });
    const { prices } = parsePriceTable(readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8"));
    expect(estimateCost(usage, prices)).toBeCloseTo((5774 * 0.6 + 323 * 0.8 + 224 * 2.4) / M, 12);
    expect(formatUsageLine(new UsageTracker(prices).record(usage))).toContain("prompt 6097 (cached 0, pictures 323)");
  });

  it("the chat model's cache writes reach the price: a first request costs more than a plain one", async () => {
    const seen: LLMUsage[] = [];
    openaiCreate.mockResolvedValueOnce(
      reply([says("hello")], {
        usage: { ...usage({ input: 8000, output: 20 }), input_tokens_details: { cached_tokens: 0, cache_write_tokens: 7000 } },
      }),
    );
    await new OpenAILLMClient("k", (one) => seen.push(one)).complete("system", "user");
    expect(seen[0]).toMatchObject({ promptTokens: 8000, cacheWriteTokens: 7000 });
    const { prices } = parsePriceTable(readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8"));
    expect(estimateCost({ ...seen[0]!, model: "gpt-6.1-terra" }, prices)).toBeCloseTo((1000 * 1 + 7000 * 1.25 + 20 * 5) / M, 12);
  });

  it("the table: a picture rate needs its cached one, and a wrong extra is a problem, not a price left out", () => {
    const table = (extra: object) => parsePriceTable(JSON.stringify({ models: { m: { input: 1, cachedInput: 0.1, output: 10, ...extra } } }));
    expect(table({ imageInput: 5, cachedImageInput: 0.5, cacheWrite: 2 })).toEqual({ prices: { m: price }, problems: [] });
    for (const bad of [{ imageInput: 5 }, { cachedImageInput: 1 }, { cacheWrite: "2" }, { cacheWrite: -1 }, { imageInput: "5", cachedImageInput: 1 }]) {
      expect(table(bad).prices, JSON.stringify(bad)).toEqual({});
      expect(table(bad).problems).toHaveLength(1);
    }
  });

  it("every model the app can use has a price, so a limit can't be passed unseen", () => {
    const { prices } = parsePriceTable(readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8"));
    for (const model of [...PROVIDER_MODELS.openai.known, ...PROVIDER_MODELS.anthropic.known, ...REALTIME_MODELS, ...Object.keys(TRANSCRIBE_MODELS)]) {
      expect(prices[model], model).toBeDefined();
    }
    for (const model of REALTIME_MODELS) expect(prices[model], model).toHaveProperty("imageInput");
  });
});
