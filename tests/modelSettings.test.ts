import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { call, reply, says, usage } from "./fakes/openaiReply.ts";
import {
  defaultModelSettings,
  describeModelSettings,
  readModelSettings,
  settingsFor,
  type ModelSettings,
} from "../src/core/llm/modelSettings.ts";
import type { LLMPurpose } from "../src/core/llm/usage.ts";
import type { CapturedContext, ToolSchema } from "../src/core/types.ts";

// MODEL AND REASONING EFFORT PER KIND OF CALL, from .env (core/llm/modelSettings.ts).
//
// Two claims, and the provider is a FAKE for both — each SDK is mocked, as in
// tests/llmUsage.test.ts, so what is asserted is the request the app would send:
//
//   1. WITH NOTHING SET, NOTHING CHANGES. The request is compared, field for field, with one
//      written out by hand from what the clients sent before this existed — not with the output
//      of the code under test, which could only prove the code agrees with itself.
//   2. AN OVERRIDE REACHES ITS OWN CALLS AND NO OTHERS. Planning settings change `chooseTool`
//      (planning and the retry) and never a `complete`; task settings change every `complete`
//      purpose and never a `chooseTool`.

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
const { createLLMClient, modelSettingsFor } = await import("../src/core/llm/factory.ts");

const CONTEXT: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: null };
const TOOLS: ToolSchema[] = [
  { name: "summarize", description: "Summarize the selected text", inputSchema: { type: "object", properties: {} } },
];

const OPENAI_ANSWER = reply([call("summarize"), says("ok")], { usage: usage({ input: 100, output: 20 }) });
const ANTHROPIC_ANSWER = {
  stop_reason: "tool_use",
  content: [{ type: "tool_use", name: "summarize", input: {} }, { type: "text", text: "ok" }],
  usage: { input_tokens: 100, output_tokens: 20 },
};

const TASK_PURPOSES: LLMPurpose[] = ["summarize", "rewrite", "format", "compose", "compose-note", "point", "complete", "readPage", "readFile"];

// M35: the factory takes the key from the env it is GIVEN (core/llm/factory.ts) — in the app
// that is the resolved config, and process.env holds no key. Every env below carries one.
const KEYS = { OPENAI_API_KEY: "sk-test", ANTHROPIC_API_KEY: "sk-ant-test" };

