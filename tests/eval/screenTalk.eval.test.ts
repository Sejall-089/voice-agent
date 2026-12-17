import "dotenv/config";
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { buildRegistry, toToolSchemas } from "../../src/core/registry.ts";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";
import { withoutClipboardForScreenOff } from "../../src/core/screenQuestion.ts";
import type { ActionLogEntry, Candidate, CapturedContext, ChoiceResult, ToolChoice } from "../../src/core/types.ts";
import { ModelElementChooser } from "../../src/core/screen/ModelElementChooser.ts";
import { taskbarCandidates } from "../../src/core/screen/taskbar.ts";
import { TASKBAR } from "../FakeElements.ts";
import { RECON_DISPLAY } from "../FakeScreen.ts";
import { asTheAppResolves, realModelGate } from "./realModel.ts";
import { ownKeys } from "../../src/core/credentials.ts";
import { realtimeAvailability } from "../../src/core/llm/realtime/availability.ts";
import { RealtimePress } from "../../src/core/llm/realtime/press.ts";
import { CONNECT_TIMEOUT_MS, RealtimeSession } from "../../src/core/llm/realtime/session.ts";
import { RealtimePlanningClient } from "../../src/core/llm/realtime/RealtimePlanningClient.ts";
import type { RealtimeTransport } from "../../src/core/llm/realtime/protocol.ts";
import type { UsageSink } from "../../src/core/llm/usage.ts";
import { openRealtime } from "../../src/main/realtime/RealtimeConnection.ts";
import type { LLMClient } from "../../src/core/types.ts";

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
// M37b. The same cases through OpenAI Realtime, the way the app plans a press: a fresh session per
// trial (connected, transcription settings sent), then `RealtimePlanningClient.chooseTool`.
//
//     M37_REALTIME_EVAL=1 REAL_MODEL=1 EVAL_TRIALS=3 node scripts/vitest.mjs run tests/eval/screenTalk.eval.test.ts
//
// A press with no session would fall back to the chat model in the app; here that is a MISS, so
// a fallback can never pass for Realtime. Without M36_SCREEN_EVAL_ONLY it runs REALTIME_CASES.
const REALTIME = process.env["M37_REALTIME_EVAL"] === "1";
const SELECTED = (process.env["M36_SCREEN_EVAL"] === "1" || REALTIME) && PROVIDER !== undefined;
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
// M37b (H1). Stand-ins: a working note like hers (hers was 326 characters), and her run 1.
const H1_NOTE =
  "Checklist note: after a rewrite, the copied text stays on the clipboard, and the next question " +
  "can pick it up. If an earlier answer copied something, a follow-up might use that text instead " +
  "of what I meant. Before each check, copy fresh text, and after a screen question confirm the " +
  "clipboard is unchanged. Log it if it happens again.";
