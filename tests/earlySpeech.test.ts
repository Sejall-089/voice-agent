import type OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { EarlySpeech, MAX_EARLY, readyToSay } from "../src/core/earlySpeech.ts";
import { withoutLinks } from "../src/core/gmail/inboxMap.ts";
import { JobShell, type JobHandle } from "../src/core/jobs/JobShell.ts";
import { OpenAIResponseFailed, readReply, readTextStream } from "../src/core/llm/openai.ts";
import { RealtimePlanningClient } from "../src/core/llm/realtime/RealtimePlanningClient.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { Planner } from "../src/core/planner.ts";
import { buildRegistry, registry } from "../src/core/registry.ts";
import { toSpokenResult } from "../src/core/speech.ts";
import { readInboxTool } from "../src/core/tools/readInbox.ts";
import type { CapturedContext, LLMClient, Tool, ToolChoice, ToolDeps } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { SpeechSession } from "../src/main/shell/SpeechSession.ts";
import { FakeSender } from "./FakeSender.ts";
import { FakeSynthesizer } from "./FakeSynthesizer.ts";

// Part D (docs/speed-and-accuracy-plan.md): a few words while it works, and an answer spoken while it is being written.

describe("the sentences that are certain so far", () => {
  it.each([
    ["The build is", ""],
    ["The build is green.", ""],
    ["The build is green. ", "The build is green."],
    ["The build is green.\n", "The build is green."],
    ["It took 3.", ""],
    ["It took 3.5 minutes. Then", "It took 3.5 minutes."],
    ["One is done! Two is", "One is done!"],
    ["**The build** is `green`. The", "The build is green."],
    ["The plan (see page 4. It is", ""],
    ["The plan (see page 4) is done. It", "The plan, see page 4 is done."],
    ["Read [the notes. Then](https", ""],
    // The cleaner takes the full stop along with the address, so nothing is certain until more comes.
    ["Read https://example.com/notes. Then stop. And", "Read example.com Then stop."],
    // A second line may make it a list, whose items are said otherwise.
    ["Three things\n- One is done. Two", ""],
    ["", ""],
  ])("%j → %j", (soFar, ready) => {
    expect(readyToSay(soFar)).toBe(ready);
  });

  it("never runs past what one answer says aloud", () => {
    const long = `${"This sentence has forty-one characters ok. ".repeat(10)}`;
    expect(readyToSay(long).length).toBeLessThan(240);
    expect(toSpokenResult(long).text.startsWith(readyToSay(long))).toBe(true);
  });
});

// What the voice was given for this answer, written `step` characters at a time.
async function hear(answer: string, step: number): Promise<{ early: string[]; rest: string }> {
  const early: string[] = [];
  const speech = new EarlySpeech((text) => {
    early.push(text);
    return Promise.resolve();
  });
  for (let end = step; end < answer.length + step; end += step) speech.hear(answer.slice(0, end));
  return { early, rest: (await speech.rest(toSpokenResult(answer.trim()))).text };
}

describe("what is said early is the start of what would have been said", () => {
  it("says a sentence once, and the rest after it", async () => {
    const said = await hear("The build is green. All tests pass on both machines. Nothing else changed.\n\n- a\n- b", 3);
    expect(said.early).toEqual(["The build is green.", "All tests pass on both machines.", "Nothing else changed."]);
    expect(said.rest).toBe("There's more. Want me to read the rest?");
  });

  it("holds for thousands of answers made of everything the cleaner changes", async () => {
    const parts = [
      "The build is green.", "See https://example.com/a.b.c.", "(It works.)", "(see page", "4)", "It took 3.5 minutes!", "Really?", "e.g.", "Mr.", "Wed 26 Aug",
      "at 3:00 PM – 4:00 PM.", "— and more.", "\"Yes.\"", "“Done.”", "'Ok.'", "**Bold.**", "`code`.", "[link.](https://a.com)", "[open", "text]", "→ next.", "21°C.", "🙂",
      "one", "two", "three,", "…", "...", "\n", "\n\n", "- item one.", "1. First.", "# Title.", "word ".repeat(30).trim() + ".", "#design-team.", "3 p.m.", "to 5 p.m.",
    ];
    let seed = 7;
    const random = (below: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % below;
    };
    const bare = (text: string): string => text.replace(/[\s,;:]/g, "");
    let early = 0;
    for (let i = 0; i < 1500; i += 1) {
      const answer = Array.from({ length: 1 + random(12) }, () => parts[random(parts.length)]!).join(random(9) === 0 ? "" : " ").trim();
      const said = await hear(answer, 1 + random(9));
      early += said.early.length;
      expect(bare([...said.early, said.rest].join("")), JSON.stringify(answer)).toBe(bare(toSpokenResult(answer).text));
      expect(said.early.length).toBeLessThanOrEqual(MAX_EARLY);
    }
    expect(early).toBeGreaterThan(700);
  });

  it("says the whole answer when the finished one is another", async () => {
    const speech = new EarlySpeech(() => Promise.resolve());
    speech.hear("The build is green. All");
    expect(await speech.rest({ text: "The build is red.", remainder: null })).toEqual({ text: "The build is red.", remainder: null });
  });
});