beforeEach(() => {
  openaiCreate.mockReset().mockResolvedValue(OPENAI_ANSWER);
  anthropicCreate.mockReset().mockResolvedValue(ANTHROPIC_ANSWER);
  // The factory's clients read their key from the environment; the SDKs are mocked, so any
  // non-empty value will do and nothing leaves the machine.
  vi.stubEnv("OPENAI_API_KEY", "sk-test");
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

// The fields that decide model, effort and cap, from every OpenAI request made so far.
const openaiFields = (): Record<string, unknown>[] =>
  openaiCreate.mock.calls.map((call) => {
    const request = call[0] as Record<string, unknown>;
    return {
      model: request["model"],
      max_output_tokens: request["max_output_tokens"],
      ...("reasoning" in request ? { reasoning: request["reasoning"] } : {}),
    };
  });

describe("with nothing set, every request is what it was", () => {
  it("OpenAI: gpt-6.1-terra, no effort field at all, caps 8192 and 4096", async () => {
    const client = createLLMClient("openai", undefined, { ...KEYS });
    await client.chooseTool("x", CONTEXT, TOOLS, null);
    await client.chooseTool("x", CONTEXT, TOOLS, null, "retry");
    for (const purpose of TASK_PURPOSES) await client.complete("s", "u", purpose);
    await client.complete("s", "u");

    // Written out by hand: the request before this change.
    expect(openaiFields()).toEqual([
      { model: "gpt-6.1-terra", max_output_tokens: 8192 },
      { model: "gpt-6.1-terra", max_output_tokens: 8192 },
      ...TASK_PURPOSES.map(() => ({ model: "gpt-6.1-terra", max_output_tokens: 4096 })),
      { model: "gpt-6.1-terra", max_output_tokens: 4096 },
    ]);
    for (const call of openaiCreate.mock.calls) {
      expect(call[0]).not.toHaveProperty("reasoning");
    }
  });

  it("blank values in .env are 'not set', not an error", async () => {
    const client = createLLMClient("openai", undefined, {
      ...KEYS,
      LLM_PLANNING_MODEL: "",
      LLM_PLANNING_REASONING_EFFORT: "  ",
      LLM_TASK_MODEL: "",
      LLM_TASK_REASONING_EFFORT: "",
    });
    await client.chooseTool("x", CONTEXT, TOOLS, null);
    await client.complete("s", "u", "format");
    expect(openaiFields()).toEqual([
      { model: "gpt-6.1-terra", max_output_tokens: 8192 },
      { model: "gpt-6.1-terra", max_output_tokens: 4096 },
    ]);
  });

  it("Anthropic: claude-sonnet-4-6, caps 8192 and 4096", async () => {
    const client = createLLMClient("anthropic", undefined, { ...KEYS });
    await client.chooseTool("x", CONTEXT, TOOLS, null);
    await client.complete("s", "u", "summarize");
    expect(anthropicCreate.mock.calls.map((call) => [call[0].model, call[0].max_tokens])).toEqual([
      ["claude-sonnet-4-6", 8192],
      ["claude-sonnet-4-6", 4096],
    ]);
  });

  // M35. process.env HAS a key here (beforeEach stubs one), and the env handed in does not. The
  // factory must not fall back to process.env: in the installed app that would quietly use a key
  // from the Windows environment that the app's own settings never named. Under the pre-M35
  // factory (which passed `undefined`, triggering the clients' process.env default) this call
  // succeeded — so this case can tell the two apart.
  it("takes the key ONLY from the env it is given, never from process.env (M35)", async () => {
    expect(process.env["OPENAI_API_KEY"]).toBe("sk-test"); // the precondition
    const openai = createLLMClient("openai", undefined, {});
    await expect(openai.chooseTool("x", CONTEXT, TOOLS, null)).rejects.toThrow(/No OpenAI API key is set/);
    const anthropic = createLLMClient("anthropic", undefined, {});
    await expect(anthropic.chooseTool("x", CONTEXT, TOOLS, null)).rejects.toThrow(/No Anthropic API key is set/);
    expect(openaiCreate).not.toHaveBeenCalled();
    expect(anthropicCreate).not.toHaveBeenCalled();
  });

  it("a client built with no settings at all behaves the same (tests and scripts that build one directly)", async () => {
    await new OpenAILLMClient("sk-test").chooseTool("x", CONTEXT, TOOLS, null);
    await new OpenAILLMClient("sk-test").complete("s", "u");
    expect(openaiFields()).toEqual([
      { model: "gpt-6.1-terra", max_output_tokens: 8192 },
      { model: "gpt-6.1-terra", max_output_tokens: 4096 },
    ]);
  });
});

// One OpenAI model may be selected today (gpt-6.1-terra), so a model override is checked with two
// made-up names handed to the client itself; the efforts go through the factory, from .env.
const TWO_MODELS: ModelSettings = {
  planning: { model: "planner-model", reasoningEffort: "high" },
  task: { model: "task-model", reasoningEffort: null },
};

describe("an override reaches its own calls and no others", () => {
  it("each group's model and effort reach every call of that group, and no other", async () => {
    const client = new OpenAILLMClient("sk-test", undefined, TWO_MODELS);
    await client.chooseTool("x", CONTEXT, TOOLS, null);
    await client.chooseTool("x", CONTEXT, TOOLS, null, "retry");
    for (const purpose of TASK_PURPOSES) await client.complete("s", "u", purpose);

    expect(openaiFields()).toEqual([
      { model: "planner-model", max_output_tokens: 8192, reasoning: { effort: "high" } },
      { model: "planner-model", max_output_tokens: 8192, reasoning: { effort: "high" } },
      ...TASK_PURPOSES.map(() => ({ model: "task-model", max_output_tokens: 4096 })),
    ]);
  });

  it("from .env: a planning effort changes planning and the retry only", async () => {
    const client = createLLMClient("openai", undefined, { ...KEYS, LLM_PLANNING_REASONING_EFFORT: "none" });
    await client.chooseTool("x", CONTEXT, TOOLS, null);
    await client.chooseTool("x", CONTEXT, TOOLS, null, "retry");
    await client.complete("s", "u", "summarize");
    expect(openaiFields()).toEqual([
      { model: "gpt-6.1-terra", max_output_tokens: 8192, reasoning: { effort: "none" } },
      { model: "gpt-6.1-terra", max_output_tokens: 8192, reasoning: { effort: "none" } },
      { model: "gpt-6.1-terra", max_output_tokens: 4096 },
    ]);
  });

  it("from .env: a task effort changes every complete() purpose and no chooseTool call", async () => {
    const client = createLLMClient("openai", undefined, { ...KEYS, LLM_TASK_MODEL: "gpt-6.1-terra", LLM_TASK_REASONING_EFFORT: "low" });
    await client.chooseTool("x", CONTEXT, TOOLS, null);
    for (const purpose of TASK_PURPOSES) await client.complete("s", "u", purpose);
    expect(openaiFields()).toEqual([
      { model: "gpt-6.1-terra", max_output_tokens: 8192 },
      ...TASK_PURPOSES.map(() => ({ model: "gpt-6.1-terra", max_output_tokens: 4096, reasoning: { effort: "low" } })),
    ]);
  });

  it("the usage log names the model that actually answered", async () => {
    const seen: string[] = [];
    const client = new OpenAILLMClient("sk-test", (used) => seen.push(`${used.purpose} ${used.model}`), TWO_MODELS);
    await client.chooseTool("x", CONTEXT, TOOLS, null);
    await client.complete("s", "u", "format");
    expect(seen).toEqual(["planning planner-model", "format task-model"]);
  });

  it("Anthropic: a model setting is honoured per group the same way", () => {
    const settings: ModelSettings = {
      planning: { model: "claude-sonnet-4-6", reasoningEffort: null },
      task: { model: "claude-sonnet-4-6", reasoningEffort: null },
    };
    // Only one Anthropic model is known, so the routing is checked on the settings themselves.
    expect(settingsFor(settings, "retry")).toBe(settings.planning);
    expect(settingsFor(settings, "point")).toBe(settings.task);
    expect(new AnthropicLLMClient("k", undefined, settings)).toBeInstanceOf(AnthropicLLMClient);
  });
});

describe("unknown values fail loudly", () => {
  it("an unknown model names the variable and what it may be", () => {
    expect(() => readModelSettings("openai", { LLM_PLANNING_MODEL: "gpt-6.1-tera" })).toThrow(
      "LLM_PLANNING_MODEL=gpt-6.1-tera is not a model this app knows for LLM_PROVIDER=openai. Use one of: gpt-6.1-terra — or leave it unset for gpt-6.1-terra.",
    );
    expect(() => readModelSettings("openai", { LLM_TASK_MODEL: "claude-sonnet-4-6" })).toThrow(/LLM_TASK_MODEL=claude-sonnet-4-6/);
  });

  it("an unknown effort names the variable and the allowed values", () => {
    expect(() => readModelSettings("openai", { LLM_TASK_REASONING_EFFORT: "minimum" })).toThrow(
      "LLM_TASK_REASONING_EFFORT=minimum is not a reasoning effort. Use one of: none, low, medium, high — or leave it unset for the API's default.",
    );
    // Case matters: the API takes these lower-case.
    expect(() => readModelSettings("openai", { LLM_PLANNING_REASONING_EFFORT: "Low" })).toThrow(/is not a reasoning effort/);
  });

  it("an effort on a provider that takes none is refused, not ignored", () => {
    expect(() => readModelSettings("anthropic", { LLM_PLANNING_REASONING_EFFORT: "low" })).toThrow(
      "LLM_PLANNING_REASONING_EFFORT is set, but LLM_PROVIDER=anthropic takes no reasoning effort. Leave it unset.",
    );
  });

  it("createLLMClient fails at construction — the app's startup — not on the first call", () => {
    expect(() => createLLMClient("openai", undefined, { LLM_TASK_MODEL: "gpt-6" })).toThrow(/LLM_TASK_MODEL=gpt-6/);
    expect(openaiCreate).not.toHaveBeenCalled();
    expect(() => modelSettingsFor("openai", { LLM_TASK_MODEL: "gpt-6" })).toThrow(/LLM_TASK_MODEL=gpt-6/);
  });
});

describe("the startup line", () => {
  it("says what is in effect, defaults included", () => {
    expect(describeModelSettings(defaultModelSettings("openai"))).toBe(
      "models: planning gpt-6.1-terra (reasoning effort: API default); tasks gpt-6.1-terra (reasoning effort: API default)",
    );
    expect(
      describeModelSettings(readModelSettings("openai", { LLM_PLANNING_MODEL: "gpt-6.1-terra", LLM_PLANNING_REASONING_EFFORT: "none" })),
    ).toBe("models: planning gpt-6.1-terra (reasoning effort: none); tasks gpt-6.1-terra (reasoning effort: API default)");
  });
});
