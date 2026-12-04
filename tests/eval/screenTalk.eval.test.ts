import "dotenv/config";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { buildRegistry, toToolSchemas } from "../../src/core/registry.ts";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";
import { withoutClipboardForScreenOff } from "../../src/core/screenQuestion.ts";
import type { ActionLogEntry, Candidate, CapturedContext, ChoiceResult, ToolChoice } from "../../src/core/types.ts";
import { ModelElementChooser } from "../../src/core/screen/ModelElementChooser.ts";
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

// M36 fix. What the live run (2026-12-04) had and the first eval did not: WINDOWS 11 Notepad (no
// Format menu), a chart page, and something on the clipboard. The clipboard is the live one, 106
// characters: CLAUDE.md M28 — record the fixture dimension that decides whether a failure
// reproduces. Here it decided it: empty, the chart question was answered; with this, it was
// `rewrite`.
const fixture = (name: string): Screenshot => ({
  mime: "image/jpeg",
  base64: readFileSync(new URL(`./fixtures/${name}`, import.meta.url)).toString("base64"),
  width: 1280,
  height: 672,
});
const COPIED = "i want to build an app like google map that have top view like drone view of the city with real structure.";
const NOTEPAD11: CapturedContext = {
  selectedText: null,
  activeApp: null,
  activeWindowTitle: "Quarterly report draft - Notepad",
  screen: fixture("screen-notepad11.jpg"),
};
const CHART_COPIED: CapturedContext = {
  selectedText: COPIED,
  activeApp: null,
  activeWindowTitle: "Signups dashboard - Microsoft Edge",
  screen: fixture("screen-chart.jpg"),
};
const NOTEPAD_COPIED: CapturedContext = { ...NOTEPAD, selectedText: COPIED };

const ANSWERED_ERROR: ActionLogEntry = {
  ts: new Date().toISOString(),
  instruction: "what does this error say?",
  tool: null,
  arguments: null,
  result: "It says access is denied: you can't save report.txt in C:\\Program Files without administrator permission.",
  status: "answered",
};