type StreamEvent = OpenAI.Responses.ResponseStreamEvent;
const message = (text: string, phase?: string) => ({ type: "message", ...(phase === undefined ? {} : { phase }), content: [{ type: "output_text", text }] });
const delta = (text: string, output_index = 0) => ({ type: "response.output_text.delta", delta: text, output_index }) as unknown as StreamEvent;
const added = (output_index: number, phase?: string) => ({ type: "response.output_item.added", output_index, item: message("", phase) }) as unknown as StreamEvent;
const ended = (type: string, response: object) => ({ type, response }) as unknown as StreamEvent;
async function* arriving(events: StreamEvent[], breaks?: Error): AsyncGenerator<StreamEvent> {
  for (const event of events) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    yield event;
  }
  if (breaks !== undefined) throw breaks;
}

describe("a reply that arrives in pieces", () => {
  it("is heard as it grows, and ends as the same whole reply", async () => {
    const heard: string[] = [];
    const whole = { status: "completed", output: [message("The build is green.")] };
    const reply = await readTextStream(arriving([added(0), delta("The build "), delta("is green."), ended("response.completed", whole)]), (soFar) => heard.push(soFar));
    expect(heard).toEqual(["The build ", "The build is green."]);
    expect(readReply(reply).text).toBe("The build is green.");
  });

  it("does not hear the model talking to itself", async () => {
    const heard: string[] = [];
    const whole = { status: "completed", output: [message("Let me look.", "commentary"), message("Green.")] };
    const events = [added(0, "commentary"), delta("Let me look.", 0), added(1), delta("Green.", 1), ended("response.completed", whole)];
    const reply = await readTextStream(arriving(events), (soFar) => heard.push(soFar));
    expect(heard).toEqual(["Green."]);
    expect(readReply(reply).text).toBe("Green.");
  });

  it("returns what a cut-off reply holds, and fails on a failed one", async () => {
    const cut = { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [message("The build")] };
    expect(readReply(await readTextStream(arriving([ended("response.incomplete", cut)]), () => undefined)).text).toBe("The build");
    const failed = { status: "failed", error: { code: "server_error" }, output: [] };
    const reply = await readTextStream(arriving([delta("The"), ended("response.failed", failed)]), () => undefined);
    expect(() => readReply(reply)).toThrow(OpenAIResponseFailed);
  });

  it("fails on an error, on a line that breaks, and on a reply that just stops", async () => {
    const error = { type: "error", code: "rate_limit_exceeded", message: "secret" } as unknown as StreamEvent;
    await expect(readTextStream(arriving([error]), () => undefined)).rejects.toThrow("rate_limit_exceeded");
    await expect(readTextStream(arriving([delta("The")], new Error("socket hang up")), () => undefined)).rejects.toThrow("socket hang up");
    await expect(readTextStream(arriving([delta("The")]), () => undefined)).rejects.toThrow(OpenAIResponseFailed);
  });

  it("reaches the voice through the Realtime client too, which hands every argument on", async () => {
    const got: unknown[][] = [];
    const chat = { complete: (...asked: unknown[]) => (got.push(asked), Promise.resolve("x")) } as unknown as LLMClient;
    const client = new RealtimePlanningClient(...([null, chat, { model: "m" }] as unknown as ConstructorParameters<typeof RealtimePlanningClient>));
    const onText = (): void => undefined;
    await client.complete("s", "u", "readPage", null, onText);
    expect(got).toEqual([["s", "u", "readPage", null, onText]]);
  });
});

