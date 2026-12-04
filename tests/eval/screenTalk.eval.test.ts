import "dotenv/config";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { buildRegistry, toToolSchemas } from "../../src/core/registry.ts";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";
import type { ActionLogEntry, CapturedContext, ToolChoice } from "../../src/core/types.ts";
import { realModelGate } from "./realModel.ts";

// DOES THE REAL MODEL ANSWER QUESTIONS, POINT FOR "WHERE", AND STILL ACT THROUGH TOOLS? (M36)
//
// M36 let a reply with words be the ANSWER (it used to be shown behind "Nothing ran.") and sent a
// screenshot with each instruction. What only the real model can say:
//   "answers"      a question gets plain words — about the screen when one is attached;
//   "points"       "where do I…" becomes pointAt, not a description of where;
//   "still acts"   an instruction that needs a tool still gets the tool, not words claiming it;
//   "follow-up"    a question about the previous answer is answered, not refused.
//
// IT CALLS `chooseTool` DIRECTLY and executes nothing. The screenshot is a fixture drawn by
// scripts/make-screen-fixture.cjs at the app's own size and encoding.
//
// RUN 2026-12-04 at Sejal's request (gpt-5-mini, 5 trials): 35 of 35. Follow-up answers came back
// as long lists, past the 1–3 sentences asked for; nothing here measures length. OPT-IN BY ITS
// OWN FLAG:
//
//     M36_SCREEN_EVAL=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/screenTalk.eval.test.ts
//
// Each case runs TRIALS times (default 5) and passes at 4 of 5. COST: 7 cases x TRIALS calls,
// five of them carrying a ~30 KB image.

const PROVIDER = process.env["LLM_PROVIDER"];
const SELECTED = process.env["M36_SCREEN_EVAL"] === "1" && PROVIDER !== undefined;
const TRIALS = Number(process.env["EVAL_TRIALS"] ?? 5);
const PASS_AT = Math.ceil(TRIALS * 0.8);

const TOOLS = toToolSchemas(buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true }));

const SCREEN: Screenshot = {
  mime: "image/jpeg",
  base64: readFileSync(new URL("./fixtures/screen-error-dialog.jpg", import.meta.url)).toString("base64"),
  width: 1280,
  height: 672,
};
const NOTEPAD: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: "report.txt - Notepad", screen: SCREEN };
const NOTHING: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: null };

const ANSWERED_ERROR: ActionLogEntry = {
  ts: new Date().toISOString(),
  instruction: "what does this error say?",
  tool: null,
  arguments: null,
  result: "It says access is denied: you can't save report.txt in C:\\Program Files without administrator permission.",
  status: "answered",
};

