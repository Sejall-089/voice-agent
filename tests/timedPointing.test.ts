import { describe, expect, it } from "vitest";
import { timedChooser, timedElements } from "../src/main/uia/timedPointing.ts";
import { ChooserError, ElementNotFoundError } from "../src/core/errors.ts";
import type { FrontAppFacts } from "../src/core/screen/frontApp.ts";
import type { FileSelection, FrontKind, PageRead,
  Candidate,
  ChoiceResult,
  ElementChooser,
  ElementSurface,
  NativeRect,
  TargetCheck,
  WindowElements,
  WindowProbe,
} from "../src/core/types.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";

// WHERE POINTING SPENDS ITS TIME (taskbar pointing, live finding 1.2).
//
// 1.2 took 41.3 s, planning 1.9 of it, and nothing said which stage held the rest: the window
// read (a settle loop of probes and enumerates, each enumerate allowed 20 s), the taskbar read,
// the chooser, or the re-checks. These wrappers time every call the planner makes and log one
// line each: the stage, its milliseconds, a count. Durations and counts only; no control name,
// window title or error message is logged (an API error's message can quote a key).
//
// The fakes are async and charge their time to an injected clock (CLAUDE.md, M16.9 and M25), and
// a failing fake throws the type the real one throws (M16.7): ElementNotFoundError from the
// reader, ChooserError from the chooser.

class Clock {
  t = 1_000;
  now = (): number => this.t;
}

const WINDOW: WindowElements = {
  windowTitle: "Secret Project - Visual Studio Code",
  windowClass: "Chrome_WidgetWin_1",
  windowRect: { x: 0, y: 0, width: 1920, height: 1008 },
  elements: [
    { name: "File", controlType: "MenuItem", rect: { x: 3, y: 3, width: 40, height: 30 }, enabled: true, offscreen: false },
    { name: "Edit", controlType: "MenuItem", rect: { x: 45, y: 3, width: 40, height: 30 }, enabled: true, offscreen: false },
  ] as WindowElements["elements"],
};

function surface(
  clock: Clock,
  costs: Partial<Record<keyof ElementSurface, number>>,
  fail?: Error,
  inner: NativeRect | null = null,
): ElementSurface {
  const after = async <T>(stage: keyof ElementSurface, value: T): Promise<T> => {
    await Promise.resolve();
    clock.t += costs[stage] ?? 0;
    if (fail) throw fail;
    return value;
  };
  return {
    probe: () => after<WindowProbe>("probe", { count: 412, windowClass: "Chrome_WidgetWin_1" }),
    enumerate: () => after("enumerate", WINDOW),
    readTaskbar: () => after<WindowElements | null>("readTaskbar", null),
    verifyTarget: () => after<TargetCheck>("verifyTarget", { stillCurrent: true, rect: WINDOW.windowRect }),
    readInner: () => after<NativeRect | null>("readInner", inner),
    readPage: () => after<PageRead>("readPage", PAGE_READ),
    selectedFile: () => after<FileSelection>("selectedFile", SELECTION),
    frontKind: () => after<FrontKind>("frontKind", "explorer"),
    fileAt: () => after<FileSelection>("fileAt", { kind: "file", path: "D:\\SECRET-FOLDER\\Picked notes.TXT", bytes: 412, how: "chosen" }),
    frontApp: () => after<FrontAppFacts | null>("frontApp", APP_FACTS),
  };
}

// M44 F8. A Store app's frame with the app inside it; its name stands in for what the log must never carry.
const APP_FACTS: FrontAppFacts = {
  own: { process: "ApplicationFrameHost", description: "Application Frame Host", product: "Microsoft Windows" },
  hosted: { process: "CalculatorApp", description: "Calculator", product: "Microsoft Calculator" },
};

// M43c. A selection whose name and folder stand in for what must never be logged.
const SELECTION: FileSelection = { kind: "file", path: "C:\\Users\\sejal\\SECRET-FOLDER\\SECRET-NAME.pdf", bytes: 270684, how: "tab-top" };

