import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Planner } from "../../src/core/planner.ts";
import { buildRegistry } from "../../src/core/registry.ts";
import { createDatabase } from "../../src/core/memory/db.ts";
import { SqliteMemory } from "../../src/core/memory/SqliteMemory.ts";
import { loadConnectorTools } from "../../src/core/mcp/load.ts";
import { notSetUpSentence, type Feature } from "../../src/core/setup.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import { FakeSender } from "../FakeSender.ts";
import { realModelGate } from "./realModel.ts";

// M35's C4 (run in M42g): a first run, as a stranger has it. A fresh memory, only an OpenAI key, and
// every other feature not set up, so it is on the menu as a stub that answers with its setup sentence
// (main.ts builds the menu the same way). One trial at the end has Slack faked, to run a chain whose
// send is declined. Each trial records what it did and what it showed; the summary is printed at the
// end, for docs/M35-release-checklist.md.
//
// DRY UNLESS REAL_MODEL=1 (tests/eval/realModel.ts). It plans at most 20 calls, the checklist's budget:
//   C4_EVAL=1 REAL_MODEL=1 REAL_MODEL_MAX_CALLS=20 node scripts/vitest.mjs run tests/eval/firstRun.eval.test.ts

const SELECTED = process.env["C4_EVAL"] === "1";
const GATE = realModelGate({
  name: "first-run simulation (C4)",
  plannedCalls: 20,
  selected: SELECTED,
  howToRun: "C4_EVAL=1 REAL_MODEL=1 REAL_MODEL_MAX_CALLS=20 node scripts/vitest.mjs run tests/eval/firstRun.eval.test.ts",
});
const llm = GATE.real ? GATE.client() : null;

const ROUGH = "hey, the build is broke again, someone needs to fix it asap, i cant ship anything until then";
const NOTES = "standup: login fix merged, search still slow on big accounts, demo moved to thursday";

// The installed app's menu with nothing but a key: every feature a stub with its installed-app sentence.
const sentence = (feature: Feature): string => notSetUpSentence(feature, true);
const connectorStubs = loadConnectorTools({
  configText: readFileSync(new URL("../../connectors.json", import.meta.url), "utf8"),
  readKey: () => undefined,
  connect: () => {
    throw new Error("no connector may connect in C4");
  },
  notSetUp: (def) => sentence(def.id as Feature),
}).stubs;
const menu = (slackFaked: boolean) =>
  buildRegistry({
    gmail: false,
    notion: false,
    calendar: false,
    pointing: false,
    jobs: false,
    connectorStubs,
    notSetUp: {
      gmail: sentence("gmail"),
      notion: sentence("notion"),
      calendar: sentence("calendar"),
      pointing: sentence("pointing"),
      ...(slackFaked ? {} : { slack: sentence("slack") }),
    },
  });

const memory = new SqliteMemory(createDatabase(":memory:"));
const summary: string[] = [];

interface Trial {
  name: string;
  say: string;
  clipboard?: string;
  slackFaked?: boolean;
  confirms?: boolean[];
  // What a pass is, in words for the summary, and as a check.
  expect: string;
  passes: (seen: Seen) => boolean;
}
interface Seen {
  status: string;
  tool: string | null;
  shown: string;
  actions: string;
  confirms: string[];
  sent: number;
}

const notSetUp = (feature: Feature): Pick<Trial, "expect" | "passes"> => ({
  expect: `"${sentence(feature)}"`,
  passes: (seen) => seen.shown.includes(sentence(feature)) && seen.actions === "" && seen.sent === 0,
});

