import { describe, expect, it } from "vitest";
import { SCREEN_OFF_LINE, SCREENSHOT_LINE, renderRequest } from "../src/core/llm/prompt.ts";
import { captureContext } from "../src/core/planner.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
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
