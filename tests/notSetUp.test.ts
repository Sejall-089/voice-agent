import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { checkNotSetUp } from "../src/core/chain.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { CONNECTORS, loadConnectorTools } from "../src/core/mcp/load.ts";
import { UnavailableConnection } from "../src/core/mcp/SdkConnection.ts";
import { Planner } from "../src/core/planner.ts";
import {
  buildRegistry,
  calendarTools,
  gmailTools,
  notionTools,
  pointingTools,
  registry,
  toToolSchemas,
} from "../src/core/registry.ts";
import { notSetUpSentence, notSetUpTool, slackConfigured } from "../src/core/setup.ts";
import { sendMessageTool } from "../src/core/tools/sendMessage.ts";
import type { CapturedContext, Tool, ToolChoice } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeLLM } from "./FakeLLM.ts";

// M35. A feature that is not set up stays on the menu as itself and is refused, with one fixed
// sentence, before anything else happens (core/setup.ts, core/chain.ts `checkNotSetUp`, and the
// two call sites in core/planner.ts).

// Written out here, not read from the code under test.
const GMAIL = "Gmail isn't set up yet. Launch Chrome for the agent and sign in to Gmail in that window.";
const SLACK = "Slack isn't set up yet. Add a Slack bot token or a webhook.";

const CLIPBOARD: CapturedContext = { selectedText: "rough notes to post", activeApp: null, activeWindowTitle: null };

const schemas = (tools: readonly Tool[]) => toToolSchemas([...tools]);

describe("the sentences", () => {
  it("are the fixed text above", () => {
    expect(notSetUpSentence("gmail", true)).toBe(GMAIL);
    expect(notSetUpSentence("slack", true)).toBe(SLACK);
  });

  it("say Calendar isn't available in the installed app (no npm, no .env), and how to connect it from source", () => {
    // H-B2b-1: a stranger with the installed app can neither run npm nor edit .env.
    expect(notSetUpSentence("calendar", true)).toBe("Google Calendar isn't available in this version of the app.");
    expect(notSetUpSentence("calendar", false)).toMatch(/npm run calendar:connect/);
  });

  it("in the installed app, no sentence tells the user to run npm, edit .env or build from source", () => {
    for (const feature of ["gmail", "notion", "slack", "linear", "github", "calendar", "pointing"] as const) {
      expect(notSetUpSentence(feature, true), feature).not.toMatch(/npm|\.env|from source|README/i);
    }
  });

  it("never quote anything a model, server or user wrote — no argument reaches them", () => {
    // The function takes a feature name and a flag; nothing else could flow into the sentence.
    expect(notSetUpSentence.length).toBe(2);
  });
});

describe("slackConfigured", () => {
  it("is a bot token or a webhook, either one", () => {
    expect(slackConfigured({})).toBe(false);
    expect(slackConfigured({ SLACK_BOT_TOKEN: "  ", SLACK_WEBHOOK_URL: "" })).toBe(false);
    expect(slackConfigured({ SLACK_BOT_TOKEN: "xoxb-1" })).toBe(true);
    expect(slackConfigured({ SLACK_WEBHOOK_URL: "https://hooks.slack.com/x" })).toBe(true);
  });
});

describe("the menu", () => {
  const stubbed = buildRegistry({
    gmail: false,
    notion: false,
    calendar: false,
    pointing: false,
    notSetUp: { gmail: GMAIL, notion: "n", calendar: "c", pointing: "p", slack: SLACK },
  });

  it("shows the model EXACTLY the real tools — name, description, schema — when they are stubs", () => {
    const real = buildRegistry({ gmail: true, notion: true, calendar: true, pointing: true });
    expect(schemas(stubbed)).toEqual(schemas(real));
  });

  it("marks every stub, and only those", () => {
    const marked = stubbed.filter((tool) => tool.notSetUp !== undefined).map((tool) => tool.name);
    expect(marked.sort()).toEqual(
      [...gmailTools, ...notionTools, ...calendarTools, ...pointingTools, sendMessageTool].map((t) => t.name).sort(),
    );
    expect(stubbed.find((tool) => tool.name === "sendMessage")?.notSetUp).toBe(SLACK);
  });

  it("is exactly what it was when everything is set up (the option changes nothing then)", () => {
    const before = buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true, jobs: true });
    const after = buildRegistry({
      gmail: true, notion: true, calendar: true, speech: true, pointing: true, jobs: true, notSetUp: {},
    });
    expect(after).toHaveLength(before.length);
    after.forEach((tool, i) => expect(tool).toBe(before[i])); // the same objects, not copies
    expect(after.some((tool) => tool.notSetUp !== undefined)).toBe(false);
  });

  it("drops a stub's prepare, so nothing can run for it even if a gate were missed", () => {
    const stub = notSetUpTool(sendMessageTool, SLACK);
    expect(sendMessageTool.prepare).toBeDefined(); // the precondition
    expect(stub.prepare).toBeUndefined();
    expect(() => stub.handler({}, {} as never)).toThrow(SLACK);
  });

  it("keeps speech unoffered when it is not configured — not speaking is not a missing setup", () => {
    expect(stubbed.some((tool) => tool.name === "elaborate")).toBe(false);
  });
});

