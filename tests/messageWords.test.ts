import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { SEND_WHAT_WAS_READ } from "../src/core/askedAct.ts";
import { losesWhatWasRead, READ_NOT_SENT } from "../src/core/chain.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { dictatedMessage, MESSAGE_UNCLEAR, onlySendsTheReply } from "../src/core/messageWords.ts";
import { Planner } from "../src/core/planner.ts";
import { registry } from "../src/core/registry.ts";
import type { CapturedContext, LLMClient, Tool, ToolChoice } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeSender } from "./FakeSender.ts";

// The 50-task test's wrong messages (docs/speed-and-accuracy-plan.md, part A). The answers below are what the models really sent.
const COPIED = "Remind the team the demo moved to Thursday and bring the updated slides.";
const channels = { resolve: (phrase: string) => (/^(?:the |my )?team$/.test(phrase) ? "#design-team" : null), known: new Set(["#design-team", "#bugs"]) };
const from = (instruction: string, channel = "#design-team") => dictatedMessage(instruction, channel, channels);

describe("the message she dictated, from her own words", () => {
  it.each([
    ["Tell my team the build is fixed.", "The build is fixed."],
    ["tell my team that the build is fixed", "The build is fixed"],
    ["Please tell the team the build is fixed", "The build is fixed"],
    ["can you let my team know the build is fixed", "The build is fixed"],
    ["let #bugs know that this is fixed", "This is fixed"],
    // Every word she says goes, whatever its alphabet.
    ["tell my team कल छुट्टी है", "कल छुट्टी है"],
    ["Tell my team the café is über full", "The café is über full"],
    ["Tell my team on Slack the build is fixed.", "The build is fixed."],
    ["tell my design team the build is fixed", "The build is fixed"],
    ["inform the design-team channel we ship Friday", "We ship Friday"],
    ["ping my team lunch is here", "Lunch is here"],
    ["Tell everyone the build is fixed.", "The build is fixed."],
    ["send a message to my team saying good night", "Good night"],
    ['tell my team saying "iPhone build is out"', "iPhone build is out"],
    ["tell my team iPhone build is out", "iPhone build is out"],
    ["tell my team this sprint is done", "This sprint is done"],
  ])("%j says %j", (instruction, text) => {
    expect(from(instruction)).toEqual({ kind: "said", text });
  });

  it.each([
    "send these notes to the bugs channel",
    "Send to #general",
    "post this in #bugs",
    "share what I copied with my team",
    "tell my team this",
    "tell my team about this",
    "tell my team what I copied",
    "let my team know that",
    "tell the platform people what I copied",
    "message my team",
    "message the team these notes",
  ])("%j means what was copied", (instruction) => {
    expect(from(instruction)).toEqual({ kind: "clipboard" });
  });

  it.each([
    "tell my team",
    "tell my team about the outage",
    "tell my team to join the call at 5",
    "tell my team what happened",
    "let my team know",
    "let my team in",
    // Who it is for can't be told, so neither can the message.
    "tell the platform people the build is fixed",
    "message my team about the outage",
  ])("%j can't be told, and is never the clipboard", (instruction) => {
    expect(from(instruction)).toEqual({ kind: "unclear" });
  });
});

const context: CapturedContext = { selectedText: COPIED, activeApp: null, activeWindowTitle: null };

// Answers in order, each a tick later, as a network call is.
class Answers implements LLMClient {
  readonly asked: string[] = [];
  completed = 0;
  constructor(private readonly answers: ToolChoice[]) {}
  async chooseTool(instruction: string): Promise<ToolChoice> {
    this.asked.push(instruction);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const answer = this.answers[this.asked.length - 1];
    if (answer === undefined) throw new Error(`asked ${this.asked.length} times, ${this.answers.length} answers given`);
    return answer;
  }
  complete(): Promise<string> {
    this.completed += 1;
    return Promise.resolve("FORMATTED");
  }
}

const reads = (name: string, result: string): Tool => ({
  ...registry.find((tool) => tool.name === "tellTime")!,
  name,
  planPhrase: `use ${name}`,
  inputSchema: { type: "object", properties: {}, required: [] },
  handler: () => Promise.resolve(result),
});

function world(answers: ToolChoice[], tools: readonly Tool[] = registry) {
  const memory = new SqliteMemory(createDatabase(":memory:"));
  memory.write("team", "#design-team");
  const log = new InMemoryActionLog();
  const shell = new MockShell({ context, confirms: [true, true] });
  const sender = new FakeSender();
  const llm = new Answers(answers);
  const none = undefined;
  const planner = new Planner(llm, shell, [...tools], memory, log, sender, none, none, none, none, none, none, none, none, () => Promise.resolve());
  return { shell, sender, llm, log, run: (instruction: string) => planner.run(instruction) };
}

const send = (channel: string, notes?: string): ToolChoice => ({ kind: "tool", name: "sendMessage", input: { channel, ...(notes === undefined ? {} : { notes }) } });

