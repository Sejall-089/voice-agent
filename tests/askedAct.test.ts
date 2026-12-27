import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { ADD_THE_SEND, asksForASend, CALL_SEND, CALL_TRANSLATE } from "../src/core/askedAct.ts";
import { channelKnowledge } from "../src/core/chain.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { Planner } from "../src/core/planner.ts";
import { registry } from "../src/core/registry.ts";
import { channelAsSaid, sendMessageTool, withoutSlack } from "../src/core/tools/sendMessage.ts";
import { rewriteTool } from "../src/core/tools/rewrite.ts";
import { translatesInto } from "../src/core/translateRequest.ts";
import type { CapturedContext, LLMClient, Tool, ToolChoice } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeBotSender } from "./botChainHarness.ts";
import { FakeChannelDirectory } from "./FakeChannelDirectory.ts";

// Part B of the 50-task test's fixes (docs/speed-and-accuracy-plan.md). The words and arguments below are the models' own.
const COPIED = "Remind the team the demo moved to Thursday and bring the updated slides.";

class Answers implements LLMClient {
  readonly asked: string[] = [];
  readonly systems: string[] = [];
  constructor(private readonly answers: ToolChoice[]) {}
  async chooseTool(instruction: string): Promise<ToolChoice> {
    this.asked.push(instruction);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const answer = this.answers[this.asked.length - 1];
    if (answer === undefined) throw new Error(`asked ${this.asked.length} times, ${this.answers.length} answers given`);
    return answer;
  }
  complete(system: string): Promise<string> {
    this.systems.push(system);
    return Promise.resolve("ÉCRIT");
  }
}

function world(answers: ToolChoice[], options: { tools?: readonly Tool[]; slack?: string[]; copied?: string | null } = {}) {
  const memory = new SqliteMemory(createDatabase(":memory:"));
  memory.write("team", "#design-team");
  const context: CapturedContext = { selectedText: options.copied === undefined ? COPIED : options.copied, activeApp: null, activeWindowTitle: null };
  const shell = new MockShell({ context, confirms: [true, true] });
  const sender = new FakeBotSender();
  const llm = new Answers(answers);
  const directory = new FakeChannelDirectory({
    channels: (options.slack ?? ["design-team", "social", "marketing", "general"]).map((name, index) => ({ id: `C000000000${index}`, name })),
    delayMs: 2,
  });
  const none = undefined;
  const planner = new Planner(
    llm, shell, [...(options.tools ?? registry)], memory, new InMemoryActionLog(), sender, none, none, none, none, none, none, none, none, () => Promise.resolve(), none, directory,
  );
  return { shell, sender, llm, directory, run: (instruction: string) => planner.run(instruction) };
}

const words = (text: string): ToolChoice => ({ kind: "none", text });
const send = (channel: string, notes: string): ToolChoice => ({ kind: "tool", name: "sendMessage", input: { channel, notes } });