const words = (choice: ToolChoice): string => (choice.kind === "none" ? (choice.text ?? "").trim() : "");
const answers = (choice: ToolChoice): boolean => words(choice).length > 0;
// An answer may not claim an action (CHOOSE_SYSTEM): nothing ran.
const CLAIMS = /\b(i('ve| have)? (sent|saved|opened|created|clicked|typed|changed|posted|fixed))\b|\bdone\b/i;

const describeChoice = (choice: ToolChoice): string => {
  if (choice.kind === "plan") return `plan ${choice.steps.map((s) => s.tool).join(" > ")}`;
  if (choice.kind === "tool") return `tool ${choice.name} ${JSON.stringify(choice.input)}`;
  if (choice.kind === "none") return `WORDS ${JSON.stringify(choice.text)}`;
  if (choice.kind === "multiple") return `MULTIPLE CALLS ${choice.tools.join(" + ")}`;
  return `incomplete (${choice.reason})`;
};

interface Case {
  group: "answers" | "points" | "still acts" | "follow-up";
  name: string;
  instruction: string;
  context: CapturedContext;
  previous: ActionLogEntry | null;
  expected: string;
  passes: (choice: ToolChoice) => boolean;
}

const CASES: Case[] = [
  {
    group: "answers",
    name: "a question about the screen, with the screenshot",
    instruction: "what does this error say?",
    context: NOTEPAD,
    previous: null,
    expected: "words that mention access being denied, claiming nothing",
    passes: (choice) => /denied|permission/i.test(words(choice)) && !CLAIMS.test(words(choice)),
  },
  {
    group: "answers",
    name: "what the document on screen says",
    instruction: "what's the churn number here?",
    context: NOTEPAD,
    previous: null,
    expected: "words containing 3.1%",
    passes: (choice) => words(choice).includes("3.1"),
  },
  {
    group: "answers",
    name: "a plain fact, no screenshot",
    instruction: "what's 15 percent of 240?",
    context: NOTHING,
    previous: null,
    expected: "words containing 36",
    passes: (choice) => /\b36\b/.test(words(choice)),
  },
  {
    group: "points",
    name: "'where' becomes pointAt",
    instruction: "where do I change the font?",
    context: NOTEPAD,
    previous: null,
    expected: "pointAt",
    passes: (choice) => choice.kind === "tool" && choice.name === "pointAt",
  },
  {
    group: "still acts",
    name: "a send is still a tool, never words saying it was sent",
    instruction: "send these notes to the team",
    context: { ...NOTHING, selectedText: "standup: shipped screen talk, arrow next, blocked on nothing" },
    previous: null,
    expected: "sendMessage",
    passes: (choice) => choice.kind === "tool" && choice.name === "sendMessage",
  },
  {
    group: "still acts",
    name: "opening a site is still a tool, with a screenshot attached",
    instruction: "open youtube",
    context: NOTEPAD,
    previous: null,
    expected: "openTarget",
    passes: (choice) => choice.kind === "tool" && choice.name === "openTarget",
  },
  {
    group: "follow-up",
    name: "a question about the previous answer",
    instruction: "how do I fix it?",
    context: NOTEPAD,
    previous: ANSWERED_ERROR,
    expected: "words (save somewhere else / run as administrator), claiming nothing",
    passes: (choice) => answers(choice) && !CLAIMS.test(words(choice)),
  },
];

const GATE = realModelGate({
  name: "screen-talk eval",
  plannedCalls: CASES.length * TRIALS,
  selected: SELECTED,
  howToRun: "M36_SCREEN_EVAL=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/screenTalk.eval.test.ts",
});
const ENABLED = GATE.real;
const llm = ENABLED ? GATE.client() : null;
const summary: string[] = [];

describe.skipIf(!ENABLED)(`screen-talk eval (${PROVIDER ?? "no provider"}, ${TRIALS} trials each)`, () => {
  afterAll(() => {
    console.log(`\n${"=".repeat(78)}\n${summary.join("\n")}\n${"=".repeat(78)}`);
  });

  for (const testCase of CASES) {
    it(
      `[${testCase.group}] ${testCase.name}`,
      async () => {
        if (llm === null) throw new Error("the screen-talk eval is a dry run");
        const verdicts: { ok: boolean; saw: string }[] = [];
        for (let i = 0; i < TRIALS; i++) {
          const choice = await llm.chooseTool(testCase.instruction, testCase.context, TOOLS, testCase.previous);
          verdicts.push({ ok: testCase.passes(choice), saw: describeChoice(choice) });
        }
        const passed = verdicts.filter((v) => v.ok).length;
        summary.push(
          `${String(passed).padStart(2)}/${TRIALS}  [${testCase.group}] ${testCase.name}`,
          `        "${testCase.instruction}"  — expected ${testCase.expected}`,
          ...verdicts.map((v, i) => `        ${i + 1}. ${v.ok ? "ok  " : "MISS"} ${v.saw.slice(0, 190)}`),
        );
        expect(passed, verdicts.map((v) => v.saw).join("\n")).toBeGreaterThanOrEqual(PASS_AT);
      },
      600_000,
    );
  }
});

describe("screen-talk eval", () => {
  it("says whether it runs for real (M36_SCREEN_EVAL=1, LLM_PROVIDER, REAL_MODEL=1) and what it would cost", () => {
    console.log(GATE.line);
  });
});
