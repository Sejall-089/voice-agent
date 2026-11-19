import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { UnavailableGmail } from "../src/core/gmail/UnavailableGmail.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { captureContext, Planner } from "../src/core/planner.ts";
import type { CapturedContext, Tool } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";

// M35. "Include clipboard text in requests" — with it OFF, no clipboard text reaches the planning
// prompt. Asserted on what the REAL OpenAILLMClient puts in the request it sends: the SDK is
// mocked (as tests/llmUsage.test.ts does) and every argument it was called with is searched for
// the clipboard's text. A FakeLLM would only prove what the planner handed it, not what the
// client would have sent.

const { openaiCreate } = vi.hoisted(() => ({ openaiCreate: vi.fn() }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: openaiCreate } };
  },
}));
const { OpenAILLMClient } = await import("../src/core/llm/openai.ts");

const SENTINEL = "CLIPBOARD-SENTINEL-the bank PIN is 4096";

// The model picks the one tool on the menu, which records what context it was handed.
const TOOL_CALL = {
  choices: [
    {
      finish_reason: "tool_calls",
      message: {
        content: null,
        tool_calls: [{ type: "function", function: { name: "probeRead", arguments: "{}" } }],
      },
    },
  ],
};

function probe(): Tool & { seen: CapturedContext[] } {
  const tool = {
    seen: [] as CapturedContext[],
    name: "probeRead",
    description: "Read the selected text.",
    inputSchema: { type: "object", properties: {}, required: [] },
    background: "ok" as const,
    planPhrase: "read a test thing",
    risk: "safe" as const,
    handler: (_input: unknown, deps: { context: CapturedContext }) => {
      tool.seen.push(deps.context);
      return Promise.resolve("read");
    },
  };
  return tool as never;
}

async function run(includeClipboard: boolean) {
  const shell = new MockShell({
    context: { selectedText: SENTINEL, activeApp: null, activeWindowTitle: "Notepad" },
  });
  const tool = probe();
  const planner = new Planner(
    new OpenAILLMClient("sk-test"),
    shell,
    [tool],
    new NoopMemoryResolver(),
    new InMemoryActionLog(),
  );
  // The production path: main.ts captures through `captureContext` with the toggle, then runs.
  const captured = await captureContext(shell, new UnavailableGmail(), { includeClipboard: () => includeClipboard });
  const outcome = await planner.run("summarize this", captured);
  return { outcome, tool, captured, sent: JSON.stringify(openaiCreate.mock.calls) };
}

beforeEach(() => {
  openaiCreate.mockReset().mockResolvedValue(TOOL_CALL);
});

describe("the clipboard toggle", () => {
  it("OFF: the clipboard's text is in no request the client sends", async () => {
    const { outcome, sent } = await run(false);
    expect(outcome.status).toBe("ok");
    expect(openaiCreate).toHaveBeenCalledTimes(1); // the planning call happened…
    expect(sent).not.toContain("CLIPBOARD-SENTINEL"); // …without the clipboard
    expect(sent).not.toContain("bank PIN");
    expect(sent).toContain("summarize this"); // the instruction still went
  });

  it("ON (the control): the same run does send it — so the check above can fail", async () => {
    const { sent } = await run(true);
    expect(sent).toContain(SENTINEL);
  });

  it("OFF: no tool is handed it either, and the console count says 0", async () => {
    const { tool, captured } = await run(false);
    expect(tool.seen).toHaveLength(1);
    expect(tool.seen[0]?.selectedText).toBeNull();
    expect(tool.seen[0]?.activeWindowTitle).toBe("Notepad"); // only the clipboard is dropped
    expect(captured.planning.clipboardChars).toBe(0);
  });

  it("is asked per instruction, so switching it applies to the next one at once", async () => {
    let on = true;
    const shell = new MockShell({ context: { selectedText: SENTINEL, activeApp: null, activeWindowTitle: null } });
    const ask = { includeClipboard: () => on };
    expect((await captureContext(shell, new UnavailableGmail(), ask)).context.selectedText).toBe(SENTINEL);
    on = false;
    expect((await captureContext(shell, new UnavailableGmail(), ask)).context.selectedText).toBeNull();
  });

  it("left out entirely, the clipboard is included, as before M35", async () => {
    const shell = new MockShell({ context: { selectedText: SENTINEL, activeApp: null, activeWindowTitle: null } });
    expect((await captureContext(shell, new UnavailableGmail())).context.selectedText).toBe(SENTINEL);
  });
});