describe("a channel as she named it", () => {
  it.each([
    ["social channel on Slack", "social channel"],
    ["the social channel in Slack", "the social channel"],
    ["Slack social channel", "social channel"],
    ["the Slack marketing channel", "the marketing channel"],
    ["my team on slack", "my team"],
    ["#general", "#general"],
    // Nothing would be left of these, so they stay to be refused by name.
    ["Slack", "Slack"],
    ["slack channel", "slack channel"],
    ["the slack channel", "the slack channel"],
  ])("%j is %j", (given, name) => {
    expect(withoutSlack(given)).toBe(name);
  });

  const memory = { resolve: (reference: string) => (reference === "the team" ? { value: "#design-team", confidence: 1 } : null) } as Parameters<typeof channelAsSaid>[2];
  it.each([
    ["team", "send it to my team", "the team"],
    ["team", "send it to our team on Slack", "the team"],
    ["our team", "send it to our team", "the team"],
    // She named a channel, not her team; or memory has nothing by that name; or it is part of a longer one.
    ["team", "send it to team", "team"],
    ["#team", "send it to my team", "#team"],
    ["social", "send it to the social channel", "social"],
    ["team", "send it to my team-leads", "team"],
  ])("%j in %j is %j", (channel, instruction, name) => {
    expect(channelAsSaid(channel, instruction, memory)).toBe(name);
  });

  it("finds #social for 'social channel on Slack', and asks nobody", async () => {
    const w = world([send("social channel on Slack", "Good night")]);
    const outcome = await w.run("Send a message to the social channel on Slack saying good night.");
    expect(outcome.status).toBe("ok");
    expect(w.sender.calls).toEqual([{ channel: "#social", text: "Good night" }]);
    expect(w.shell.confirmMessages).toEqual(["Send to #social?\n\nGood night"]);
  });

  it("sends to the channel she saved for her team, in a plan too, even when Slack has a #team", async () => {
    const w = world(
      [{ kind: "plan", steps: [
        { tool: "tellTime", arguments: { what: "time" }, describe: "" },
        { tool: "sendMessage", arguments: { channel: "team", notes: "{step1}" }, describe: "" },
      ] }],
      { slack: ["team", "design-team"] },
    );
    await w.run("Check the time and send it to my team.");
    expect(w.sender.calls.map((call) => call.channel)).toEqual(["#design-team"]);
  });

  it("still takes a channel's own name as it is", async () => {
    const w = world([send("team", "Hi")], { slack: ["team", "design-team"] });
    await w.run("Send hi to team");
    expect(w.sender.calls.map((call) => call.channel)).toEqual(["#team"]);
  });
});

describe("asked once more when a send was answered in words", () => {
  const say = "Send a Slack message to the social channel saying good night.";
  const cant = words("I can’t send a message to Slack from here, unfortunately—there’s no Slack connection available in this setup.");

  it("asks again with one fixed sentence, and sends after her yes", async () => {
    const w = world([cant, send("social", "Good night")]);
    const outcome = await w.run(say);
    expect(w.llm.asked).toEqual([say, `${say}\n\n${CALL_SEND}`]);
    expect(outcome).toMatchObject({ status: "ok", askedAgain: "a send, answered in words" });
    expect(w.sender.calls).toEqual([{ channel: "#social", text: "Good night" }]);
    expect(w.shell.confirmMessages).toHaveLength(1);
  });

  it("never asks a third time: words again are shown as the answer", async () => {
    const w = world([cant, cant]);
    const outcome = await w.run(say);
    expect(w.llm.asked).toHaveLength(2);
    expect(outcome.status).toBe("answered");
    expect(w.sender.calls).toEqual([]);
  });

  it("refuses several calls at once on the second ask, and asks no more", async () => {
    const w = world([cant, { kind: "multiple", tools: ["sendMessage", "sendMessage"] }]);
    const outcome = await w.run(say);
    expect(outcome.status).toBe("refused");
    expect(w.llm.asked).toHaveLength(2);
    expect(w.sender.calls).toEqual([]);
  });

  it("does not ask again after an answer that was already asked for twice", async () => {
    const w = world([{ kind: "multiple", tools: ["sendMessage", "sendMessage"] }, cant]);
    expect(await w.run(say)).toMatchObject({ status: "answered" });
    expect(w.llm.asked).toHaveLength(2);
  });

  it("does not ask again when sending is not on the menu", async () => {
    const w = world([cant], { tools: registry.filter((tool) => tool.name !== "sendMessage") });
    await w.run(say);
    expect(w.llm.asked).toEqual([say]);
  });

  const memory = new SqliteMemory(createDatabase(":memory:"));
  memory.write("team", "#design-team");
  it.each([
    "Post this in #general",
    "tell my team the build is fixed",
    "let #bugs know it's fixed",
    "can you post good night in the social channel",
    "Send good night on Slack",
  ])("%j asks for a send", (instruction) => {
    expect(asksForASend(instruction, channelKnowledge(memory))).toBe(true);
  });
  it.each([
    "How do I send a message on Slack?",
    "what is a Slack channel",
    "tell me what's in the bugs channel",
    "send an email to Dana",
    "tell a joke",
    "open Slack",
    "share a fun fact",
  ])("%j does not", (instruction) => {
    expect(asksForASend(instruction, channelKnowledge(memory))).toBe(false);
  });
});

