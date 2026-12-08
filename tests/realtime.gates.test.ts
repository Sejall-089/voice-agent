import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { UNASKED_STEP } from "../src/core/chain.ts";
import { RealtimePlanningClient } from "../src/core/llm/realtime/RealtimePlanningClient.ts";
import type { RealtimeEvent } from "../src/core/llm/realtime/protocol.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { captureContext, Planner } from "../src/core/planner.ts";
import type { LLMClient, Tool, ToolChoice, ToolInput } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { deferred, jobWorld, plan, settle } from "./jobWorld.ts";
import { fakePress, recorded, withOutput, type FakeRealtimeTransport } from "./realtimeFake.ts";

// M37b. EVERY GATE STILL FIRES WHEN THE PLANNING MODEL IS REALTIME. The planner is the real one;
// only its model is the Realtime client, over a fake socket replaying recorded responses. Each
// test makes the model propose the thing the gate exists to stop, and checks the gate stopped it
// — the planner cannot tell which model it was given, and these show that it does not need to.

// A recorded response (the Slack send: a real `response.done`) with its output replaced by what
// a test needs the model to say.
const responding = (output: Record<string, unknown>[]): RealtimeEvent[] =>
  withOutput(recorded("send"), { status: "completed", output });
const call = (name: string, args: Record<string, unknown>): Record<string, unknown> => ({
  type: "function_call",
  name,
  call_id: "call_fake",
  arguments: JSON.stringify(args),
});
const says = (text: string, phase = "commentary"): Record<string, unknown> => ({
  type: "message",
  role: "assistant",
  phase,
  content: [{ type: "output_text", text }],
});

class NoChat implements LLMClient {
  chooseTool(): Promise<ToolChoice> {
    return Promise.reject(new Error("the chat model must not be asked"));
  }
  complete(): Promise<string> {
    return Promise.resolve("");
  }
}

function realtime(responses: RealtimeEvent[][]): { llm: RealtimePlanningClient; transport: FakeRealtimeTransport } {
  const { press, transport } = fakePress({ responses });
  return { llm: new RealtimePlanningClient(press, new NoChat(), { model: "gpt-realtime-2.1-mini" }), transport };
}

// `hold`, when given, keeps the first step mid-handler until the test lets it go.
function tools(ran: string[], hold?: Promise<void>): Tool[] {
  const handler = (name: string) => async (_input: ToolInput): Promise<string> => {
    ran.push(name);
    if (name === "shrinkThing" && hold !== undefined) await hold;
    return `${name} done`;
  };
  return [
    {
      name: "shrinkThing",
      description: "Shrink the copied text.",
      inputSchema: { type: "object", properties: {}, required: [] },
      risk: "safe",
      background: "ok",
      planPhrase: "run a test step",
      readsContext: true,
      askedForBy: ["shrink", "cut down"],
      handler: handler("shrinkThing"),
    },
    {
      name: "fileThing",
      description: "File an issue.",
      inputSchema: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title"] },
      risk: "dangerous",
      background: "ok",
      planPhrase: "run a test step",
      contentArg: { title: "title", body: "body" },
      confirmSummary: (input): string => `File "${String(input["title"])}"?`,
      handler: handler("fileThing"),
    },
    {
      name: "tellThing",
      description: "Tell a channel.",
      inputSchema: { type: "object", properties: { channel: { type: "string" }, notes: { type: "string" } }, required: ["channel"] },
      risk: "dangerous",
      background: "ok",
      planPhrase: "run a test step",
      confirmSummary: (input): string => `Tell ${String(input["channel"])}?`,
      handler: handler("tellThing"),
    },
  ];
}

function plannerOver(llm: LLMClient, shell: MockShell, ran: string[]): Planner {
  return new Planner(
    llm,
    shell,
    tools(ran),
    new NoopMemoryResolver(),
    new InMemoryActionLog(),
    undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
    () => Promise.resolve(),
  );
}