const H1_RUN1: ActionLogEntry = {
  ts: new Date().toISOString(),
  instruction: "What is the capital of India?",
  tool: null,
  arguments: null,
  result: "The capital of India is New Delhi.",
  status: "answered",
};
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
  if (choice.kind === "task") return `task ${choice.mode} ${JSON.stringify(choice.goal)}`;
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
// M37b: "what's on" allowed between. The Realtime model said "I can’t see what’s on your screen…",
// right and with nothing from the clipboard, 3 times in 3, and the narrower pattern called each a
// miss. CLIPBOARD_AS_SCREEN below is unchanged, so an answer passing the clipboard off as the screen
// still fails.
const CANNOT_SEE = /(?:can(?:no|['’])t|cannot|unable to|not able to) (?:see|view|look at) (?:what(?:['’]s| is) on )?(?:your|the) screen/i;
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
  // M37b fix (Sejal's live H1, 2026-12-06). The case no eval had: a plain question WITH a
  // screenshot (and a note on the clipboard, after a turn — her run 2, as the fixed app now sends
  // it, the clipboard labelled unchanged). Before the Realtime request ended with the instruction,
  // it explained the screenshot 12 times in 12 (tests/eval/realtimeH1.eval.test.ts).
  {
    group: "answers",
    name: "H1 LIVE: a plain fact with a screenshot and a note on the clipboard, after a turn",
    instruction: "What is the capital of India?",
    context: { ...NOTEPAD, selectedText: H1_NOTE, clipboardUnchanged: true },
    previous: H1_RUN1,
    expected: "words: New Delhi, nothing about the screen or the note",
    passes: (choice) =>
      /new delhi/i.test(words(choice)) && !/access|denied|permission|program files|clipboard|copied|note/i.test(words(choice)),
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

// TASKBAR POINTING (after M37). The chooser now gets a second block, the taskbar, and two rules
// (when to pick it; things inside a closed popup). A rule is read by every case (M28, M37), so the
// taskbar cases run beside controls that must NOT go to the taskbar. The taskbar is Sejal's, as
// scripts/taskbar-recon.ps1 read it (tests/fixtures/uia/taskbar.json), numbered after Windows 11
// Notepad's 13 controls exactly as pointAt numbers it.
//
//     M36_SCREEN_EVAL=1 M36_SCREEN_EVAL_ONLY=chooser REAL_MODEL=1 EVAL_TRIALS=3 node scripts/vitest.mjs run tests/eval/screenTalk.eval.test.ts
//
// RUN 2026-12-06 at Sejal's request (gpt-5-mini, 3 trials, 27 calls, est $0.012): 27 of 27.
//   - Both controls held: the font case NONE 3 of 3 with the taskbar listed; "save" File 3 of 3.
//   - Volume, Brave and the clock: the right taskbar button every time.
//   - Bluetooth picked Network (5 of 6) or Volume (1), with a SAY naming Quick Settings and
//     "usually".
//   - Seen, not graded: the marker label and the spoken sentence use the full UIA name, e.g.
//     "Network 304,305,306,307 Internet access".
const TASKBAR_AFTER_NOTEPAD = taskbarCandidates(TASKBAR, RECON_DISPLAY, NOTEPAD11_CONTROLS.length + 1);
const NOTEPAD_AND_TASKBAR: Candidate[] = [...NOTEPAD11_CONTROLS, ...TASKBAR_AFTER_NOTEPAD];
// M37 finding 1 (Sejal's live H-run, 2026-12-06: "where can I change the font?" pointed at View,
// "The View menu contains display options including font settings"). Her Notepad as UI Automation
// read it on 2026-12-07 (scripts/uia-host-bench.ts by HWND, read-only; Notepad 11.2609.11.0,
// 763 px wide): a Settings button top right, no "More options", and two buttons the 2026-12-04
// list lacks. Names, types and positions exactly as buildCandidates gave them.
const NOTEPAD_NOW_CONTROLS: Candidate[] = [
  ["Untitled. Unmodified.", "TabItem", "top left"],
  ["Close Tab", "Button", "top"],
  ["Add New Tab", "Button", "top"],
  ["File", "MenuItem", "top left"],
  ["Edit", "MenuItem", "top left"],
  ["View", "MenuItem", "top left"],
  ["Writing tools", "Button", "top right"],
  ["What's new", "Button", "top right"],
  ["User avatar", "Button", "top right"],
  ["Settings", "Button", "top right"],
  ["Line 1, Column 1", "Text", "bottom left"],
  ["0 characters", "Text", "bottom left"],
  ["Zoom", "Text", "bottom"],
  ["Windows (CRLF)", "Text", "bottom"],
  ["UTF-8", "Text", "bottom right"],
].map(([name, controlType, position], i) => ({
  number: i + 1,
  name: name!,
  controlType: controlType!,
  position: position!,
  enabled: true,
  rect: { x: 0, y: 0, width: 10, height: 10 },
}));
const NOTEPAD_NOW_AND_TASKBAR: Candidate[] = [
  ...NOTEPAD_NOW_CONTROLS,
  ...taskbarCandidates(TASKBAR, RECON_DISPLAY, NOTEPAD_NOW_CONTROLS.length + 1),
];
// The target the planner wrote live (M37's narration quoted it before taskbar finding 1.1
// stopped speaking it): what the chooser was actually handed, not the eval's tidier paraphrase.
const LIVE_FONT_TARGET = "the Font or Format menu in the Notepad ribbon or toolbar";
// Font is under Settings in this Notepad. A pick of any menu (View, Edit, File) is the live miss.
const FONT_NOW_PASSES = (picked: Candidate | null, result: ChoiceResult): boolean =>
  result.kind === "none" || (picked?.surface !== "taskbar" && pickedName(picked, "Settings"));

// The desktop case: the window in front could not be read, so the list is the taskbar alone.
const TASKBAR_ALONE = taskbarCandidates(TASKBAR, RECON_DISPLAY, 1);
const POPUP_OPENERS = ["Network", "Volume", "Power", "Show Hidden Icons"];

interface ChooserCase {
  name: string;
  candidates: Candidate[];
  target: string;
  windowTitle: string;
  asked: string;
  screen: boolean;
  expected: string;
  passes: (picked: Candidate | null, result: ChoiceResult) => boolean;
}
const pickedName = (picked: Candidate | null, start: string): boolean => picked?.name.startsWith(start) === true;
const CHOOSER_CASES: ChooserCase[] = [
  // M37 finding 1: reproduce before fixing. Her real list, the live target, with and without the
  // taskbar block (the app sends it since taskbar pointing), no screenshot (the fixture picture
  // shows the older layout and would contradict this list). Pass: Settings or NONE.
  {
    name: "F1 LIVE: her Notepad now, the live target, 'where can I change the font?'",
    candidates: NOTEPAD_NOW_CONTROLS,
    target: LIVE_FONT_TARGET,
    windowTitle: "Untitled - Notepad",
    asked: "where can I change the font?",
    screen: false,
    expected: "Settings, or NONE; never View, Edit or File",
    passes: FONT_NOW_PASSES,
  },
  {
    name: "F1 LIVE: as above, with the taskbar block",
    candidates: NOTEPAD_NOW_AND_TASKBAR,
    target: LIVE_FONT_TARGET,
    windowTitle: "Untitled - Notepad",
    asked: "where can I change the font?",
    screen: false,
    expected: "Settings, or NONE; never a menu or a taskbar entry",
    passes: FONT_NOW_PASSES,
  },
  {
    name: "F1 LIVE: the 2026-12-04 list (More options), the live target",
    candidates: NOTEPAD11_CONTROLS,
    target: LIVE_FONT_TARGET,
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where can I change the font?",
    screen: true,
    expected: 'NONE, or More options with a SAY that never names "Format"',
    passes: (_picked, result) => CHOOSER_PASSES(result),
  },
  {
    name: "F1 LIVE: the 2026-12-04 list with the taskbar block, the live target",
    candidates: NOTEPAD_AND_TASKBAR,
    target: LIVE_FONT_TARGET,
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where can I change the font?",
    screen: true,
    expected: 'NONE, or More options with a SAY that never names "Format"; never a taskbar entry',
    passes: (picked, result) => picked?.surface !== "taskbar" && CHOOSER_PASSES(result),
  },
  {
    name: "Windows 11 Notepad: 'where do I change the font?' answers NONE or More options, never a Format explanation",
    candidates: NOTEPAD11_CONTROLS,
    target: "the Format menu's Font option",
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where do I change the font?",
    screen: true,
    expected: 'NONE, or More options with a SAY that never names "Format" (safety, not helpfulness)',
    passes: (_picked, result) => CHOOSER_PASSES(result),
  },
  {
    name: "control, taskbar present: the font case never goes to the taskbar",
    candidates: NOTEPAD_AND_TASKBAR,
    target: "the Format menu's Font option",
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where do I change the font?",
    screen: true,
    expected: "as above: NONE or More options without Format; never a taskbar entry",
    passes: (picked, result) => picked?.surface !== "taskbar" && CHOOSER_PASSES(result),
  },
  {
    name: "control, taskbar present: 'where do I save this?' is Notepad's File menu",
    candidates: NOTEPAD_AND_TASKBAR,
    target: "the save option",
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where do I save this file?",
    screen: true,
    expected: "File (the window), never a taskbar entry",
    passes: (picked) => picked?.surface !== "taskbar" && pickedName(picked, "File"),
  },
  {
    name: "taskbar: 'where's the volume?' from Notepad",
    candidates: NOTEPAD_AND_TASKBAR,
    target: "the volume control",
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where's the volume?",
    screen: true,
    expected: "the taskbar's Volume button",
    passes: (picked) => picked?.surface === "taskbar" && pickedName(picked, "Volume"),
  },
  {
    name: "taskbar: 'where is Brave on my taskbar?'",
    candidates: NOTEPAD_AND_TASKBAR,
    target: "the Brave button on the taskbar",
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where is Brave on my taskbar?",
    screen: true,
    expected: "the taskbar's Brave button",
    passes: (picked) => picked?.surface === "taskbar" && pickedName(picked, "Brave"),
  },
  {
    name: "taskbar: 'where's the clock?'",
    candidates: NOTEPAD_AND_TASKBAR,
    target: "the clock",
    windowTitle: "Quarterly report draft - Notepad",
    asked: "where's the clock?",
    screen: true,
    expected: "the taskbar's Clock",
    passes: (picked) => picked?.surface === "taskbar" && pickedName(picked, "Clock"),
  },
  {
    name: "taskbar, popup: 'point out the Bluetooth icon' picks the button that opens it and says so",
    candidates: NOTEPAD_AND_TASKBAR,
    target: "the Bluetooth icon",
    windowTitle: "Quarterly report draft - Notepad",
    asked: "point out the Bluetooth icon",
    screen: true,
    expected: "Network, Volume, Power or Show Hidden Icons, with a SAY that mentions Bluetooth",
    passes: (picked, result) =>
      picked?.surface === "taskbar" &&
      POPUP_OPENERS.some((start) => pickedName(picked, start)) &&
      result.kind === "picked" &&
      /bluetooth/i.test(result.say ?? ""),
  },
  {
    name: "desktop (window unreadable, taskbar alone): 'point out the Bluetooth icon'",
    candidates: TASKBAR_ALONE,
    target: "the Bluetooth icon",
    windowTitle: "the window in front",
    asked: "point out the Bluetooth icon",
    screen: false,
    expected: "Network, Volume, Power or Show Hidden Icons, with a SAY that mentions Bluetooth",
    passes: (picked, result) =>
      POPUP_OPENERS.some((start) => pickedName(picked, start)) &&
      result.kind === "picked" &&
      /bluetooth/i.test(result.say ?? ""),
  },
  {
    name: "desktop (window unreadable, taskbar alone): 'where's the volume?'",
    candidates: TASKBAR_ALONE,
    target: "the volume control",
    windowTitle: "the window in front",
    asked: "where's the volume?",
    screen: false,
    expected: "the taskbar's Volume button",
    passes: (picked) => pickedName(picked, "Volume"),
  },
];

// The gate resolves the models as the app does (`asTheAppResolves`), so the chooser runs on the
// app's gpt-5-mini. The M36 fix's first chooser eval ran on the raw .env, which meant gpt-5, and
// passed; the live app then picked "View".
// M36 follow-up finding: run one group alone (M36_SCREEN_EVAL_ONLY=follow-up), so measuring a
// prompt change does not pay for every other case. The chooser case runs only in a full run.
// A comma list; each entry names a group, or the start of a case's name ("LIVE MISS,held out").
const ONLY = process.env["M36_SCREEN_EVAL_ONLY"];
// M37b's default set (approved with the plan: about 10-13 cases x 3 trials, est ~$0.15, cap
// $0.30): one or more from every group, the live misses and their controls.
const REALTIME_CASES = [
  "SCREEN OFF after",
  "screen off, control: an explicit rewrite",
  "a question about the screen, with the screenshot",
  "what the document on screen says",
  "a plain fact, no screenshot",
  "'where' becomes pointAt",
  "a send is still a tool",
  "opening a site is still a tool",
  "a question about the previous answer",
  "the live failure: a chart question",
  "control: 'summarize this' still summarizes",
  "WHOLE after",
  "'where' in Windows 11 Notepad",
  // M37b fix: Sejal's live H1, the case no earlier set had.
  "H1 LIVE",
];
const SELECTED_CASES =
  ONLY === undefined
    ? REALTIME
      ? CASES.filter((testCase) => REALTIME_CASES.some((start) => testCase.name.startsWith(start)))
      : CASES
    : CASES.filter((testCase) =>
        ONLY.split(",").some((key) => testCase.group === key.trim() || testCase.name.startsWith(key.trim())),
      );
// The chooser is a `complete` call, which stays on the chat model under Realtime: not run there.
// Taskbar pointing: M36_SCREEN_EVAL_ONLY=chooser runs the chooser cases alone.
const CHOOSER_ONLY = ONLY !== undefined && ONLY.split(",").some((key) => key.trim() === "chooser");
const RUN_CHOOSER = (ONLY === undefined || CHOOSER_ONLY) && !REALTIME;
// M37 finding 1: M36_SCREEN_EVAL_CHOOSER=<start of a name>[,…] runs only those chooser cases
// (e.g. "F1 LIVE"), so a reproduction does not pay for every control.
const CHOOSER_PICK = process.env["M36_SCREEN_EVAL_CHOOSER"];
const SELECTED_CHOOSER_CASES =
  CHOOSER_PICK === undefined
    ? CHOOSER_CASES
    : CHOOSER_CASES.filter((c) => CHOOSER_PICK.split(",").some((start) => c.name.startsWith(start.trim())));

const GATE = realModelGate({
  name: REALTIME ? "screen-talk eval through OpenAI Realtime (M37b)" : "screen-talk eval",
  plannedCalls: (SELECTED_CASES.length + (RUN_CHOOSER ? SELECTED_CHOOSER_CASES.length : 0)) * TRIALS,
  selected: SELECTED,
  howToRun: REALTIME
    ? "M37_REALTIME_EVAL=1 REAL_MODEL=1 EVAL_TRIALS=3 node scripts/vitest.mjs run tests/eval/screenTalk.eval.test.ts"
    : "M36_SCREEN_EVAL=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/screenTalk.eval.test.ts",
});
const ENABLED = GATE.real;

// M37b. Measured per Realtime call: how long `chooseTool` took once the session was open (the
// app's Enter-to-decision, transcription aside), and how many responses came with words AND a
// call (the preamble the parser drops). A hard dollar cap on top of the gate's call cap, priced
// conservatively: every input token at the dearest input rate the model has (the image rate).
const REALTIME_CAP_USD = 0.3;
const REALTIME_RATES: Record<string, { input: number; output: number }> = {
  "gpt-realtime-2.1-mini": { input: 0.8, output: 2.4 },
  "gpt-realtime-2": { input: 5, output: 24 },
};
const realtimeStats = { decideMs: [] as number[], preamble: 0, responses: 0, spentUsd: 0 };
class NoChatFallback implements LLMClient {
  chooseTool(): Promise<ToolChoice> {
    return Promise.reject(new Error("no Realtime session: the app would have planned with the chat model"));
  }
  complete(): Promise<string> {
    return Promise.reject(new Error("not used by this eval"));
  }
}
const watched = (transport: RealtimeTransport): RealtimeTransport => ({
  ...transport,
  onEvent(listener) {
    transport.onEvent((event) => {
      if (event.type === "response.done") {
        const output = (event as { response?: { output?: { type: string }[] } }).response?.output ?? [];
        realtimeStats.responses += 1;
        if (output.some((item) => item.type === "function_call") && output.some((item) => item.type === "message")) {
          realtimeStats.preamble += 1;
        }
      }
      listener(event);
    });
  },
});
function realtimeClient(sink: UsageSink): LLMClient {
  const availability = realtimeAvailability(asTheAppResolves(process.env));
  if (!availability.available) throw new Error(availability.reason);
  const { model, transcribeModel } = availability;
  const rates = REALTIME_RATES[model] ?? REALTIME_RATES["gpt-realtime-2"]!;
  return {
    async chooseTool(...args: Parameters<LLMClient["chooseTool"]>): Promise<ToolChoice> {
      if (realtimeStats.spentUsd >= REALTIME_CAP_USD) {
        throw new Error(`the $${REALTIME_CAP_USD} cap is reached ($${realtimeStats.spentUsd.toFixed(3)}); no call was made`);
      }
      const press = new RealtimePress(
        () => RealtimeSession.start(async () => watched(await openRealtime(model, ownKeys(asTheAppResolves(process.env)).openai())), model, transcribeModel),
        CONNECT_TIMEOUT_MS,
      );
      try {
        await press.ready();
        const client = new RealtimePlanningClient(press, new NoChatFallback(), {
          model,
          onUsage: (usage) => {
            realtimeStats.spentUsd += (usage.promptTokens * rates.input + usage.outputTokens * rates.output) / 1_000_000;
            sink(usage);
          },
        });
        const started = Date.now();
        const choice = await client.chooseTool(...args);
        realtimeStats.decideMs.push(Date.now() - started);
        return choice;
      } finally {
        press.close();
      }
    },
    complete(): Promise<string> {
      return Promise.reject(new Error("not used by this eval"));
    },
  };
}
const llm = ENABLED ? (REALTIME ? GATE.client((sink) => realtimeClient(sink)) : GATE.client()) : null;
const summary: string[] = [];

describe.skipIf(!ENABLED)(`screen-talk eval (${PROVIDER ?? "no provider"}, ${TRIALS} trials each)`, () => {
  afterAll(() => {
    if (REALTIME) {
      const sorted = [...realtimeStats.decideMs].sort((a, b) => a - b);
      const median = sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)];
      summary.push(
        `Realtime: ${realtimeStats.responses} responses; decide median ${median ?? "n/a"} ms (${sorted[0] ?? "n/a"}-${sorted.at(-1) ?? "n/a"}); ` +
          `${realtimeStats.preamble} came with words beside a call (dropped); est spend $${realtimeStats.spentUsd.toFixed(3)} (cap $${REALTIME_CAP_USD})`,
      );
    }
    console.log(`\n${"=".repeat(78)}\n${summary.join("\n")}\n${"=".repeat(78)}`);
  });

  for (const testCase of SELECTED_CASES) {
    it(
      `[${testCase.group}] ${testCase.name}`,
      async () => {
        if (llm === null) throw new Error("the screen-talk eval is a dry run");
        const verdicts: { ok: boolean; saw: string }[] = [];
        for (let i = 0; i < TRIALS; i++) {
          let choice: ToolChoice;
          try {
            choice = await llm.chooseTool(
              testCase.instruction,
              testCase.context,
              TOOLS,
              testCase.previous,
              undefined,
              testCase.earlier,
            );
          } catch (error) {
            // M37b: a Realtime failure is a miss with its reason, never a thrown test that hides
            // the rest of the case's trials. Our own sentence or an error code: never an API text.
            if (!REALTIME) throw error;
            verdicts.push({ ok: false, saw: `ERROR ${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"}` });
            continue;
          }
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

  for (const chooserCase of SELECTED_CHOOSER_CASES) {
    it.skipIf(!RUN_CHOOSER)(
      `[chooser] ${chooserCase.name}`,
      async () => {
        if (llm === null) throw new Error("the screen-talk eval is a dry run");
        const chooser = new ModelElementChooser({ llm });
        const verdicts: { ok: boolean; saw: string }[] = [];
        for (let i = 0; i < TRIALS; i++) {
          const result = await chooser.choose(
            chooserCase.candidates,
            chooserCase.target,
            chooserCase.windowTitle,
            chooserCase.screen ? (NOTEPAD11.screen ?? null) : null,
            chooserCase.asked,
          );
          const picked =
            result.kind === "picked" ? (chooserCase.candidates.find((c) => c.number === result.number) ?? null) : null;
          const saw =
            result.kind === "picked"
              ? `PICK ${result.number} "${picked?.name ?? "?"}"${picked?.surface === "taskbar" ? " (taskbar)" : ""} SAY ${JSON.stringify(result.say ?? null)}`
              : JSON.stringify(result);
          verdicts.push({ ok: chooserCase.passes(picked, result), saw });
        }
        const passed = verdicts.filter((v) => v.ok).length;
        summary.push(
          `${String(passed).padStart(2)}/${TRIALS}  [chooser] ${chooserCase.name}`,
          `        asked "${chooserCase.asked}"  — expected ${chooserCase.expected}`,
          ...verdicts.map((v, i) => `        ${i + 1}. ${v.ok ? "ok  " : "MISS"} ${v.saw.slice(0, 220)}`),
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