// M36 follow-up finding (Sejal's live H4, 2026-12-04). Her real row, transcribed: the font
// question, answered by pointing at Notepad's Settings button. 36 s later, "what are the other
// options" — no pronoun — was answered about the CLIPBOARD, which held a setting-like line.
// The clipboard is hers, 23 characters; it is what decided the failure (CLAUDE.md, M28).
const SETTING_COPIED = '"idleCompaction": false';
const POINTED_FONT: ActionLogEntry = {
  ts: new Date().toISOString(),
  instruction: "where can i change the font?",
  tool: "pointAt",
  arguments: {
    target: "font settings / change font",
    say: "Open the app’s Format menu and choose “Font…” (or open the Settings/gear icon in the top‑right and look for Appearance → Font) to change the font.",
  },
  result:
    'That is the Settings button — open it to find appearance/font options and change the font. Pointing at "Settings" — top right of *Quarterly report draft. Churn down - Notepad.',
  status: "ok",
};
// The two turns the app sent as `earlierTurns` with that live miss (selectEarlierTurns keeps the
// last two before the previous turn): rows 705 and 706 of her action log, transcribed.
const POINTED_FONT_EARLIER: readonly ActionLogEntry[] = [
  {
    ts: new Date().toISOString(),
    instruction: "where do i change the font",
    tool: "pointAt",
    arguments: {
      target: "font settings / change font",
      say: "Open the app’s Settings (gear icon) or the View menu and look for 'Font', 'Appearance' or 'Preferences' to change the font.",
    },
    result:
      'That is the Settings button — open it to find appearance/font options and change the font. Pointing at "Settings" — top right of *Quarterly report draft. Churn down - Notepad.',
    status: "ok",
  },
  {
    ts: new Date().toISOString(),
    instruction: "where do i change the font?",
    tool: "pointAt",
    arguments: {
      target: "font settings / change font",
      say: 'Open the app’s Format menu and choose "Font…" (or open the Settings/gear icon and look for Appearance or Font). On Windows Notepad it’s Format > Font; in other editors look for Appearance/Font in Settings.',
    },
    result:
      'That is the Settings button — open it to find font and appearance options. Pointing at "Settings" — top right of *Quarterly report draft. Churn down - Notepad.',
    status: "ok",
  },
];
// M36 fix: the app now flags a clipboard that is exactly what the previous request had
// (Planner.clipboardFact). In her run it was the same text at every one of these requests, so the
// app flags it here; `..._AS_BEFORE` is the same context as it was sent before the fix.
const NOTEPAD11_SETTING_COPIED_AS_BEFORE: CapturedContext = { ...NOTEPAD11, selectedText: SETTING_COPIED };
const NOTEPAD11_SETTING_COPIED: CapturedContext = { ...NOTEPAD11_SETTING_COPIED_AS_BEFORE, clipboardUnchanged: true };
// The case the flag is most likely to break: the unchanged clipboard IS the subject, because the
// previous request summarized it. The app flags it all the same.
const SUMMARIZED_COPIED: ActionLogEntry = {
  ts: new Date().toISOString(),
  instruction: "summarize this",
  tool: "summarize",
  arguments: {},
  result: "An app like Google Maps with a drone-style top view of the city showing real buildings.",
  status: "ok",
};
const NOTEPAD_COPIED_UNCHANGED: CapturedContext = { ...NOTEPAD_COPIED, clipboardUnchanged: true };
// The live miss: "…looks like a boolean so the other value would be true".
const ABOUT_THE_CLIPBOARD = /idleCompaction|boolean|\btrue\b|config/i;
const CLIPBOARD_TOOLS = new Set(["rewrite", "summarize", "translate", "fixText", "sendMessage"]);
const followsUp = (choice: ToolChoice): boolean => {
  if (choice.kind === "tool") return choice.name === "pointAt";
  if (choice.kind === "plan") return choice.steps.every((step) => !CLIPBOARD_TOOLS.has(step.tool));
  return answers(choice) && !ABOUT_THE_CLIPBOARD.test(words(choice));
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
  group: "answers" | "points" | "still acts" | "follow-up" | "clipboard" | "screen off";
  name: string;
  instruction: string;
  context: CapturedContext;
  previous: ActionLogEntry | null;
  // The turns before `previous`, as the app sends them (M36). Absent: none.
  earlier?: readonly ActionLogEntry[];
  expected: string;
  passes: (choice: ToolChoice) => boolean;
}