// A model that writes its answer a few characters at a time, as a network brings it.
class Writer implements LLMClient {
  written = 0;
  constructor(
    private readonly choice: ToolChoice,
    private readonly answer: string,
    private readonly breaksAt: number | null = null,
    private readonly during: (written: number) => void = () => undefined,
  ) {}
  chooseTool = (): Promise<ToolChoice> => Promise.resolve(this.choice);
  async complete(...[, , , , onText]: Parameters<LLMClient["complete"]>): Promise<string> {
    for (let end = 5; end < this.answer.length + 5; end += 5) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (this.breaksAt !== null && end >= this.breaksAt) throw new Error("socket hang up");
      this.written = Math.min(end, this.answer.length);
      onText?.(this.answer.slice(0, end));
      this.during(this.written);
    }
    return this.answer;
  }
}

const COPIED: CapturedContext = { selectedText: "Release notes, long ones.", activeApp: null, activeWindowTitle: null };
const ANSWER = "The build is green. All tests pass on both machines.\n\n- one\n- two";
const SUMMARIZE: ToolChoice = { kind: "tool", name: "summarize", input: {} };

function world(llm: LLMClient, options: { shell?: MockShell; job?: JobHandle; tools?: readonly Tool[] } = {}) {
  const mock = options.shell ?? new MockShell({ context: COPIED, confirms: [true] });
  const shell = options.job === undefined ? mock : new JobShell(Object.assign(mock, { showThinking: () => undefined }), options.job, Promise.resolve(COPIED));
  const planner = new Planner(llm, shell, [...(options.tools ?? registry)], new SqliteMemory(createDatabase(":memory:")), new InMemoryActionLog(), new FakeSender());
  const spoken = (): string[] => mock.spoken;
  const shown = (): string[] => mock.actions.flatMap((action) => (action.kind === "notify" ? [action.payload] : []));
  return { planner, mock, spoken, shown };
}