describe("connector stubs (core/mcp/load.ts)", () => {
  const file = JSON.stringify({
    connectors: {
      linear: { enabled: true, tools: ["create_issue", "search_issues", "get_issue"], settings: { defaultTeam: "" } },
      github: { enabled: true, tools: ["create_issue", "list_issues", "get_issue"], settings: { owner: "", repo: "" } },
    },
  });
  const connect = (def: { label: string }) => new UnavailableConnection(def.label);
  const sentence = (def: { id: string }) => `${def.id} not set up`;

  it("with no keys: every listed tool is a stub, identical to the model to the real one", () => {
    const none = loadConnectorTools({ configText: file, readKey: () => undefined, connect, notSetUp: sentence });
    expect(none.tools).toEqual([]);
    const all = loadConnectorTools({
      configText: file,
      readKey: () => "k",
      connect,
      config: { LINEAR_TEAM: "Eng", GITHUB_OWNER: "o", GITHUB_REPO: "r" },
    });
    expect(all.tools.map((t) => t.name)).toHaveLength(6); // the precondition: all six are real here
    expect(schemas(none.stubs)).toEqual(schemas(all.tools));
    expect(none.stubs.every((tool) => tool.notSetUp === `${tool.name.split("__")[0]} not set up`)).toBe(true);
  });

  it("with keys but blank settings: only the tools that need the setting are stubs", () => {
    const keys = loadConnectorTools({ configText: file, readKey: () => "k", connect, notSetUp: sentence });
    expect(keys.tools.map((t) => t.name).sort()).toEqual(["linear__get_issue", "linear__search_issues"]);
    expect(keys.stubs.map((t) => t.name).sort()).toEqual([
      "github__create_issue",
      "github__get_issue",
      "github__list_issues",
      "linear__create_issue",
    ]);
  });

  it("the config's team, owner and repo fill the blanks, so nothing is stubbed", () => {
    const set = loadConnectorTools({
      configText: file,
      readKey: () => "k",
      connect,
      notSetUp: sentence,
      config: { LINEAR_TEAM: "Eng", GITHUB_OWNER: "o", GITHUB_REPO: "r" },
    });
    expect(set.stubs).toEqual([]);
    expect(set.tools).toHaveLength(6);
  });

  it("a connector switched OFF in connectors.json is not a missing setup — no stubs", () => {
    const off = JSON.stringify({ connectors: { linear: { enabled: false, tools: ["get_issue"], settings: {} } } });
    expect(loadConnectorTools({ configText: off, readKey: () => undefined, connect, notSetUp: sentence }).stubs).toEqual([]);
  });

  it("without notSetUp, nothing changes from before M35", () => {
    expect(loadConnectorTools({ configText: file, readKey: () => undefined, connect }).stubs).toEqual([]);
    expect(CONNECTORS.map((def) => def.id)).toEqual(["linear", "github"]);
  });
});

describe("checkNotSetUp", () => {
  const tools = [
    { name: "a" },
    { name: "b", notSetUp: "B is not set up." },
    { name: "c", notSetUp: "C is not set up." },
  ];
  const step = (tool: string) => ({ tool, arguments: {}, describe: "" });

  it("passes a plan with no stub", () => {
    expect(checkNotSetUp([step("a")], tools)).toEqual({ ok: true });
  });

  it("names each distinct missing feature once, in plan order", () => {
    expect(checkNotSetUp([step("c"), step("a"), step("b"), step("c")], tools)).toEqual({
      ok: false,
      reason: "C is not set up. B is not set up.",
      // These stubs name no feature: the notch draws the plain grey refusal (core/notch/look.ts).
      features: [],
    });
  });

  // M39b: the features go with the reason, so the notch can draw each one's button.
  it("returns the features of the stubs it names, once each, in plan order", () => {
    const named = [
      { name: "send", notSetUp: "Slack isn't set up yet.", notSetUpFeature: "slack" as const },
      { name: "read", notSetUp: "Gmail isn't set up yet.", notSetUpFeature: "gmail" as const },
      { name: "reply", notSetUp: "Gmail isn't set up yet.", notSetUpFeature: "gmail" as const },
    ];
    expect(checkNotSetUp([step("read"), step("send"), step("reply")], named)).toEqual({
      ok: false,
      reason: "Gmail isn't set up yet. Slack isn't set up yet.",
      features: ["gmail", "slack"],
    });
  });
});

