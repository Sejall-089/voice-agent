import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../src/core/planner.ts";
import { notSetUpTool } from "../src/core/setup.ts";
import type {
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  PlannedStep,
  Tool,
  ToolChoice,
  ToolInput,
  ToolSchema,
} from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";

// M39b. What the planner tells the notch alongside each result: its LOOK (core/notch/look.ts), and
// for a chain its STEPS as they run (core/notch/steps.ts). Decided by the planner from the status
// it logs, never from the text (CLAUDE.md, M21: a model's prose must not dress as an app prompt).
// MockShell records both, in the order they were shown.

const CONTEXT: CapturedContext = { selectedText: "notes", activeApp: null, activeWindowTitle: null };

class ScriptedLLM implements LLMClient {
  private asked = 0;
  constructor(private readonly answers: ToolChoice[]) {}
  async chooseTool(
    _instruction: string,
    _context: CapturedContext,
    _tools: ToolSchema[],
    _previous: ActionLogEntry | null,
  ): Promise<ToolChoice> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const answer = this.answers[this.asked];
    this.asked += 1;
    if (answer === undefined) throw new Error("not scripted");
    return answer;
  }
  complete(): Promise<string> {
    return Promise.resolve("");
  }
}

function tool(name: string, risk: Tool["risk"], run: (input: ToolInput) => Promise<string>): Tool {
  return {
    name,
    description: `Do ${name}.`,
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: [] },
    risk,
    background: "ok",
    planPhrase: `do the ${name} step`,
    confirmSummary: () => `${name}?`,
    handler: run,
  };
}

function harness(answers: ToolChoice[], registry: Tool[], confirms: boolean[] = []) {
  const shell = new MockShell({ context: CONTEXT, confirms });
  const planner = new Planner(
    new ScriptedLLM(answers),
    shell,
    registry,
    new NoopMemoryResolver(),
    new InMemoryActionLog(),
    undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
    () => Promise.resolve(),
  );
  return { shell, planner };
}

const step = (name: string, args: ToolInput = {}): PlannedStep => ({ tool: name, arguments: args, describe: `run ${name}` });
const ok = (name: string) => tool(name, "safe", () => Promise.resolve(`${name} done`));