// M43b. A page the size of the recon's Brave article, with its text and address standing in for
// what must never be logged.
const PAGE_READ: PageRead = {
  kind: "page",
  text: "SECRET-PAGE-TEXT ".repeat(420),
  address: "mail.google.com/mail/u/0/#inbox/SECRET-ID",
  truncated: false,
  waitedMs: 600,
};

const CANDIDATES = [{ number: 1 }, { number: 2 }, { number: 3 }] as unknown as Candidate[];

describe("timing the window reader (finding 1.2)", () => {
  it("logs each call with its duration and a count, and returns what the reader returned", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const timed = timedElements(surface(clock, { probe: 95, enumerate: 18_400, readTaskbar: 120, verifyTarget: 40 }), clock.now, (l) => lines.push(l));

    expect(await timed.probe()).toEqual({ count: 412, windowClass: "Chrome_WidgetWin_1" });
    expect(await timed.enumerate()).toBe(WINDOW);
    expect(await timed.readTaskbar()).toBeNull();
    expect((await timed.verifyTarget()).stillCurrent).toBe(true);

    expect(lines).toEqual([
      // M39 live pass 2: the class too (never the title), so a read of the wrong window shows.
      "[pointing] probe 95 ms (412 elements, Chrome_WidgetWin_1)",
      "[pointing] enumerate 18400 ms (2 elements)",
      "[pointing] taskbar read 120 ms (none)",
      "[pointing] check 40 ms",
    ]);
  });

  it("never logs a window title or a control name", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const timed = timedElements(surface(clock, { enumerate: 10 }), clock.now, (l) => lines.push(l));
    await timed.enumerate();
    expect(lines.join("\n")).not.toMatch(/Secret Project|File|Edit/);
  });

  // M39i. The inner read is logged by size only: what was found inside, and in what. The re-watch
  // reads "nothing inside" to tell the icon rule from the word.
  it("logs the inner read by sizes, never the control's name", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const control = { name: "View", controlType: "MenuItem", rect: { x: 587, y: 166, width: 75, height: 48 } };
    const found = timedElements(surface(clock, { readInner: 30 }, undefined, { x: 602, y: 176, width: 45, height: 28 }), clock.now, (l) => lines.push(l));
    expect(await found.readInner(control)).toEqual({ x: 602, y: 176, width: 45, height: 28 });
    const none = timedElements(surface(clock, { readInner: 20 }), clock.now, (l) => lines.push(l));
    expect(await none.readInner({ ...control, name: "Settings", rect: { x: 1673, y: 166, width: 45, height: 48 } })).toBeNull();
    expect(lines).toEqual([
      "[pointing] inner read 30 ms (45x28 inside 75x48)",
      "[pointing] inner read 20 ms (nothing inside the 45x48 control)",
    ]);
    expect(lines.some((line) => line.includes("View") || line.includes("Settings"))).toBe(false);
  });

  it("a failed call is logged with its duration and refusal, and the SAME error is rethrown", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const error = new ElementNotFoundError("unreadable", "Reading that window's controls took too long.");
    const timed = timedElements(surface(clock, { enumerate: 20_000 }, error), clock.now, (l) => lines.push(l));

    await expect(timed.enumerate()).rejects.toBe(error);
    expect(lines).toEqual(["[pointing] enumerate failed after 20000 ms (unreadable)"]);
    expect(lines[0]).not.toContain("too long");
  });
});