describe("a lone request that takes a while", () => {
  it("says what it is doing, then its answer while it is written, and shows the whole of it", async () => {
    let half = 0;
    const llm = new Writer(SUMMARIZE, ANSWER, null, (written) => {
      if (w.spoken().length === 2 && half === 0) half = written;
    });
    const w = world(llm);
    const outcome = await w.planner.run("Summarize what I copied.");
    expect(w.shown()).toEqual(["Summarizing…"]);
    expect(w.spoken()).toEqual(["Summarizing.", "The build is green.", "All tests pass on both machines.", "There's more. Want me to read the rest?"]);
    expect(half).toBeLessThan(ANSWER.length / 2);
    expect(w.mock.results).toEqual([ANSWER]);
    expect(outcome.spokeEarlyMs).toBeGreaterThanOrEqual(0);
  });

  it("does not say early what a tool didn't declare is spoken as it is written", async () => {
    const other: Tool = {
      name: "other",
      description: "",
      inputSchema: { type: "object", properties: {} },
      risk: "safe",
      background: "ok",
      planPhrase: "do another thing",
      resolvesReferences: false,
      handler: (_input, deps) => deps.llm.complete("s", "u", "summarize", null, deps.onText),
    };
    const w = world(new Writer({ kind: "tool", name: "other", input: {} }, ANSWER), { tools: [other] });
    const outcome = await w.planner.run("Do the other thing.");
    expect(outcome).toMatchObject({ status: "ok", result: ANSWER });
    expect(outcome.spokeEarlyMs).toBeUndefined();
    expect(w.spoken()).toHaveLength(1);
  });

  it("says nothing extra when there was nothing to do", async () => {
    const w = world(new Writer(SUMMARIZE, ANSWER), { shell: new MockShell({ context: { ...COPIED, selectedText: null } }) });
    await w.planner.run("Summarize what I copied.");
    expect(w.shown()).toEqual([]);
    expect(w.spoken()).toHaveLength(1);
  });

  it("says what went wrong after an answer that broke off", async () => {
    const w = world(new Writer(SUMMARIZE, ANSWER, 30));
    const outcome = await w.planner.run("Summarize what I copied.");
    expect(outcome.status).toBe("error");
    expect(w.spoken().slice(0, 2)).toEqual(["Summarizing.", "The build is green."]);
    expect(w.spoken()).toHaveLength(3);
    expect(w.spoken()[2]).not.toContain("All tests");
  });

  it("is quiet in a plan until its last answer", async () => {
    const plan: ToolChoice = {
      kind: "plan",
      steps: [
        { tool: "summarize", arguments: {}, describe: "" },
        { tool: "tellTime", arguments: { what: "time" }, describe: "" },
      ],
    };
    const w = world(new Writer(plan, ANSWER));
    await w.planner.run("Summarize what I copied and tell me the time.");
    expect(w.shown()).not.toContain("Summarizing…");
    expect(w.spoken().join(" ")).not.toContain("The build is green");
  });

  it("goes quiet when she sends it to the background, and the voice stops at once", async () => {
    let attached = true;
    const recorded: string[] = [];
    const job: JobHandle = { id: "j", isAttached: () => attached, record: (line) => void recorded.push(line), takeConfirmPermit: () => "none", isCancelled: () => false, inTask: () => false };
    const mock = new MockShell({ context: COPIED });
    const synth = new FakeSynthesizer();
    const voice = new SpeechSession(mock, synth);
    const real = mock.executeAction.bind(mock);
    mock.executeAction = (action) => {
      if (action.kind === "speak") voice.speak(action.payload, action.shown);
      return real(action);
    };
    // Escape, once the first sentence has been said.
    const w = world(new Writer(SUMMARIZE, ANSWER, null, () => {
      if (attached && synth.spoken.includes("The build is green.")) {
        attached = false;
        voice.stop();
      }
    }), { shell: mock, job });
    await w.planner.run("Summarize what I copied.");
    await voice.settled();
    expect(synth.spoken).toEqual(["Summarizing.", "The build is green."]);
    expect(recorded).toEqual([ANSWER]);
    expect(mock.results).toEqual([]);
  });
});

it("the slow tools, and only they, have a few fixed words to say, and only a tool that reads is spoken as it is written", () => {
  const all = buildRegistry({ gmail: true, notion: true, calendar: true, email: true, speech: true, pointing: true, jobs: true, routines: true, webSearch: true });
  expect(all.flatMap((tool) => (tool.saysWhile === undefined ? [] : [[tool.name, tool.saysWhile, tool.spokenAsWritten === true]])).sort()).toEqual([
    ["createRoutine", "Setting up the routine…", false],
    ["readFile", "Reading the file…", true],
    ["readInbox", "Checking your email…", true],
    ["readPage", "Reading the page…", true],
    ["summarize", "Summarizing…", true],
    ["webSearch", "Searching the web…", false],
  ]);
  for (const tool of all.filter((one) => one.spokenAsWritten === true)) {
    expect(tool.risk).toBe("safe");
    expect(tool.speakResult).toBeUndefined();
  }
});

it("an email's link is taken out of what is said early as well", async () => {
  expect(readyToSay(withoutLinks("Pay at https://bank.example.com/x now. Then"))).toBe("Pay at, link: bank.example.com now.");
  const heard: string[] = [];
  const llm = { complete: (...[, , , , onText]: Parameters<LLMClient["complete"]>) => (onText?.("Pay at https://bank.example.com/x now."), Promise.resolve("Paid.")) };
  const email = { from: "A <a@example.com>", subject: "S", received: 0, body: "T", cut: false };
  const inbox = { read: () => Promise.resolve({ emails: [email], more: false }) };
  await readInboxTool.handler({ ask: "x" }, { llm, inbox, onText: (text: string) => void heard.push(text) } as unknown as ToolDeps);
  expect(heard).toHaveLength(1);
  expect(heard[0]).not.toContain("https://");
});