describe("the look each result is shown with", () => {
  it("a tool's result: the plain answer", async () => {
    const h = harness([{ kind: "tool", name: "readThing", input: {} }], [ok("readThing")]);
    await h.planner.run("read the thing");
    expect(h.shell.results).toEqual(["readThing done"]);
    expect(h.shell.looks).toEqual([{ kind: "answer" }]);
  });

  // M39i pass 2 (P2). Decided from the tool's own declaration, never from the result's text: a tool
  // that does not declare it keeps the plain answer even when its result has the same shape.
  it("a tool declaring resultShape 'sent': the sent look; the same text from another tool: the plain answer", async () => {
    const sends: Tool = { ...tool("postThing", "safe", () => Promise.resolve("Sent to #x.\n\nhello")), resultShape: "sent" };
    const lookalike = tool("readThing", "safe", () => Promise.resolve("Sent to #x.\n\nhello"));
    const h = harness(
      [
        { kind: "tool", name: "postThing", input: {} },
        { kind: "tool", name: "readThing", input: {} },
      ],
      [sends, lookalike],
    );
    await h.planner.run("post the thing");
    await h.planner.run("read the thing");
    expect(h.shell.results).toEqual(["Sent to #x.\n\nhello", "Sent to #x.\n\nhello"]);
    expect(h.shell.looks).toEqual([{ kind: "answer", sent: true }, { kind: "answer" }]);
  });

  it("a plain-text answer (M36): the plain answer", async () => {
    const h = harness([{ kind: "none", text: "Paris." }], [ok("readThing")]);
    await h.planner.run("what is the capital of France?");
    expect(h.shell.looks).toEqual([{ kind: "answer" }]);
  });

  it("no tool and no text: can't do (grey), not an error", async () => {
    const h = harness([{ kind: "none", text: null }], [ok("readThing")]);
    await h.planner.run("fly me to the moon");
    expect(h.shell.looks).toEqual([{ kind: "cantDo" }]);
  });

  it("a tool that throws: an error (red)", async () => {
    const broken = tool("breakThing", "safe", () => Promise.reject(new Error("boom")));
    const h = harness([{ kind: "tool", name: "breakThing", input: {} }], [broken]);
    await h.planner.run("break the thing");
    expect(h.shell.looks).toEqual([{ kind: "error" }]);
  });

  // M39e. A LONE declined confirm says so (it used to show nothing: the bar was hidden for the
  // dialog, and the island now stays up under it). The wording follows the tool's own label,
  // decided in core; the result is shown, not spoken, and logged cancelled. A chain keeps its stop.
  it.each([
    ["a send, its label Send…", "Send to #social", "Cancelled. Nothing was sent."],
    ["a create, its label Create…", "Create issue", "Cancelled. Nothing was created."],
    ["a gated tool with no label (the default button is Send)", undefined, "Cancelled. Nothing was sent."],
    ["anything else (a change)", "Change", "You cancelled that, so I stopped there."],
  ])("a lone declined confirm, %s: shown in grey, not spoken, and nothing ran", async (_name, label, wording) => {
    let ran = 0;
    const gated: Tool = {
      ...tool("gatedThing", "dangerous", () => {
        ran += 1;
        return Promise.resolve("done");
      }),
      ...(label === undefined ? {} : { confirmLabel: label }),
    };
    const h = harness([{ kind: "tool", name: "gatedThing", input: { text: "hi" } }], [gated], [false]);
    const outcome = await h.planner.run("do the gated thing");
    expect(h.shell.confirmMessages).toHaveLength(1);
    expect(ran).toBe(0);
    expect(outcome.status).toBe("cancelled");
    expect(outcome.result).toBe(wording);
    expect(h.shell.results).toEqual([wording]);
    expect(h.shell.looks).toEqual([{ kind: "cantDo" }]);
    expect(h.shell.spoken).not.toContain(wording); // the question was read out; the cancel is not
  });

  // In a chain the stop says what had already run (unchanged).
  it("a chain's send that is declined: the stop is can't do (grey), nothing broke", async () => {
    const send = tool("sendThing", "dangerous", () => Promise.resolve("sent"));
    const h = harness(
      [{ kind: "plan", steps: [step("readThing"), step("sendThing", { text: "{step1}" })] }],
      [ok("readThing"), send],
      [false],
    );
    await h.planner.run("read the thing and send it");
    expect(h.shell.results.at(-1)).toContain("You didn't approve that");
    expect(h.shell.looks.at(-1)).toEqual({ kind: "cantDo" });
  });

  it("a feature that is not set up: not set up, naming the feature, so the notch can draw its button", async () => {
    const slack = notSetUpTool(tool("sendMessage", "dangerous", () => Promise.resolve("sent")), "Slack isn't set up yet.", "slack");
    const h = harness([{ kind: "tool", name: "sendMessage", input: { text: "hi" } }], [slack]);
    await h.planner.run("tell the team hi");
    expect(h.shell.results).toEqual(["Slack isn't set up yet."]);
    expect(h.shell.looks).toEqual([{ kind: "notSetUp", features: ["slack"] }]);
  });

  it("a not-set-up stub with no feature named: the grey refusal", async () => {
    const stub = notSetUpTool(ok("oddThing"), "That isn't set up.");
    const h = harness([{ kind: "tool", name: "oddThing", input: {} }], [stub]);
    await h.planner.run("do the odd thing");
    expect(h.shell.looks).toEqual([{ kind: "cantDo" }]);
  });
});

describe("a chain's steps, as they run", () => {
  it("the list is shown before the first step, each step starts and finishes in turn, and it goes when the chain ends", async () => {
    const send = tool("sendThing", "dangerous", () => Promise.resolve("sent"));
    const h = harness(
      [{ kind: "plan", steps: [step("readThing"), step("sendThing", { text: "{step1}" })] }],
      [ok("readThing"), send],
      [true],
    );
    await h.planner.run("read the thing and send it");
    const steps = h.shell.steps;
    expect(steps[0]).toEqual({
      labels: ["Do the readThing step", "Do the sendThing step"],
      asksOk: [false, true],
      running: null,
      done: 0,
    });
    expect(steps.slice(1).map((view) => (view === null ? null : [view.running, view.done]))).toEqual([
      [0, 0],
      [null, 1],
      [1, 1],
      [null, 2],
      null,
    ]);
  });

  it("a chain that stops part-way still takes the list down, and the stop is shown with its look", async () => {
    const broken = tool("breakThing", "safe", () => Promise.reject(new Error("boom")));
    const h = harness([{ kind: "plan", steps: [step("readThing"), step("breakThing", { text: "{step1}" })] }], [ok("readThing"), broken]);
    await h.planner.run("read the thing and break it");
    expect(h.shell.steps.at(-1)).toBeNull();
    expect(h.shell.looks.at(-1)).toEqual({ kind: "error" });
  });

  it("a single tool shows no list", async () => {
    const h = harness([{ kind: "tool", name: "readThing", input: {} }], [ok("readThing")]);
    await h.planner.run("read the thing");
    expect(h.shell.steps).toEqual([]);
  });
});
