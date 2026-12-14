import { describe, it, expect, vi, beforeEach } from "vitest";
import { describeFailure } from "../src/main/runInstruction.ts";
import { call, reply, says, usage, type Reply } from "./fakes/openaiReply.ts";
import type { CapturedContext, ToolSchema } from "../src/core/types.ts";

// Reproduces the SILENT FAILURE these clients used to have.
//
// Both planner models spend their reasoning/preamble tokens from the same allowance the
// tool call has to fit inside. If that allowance runs out first, the response comes back
// with no tool call — and the old code returned { kind: "none" }, which the planner reads
// as "the model declined". So a budget failure was reported to the user as "I don't have a
// tool for that" and filed in the miss backlog as a missing capability. Wrong on both
// counts, and invisible.
//
// No network and no API key: each vendor SDK is mocked, so these assert exactly the
// response→ToolChoice mapping and nothing else.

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

const { OpenAILLMClient, OpenAIResponseFailed } = await import("../src/core/llm/openai.ts");
const { AnthropicLLMClient } = await import("../src/core/llm/anthropic.ts");

const CONTEXT: CapturedContext = {
  selectedText: "some notes",
  activeApp: null,
  activeWindowTitle: null,
};
const TOOLS: ToolSchema[] = [
  {
    name: "summarize",
    description: "Summarize the selected text",
    inputSchema: { type: "object", properties: {} },
  },
];

const choose = (client: { chooseTool: typeof OpenAILLMClient.prototype.chooseTool }) =>
  client.chooseTool("summarize this", CONTEXT, TOOLS, null);

beforeEach(() => {
  openaiCreate.mockReset();
  anthropicCreate.mockReset();
});

const CUT_OFF = { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } as const;

describe("OpenAI chooseTool — reasoning starving the tool call", () => {
  it("reports `incomplete` when reasoning consumed the whole budget", async () => {
    // The starvation case: cut off at the limit, no call, every token spent on reasoning.
    openaiCreate.mockResolvedValue(reply([], { ...CUT_OFF, usage: usage({ input: 10, output: 8192, reasoning: 8192 }) }));

    const choice = await choose(new OpenAILLMClient("sk-test"));

    // The reason has to be specific enough to act on, not just "something went wrong".
    expect(choice).toEqual({
      kind: "incomplete",
      reason: "the model hit its 8192-token limit before choosing a tool (8192 spent on reasoning)",
    });
  });

  // A reply that was cut short may hold one whole call of the several it was about to make. Running
  // it would drop the rest without a word, so a cut-off reply is never acted on.
  it.each([
    ["half a call", [call("summarize", '{"style":"sh', "incomplete")]],
    ["one whole call", [call("summarize", '{"style":"short"}')]],
    ["a whole call and half of the next", [call("summarize"), call("summarize", "{", "incomplete")]],
  ])("a reply cut off with %s runs nothing", async (_name, items) => {
    openaiCreate.mockResolvedValue(reply(items, CUT_OFF));
    expect((await choose(new OpenAILLMClient("sk-test"))).kind).toBe("incomplete");
  });

  it("says which when something other than the limit stopped it", async () => {
    openaiCreate.mockResolvedValue(reply([], { status: "incomplete", incomplete_details: { reason: "content_filter" } }));
    expect(await choose(new OpenAILLMClient("sk-test"))).toEqual({
      kind: "incomplete",
      reason: "the model was stopped before choosing a tool (content_filter)",
    });
  });

  it("still reports a genuine decline as `none`, not as a budget failure", async () => {
    openaiCreate.mockResolvedValue(reply([says("I can't help with that.")]));
    expect(await choose(new OpenAILLMClient("sk-test"))).toEqual({ kind: "none", text: "I can't help with that." });
  });

  it("still returns the tool on a normal response", async () => {
    openaiCreate.mockResolvedValue(reply([call("summarize", '{"style":"short"}')]));
    expect(await choose(new OpenAILLMClient("sk-test"))).toEqual({ kind: "tool", name: "summarize", input: { style: "short" } });
  });

  it("asks for enough headroom that reasoning cannot trivially starve the call", async () => {
    openaiCreate.mockResolvedValue(reply([]));

    await choose(new OpenAILLMClient("sk-test"));

    // Raised 4096 → 8192 at M17: a `plan` response asks for materially more reasoning AND more
    // output than a single tool call, and live testing found 4096 wasn't enough headroom for it
    // (every attempt at a chain over the step cap was truncated before a complete `plan`
    // tool_use ever formed). Floor, not an exact match, on purpose — the point is "enough
    // headroom that reasoning cannot trivially starve the call," not a specific number.
    const [request] = openaiCreate.mock.calls[0] as [{ max_output_tokens: number }];
    expect(request.max_output_tokens).toBeGreaterThanOrEqual(8192);
  });
});