describe("a message sent to Slack", () => {
  it("is her own words when the model sent back the whole sentence, never what was copied", async () => {
    const w = world([send("the team", "Tell my team the build is fixed.")]);
    const outcome = await w.run("Tell my team the build is fixed.");
    expect(outcome.status).toBe("ok");
    expect(w.sender.calls).toEqual([{ channel: "#design-team", text: "The build is fixed." }]);
    expect(w.shell.confirmMessages[0]).toContain("\n\nThe build is fixed.");
    expect(w.llm.completed).toBe(0);
  });

  it.each([["no message at all", undefined], ["what was copied", COPIED]])("is her own words when the model sent %s", async (_label, notes) => {
    const w = world([send("the team", notes)]);
    await w.run("Tell my team the build is fixed.");
    expect(w.sender.calls).toEqual([{ channel: "#design-team", text: "The build is fixed." }]);
  });

  it("is refused before any dialog when what she said can't be told", async () => {
    const w = world([send("the team", "Tell my team about the outage.")]);
    const outcome = await w.run("Tell my team about the outage.");
    expect(outcome).toMatchObject({ status: "refused", result: MESSAGE_UNCLEAR });
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.sender.calls).toEqual([]);
    expect(w.llm.completed).toBe(0);
  });

  it("is still the model's own wording when it gave one", async () => {
    const w = world([send("the team", "The build is fixed, all green.")]);
    await w.run("Tell my team the build is fixed.");
    expect(w.sender.calls).toEqual([{ channel: "#design-team", text: "The build is fixed, all green." }]);
  });

  it("is still what was copied when she points at it", async () => {
    const w = world([send("the team", "Send these notes to my team.")]);
    await w.run("Send these notes to my team.");
    expect(w.sender.calls).toEqual([{ channel: "#design-team", text: "FORMATTED" }]);
  });
});

describe("a plan that reads something and sends it", () => {
  const say = "Check my calendar for tomorrow and send it to my team.";
  const made: ToolChoice = {
    kind: "plan",
    steps: [
      { tool: "functions.readSchedule", arguments: {}, describe: "read tomorrow" },
      { tool: "functions.sendMessage", arguments: { channel: "the team", notes: "Tomorrow's schedule is being reviewed." }, describe: "send it" },
    ],
  };
  const right: ToolChoice = {
    kind: "plan",
    steps: [
      { tool: "readSchedule", arguments: {}, describe: "read tomorrow" },
      { tool: "sendMessage", arguments: { channel: "the team", notes: "Tomorrow:\n{step1}" }, describe: "send it" },
    ],
  };
  const tools = [...registry, reads("readSchedule", "10:00 Demo")];

  it("is asked for once more when the message has nothing of what was read", async () => {
    const w = world([made, right], tools);
    const outcome = await w.run(say);
    expect(w.llm.asked).toEqual([say, `${say}\n\n${SEND_WHAT_WAS_READ}`]);
    expect(outcome).toMatchObject({ status: "ok", askedAgain: "not what was read" });
    expect(w.sender.calls).toEqual([{ channel: "#design-team", text: "Tomorrow:\n10:00 Demo" }]);
  });

  it("is refused when the second answer is the same: nothing is read, asked or sent", async () => {
    const w = world([made, made], tools);
    const outcome = await w.run(say);
    expect(outcome).toMatchObject({ status: "refused", result: READ_NOT_SENT });
    expect(w.llm.asked).toHaveLength(2);
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.sender.calls).toEqual([]);
  });

  const plan = (notes: string) => [
    { tool: "readSchedule", arguments: {}, describe: "" },
    { tool: "sendMessage", arguments: { channel: "the team", notes }, describe: "" },
  ];
  it.each([
    ["the message carries it", say, "{step1}", false],
    ["the message doesn't", say, "On it.", true],
    ["she asked for two separate things", "what's on my calendar, and tell my team I'm done", "I'm done", false],
    ["she sends what was copied", "check my calendar and send this to my team", "On it.", false],
    ["'that' is not what she sends", "check my calendar and tell my team that I'm free", "I'm free", false],
  ])("when %s", (_label, instruction, notes, lost) => {
    expect(losesWhatWasRead(instruction, plan(notes), tools)).toBe(lost);
  });

  it("looks at every step that reads, and counts a result a middle step used", () => {
    const three = [
      { tool: "readSchedule", arguments: {}, describe: "" },
      { tool: "rewrite", arguments: { text: "{step1}" }, describe: "" },
      { tool: "sendMessage", arguments: { channel: "the team", notes: "{step2}" }, describe: "" },
    ];
    expect(losesWhatWasRead(say, three, tools)).toBe(false);
  });
});

describe("\"Send the reply\", and nothing else", () => {
  it.each(["Send the reply.", "send it", "please send that reply now", "Send my draft", "can you send the email"])("%j only sends", (said) => {
    expect(onlySendsTheReply(said)).toBe(true);
  });
  it.each(["reply to this and send it", "send a reply saying thanks", "send the reply to Dana and thank her", "send it to my team", "write a reply", "send"])(
    "%j is planned as it always was",
    (said) => {
      expect(onlySendsTheReply(said)).toBe(false);
    },
  );

  const rewrites: ToolChoice = {
    kind: "plan",
    steps: [
      { tool: "functions.draftReply", arguments: { instruction: "Send the reply." }, describe: "" },
      { tool: "functions.sendReply", arguments: {}, describe: "" },
    ],
  };
  const ran: string[] = [];
  const acts = (name: string): Tool => ({ ...reads(name, `${name} done`), handler: () => (ran.push(name), Promise.resolve(`${name} done`)) });

  it("sends the reply that is there: the step that would write over it never runs", async () => {
    ran.length = 0;
    const w = world([rewrites], [acts("draftReply"), acts("sendReply")]);
    const outcome = await w.run("Send the reply.");
    expect(ran).toEqual(["sendReply"]);
    expect(outcome).toMatchObject({ status: "ok", tool: "sendReply", onlySent: true });
  });

  it("runs both when she asked for both", async () => {
    ran.length = 0;
    const w = world([rewrites], [acts("draftReply"), acts("sendReply")]);
    await w.run("Reply saying thanks and send it.");
    expect(ran).toEqual(["draftReply", "sendReply"]);
  });
});