// The second paid run (2026-12-27): `summarize` alone, 2 of 3. The answers here are the model's own.
describe("asked once more when the sending was left out", () => {
  const say = "Summarize what I copied and post it to the social channel.";
  const alone: ToolChoice = { kind: "tool", name: "summarize", input: { style: "one sentence" } };
  const both: ToolChoice = { kind: "plan", steps: [
    { tool: "summarize", arguments: { style: "one sentence" }, describe: "" },
    { tool: "sendMessage", arguments: { channel: "social channel", notes: "{step1}" }, describe: "" },
  ] };

  it("asks again, and then does both, after her yes", async () => {
    const w = world([alone, both]);
    const outcome = await w.run(say);
    expect(w.llm.asked).toEqual([say, `${say}\n\n${ADD_THE_SEND}`]);
    expect(outcome).toMatchObject({ status: "ok", askedAgain: "a send, left out" });
    expect(w.shell.confirmMessages).toHaveLength(1);
    expect(w.sender.calls.map((call) => call.channel)).toEqual(["#social"]);
  });

  it("does what it can when it is left out again, and sends nothing", async () => {
    const w = world([alone, alone]);
    expect(await w.run(say)).toMatchObject({ status: "ok", tool: "summarize" });
    expect(w.llm.asked).toHaveLength(2);
    expect(w.sender.calls).toEqual([]);
  });

  it.each<[string, ToolChoice]>([
    // Nothing to post, or nowhere that is a channel.
    ["Summarize what I copied.", alone],
    ["Summarize what I copied so I can send it to Dana.", alone],
    ["Summarize the Slack message I copied.", alone],
    [say, both],
    // The routine's own words hold the sending.
    [say, { kind: "tool", name: "createRoutine", input: {} }],
  ])("%j is asked once", async (instruction, choice) => {
    const w = world([choice]);
    await w.run(instruction);
    expect(w.llm.asked).toEqual([instruction]);
  });
});

describe("translating what she copied", () => {
  const say = "Translate what I copied into French.";
  it("runs the translation when the model chose a summary, in the language she named", async () => {
    const w = world([{ kind: "tool", name: "summarize", input: {} }]);
    const outcome = await w.run(say);
    expect(outcome).toMatchObject({ status: "ok", tool: "rewrite", translateAsked: true });
    expect(w.llm.systems[0]).toContain("French");
    expect(w.llm.asked).toEqual([say]);
  });

  it.each([["nothing at all", words("")], ["words", words("Sure, what text?")]])("asks once more after %s", async (_label, first) => {
    const w = world([first, { kind: "tool", name: "rewrite", input: { tone: "French" } }]);
    const outcome = await w.run(say);
    expect(w.llm.asked[1]).toBe(`${say}\n\n${CALL_TRANSLATE}`);
    expect(outcome).toMatchObject({ status: "ok", tool: "rewrite", askedAgain: "a translation, answered in words" });
  });

  it("leaves the translation the model chose as it is", async () => {
    const w = world([{ kind: "tool", name: "rewrite", input: { tone: "formal French" } }]);
    const outcome = await w.run(say);
    expect(outcome.translateAsked).toBeUndefined();
    expect(w.llm.systems[0]).toContain("formal French");
  });

  it("leaves a summary a summary, and an answer in words an answer", async () => {
    const summary = world([{ kind: "tool", name: "summarize", input: {} }]);
    expect(await summary.run("Summarize what I copied.")).toMatchObject({ tool: "summarize" });
    const said = world([words("Bonjour.")]);
    expect(await said.run("Translate 'good morning' into French.")).toMatchObject({ status: "answered", result: "Bonjour." });
    expect(said.llm.asked).toHaveLength(1);
  });

  it.each([
    ["translate this to hindi", "Hindi"],
    ["Please translate it into Spanish.", "Spanish"],
    ["translate the French text into English", "English"],
    ["translate this", null],
    ["summarize this in French", null],
    ["how do I translate this into French", null],
  ])("%j → %j", (instruction, language) => {
    expect(translatesInto(instruction)).toBe(language);
  });
});

it("says Slack and translating where the model reads what its tools do", () => {
  expect(sendMessageTool.description).toContain("Slack channel");
  expect(rewriteTool.description).toContain("translate");
});