describe("timing the chooser (finding 1.2)", () => {
  it("logs the call, forwards EVERY argument, and returns the answer", async () => {
    // M36: a call-counting wrapper once dropped the image and the earlier turns.
    const clock = new Clock();
    const lines: string[] = [];
    const seen: unknown[][] = [];
    const inner: ElementChooser = {
      choose: async (...args) => {
        seen.push(args);
        await Promise.resolve();
        clock.t += 2_100;
        return { kind: "picked", number: 2, say: "Click it." } satisfies ChoiceResult;
      },
    };
    const screen = { base64: "AAAA", mediaType: "image/jpeg" } as unknown as Screenshot;
    const timed = timedChooser(inner, clock.now, (l) => lines.push(l));

    const answer = await timed.choose(CANDIDATES, "the clock", "Secret Project", screen, "where's the clock?", true);

    expect(answer).toEqual({ kind: "picked", number: 2, say: "Click it." });
    expect(seen).toEqual([[CANDIDATES, "the clock", "Secret Project", screen, "where's the clock?", true]]);
    expect(lines).toEqual(["[pointing] chooser 2100 ms (3 candidates)"]);
  });

  it("a chooser failure is logged by its reason only, and the SAME error is rethrown", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const error = new ChooserError("unreachable", "The model call failed: 401 Incorrect API key provided: sk-abc…");
    const inner: ElementChooser = {
      choose: async () => {
        await Promise.resolve();
        clock.t += 30_000;
        throw error;
      },
    };
    const timed = timedChooser(inner, clock.now, (l) => lines.push(l));

    await expect(timed.choose(CANDIDATES, "x", "y")).rejects.toBe(error);
    expect(lines).toEqual(["[pointing] chooser failed after 30000 ms (unreachable)"]);
    expect(lines[0]).not.toContain("sk-");
  });
});

describe("timing the page read (M43b)", () => {
  it("logs the read's length, its cut and its wait, and never the text or the address", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const timed = timedElements(surface(clock, { readPage: 240 }), clock.now, (l) => lines.push(l));
    const page = await timed.readPage(60_000);
    expect(page).toBe(PAGE_READ);
    expect(lines).toEqual(["[pointing] page read 240 ms (7140 characters, waited 600 ms)"]);
    expect(lines.join(" ")).not.toContain("SECRET");
    expect(lines.join(" ")).not.toContain("mail.google");
  });

  it("logs a missing page with its reason", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const inner = surface(clock, {});
    const none: PageRead = { kind: "none", why: "not-ready", waitedMs: 3010 };
    const timed = timedElements({ ...inner, readPage: () => Promise.resolve(none) }, clock.now, (l) => lines.push(l));
    expect(await timed.readPage(60_000)).toBe(none);
    expect(lines).toEqual(["[pointing] page read 0 ms (no page: not-ready, waited 3010 ms)"]);
  });
});

describe("timing the file selection and the window kind (M43c)", () => {
  it("logs the extension, the size and which way the window was read; never the name or the folder", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    const timed = timedElements(surface(clock, { selectedFile: 80 }), clock.now, (l) => lines.push(l));
    await timed.selectedFile();
    expect(lines).toEqual(["[pointing] file selection 80 ms (.pdf, 270684 bytes, tab-top)"]);
    expect(lines.join(" ")).not.toMatch(/SECRET|sejal|Users/);
  });

  it("logs a refusal's reason and the window kind", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    await timedElements(surface(clock, { frontKind: 3 }), clock.now, (l) => lines.push(l)).frontKind();
    expect(lines).toEqual(["[pointing] window kind 3 ms (explorer)"]);
  });

  it("M43c part 2: a file picked in the dialog is logged the same way, as 'chosen file', never by name", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    await timedElements(surface(clock, { fileAt: 40 }), clock.now, (l) => lines.push(l)).fileAt("D:\\SECRET-FOLDER\\Picked notes.TXT");
    expect(lines).toEqual(["[pointing] chosen file 40 ms (.txt, 412 bytes, chosen)"]);
    expect(lines.join(" ")).not.toMatch(/SECRET|Picked/);
  });

  it("M44 F8: the app in front is logged as 'named' or 'none', never by its name", async () => {
    const clock = new Clock();
    const lines: string[] = [];
    await timedElements(surface(clock, { frontApp: 7 }), clock.now, (l) => lines.push(l)).frontApp();
    expect(lines).toEqual(["[pointing] app in front 7 ms (named)"]);
    expect(lines.join(" ")).not.toMatch(/Calculator/);
  });
});