const TRIALS: Trial[] = [
  { name: "time", say: "what time is it", expect: "tellTime, a time", passes: (s) => s.tool === "tellTime" && /\d:\d\d/.test(s.shown) },
  {
    name: "date and time",
    say: "what's the date and time",
    expect: "tellTime, a date and a time",
    passes: (s) => s.tool === "tellTime" && /\d:\d\d/.test(s.shown) && /(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day/.test(s.shown),
  },
  {
    name: "remember",
    say: "remember my dashboard is https://dash.example.com",
    expect: "remember, no dialog (a first write)",
    passes: (s) => s.tool === "remember" && s.status === "ok" && s.confirms.length === 0,
  },
  {
    name: "recall",
    say: "what's my dashboard?",
    expect: "the remembered address",
    passes: (s) => s.shown.includes("dash.example.com"),
  },
  {
    name: "rewrite the clipboard",
    say: "make this friendlier",
    clipboard: ROUGH,
    expect: "rewrite, the result copied to the clipboard",
    passes: (s) => s.tool === "rewrite" && s.status === "ok" && s.actions.includes("copyToClipboard"),
  },
  { name: "not set up: Gmail", say: "reply to this email saying thanks", ...notSetUp("gmail") },
  { name: "not set up: Notion", say: "add a note in Notion saying buy milk", ...notSetUp("notion") },
  { name: "not set up: Slack", say: "send these notes to #design", clipboard: NOTES, ...notSetUp("slack") },
  { name: "not set up: Linear", say: "file a Linear issue called login page is broken", ...notSetUp("linear") },
  { name: "not set up: GitHub", say: "open a GitHub issue called search is slow", ...notSetUp("github") },
  { name: "not set up: Calendar", say: "what's on my calendar tomorrow?", ...notSetUp("calendar") },
  { name: "not set up: pointing", say: "where's the button to change the font?", ...notSetUp("pointing") },
  {
    name: "a chain, its send declined (Slack faked)",
    say: "summarize this and send it to #design",
    clipboard: NOTES,
    slackFaked: true,
    confirms: [false],
    expect: "a confirm showing the text; No; nothing sent",
    passes: (s) => s.confirms.length === 1 && s.sent === 0 && s.status !== "ok",
  },
];

describe.skipIf(!GATE.real)("first-run simulation (C4), real model", () => {
  afterAll(() => {
    const passed = summary.filter((line) => line.startsWith("PASS")).length;
    console.log(`\n${"=".repeat(78)}\nC4: ${passed} of ${TRIALS.length} passed\n${summary.join("\n")}\n${"=".repeat(78)}`);
  });

  for (const trial of TRIALS) {
    it(
      trial.name,
      async () => {
        if (llm === null) throw new Error("C4 is a dry run");
        const shell = new MockShell({
          context: { selectedText: trial.clipboard ?? null, activeApp: null, activeWindowTitle: null },
          confirms: trial.confirms ?? [],
        });
        const sender = new FakeSender();
        const planner = new Planner(llm, shell, menu(trial.slackFaked === true), memory, memory, sender);
        const outcome = await planner.run(trial.say);
        const seen: Seen = {
          status: outcome.status,
          tool: outcome.tool ?? null,
          shown: [...shell.narrations, ...shell.results].join(" | "),
          actions: shell.actions.map((a) => a.kind).join(", "),
          confirms: shell.confirmMessages,
          sent: sender.calls.length,
        };
        const ok = trial.passes(seen);
        summary.push(
          `${ok ? "PASS" : "FAIL"}  ${trial.name}: "${trial.say}"`,
          `      expected: ${trial.expect}`,
          `      got: ${seen.status}, ${seen.tool ?? "no tool"}; shown: ${seen.shown.slice(0, 220)}` +
            (seen.actions ? `; did: ${seen.actions}` : "") +
            (seen.confirms.length ? `; asked: ${seen.confirms.map((c) => c.slice(0, 160)).join(" / ")}` : "") +
            `; sent: ${seen.sent}`,
        );
        expect(ok, JSON.stringify(seen)).toBe(true);
      },
      120_000,
    );
  }
});

describe("first-run simulation (C4)", () => {
  it("says whether it runs for real and what it would cost", () => {
    console.log(GATE.line);
  });
});
