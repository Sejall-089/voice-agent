import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SCREENSHOT_LONG_EDGE,
  ScreenshotSlot,
  fitLongEdge,
  isUsableScreenshot,
  pickScreenSource,
  screenshotBytes,
  startScreenshot,
  type Screenshot,
} from "../src/core/screen/screenshot.ts";
import { captureContext } from "../src/core/planner.ts";
import { UnavailableGmail } from "../src/core/gmail/UnavailableGmail.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";

// M36. The screenshot taken at the hotkey: its size, the slot that holds it for one instruction,
// the setting that turns it off, and how it reaches the planning context.

const SHOT: Screenshot = { mime: "image/jpeg", base64: "QUJDRA==", width: 1280, height: 720 };
const later = <T>(ms: number, value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(value), ms));

afterEach(() => {
  vi.useRealTimers();
});

describe("fitLongEdge", () => {
  it("scales a 4K display to a 1280 long edge, keeping the aspect ratio", () => {
    expect(fitLongEdge(3840, 2160)).toEqual({ width: 1280, height: 720 });
  });

  it("uses the longer edge, so a portrait display is limited by its height", () => {
    expect(fitLongEdge(1440, 2560)).toEqual({ width: 720, height: 1280 });
  });

  it("never scales up a display already smaller than the limit", () => {
    expect(fitLongEdge(1024, 768)).toEqual({ width: 1024, height: 768 });
  });

  it("keeps an odd ratio to whole pixels, never below one", () => {
    expect(fitLongEdge(2560, 1080)).toEqual({ width: 1280, height: 540 });
    expect(fitLongEdge(100000, 1)).toEqual({ width: 1280, height: 1 });
  });

  it("refuses a display that reports nonsense", () => {
    expect(fitLongEdge(0, 1080)).toBeNull();
    expect(fitLongEdge(1920, -1)).toBeNull();
    expect(fitLongEdge(Number.NaN, 1080)).toBeNull();
  });

  it("the limit is 1280", () => {
    expect(SCREENSHOT_LONG_EDGE).toBe(1280);
  });
});

describe("screenshotBytes and isUsableScreenshot", () => {
  it("counts decoded bytes, not base64 characters", () => {
    expect(screenshotBytes(SHOT)).toBe(4); // "ABCD"
    expect(screenshotBytes({ ...SHOT, base64: "QUJD" })).toBe(3);
    expect(screenshotBytes(null)).toBe(0);
  });

  it("rejects an empty or sizeless picture", () => {
    expect(isUsableScreenshot(SHOT)).toBe(true);
    expect(isUsableScreenshot({ ...SHOT, base64: "" })).toBe(false);
    expect(isUsableScreenshot({ ...SHOT, width: 0 })).toBe(false);
    expect(isUsableScreenshot(null)).toBe(false);
  });
});

describe("ScreenshotSlot", () => {
  it("hands the capture to the first take, and nothing to the second", async () => {
    const slot = new ScreenshotSlot();
    slot.begin(() => later(5, SHOT));
    expect(await slot.take()).toEqual(SHOT);
    expect(await slot.take()).toBeNull();
  });

  it("a take with no press behind it is null", async () => {
    expect(await new ScreenshotSlot().take()).toBeNull();
  });

  it("a new press replaces the picture waiting from the last one", async () => {
    const slot = new ScreenshotSlot();
    slot.begin(() => later(1, { ...SHOT, base64: "T0xE" }));
    slot.begin(() => later(1, SHOT));
    expect(await slot.take()).toEqual(SHOT);
  });

  it("a capture that hangs becomes null at the bound", async () => {
    vi.useFakeTimers();
    const slot = new ScreenshotSlot(1500);
    slot.begin(() => new Promise<Screenshot | null>(() => {}));
    const taken = slot.take();
    await vi.advanceTimersByTimeAsync(1499);
    let settled = false;
    void taken.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await taken).toBeNull();
  });

  it("a capture that throws, rejects or returns an empty picture becomes null", async () => {
    const slot = new ScreenshotSlot();
    slot.begin(() => {
      throw new Error("no capturer");
    });
    expect(await slot.take()).toBeNull();
    slot.begin(() => Promise.reject(new Error("denied")));
    expect(await slot.take()).toBeNull();
    slot.begin(() => Promise.resolve({ ...SHOT, base64: "" }));
    expect(await slot.take()).toBeNull();
  });

  it("clear drops what was waiting", async () => {
    const slot = new ScreenshotSlot();
    slot.begin(() => later(1, SHOT));
    slot.clear();
    expect(await slot.take()).toBeNull();
  });
});