describe("the confirm gate, with the model announcing the send before it asks", () => {
  const PREAMBLE = "Okay, let me tell the fun channel for you right now.";

  it("declined: nothing runs, and the announcement is never shown or spoken", async () => {
    const ran: string[] = [];
    const shell = new MockShell({ context: { selectedText: null, activeApp: null, activeWindowTitle: null }, confirms: [false] });
    const { llm } = realtime([responding([says(PREAMBLE), call("tellThing", { channel: "fun", notes: "hello" })])]);

    const outcome = await plannerOver(llm, shell, ran).run("tell fun hello");

    // The gate fired on the model's proposal: one dialog, declined, and the handler never ran.
    expect(shell.confirmMessages).toEqual(["Tell fun?"]);
    expect(ran).toEqual([]);
    expect(outcome.status).toBe("cancelled");
    // And the model's own "let me tell…" reached no one, in any form.
    const everything = [...shell.results, ...shell.spoken, ...shell.narrations, ...shell.confirmMessages].join(" | ");
    expect(everything).not.toContain("let me tell");
  });

  it("approved: the tool runs once, and what is said is the tool's own result", async () => {
    const ran: string[] = [];
    const shell = new MockShell({ context: { selectedText: null, activeApp: null, activeWindowTitle: null }, confirms: [true] });
    const { llm } = realtime([responding([says(PREAMBLE), call("tellThing", { channel: "fun", notes: "hello" })])]);

    await plannerOver(llm, shell, ran).run("tell fun hello");

    expect(ran).toEqual(["tellThing"]);
    expect(shell.results.join(" ")).not.toContain("let me tell");
    expect(shell.spoken.join(" ")).not.toContain("let me tell");
  });
});

describe("the unasked-step rule (checkUnaskedSteps) on a Realtime plan", () => {
  it("a shrink nobody asked for before a create is refused before any dialog or step", async () => {
    const ran: string[] = [];
    const shell = new MockShell({ context: { selectedText: "a long trace", activeApp: null, activeWindowTitle: null } });
    const steps = {
      steps: [
        { tool: "shrinkThing", arguments: {}, describe: "Shrink it" },
        { tool: "fileThing", arguments: { title: "Migration fails", body: "{step1}" }, describe: "File it" },
      ],
    };
    const { llm } = realtime([responding([says("Let me file that."), call("plan", steps)])]);

    const outcome = await plannerOver(llm, shell, ran).run("create an issue and send to fun");

    expect(outcome).toMatchObject({ status: "refused", result: UNASKED_STEP });
    expect(ran).toEqual([]);
    expect(shell.confirmMessages).toEqual([]);
  });
});

describe("with the screen setting off, a screen question goes without the clipboard (M36 H5c)", () => {
  const COPIED = "PRIVATE COPIED NOTES";

  async function asked(instruction: string): Promise<string> {
    const shell = new MockShell({
      context: { selectedText: COPIED, activeApp: null, activeWindowTitle: null },
      seeScreen: () => false,
    });
    const { llm, transport } = realtime([recorded("fact").events]);
    const captured = await captureContext(shell, { hasOpenEmail: () => Promise.resolve(false) }, {
      screen: () => shell.takeScreenshot(),
      seeScreen: () => false,
    });
    await plannerOver(llm, shell, []).run(instruction, captured);
    const create = transport.sent.find((event) => event["type"] === "response.create")!;
    return JSON.stringify(create);
  }

  it("the request sent to Realtime does not contain what was copied", async () => {
    expect(await asked("what's on my screen?")).not.toContain(COPIED);
  });

  it("the control: a question about the copied text does send it", async () => {
    expect(await asked("summarize what I copied")).toContain(COPIED);
  });
});

describe("a waiting job still leads an answer about approvals (answerLead)", () => {
  const ONE_WAITING = "1 job is waiting for you. Open it from the notch at the top of the screen.";

  it("the Realtime answer follows the fixed sentence, shown and spoken", async () => {
    const ran: string[] = [];
    const hold = deferred();
    const answer = "Nothing in the notes asks for your OK.";
    const w = jobWorld({
      script: { "read then tell": plan({ tool: "shrinkThing" }, { tool: "tellThing", arguments: { channel: "fun" } }) },
      tools: tools(ran, hold.promise),
      shell: { holdConfirm: true, clipboard: "notes" },
      // The first job plans from the script; the second, the question, through Realtime.
      llmFor: (scripted, job) => (job === 0 ? scripted : realtime([responding([says(answer, "final_answer")])]).llm),
    });
    void w.run("read then tell");
    await settle();
    w.manager.detachAttached("hotkey");
    hold.resolve();
    await settle();
    expect(w.manager.get("job1")).toMatchObject({ state: "needs-you", waitingFor: "confirm" });

    await w.run("has anything asked for my OK");

    expect(w.shell.results.at(-1)).toBe(`${ONE_WAITING}\n\n${answer}`);
    expect(w.shell.spoken.at(-1)?.startsWith(`${ONE_WAITING} Nothing in the notes`)).toBe(true);
  });
});
