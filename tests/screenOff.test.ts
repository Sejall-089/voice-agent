import { describe, expect, it } from "vitest";
import { SCREEN_OFF_LINE, SCREENSHOT_LINE, renderRequest } from "../src/core/llm/prompt.ts";
import { captureContext } from "../src/core/planner.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import { asksAboutTheScreen, withoutClipboardForScreenOff } from "../src/core/screenQuestion.ts";
import type { CapturedContext } from "../src/core/types.ts";

// M36 fix (Sejal's live H5, 2026-12-05). With "Let it see my screen when I ask" off, "what's on
// my screen" went with no picture — right — and was answered "You have a single line of
// JSON-like text selected: "idleCompaction": false": the CLIPBOARD, passed off as the screen.
// The request said nothing about the screen at all. It now says, as a fact, that the user
// turned the screenshot off — only when that is what happened.

const NOW = Date.UTC(2026, 11, 5, 2, 20, 0);
const SETTING = '"idleCompaction": false';
const SHOT: Screenshot = { mime: "image/jpeg", base64: "c29tZSBwaXhlbHM", width: 1280, height: 720 };
const base: CapturedContext = { selectedText: SETTING, activeApp: null, activeWindowTitle: "Notepad" };
const render = (context: CapturedContext): string =>
  renderRequest("what's on my screen", context, null, NOW, "UTC");

describe("the request when the screen setting is off", () => {
  it("says so once, where the screenshot line would be, and never claims a screenshot", () => {
    const text = render({ ...base, screenOff: true });
    expect(text.split(SCREEN_OFF_LINE)).toHaveLength(2);
    expect(text).not.toContain(SCREENSHOT_LINE);
    // In the screenshot line's place: last, after the clipboard and the window title.
    expect(text.endsWith(`\n\n${SCREEN_OFF_LINE}`)).toBe(true);
  });

  it("is a fact about a setting the user turned off, with no rule in it", () => {
    expect(SCREEN_OFF_LINE).toMatch(/No screenshot/);
    expect(SCREEN_OFF_LINE).toMatch(/turned off "Let it see my screen"/);
    expect(SCREEN_OFF_LINE).not.toMatch(/ignore|\buse\b|clipboard/i);
  });

  it("absent or false: the request is byte for byte what it was", () => {
    const before = render(base);
    expect(render({ ...base, screenOff: false })).toBe(before);
    expect(before).not.toContain(SCREEN_OFF_LINE);
  });

  it("a screenshot attached wins: the screenshot line, never the off line", () => {
    const text = render({ ...base, screen: SHOT, screenOff: true });
    expect(text).toContain(SCREENSHOT_LINE);
    expect(text).not.toContain(SCREEN_OFF_LINE);
  });
});

describe("captureContext and the screen setting", () => {
  const shell = { getContext: (): Promise<CapturedContext> => Promise.resolve({ ...base }) };
  const gmail = { hasOpenEmail: (): Promise<boolean> => Promise.resolve(false) };

  it("off: the context and the planning record say so, and no picture goes even if one was taken", async () => {
    const captured = await captureContext(shell, gmail, {
      seeScreen: () => false,
      screen: () => Promise.resolve(SHOT),
    });
    expect(captured.context.screenOff).toBe(true);
    expect("screen" in captured.context).toBe(false);
    expect(captured.planning.screenOff).toBe(true);
    expect(captured.planning.screenBytes).toBe(0);
  });

  it("on: no screenOff key at all, and the picture goes", async () => {
    const captured = await captureContext(shell, gmail, {
      seeScreen: () => true,
      screen: () => Promise.resolve(SHOT),
    });
    expect("screenOff" in captured.context).toBe(false);
    expect("screenOff" in captured.planning).toBe(false);
    expect(captured.context.screen).toEqual(SHOT);
  });

  it("not asked (option omitted): no key — a failed or absent capture is not 'off'", async () => {
    const captured = await captureContext(shell, gmail, { screen: () => Promise.resolve(null) });
    expect("screenOff" in captured.context).toBe(false);
    expect("screenOff" in captured.planning).toBe(false);
  });

  it("clipboard off and screen off together: both apply, independently", async () => {
    const captured = await captureContext(shell, gmail, {
      includeClipboard: () => false,
      seeScreen: () => false,
    });
    expect(captured.context.selectedText).toBeNull();
    expect(captured.context.screenOff).toBe(true);
  });
});

// M36 fix (Sejal's H5b, 2026-12-05). With the screen off, "what's on my screen" was answered
// "I can't see your screen … Your clipboard contains: "H7. A send is unchanged…"". Her rule: a
// question about the screen must not answer with the clipboard. A prompt cannot promise that,
// so the clipboard is not SENT with such a request: the model cannot quote what it never had.
describe("a question about the screen, with the screen off, goes without the clipboard", () => {
  it.each([
    "what's on my screen",
    "What am I looking at right now?",
    "describe my screen",
    "what's on the display",
    "what is on my monitor",
    "what's in front of me",
  ])("about the screen: %s", (instruction) => {
    expect(asksAboutTheScreen(instruction)).toBe(true);
  });

  it.each([
    "rewrite this more formally",
    "summarize this",
    "what does this say",
    "take a screenshot",
    "what's the capital of France?",
  ])("not about the screen: %s", (instruction) => {
    expect(asksAboutTheScreen(instruction)).toBe(false);
  });

  const H7 = "H7. A send is unchanged. Ask 'send hello to #social on Slack'.";
  const off: CapturedContext = { selectedText: H7, activeApp: null, activeWindowTitle: null, screenOff: true };

  it("all three hold: the clipboard is withheld, and nothing else changes", () => {
    const sent = withoutClipboardForScreenOff("what's on my screen", off);
    expect(sent.selectedText).toBeNull();
    expect(sent.screenOff).toBe(true);
    expect(sent).toEqual({ ...off, selectedText: null });
    // The captured context itself is not changed.
    expect(off.selectedText).toBe(H7);
  });

  it.each([
    ["the screen setting on (no flag)", "what's on my screen", { ...off, screenOff: undefined }],
    ["nothing copied", "what's on my screen", { ...off, selectedText: null }],
    ["not about the screen", "rewrite this more formally", off],
    ["'this' is still the clipboard", "what does this say", off],
  ] as const)("otherwise the very same context: %s", (_name, instruction, context) => {
    expect(withoutClipboardForScreenOff(instruction, context)).toBe(context);
  });
});