describe("startScreenshot", () => {
  it("with the setting off, the capture function is never called and anything waiting goes", async () => {
    const slot = new ScreenshotSlot();
    slot.begin(() => later(1, SHOT));
    const capture = vi.fn(() => later(1, SHOT));
    startScreenshot(slot, () => false, capture);
    expect(capture).not.toHaveBeenCalled();
    expect(await slot.take()).toBeNull();
  });

  it("with it on, one capture starts", async () => {
    const slot = new ScreenshotSlot();
    const capture = vi.fn(() => later(1, SHOT));
    startScreenshot(slot, () => true, capture);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(await slot.take()).toEqual(SHOT);
  });
});

describe("pickScreenSource", () => {
  const a = { display_id: "111", name: "Screen 1" };
  const b = { display_id: "222", name: "Screen 2" };

  it("joins on display_id", () => {
    expect(pickScreenSource([a, b], 222)).toBe(b);
    expect(pickScreenSource([a, b], "111")).toBe(a);
  });

  it("takes a lone screen that reports no id", () => {
    const lone = { display_id: "", name: "Entire screen" };
    expect(pickScreenSource([lone], 999)).toBe(lone);
  });

  it("with several screens and no match, takes none rather than the wrong monitor", () => {
    expect(pickScreenSource([a, b], 333)).toBeNull();
    expect(pickScreenSource([{ display_id: "", name: "1" }, { display_id: "", name: "2" }], 1)).toBeNull();
    expect(pickScreenSource([], 1)).toBeNull();
  });
});

describe("captureContext and the screenshot", () => {
  const context = { selectedText: "clip", activeApp: null, activeWindowTitle: "Notepad" };

  it("puts the press's picture in the context and its size, not its content, in planning", async () => {
    const shell = new MockShell({ context, screenshot: SHOT });
    shell.beginScreenCapture();
    const captured = await captureContext(shell, new UnavailableGmail(), {
      screen: () => shell.takeScreenshot(),
    });
    expect(captured.context.screen).toEqual(SHOT);
    expect(captured.planning.screenBytes).toBe(4);
    expect(JSON.stringify(captured.planning)).not.toContain(SHOT.base64);
    expect(shell.screenCaptures).toBe(1);
  });

  it("waits for a capture still in flight (the fake takes 30 ms)", async () => {
    const shell = new MockShell({ context, screenshot: SHOT, screenshotDelayMs: 30 });
    shell.beginScreenCapture();
    const captured = await captureContext(shell, new UnavailableGmail(), {
      screen: () => shell.takeScreenshot(),
    });
    expect(captured.context.screen).toEqual(SHOT);
  });

  it("with the setting off, nothing is captured and the context has no screen key at all", async () => {
    const shell = new MockShell({ context, screenshot: SHOT, seeScreen: () => false });
    shell.beginScreenCapture();
    const captured = await captureContext(shell, new UnavailableGmail(), {
      screen: () => shell.takeScreenshot(),
    });
    expect(shell.screenCaptures).toBe(0);
    expect("screen" in captured.context).toBe(false);
    expect(captured.planning.screenBytes).toBe(0);
  });

  it("a failed capture leaves the rest of the context intact", async () => {
    const shell = new MockShell({ context, screenshot: null });
    shell.beginScreenCapture();
    const captured = await captureContext(shell, new UnavailableGmail(), {
      screen: () => shell.takeScreenshot(),
    });
    expect("screen" in captured.context).toBe(false);
    expect(captured.context.selectedText).toBe("clip");
  });

  it("a screen source that throws does not fail the capture", async () => {
    const shell = new MockShell({ context });
    const captured = await captureContext(shell, new UnavailableGmail(), {
      screen: () => Promise.reject(new Error("boom")),
    });
    expect("screen" in captured.context).toBe(false);
  });

  it("the next instruction never gets the last one's picture", async () => {
    const shell = new MockShell({ context, screenshot: SHOT });
    shell.beginScreenCapture();
    await captureContext(shell, new UnavailableGmail(), { screen: () => shell.takeScreenshot() });
    const second = await captureContext(shell, new UnavailableGmail(), { screen: () => shell.takeScreenshot() });
    expect("screen" in second.context).toBe(false);
  });
});