// The Responses API's own shape (2026-12-14): failures that arrive as an ordinary HTTP 200, and
// words the model writes on the way to its answer.
describe("OpenAI — reading a Responses API reply", () => {
  const client = () => new OpenAILLMClient("sk-test");

  it.each([
    ["a server error", { status: "failed", error: { code: "server_error", message: "SECRET sk-proj-****abcd" } }, "server_error"],
    ["a cancelled reply", { status: "cancelled" }, "cancelled"],
    ["a status nobody expected", { status: "queued" }, "queued"],
    ["no status at all", { status: undefined }, "unknown"],
  ] as const)("%s throws, with its code and never its message", async (_name, rest, code) => {
    // A call is present, so reading it anyway would run something.
    openaiCreate.mockResolvedValue(reply([call("summarize"), says("All done.")], rest as Partial<Reply>));
    for (const run of [choose(client()), client().complete("s", "u")]) {
      const error = await run.then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(OpenAIResponseFailed);
      expect((error as InstanceType<typeof OpenAIResponseFailed>).code).toBe(code);
      expect(String(error)).not.toContain("SECRET");
      expect(describeFailure(error)).toMatch(new RegExp(`^OpenAIResponseFailed \\(code ${code}\\)`));
    }
  });

  it("words beside a call are dropped: the call is the answer", async () => {
    openaiCreate.mockResolvedValue(reply([says("Let me send that for you.", "commentary"), call("summarize")]));
    expect(await choose(client())).toEqual({ kind: "tool", name: "summarize", input: {} });
  });

  it("two calls are refused by name, as before", async () => {
    openaiCreate.mockResolvedValue(reply([call("summarize"), call("rewrite")]));
    expect(await choose(client())).toEqual({ kind: "multiple", tools: ["summarize", "rewrite"] });
  });

  it("commentary is left out when there is an answer, and is the answer when it is all there is", async () => {
    openaiCreate.mockResolvedValue(reply([says("Looking at the screen.", "commentary"), says("It is read-only.", "final_answer")]));
    expect(await client().complete("s", "u")).toBe("It is read-only.");
    expect(await choose(client())).toEqual({ kind: "none", text: "It is read-only." });
    openaiCreate.mockResolvedValue(reply([says("It is read-only.", "commentary")]));
    expect(await client().complete("s", "u")).toBe("It is read-only.");
  });

  it("every request asks OpenAI not to keep it, and says each tool is not strict", async () => {
    openaiCreate.mockResolvedValue(reply([says("ok")]));
    await choose(client());
    await client().complete("s", "u");
    const sent = openaiCreate.mock.calls.map((c) => c[0] as { store?: unknown; tools?: { name: string; strict?: unknown }[] });
    expect(sent.map((request) => request.store)).toEqual([false, false]);
    expect(sent[0]!.tools!.map((tool) => [tool.name, tool.strict])).toEqual([["summarize", false], ["plan", false]]);
  });
});

describe("Anthropic chooseTool — truncated before the tool_use block", () => {
  it("reports `incomplete` when the response hit max_tokens", async () => {
    anthropicCreate.mockResolvedValue({
      stop_reason: "max_tokens",
      content: [{ type: "text", text: "Let me think about which tool fits…" }],
    });

    const choice = await choose(new AnthropicLLMClient("sk-ant-test"));

    expect(choice.kind).toBe("incomplete");
    if (choice.kind === "incomplete") expect(choice.reason).toMatch(/token limit/i);
  });

  it("still reports a genuine decline as `none`", async () => {
    anthropicCreate.mockResolvedValue({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "I can't help with that." }],
    });

    const choice = await choose(new AnthropicLLMClient("sk-ant-test"));

    expect(choice).toEqual({ kind: "none", text: "I can't help with that." });
  });

  it("still returns the tool on a normal response", async () => {
    anthropicCreate.mockResolvedValue({
      stop_reason: "tool_use",
      content: [{ type: "tool_use", name: "summarize", input: { style: "short" } }],
    });

    const choice = await choose(new AnthropicLLMClient("sk-ant-test"));

    expect(choice).toEqual({ kind: "tool", name: "summarize", input: { style: "short" } });
  });
});
