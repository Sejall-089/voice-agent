import { beforeEach, describe, expect, it, vi } from "vitest";
import { reply, says } from "./fakes/openaiReply.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import { SCREENSHOT_LINE, renderRequest } from "../src/core/llm/prompt.ts";
import { anthropicUserContent, openAiUserContent } from "../src/core/llm/userContent.ts";
import type { CapturedContext } from "../src/core/types.ts";

// M36. What the REAL provider clients put in the request when a screenshot is in the context,
// and — just as important — what they put when there is none: exactly the plain string every
// milestone before sent. The SDKs are mocked (as tests/llmUsage.test.ts does), so this asserts on
// the request object itself, not on what a fake LLM was handed.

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

const SHOT: Screenshot = { mime: "image/jpeg", base64: "SCREEN-PIXELS-SENTINEL", width: 1280, height: 720 };
const BASE: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: "Notepad" };

type Part = { type: string; text?: string; image_url?: string; source?: { data: string; media_type: string } };
const userMessage = (call: unknown[]): { content: string | Part[] } => {
  // OpenAI's Responses API calls the conversation `input`; Anthropic calls it `messages`.
  const request = call[0] as Partial<Record<"input" | "messages", { role: string; content: string | Part[] }[]>>;
  return (request.input ?? request.messages)!.find((m) => m.role === "user")!;
};

beforeEach(() => {
  openaiCreate.mockReset().mockResolvedValue(reply([says("It says the file is read-only.")]));
  anthropicCreate.mockReset().mockResolvedValue({
    stop_reason: "end_turn",
    content: [{ type: "text", text: "It says the file is read-only." }],
  });
});

describe("the request shape helpers", () => {
  it("no screenshot: the content is the plain string, unchanged", () => {
    expect(openAiUserContent("hello")).toBe("hello");
    expect(openAiUserContent("hello", null)).toBe("hello");
    expect(anthropicUserContent("hello")).toBe("hello");
  });

  it("OpenAI: the text, then one image as a data URL", () => {
    expect(openAiUserContent("hello", SHOT)).toEqual([
      { type: "input_text", text: "hello" },
      { type: "input_image", image_url: "data:image/jpeg;base64,SCREEN-PIXELS-SENTINEL", detail: "auto" },
    ]);
  });

  it("Anthropic: one base64 image block, then the text", () => {
    expect(anthropicUserContent("hello", SHOT)).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "SCREEN-PIXELS-SENTINEL" } },
      { type: "text", text: "hello" },
    ]);
  });
});

describe("renderRequest and the screenshot line", () => {
  it("says a screenshot is attached only when one is", () => {
    expect(renderRequest("what's this?", { ...BASE, screen: SHOT }, null, 0, "UTC")).toContain(SCREENSHOT_LINE);
    expect(renderRequest("what's this?", BASE, null, 0, "UTC")).not.toContain("screenshot");
  });

  it("never puts the picture's bytes into the text", () => {
    expect(renderRequest("what's this?", { ...BASE, screen: SHOT }, null, 0, "UTC")).not.toContain(SHOT.base64);
  });
});

describe("OpenAI client", () => {
  it("chooseTool with a screenshot sends exactly one image, of that screenshot", async () => {
    await new OpenAILLMClient("sk-test").chooseTool("what's this?", { ...BASE, screen: SHOT }, [], null);
    const content = userMessage(openaiCreate.mock.calls[0]!).content as Part[];
    const images = content.filter((p) => p.type === "input_image");
    expect(images).toHaveLength(1);
    expect(images[0]!.image_url).toBe(`data:image/jpeg;base64,${SHOT.base64}`);
    expect(content.find((p) => p.type === "input_text")!.text).toContain(SCREENSHOT_LINE);
  });

  // 2026-12-16. The planning speed check's seam: the app sends "auto"; only the check passes "low".
  it("plans with the screenshot at auto detail unless told low, and the seam reaches nothing else", async () => {
    const detailOf = (call: number) =>
      (userMessage(openaiCreate.mock.calls[call]!).content as (Part & { detail?: string })[]).find((p) => p.type === "input_image")?.detail;
    await new OpenAILLMClient("sk-test").chooseTool("what's this?", { ...BASE, screen: SHOT }, [], null);
    const low = new OpenAILLMClient("sk-test", undefined, undefined, "low");
    await low.chooseTool("what's this?", { ...BASE, screen: SHOT }, [], null);
    await low.complete("system", "which control?", "point", SHOT);
    expect([detailOf(0), detailOf(1), detailOf(2)]).toEqual(["auto", "low", "auto"]);
    expect(openAiUserContent("hello", SHOT, "low")[1]).toMatchObject({ detail: "low" });
  });

  it("chooseTool without one sends a plain string, and no image anywhere", async () => {
    await new OpenAILLMClient("sk-test").chooseTool("what's this?", BASE, [], null);
    expect(typeof userMessage(openaiCreate.mock.calls[0]!).content).toBe("string");
    expect(JSON.stringify(openaiCreate.mock.calls)).not.toMatch(/image_url|input_image/);
  });

  it("complete sends the image only when it is given one", async () => {
    const client = new OpenAILLMClient("sk-test");
    await client.complete("system", "which control?", "point", SHOT);
    await client.complete("system", "summarize", "complete");
    expect(JSON.stringify(userMessage(openaiCreate.mock.calls[0]!).content)).toContain(SHOT.base64);
    expect(userMessage(openaiCreate.mock.calls[1]!).content).toBe("summarize");
  });

  it("a plain reply comes back as text, for the planner to answer with", async () => {
    const choice = await new OpenAILLMClient("sk-test").chooseTool("what's this?", { ...BASE, screen: SHOT }, [], null);
    expect(choice).toEqual({ kind: "none", text: "It says the file is read-only." });
  });
});

describe("Anthropic client", () => {
  it("chooseTool with a screenshot sends exactly one image block, of that screenshot", async () => {
    await new AnthropicLLMClient("sk-ant-test").chooseTool("what's this?", { ...BASE, screen: SHOT }, [], null);
    const content = userMessage(anthropicCreate.mock.calls[0]!).content as Part[];
    const images = content.filter((p) => p.type === "image");
    expect(images).toHaveLength(1);
    expect(images[0]!.source).toEqual({ type: "base64", media_type: "image/jpeg", data: SHOT.base64 });
  });

  it("chooseTool without one sends a plain string", async () => {
    await new AnthropicLLMClient("sk-ant-test").chooseTool("what's this?", BASE, [], null);
    expect(typeof userMessage(anthropicCreate.mock.calls[0]!).content).toBe("string");
  });

  it("complete sends the image only when it is given one", async () => {
    const client = new AnthropicLLMClient("sk-ant-test");
    await client.complete("system", "which control?", "point", SHOT);
    await client.complete("system", "summarize", "complete");
    expect(JSON.stringify(userMessage(anthropicCreate.mock.calls[0]!).content)).toContain(SHOT.base64);
    expect(userMessage(anthropicCreate.mock.calls[1]!).content).toBe("summarize");
  });
});
