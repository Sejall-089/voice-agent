import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { factToChange } from "../src/core/factRequest.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { Planner } from "../src/core/planner.ts";
import { registry } from "../src/core/registry.ts";
import type { CapturedContext, LLMClient, Tool, ToolChoice } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeBotSender } from "./botChainHarness.ts";
import { FakeChannelDirectory } from "./FakeChannelDirectory.ts";

// Part C (docs/speed-and-accuracy-plan.md): "Change my team channel to general", wrong 3 times in 3 in the 50-task test.
function saved(facts: Record<string, string>): SqliteMemory {
  const memory = new SqliteMemory(createDatabase(":memory:"));
  for (const [subject, value] of Object.entries(facts)) memory.write(subject, value);
  return memory;
}
const FACTS = { team: "#design-team", "bugs channel": "#bugs", tone: "warm", name: "Sejal" };

describe("a saved fact she asks to change", () => {
  const memory = saved(FACTS);
  it.each([
    ["Change my team channel to general.", "team", "#general"],
    ["change my team channel to the general channel on Slack please", "team", "#general"],
    ["Can you set my team to #general", "team", "#general"],
    ["switch our team channel to bug reports", "team", "#bug-reports"],
    ["update the bugs channel to bug-reports", "bugs channel", "#bug-reports"],
    ["change my bugs to social", "bugs channel", "#social"],
    ["change my tone to concise and warm", null, null],
    ["Change my tone to more formal.", "tone", "more formal"],
    ["change my name to Sam", "name", "Sam"],
  ])("%j", (instruction, subject, value) => {
    expect(factToChange(instruction, memory)).toEqual(subject === null ? null : { subject, value });
  });

  it.each([
    // About the text she copied, or about nothing that is saved.
    "change the tone to formal",
    "change the team to general",
    "change my wallpaper to blue",
    "set the volume to 30",
    // More than one request, or for later, or not finished.
    "change my team channel to general and tell them",
    "change my team channel to general then say hi",
    "change my team channel to general tomorrow",
    "tomorrow at 9 change my team channel to general",
    "set my team channel to general at 5",
    "change my team channel",
    "change my team channel to",
    "how do I change my team channel to general",
    "remember my team channel is general",
    "change my team channel to the one with all the designers in it",
  ])("%j is left to the model", (instruction) => {
    expect(factToChange(instruction, memory)).toBeNull();
  });

  it("changes the name she said when both are saved", () => {
    expect(factToChange("change my team channel to general", saved({ team: "#a", "team channel": "#b" }))).toEqual({ subject: "team channel", value: "#general" });
  });
});

class Asked implements LLMClient {
  asks = 0;
  chooseTool(): Promise<ToolChoice> {
    this.asks += 1;
    return Promise.resolve({ kind: "none", text: "You can change it in Settings." });
  }
  complete = (): Promise<string> => Promise.reject(new Error("no text was asked for"));
}

function world(options: { confirms?: boolean[]; facts?: Record<string, string>; tools?: readonly Tool[] } = {}) {
  const memory = saved(options.facts ?? FACTS);
  const context: CapturedContext = { selectedText: "Something copied.", activeApp: null, activeWindowTitle: null };
  const shell = new MockShell({ context, confirms: options.confirms ?? [true] });
  const llm = new Asked();
  const sender = new FakeBotSender();
  const directory = new FakeChannelDirectory({ channels: ["general", "design-team"].map((name, i) => ({ id: `C000000000${i}`, name })), delayMs: 2 });
  const log = new InMemoryActionLog();
  const none = undefined;
  const planner = new Planner(
    llm, shell, [...(options.tools ?? registry)], memory, log, sender, none, none, none, none, none, none, none, none, () => Promise.resolve(), none, directory,
  );
  return { planner, shell, llm, sender, team: () => memory.query("team").find((fact) => fact.subject === "team")?.value };
}

describe("changing it", () => {
  it("asks her, changes it, and asks no model", async () => {
    const w = world();
    const outcome = await w.planner.run("Change my team channel to general.");
    expect(w.shell.confirmMessages).toEqual(['Change what I remember for "team" from #design-team to #general?']);
    expect(outcome).toMatchObject({ status: "ok", tool: "remember", picked: "a fact to change" });
    expect(w.team()).toBe("#general");
    expect(w.llm.asks).toBe(0);
    expect(w.sender.calls).toEqual([]);
  });

  it("changes nothing when she says no", async () => {
    const w = world({ confirms: [false] });
    expect(await w.planner.run("Change my team channel to general.")).toMatchObject({ status: "cancelled" });
    expect(w.team()).toBe("#design-team");
  });

  it("changes nothing for a channel Slack does not have, and asks her nothing", async () => {
    const w = world();
    const outcome = await w.planner.run("Change my team channel to generals.");
    expect(outcome.status).not.toBe("ok");
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.team()).toBe("#design-team");
  });

  it("is the model's when nothing is saved by that name, and when the tool is not on the menu", async () => {
    const nothing = world({ facts: {} });
    await nothing.planner.run("Change my team channel to general.");
    expect(nothing.llm.asks).toBe(1);
    const off = world({ tools: registry.filter((tool) => tool.name !== "remember") });
    await off.planner.run("Change my team channel to general.");
    expect(off.llm.asks).toBe(1);
  });
});
