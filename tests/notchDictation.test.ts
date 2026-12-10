import { describe, expect, it } from "vitest";
import {
  APP_NAME_MAX,
  DICTATION_DONE_MS,
  DICTATION_REFUSED_MS,
  appNameFromTitle,
  countWords,
  dictationDetail,
  dictationLine,
  foldAfterMs,
  type DictationView,
} from "../src/core/notch/dictation.ts";

// M39c. Dictation's notch states, their words and colours. Titles are literal strings of the shapes
// Windows really gives (CLAUDE.md: never let a test ask the runtime for its own input).

describe("appNameFromTitle: the app is the last part of a Windows title", () => {
  it.each([
    ["Untitled - Notepad", "Notepad"],
    ["Inbox (3) - sejal@example.com - Gmail - Google Chrome", "Google Chrome"],
    ["notes.md - voice-agent - Visual Studio Code", "Visual Studio Code"],
    ["Document1 – Word", "Word"], // en dash
    ["Notion — Brave", "Brave"], // em dash
    ["Slack", "Slack"],
    ["WhatsApp", "WhatsApp"],
  ])("%s -> %s", (title, app) => {
    expect(appNameFromTitle(title)).toBe(app);
  });

  it("a hyphen inside a word is not a separator", () => {
    expect(appNameFromTitle("voice-agent")).toBe("voice-agent");
    expect(appNameFromTitle("Q3-plan - Excel")).toBe("Excel");
  });

  it("no title, or nothing but separators: null (the notch says 'the focused window')", () => {
    expect(appNameFromTitle(null)).toBeNull();
    expect(appNameFromTitle(" - ")).toBeNull();
    expect(appNameFromTitle("")).toBeNull();
  });

  it("a long name is cut to fit, with an ellipsis", () => {
    const name = appNameFromTitle(`x - ${"A".repeat(60)}`);
    expect(name).toHaveLength(APP_NAME_MAX);
    expect(name?.endsWith("…")).toBe(true);
    expect(appNameFromTitle(`x - ${"B".repeat(APP_NAME_MAX)}`)).toBe("B".repeat(APP_NAME_MAX));
  });
});

describe("countWords", () => {
  it.each([
    ["summarize this for the team", 5],
    ["  leading and   trailing  ", 3],
    ["one", 1],
    ["", 0],
    ["   ", 0],
    ["well — that's it, done.", 4], // the lone dash is not a word
    ["call me at 5 pm", 5],
    ["ok\nnew line", 3],
    ["नमस्ते दुनिया", 2],
  ])("%j -> %i", (text, words) => {
    expect(countWords(text)).toBe(words);
  });
});

describe("dictationLine: each state's words, colour, bars and hint", () => {
  const cases: [DictationView, string, string, string, string | null][] = [
    [{ kind: "dictating", app: "Notepad" }, "Dictating into Notepad", "green", "listening", "enter"],
    [{ kind: "dictating", app: null }, "Dictating into the focused window", "green", "listening", "enter"],
    [{ kind: "warning", app: "Notepad" }, "10 seconds left", "amber", "listening", "enter"],
    [{ kind: "paused", seconds: 90 }, "Stopped at 90 seconds", "amber", "off", "enter to type it · esc to discard"],
    [{ kind: "transcribing" }, "Writing down what you said…", "green", "thinking", null],
    [{ kind: "inserting", app: "Word" }, "Typing into Word…", "green", "thinking", null],
    [{ kind: "typed", words: 12, app: "Word" }, "Typed 12 words into Word", "green", "off", null],
    [{ kind: "typed", words: 1, app: null }, "Typed 1 word into the focused window", "green", "off", null],
    [{ kind: "nothing" }, "Didn't catch that. Nothing was typed.", "grey", "off", null],
    [{ kind: "refused", reason: "focusMoved", detail: null }, "Focus moved to another window, so nothing was typed.", "red", "off", null],
    [{ kind: "refused", reason: "typingFailed", detail: "blocked" }, "Couldn't type into that window.", "red", "off", null],
    [{ kind: "failed", sentence: "Couldn't transcribe that: x" }, "Couldn't transcribe that: x", "red", "off", null],
  ];
  it.each(cases)("%j", (view, text, tone, bars, hint) => {
    expect(dictationLine(view)).toEqual({ text, tone, bars, hint, copy: view.kind === "refused" });
  });

  it("A TYPING FAILURE NEVER CLAIMS NOTHING WAS TYPED: the host may have typed part of it", () => {
    const view: DictationView = { kind: "refused", reason: "typingFailed", detail: "Typing was blocked partway through (4/38 keystrokes delivered)" };
    expect(dictationLine(view).text).not.toMatch(/nothing/i);
    expect(dictationDetail(view)).toBe("Typing was blocked partway through (4/38 keystrokes delivered)");
  });

  // M39 live 3.6 (P9): refused before recording, so "nothing was recorded" is known, and there is
  // nothing to copy. Grey, as a can't-do.
  it("a window run as administrator: grey, says so, nothing to copy", () => {
    expect(dictationLine({ kind: "elevated", app: "Notepad" })).toEqual({
      text: "Notepad runs as administrator, so I can't type into it. Nothing was recorded.",
      hint: null,
      tone: "grey",
      bars: "off",
      copy: false,
    });
    expect(dictationLine({ kind: "elevated", app: null }).text).toMatch(/^That window runs as administrator/);
    expect(foldAfterMs({ kind: "elevated", app: null })).toBe(DICTATION_REFUSED_MS);
  });

  it("only a refusal has a detail line", () => {
    expect(dictationDetail({ kind: "refused", reason: "focusMoved", detail: null })).toBeNull();
    expect(dictationDetail({ kind: "failed", sentence: "x" })).toBeNull();
    expect(dictationDetail({ kind: "typed", words: 2, app: null })).toBeNull();
  });
});

describe("how long a finished dictation stays", () => {
  it("typed or empty: a glance; a refusal or failure: long enough to copy what you said", () => {
    expect(foldAfterMs({ kind: "typed", words: 3, app: null })).toBe(DICTATION_DONE_MS);
    expect(foldAfterMs({ kind: "nothing" })).toBe(DICTATION_DONE_MS);
    expect(foldAfterMs({ kind: "refused", reason: "focusMoved", detail: null })).toBe(DICTATION_REFUSED_MS);
    expect(foldAfterMs({ kind: "failed", sentence: "x" })).toBe(DICTATION_REFUSED_MS);
    expect(DICTATION_REFUSED_MS).toBeGreaterThan(DICTATION_DONE_MS);
  });

  it("a dictation still going never folds away by itself", () => {
    for (const view of [
      { kind: "dictating", app: null },
      { kind: "warning", app: null },
      { kind: "paused", seconds: 90 },
      { kind: "transcribing" },
      { kind: "inserting", app: null },
    ] as DictationView[]) {
      expect(foldAfterMs(view)).toBeNull();
    }
  });
});