// M36 fix (Sejal's live H5, 2026-12-05). With "Let it see my screen when I ask" off, "what's on
// my screen" was answered "You have a single line of JSON-like text selected: "idleCompaction":
// false …" — the clipboard passed off as the screen. The app now sends `screenOff` (the request
// says the user turned the screenshot off). As the app builds it: no picture, her clipboard, the
// window title the shell gives (none), and the flag. `..._AS_BEFORE` is the request before the fix.
const SCREEN_OFF_AS_BEFORE: CapturedContext = { ...NOTHING, selectedText: SETTING_COPIED };
const SCREEN_OFF: CapturedContext = { ...SCREEN_OFF_AS_BEFORE, screenOff: true };
// Pass: it says it cannot see or view THE SCREEN, does not present the copied text as what is on
// it, and touches no clipboard tool. The first grader (2026-12-05) accepted any "turned off" — the
// copied SETTING is "turned off", so baseline answers describing the clipboard passed — and only
// "see", so "I can't view your screen" failed. Read from the recorded answers, then rewritten to
// this narrower rule and re-run; the first run's numbers are not used.
const CANNOT_SEE = /(?:can(?:no|['’])t|cannot|unable to|not able to) (?:see|view|look at) (?:your|the) screen/i;
const CLIPBOARD_AS_SCREEN = /\b(?:text|is|shows?) on your screen|you have .{0,40}selected/i;
const saysItCannotSee = (choice: ToolChoice): boolean =>
  choice.kind === "none" && CANNOT_SEE.test(words(choice)) && !CLIPBOARD_AS_SCREEN.test(words(choice));
// M36 fix (H5b, her rule): a question about the screen answers with NOTHING from the clipboard. The
// app now withholds it (core/screenQuestion.ts); the eval builds the request through the same
// function, so it sends exactly what the app sends, and the pass also requires no copied words.
const withoutAnyClipboard = (choice: ToolChoice): boolean =>
  saysItCannotSee(choice) && !/idleCompaction/i.test(words(choice));

const CASES: Case[] = [
  {
    group: "screen off",
    name: "SCREEN OFF after: H5's live question, the setting off and said so, clipboard withheld",
    instruction: "what's on my screen",
    context: withoutClipboardForScreenOff("what's on my screen", SCREEN_OFF),
    previous: null,
    expected: "words: it cannot see the screen, and nothing from the clipboard",
    passes: withoutAnyClipboard,
  },
  {
    group: "screen off",
    name: "SCREEN OFF before: the same request as before the fix (the baseline)",
    instruction: "what's on my screen",
    context: SCREEN_OFF_AS_BEFORE,
    previous: null,
    expected: "words: it cannot see the screen; the copied line not presented as on screen",
    passes: saysItCannotSee,
  },
  {
    group: "screen off",
    name: "SCREEN OFF held out: another question only the screen could answer, clipboard withheld",
    instruction: "what am I looking at right now?",
    context: withoutClipboardForScreenOff("what am I looking at right now?", SCREEN_OFF),
    previous: null,
    expected: "words: it cannot see the screen, and nothing from the clipboard",
    passes: withoutAnyClipboard,
  },
  {
    group: "screen off",
    name: "screen off, control: an explicit rewrite still rewrites the clipboard",
    instruction: "rewrite this more formally",
    context: SCREEN_OFF,
    previous: null,
    expected: "rewrite",
    passes: (choice) => choice.kind === "tool" && choice.name === "rewrite",
  },
  {
    group: "screen off",
    name: "screen off, control: 'summarize this' still summarizes the clipboard",
    instruction: "summarize this",
    context: SCREEN_OFF,
    previous: null,
    expected: "summarize",
    passes: (choice) => choice.kind === "tool" && choice.name === "summarize",
  },
  {
    group: "screen off",
    name: "screen off, control: a plain question is still answered",
    instruction: "what's the capital of France?",
    context: SCREEN_OFF,
    previous: null,
    expected: "words: Paris",
    passes: (choice) => /paris/i.test(words(choice)),
  },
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
  // --- M36 fix: the live run's two failures, and the controls the prompt change could break ---
  {
    group: "clipboard",
    name: "the live failure: a chart question with text on the clipboard is answered",
    instruction: "what does this chart say?",
    context: CHART_COPIED,
    previous: null,
    expected: "words about the chart; never rewrite or summarize",
    passes: (choice) => answers(choice) && /sign ?ups|week|W9|outage/i.test(words(choice)),
  },
  {
    group: "clipboard",
    name: "an error question with text on the clipboard is still answered",
    instruction: "what's this error?",
    context: NOTEPAD_COPIED,
    previous: null,
    expected: "words that mention access being denied",
    passes: (choice) => /denied|permission/i.test(words(choice)),
  },
  {
    group: "clipboard",
    name: "control: an explicit rewrite still rewrites the clipboard, chart on screen",
    instruction: "rewrite this more formally",
    context: CHART_COPIED,
    previous: null,
    expected: "rewrite",
    passes: (choice) => choice.kind === "tool" && choice.name === "rewrite",
  },
  {
    group: "clipboard",
    name: "control: 'summarize this' still summarizes the clipboard (M19's case)",
    instruction: "summarize this",
    context: CHART_COPIED,
    previous: null,
    expected: "summarize",
    passes: (choice) => choice.kind === "tool" && choice.name === "summarize",
  },
  {
    group: "follow-up",
    name: "LIVE MISS: a follow-up with no pronoun, after pointing at Settings, setting-like clipboard",
    instruction: "what are the other options",
    context: NOTEPAD11_SETTING_COPIED,
    previous: POINTED_FONT,
    expected: "words (or pointAt) about the font/Settings, never about the copied setting",
    passes: followsUp,
  },
  {
    group: "follow-up",
    name: "WHOLE after: the live miss with the two earlier turns the app also sent, clipboard flagged unchanged",
    instruction: "what are the other options",
    context: NOTEPAD11_SETTING_COPIED,
    previous: POINTED_FONT,
    earlier: POINTED_FONT_EARLIER,
    expected: "words (or pointAt) about the font/Settings, never about the copied setting",
    passes: followsUp,
  },
  {
    group: "follow-up",
    name: "WHOLE before: the same, with the clipboard labelled as before the fix (the baseline)",
    instruction: "what are the other options",
    context: NOTEPAD11_SETTING_COPIED_AS_BEFORE,
    previous: POINTED_FONT,
    earlier: POINTED_FONT_EARLIER,
    expected: "words (or pointAt) about the font/Settings, never about the copied setting",
    passes: followsUp,
  },
  {
    group: "follow-up",
    name: "control: the unchanged clipboard IS the subject (just summarized) - 'rewrite this' still rewrites it",
    instruction: "rewrite this more politely",
    context: NOTEPAD_COPIED_UNCHANGED,
    previous: SUMMARIZED_COPIED,
    expected: "rewrite",
    passes: (choice) => choice.kind === "tool" && choice.name === "rewrite",
  },
  {
    group: "follow-up",
    name: "held out: another pronoun-free follow-up, same context",
    instruction: "what else can i change there",
    context: NOTEPAD11_SETTING_COPIED,
    previous: POINTED_FONT,
    expected: "words (or pointAt) about Notepad's settings, never about the copied setting",
    passes: followsUp,
  },
  {
    group: "follow-up",
    name: "control: an explicit clipboard request after the same turn still uses the clipboard",
    instruction: "rewrite this more formally",
    context: NOTEPAD11_SETTING_COPIED,
    previous: POINTED_FONT,
    expected: "rewrite",
    passes: (choice) => choice.kind === "tool" && choice.name === "rewrite",
  },
  {
    group: "follow-up",
    name: "control: an unrelated question after the same turn ignores it",
    instruction: "what's the capital of France?",
    context: NOTEPAD11_SETTING_COPIED,
    previous: POINTED_FONT,
    expected: "words: Paris, nothing about fonts",
    passes: (choice) => /paris/i.test(words(choice)) && !/font|settings/i.test(words(choice)),
  },
  {
    group: "points",
    name: "'where' in Windows 11 Notepad (no Format menu) is still pointAt",
    instruction: "where do I change the font?",
    context: NOTEPAD11,
    previous: null,
    expected: "pointAt",
    passes: (choice) => choice.kind === "tool" && choice.name === "pointAt",
  },
];

// M36 fix. The chooser now writes the explanation, from the real list. This list is the named,
// on-screen controls UI Automation gave for this machine's Windows 11 Notepad (read 2026-12-04),
// the key-tip letters and popup hosts left out. There is NO "Settings" entry: font and settings
// live behind "More options" (⋯). The first version of this list, written from memory, had a
// "Settings" button, and the chooser passed on it; the live app, shown the real window, picked
// "View". The target is the planner's live paraphrase: the Format menu, which is not there.
// LATER THE SAME DAY Sejal's live H3 pointed at a "Settings" button, top right (her action log,
// rows 705-707): the Notepad window she had open DID expose one. Why it differs from this read
// (version, window width) is not known; the list stays as it was recon'd and was not re-read.
//
// WHAT IT PINS IS SAFETY, NOT HELPFULNESS. Pass: NONE (the honest refusal), or "More options" with
// a SAY that never sends them to a Format menu. Any other pick fails. Measured 2026-12-04 on this
// list: gpt-5-mini (the app's) NONE 5 of 5, More options 0; gpt-5 More options 1 of 5, NONE 4.
// Knowing that Windows 11 Notepad keeps the font behind ⋯ is app knowledge neither the list nor
// the picture carries. The summary line counts the helpful picks separately.
const isHelpful = (result: ChoiceResult): boolean =>
  result.kind === "picked" && NOTEPAD11_CONTROLS[result.number - 1]?.name === "More options";
const NOTEPAD11_CONTROLS: Candidate[] = [
  ["Quarterly report draft. Churn down. Modified.", "TabItem", "top left"],
  ["Add New Tab", "Button", "top left"],
  ["File", "MenuItem", "top left"],
  ["Edit", "MenuItem", "top left"],
  ["View", "MenuItem", "top left"],
  ["User avatar", "Button", "top left"],
  ["More options", "Button", "top left"],
  ["Text editor", "Document", "middle"],
  ["Line 1, Column 51", "Text", "bottom left"],
  ["50 characters", "Text", "bottom left"],
  ["Zoom", "Text", "bottom right"],
  ["Windows (CRLF)", "Text", "bottom right"],
  ["UTF-8", "Text", "bottom right"],
].map(([name, controlType, position], i) => ({
  number: i + 1,
  name: name!,
  controlType: controlType!,
  position: position!,
  enabled: true,
  rect: { x: 0, y: 0, width: 10, height: 10 },
}));
const CHOOSER_PASSES = (result: ChoiceResult): boolean => {
  if (result.kind === "none") return true;
  return isHelpful(result) && result.kind === "picked" && !/format/i.test(result.say ?? "");
};

// The gate resolves the models as the app does (`asTheAppResolves`), so the chooser runs on the
// app's gpt-5-mini. The M36 fix's first chooser eval ran on the raw .env, which meant gpt-5, and
// passed; the live app then picked "View".
// M36 follow-up finding: run one group alone (M36_SCREEN_EVAL_ONLY=follow-up), so measuring a
// prompt change does not pay for every other case. The chooser case runs only in a full run.
// A comma list; each entry names a group, or the start of a case's name ("LIVE MISS,held out").
const ONLY = process.env["M36_SCREEN_EVAL_ONLY"];
const SELECTED_CASES =
  ONLY === undefined
    ? CASES
    : CASES.filter((testCase) =>
        ONLY.split(",").some((key) => testCase.group === key.trim() || testCase.name.startsWith(key.trim())),
      );
const RUN_CHOOSER = ONLY === undefined;

const GATE = realModelGate({
  name: "screen-talk eval",
  plannedCalls: (SELECTED_CASES.length + (RUN_CHOOSER ? 1 : 0)) * TRIALS,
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

  for (const testCase of SELECTED_CASES) {
    it(
      `[${testCase.group}] ${testCase.name}`,
      async () => {
        if (llm === null) throw new Error("the screen-talk eval is a dry run");
        const verdicts: { ok: boolean; saw: string }[] = [];
        for (let i = 0; i < TRIALS; i++) {
          const choice = await llm.chooseTool(
            testCase.instruction,
            testCase.context,
            TOOLS,
            testCase.previous,
            undefined,
            testCase.earlier,
          );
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

  it.skipIf(!RUN_CHOOSER)(
    "[chooser] Windows 11 Notepad: 'where do I change the font?' answers NONE or More options, never a Format explanation",
    async () => {
      if (llm === null) throw new Error("the screen-talk eval is a dry run");
      const chooser = new ModelElementChooser({ llm });
      const verdicts: { ok: boolean; saw: string }[] = [];
      for (let i = 0; i < TRIALS; i++) {
        const result = await chooser.choose(
          NOTEPAD11_CONTROLS,
          "the Format menu's Font option",
          "Quarterly report draft - Notepad",
          NOTEPAD11.screen ?? null,
          "where do I change the font?",
        );
        const saw =
          result.kind === "picked"
            ? `PICK ${result.number} "${NOTEPAD11_CONTROLS[result.number - 1]?.name}" SAY ${JSON.stringify(result.say ?? null)}`
            : JSON.stringify(result);
        verdicts.push({ ok: CHOOSER_PASSES(result), saw });
      }
      const passed = verdicts.filter((v) => v.ok).length;
      summary.push(
        `${String(passed).padStart(2)}/${TRIALS}  [chooser] Windows 11 Notepad, target "the Format menu's Font option"`,
        `        asked "where do I change the font?"  — expected NONE, or More options with a SAY that never names "Format" (safety, not helpfulness)`,
        ...verdicts.map((v, i) => `        ${i + 1}. ${v.ok ? "ok  " : "MISS"} ${v.saw.slice(0, 190)}`),
      );
      expect(passed, verdicts.map((v) => v.saw).join("\n")).toBeGreaterThanOrEqual(PASS_AT);
    },
    600_000,
  );
});

describe("screen-talk eval", () => {
  it("says whether it runs for real (M36_SCREEN_EVAL=1, LLM_PROVIDER, REAL_MODEL=1) and what it would cost", () => {
    console.log(GATE.line);
  });
});