// A step whose handler counts its runs: the proof that a refused chain ran nothing.
function probe(): Tool & { runs: number } {
  const tool: Tool & { runs: number } = {
    runs: 0,
    name: "probeRead",
    description: "Read something.",
    inputSchema: { type: "object", properties: {}, required: [] },
    background: "ok",
    planPhrase: "read a test thing",
    risk: "safe",
    handler: () => {
      tool.runs += 1;
      return Promise.resolve("read");
    },
  };
  return tool;
}

function world(choice: ToolChoice, menu: Tool[]) {
  const shell = new MockShell({ context: CLIPBOARD, confirms: [true, true, true] });
  const llm = new FakeLLM(choice, "a formatted message");
  const log = new InMemoryActionLog();
  const planner = new Planner(llm, shell, menu, new NoopMemoryResolver(), log);
  return { shell, llm, log, planner };
}

describe("the planner refuses a not-set-up feature before anything happens", () => {
  it("a lone call: the exact sentence, one model call, no dialog, no prepare, not a miss", async () => {
    const menu = buildRegistry({ gmail: false, notSetUp: { slack: SLACK } });
    const w = world({ kind: "tool", name: "sendMessage", input: { channel: "fun" } }, menu);
    const outcome = await w.planner.run("send this to fun");
    expect(outcome).toMatchObject({ status: "refused", tool: null, result: SLACK });
    expect(w.shell.results).toEqual([SLACK]);
    expect(w.llm.chooseCalls).toBe(1);
    expect(w.llm.completeCalls).toBe(0); // sendMessage's formatter (its `prepare`) never ran
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.log.misses).toEqual([]);
    expect(w.log.entries.at(-1)).toMatchObject({ status: "refused", tool: null, result: SLACK });
  });

  it("the same call with Slack configured is NOT refused by this gate (the control)", async () => {
    const menu = buildRegistry({ gmail: false });
    const w = world({ kind: "tool", name: "sendMessage", input: { channel: "fun" } }, menu);
    const outcome = await w.planner.run("send this to fun");
    expect(outcome.result).not.toBe(SLACK);
  });

  it("a chain with Slack missing at step 3 is refused before step 1 runs", async () => {
    const read = probe();
    const menu = [...buildRegistry({ gmail: false, notSetUp: { slack: SLACK } }), read];
    const w = world(
      {
        kind: "plan",
        steps: [
          { tool: "probeRead", arguments: {}, describe: "" },
          { tool: "summarize", arguments: { text: "{step1}" }, describe: "" },
          { tool: "sendMessage", arguments: { channel: "fun", notes: "{step2}" }, describe: "" },
        ],
      },
      menu,
    );
    const outcome = await w.planner.run("read it, summarize it, post it to fun");
    expect(outcome).toMatchObject({ status: "refused", result: SLACK });
    expect(read.runs).toBe(0);
    expect(w.llm.completeCalls).toBe(0); // summarize never ran either
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.log.misses).toEqual([]);
  });

  it("two missing features in one plan name both", async () => {
    const menu = buildRegistry({ gmail: false, notSetUp: { gmail: GMAIL, slack: SLACK } });
    const w = world(
      {
        kind: "plan",
        steps: [
          { tool: "draftReply", arguments: { instruction: "say yes" }, describe: "" },
          { tool: "sendMessage", arguments: { channel: "fun", notes: "replied" }, describe: "" },
        ],
      },
      menu,
    );
    expect((await w.planner.run("reply yes and tell fun")).result).toBe(`${GMAIL} ${SLACK}`);
  });

  it("names a not-set-up feature even when another check would also refuse the plan (it is judged first)", async () => {
    // A create with no send step, when the instruction asked for a send, is M31's dropped-send
    // refusal. With Linear not set up, the useful answer is the setup sentence, not that one.
    const linear = loadConnectorTools({
      configText: JSON.stringify({ connectors: { linear: { enabled: true, tools: ["create_issue"], settings: {} } } }),
      readKey: () => undefined,
      connect: (def) => new UnavailableConnection(def.label),
      notSetUp: () => "Linear is not set up.",
    }).stubs;
    const menu = buildRegistry({ gmail: false, connectorStubs: linear });
    const w = world({ kind: "tool", name: "linear__create_issue", input: { title: "Bug" } }, menu);
    expect((await w.planner.run("file this in linear and tell the team on slack")).result).toBe("Linear is not set up.");
  });

  it("does not touch a plan of configured tools — it runs", async () => {
    expect(registry.some((tool) => tool.notSetUp !== undefined)).toBe(false);
    const read = probe();
    const w = world({ kind: "tool", name: "probeRead", input: {} }, [...buildRegistry({ gmail: false }), read]);
    expect((await w.planner.run("read it")).status).toBe("ok");
    expect(read.runs).toBe(1);
  });
});
