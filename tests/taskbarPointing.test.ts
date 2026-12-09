import { describe, expect, it } from "vitest";
import { Planner } from "../src/core/planner.ts";
import { buildRegistry } from "../src/core/registry.ts";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { buildCandidates, cleanName } from "../src/core/screen/elements.ts";
import { CHOOSE_CONTROL_SYSTEM, renderChooseRequest, TASKBAR_UNREADABLE_LINE } from "../src/core/screen/prompt.ts";
import { resolveChoice } from "../src/core/screen/resolve.ts";
import { sameButtonStill, taskbarCandidates, taskbarPosition, taskbarShortName } from "../src/core/screen/taskbar.ts";
import { ElementNotFoundError } from "../src/core/errors.ts";
import { CANNOT_POINT_HERE, TASKBAR_UNREADABLE } from "../src/core/tools/pointAt.ts";
import { parseTrayLine, readTaskbarThrough } from "../src/main/uia/WindowsElements.ts";
import { FakeLLM } from "./FakeLLM.ts";
import { FakeScreen, RECON_DISPLAY } from "./FakeScreen.ts";
import { FakeChooser } from "./FakeChooser.ts";
import { FakeElements, TASKBAR, TREES, taskbarRenamed, taskbarShifted } from "./FakeElements.ts";
import type { CapturedContext, Candidate, ElementChooser, WindowElements } from "../src/core/types.ts";

// Taskbar pointing (after M37). Sejal's M37 live pass, on the desktop: "point out the Bluetooth
// icon" answered "I can't point inside this window yet". M16 scoped pointing to the foreground
// window; the taskbar is a window of its own. These tests run on her taskbar as the recon read it
// (tests/fixtures/uia/taskbar.json).

const bar = (): Candidate[] => taskbarCandidates(TASKBAR, RECON_DISPLAY, 1);
const named = (list: readonly Candidate[], start: string): Candidate =>
  list.find((c) => c.name.startsWith(start))!;

// ---------------------------------------------------------------------------
describe("the taskbar's candidates", () => {
  it("keeps the 19 named, distinct buttons of her taskbar, marked as the taskbar's", () => {
    const list = bar();
    expect(list.map((c) => c.name.split(" ")[0])).toEqual([
      "Widgets", "26°C", "Start", "Search", "Task", "Chromium", "File", "Claude", "Brave",
      "WhatsApp", "53", "Show", "Tray", "Network", "Volume", "Power", "Clock", "Show", "Running",
    ]);
    expect(list.every((c) => c.surface === "taskbar")).toBe(true);
  });

  it("numbers on from the window's controls", () => {
    const list = taskbarCandidates(TASKBAR, RECON_DISPLAY, 27);
    expect(list[0]!.number).toBe(27);
    expect(list.map((c) => c.number)).toEqual(Array.from({ length: 19 }, (_, i) => 27 + i));
  });

  it("names each place on the strip: Start in the middle (Windows 11 centres it), the clock at the right end", () => {
    const list = bar();
    expect(named(list, "Widgets").position).toBe("left end");
    expect(named(list, "Start").position).toBe("middle");
    expect(named(list, "Clock").position).toBe("right end");
    expect(named(list, "Show Desktop").position).toBe("right end");
  });

  it("a taskbar standing on its side gets top and bottom ends", () => {
    const side = { x: 0, y: 0, width: 72, height: 1008 };
    expect(taskbarPosition({ x: 0, y: 10, width: 72, height: 60 }, side)).toBe("top end");
    expect(taskbarPosition({ x: 0, y: 940, width: 72, height: 60 }, side)).toBe("bottom end");
    expect(taskbarPosition({ x: 0, y: 480, width: 72, height: 60 }, side)).toBe("middle");
  });

  it("puts every name on one line without invisible marks", () => {
    const clock = named(bar(), "Clock");
    // As read: "Clock 6:15 PM", a newline, then the date with a U+200E mark before each part.
    const lrm = String.fromCharCode(0x200e);
    expect(TASKBAR.elements.some((e) => e.name.includes(lrm) && e.name.includes("\n"))).toBe(true);
    expect(clock.name).toBe("Clock 6:15 PM 12/6/2026");
    expect(bar().every((c) => !c.name.includes(lrm) && !/[\r\n]/.test(c.name))).toBe(true);
    expect(cleanName(`a${String.fromCharCode(0x2066)}b${String.fromCharCode(0x202e)}c`)).toBe("abc");
    expect(cleanName("Tray Input\r\nUS\r\n\r\nTo switch")).toBe("Tray Input US To switch");
  });

  it("an auto-hidden taskbar (slid off the bottom edge) gives no buttons at all", () => {
    const hidden: WindowElements = {
      ...TASKBAR,
      windowRect: { ...TASKBAR.windowRect, y: 1076 },
      elements: TASKBAR.elements.map((e) => ({ ...e, rect: { ...e.rect, y: e.rect.y + 68 } })),
    };
    expect(taskbarCandidates(hidden, RECON_DISPLAY, 1)).toEqual([]);
  });

  // QUEUED FINDING (fixed 2026-12-07): with the Start menu open, one read of Shell_TrayWnd came
  // back with 495 controls in 390 ms (scripts/taskbar-watch.ps1): the menu's own entries, on the
  // display but above the taskbar. Only what lies inside the taskbar's own rect is the taskbar.
  it("an element outside the taskbar's own rect (the Start menu, open) is not a taskbar button", () => {
    const withMenu: WindowElements = {
      ...TASKBAR,
      elements: [
        ...TASKBAR.elements,
        { name: "Settings", controlType: "ListItem", rect: { x: 700, y: 400, width: 120, height: 90 }, enabled: true, offscreen: false, focusable: true, automationId: "" },
        // The menu's power button, just above the taskbar: inside the window filter's 24 px slack
        // (core/screen/elements.ts WINDOW_EDGE_SLACK), so that filter alone keeps it.
        { name: "Power", controlType: "Button", rect: { x: 1150, y: 964, width: 40, height: 40 }, enabled: true, offscreen: false, focusable: true, automationId: "PowerButton" },
      ] as WindowElements["elements"],
    };
    const list = taskbarCandidates(withMenu, RECON_DISPLAY, 1);
    expect(list.some((c) => c.name === "Settings")).toBe(false);
    expect(list.some((c) => c.name === "Power")).toBe(false);
    expect(list).toEqual(bar());
  });

  it("a button partly off the display is left out, its neighbours kept", () => {
    const list = taskbarCandidates(taskbarShifted(10), RECON_DISPLAY, 1);
    // Show Desktop at 1912..1930 now runs past 1920; the clock (1811..1906) still fits.
    expect(list.some((c) => c.name === "Show Desktop")).toBe(false);
    expect(list.some((c) => c.name.startsWith("Clock"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("is the chosen button still where it was?", () => {
  const volume = (): Candidate => named(bar(), "Volume");

  it("yes, on an identical re-read", () => {
    expect(sameButtonStill(volume(), TASKBAR, TASKBAR)).toBe(true);
  });

  it("yes, when the clock has ticked and the volume changed: names carry live values", () => {
    const later = taskbarRenamed((n) => n.replace("6:15", "6:16").replace("88%", "90%"));
    expect(sameButtonStill(named(bar(), "Clock"), TASKBAR, later)).toBe(true);
    expect(sameButtonStill(volume(), TASKBAR, later)).toBe(true);
  });

  it("no, when the buttons moved (an app opened)", () => {
    expect(sameButtonStill(volume(), TASKBAR, taskbarShifted(66))).toBe(false);
    expect(sameButtonStill(named(bar(), "Brave"), TASKBAR, taskbarShifted(66))).toBe(false);
  });

  it("no, when another app's button now sits where Brave's was", () => {
    // Brave and WhatsApp swap places; Brave's old rect now holds WhatsApp's id.
    const swapped: WindowElements = {
      ...TASKBAR,
      elements: TASKBAR.elements.map((e) =>
        e.automationId === "Appid: Brave"
          ? { ...e, rect: { ...e.rect, x: 1159 } }
          : e.automationId.startsWith("Appid: 5319275A.WhatsApp")
            ? { ...e, rect: { ...e.rect, x: 1093 } }
            : e,
      ),
    };
    expect(sameButtonStill(named(bar(), "Brave"), TASKBAR, swapped)).toBe(false);
  });

  it("no, when the taskbar could not be read again", () => {
    expect(sameButtonStill(volume(), TASKBAR, null)).toBe(false);
  });

  // QUEUED FINDING, "changed" with both reads at 33 (fixed 2026-12-07). Every tray icon shares the
  // AutomationId "SystemTrayIcon", so the identity fell back to the name's FIRST WORD, and "Show
  // Hidden Icons" and "Show Desktop" are both "show": two matches on every re-read, so a pick of
  // either was ALWAYS refused as "changed". scripts/taskbar-diff-recon.ps1 saw "name:show matches
  // 2 buttons" on 39 reads of 39. Precondition asserted, so the test cannot pass by accident.
  it("yes, for Show Hidden Icons and Show Desktop, which share their id AND their first word", () => {
    const hidden = named(bar(), "Show Hidden");
    const desktop = named(bar(), "Show Desktop");
    const tray = TASKBAR.elements.filter((e) => e.automationId === "SystemTrayIcon");
    expect(tray.filter((e) => e.name.startsWith("Show ")).length).toBe(2);
    expect(sameButtonStill(hidden, TASKBAR, TASKBAR)).toBe(true);
    expect(sameButtonStill(desktop, TASKBAR, TASKBAR)).toBe(true);
  });

  it("and still no for either when the tray shifted", () => {
    expect(sameButtonStill(named(bar(), "Show Hidden"), TASKBAR, taskbarShifted(-42))).toBe(false);
    expect(sameButtonStill(named(bar(), "Show Desktop"), TASKBAR, taskbarShifted(-42))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe("what the chooser is shown", () => {
  const notepad = buildCandidates(TREES["notepad"]!);
  const both = [...notepad, ...taskbarCandidates(TASKBAR, RECON_DISPLAY, notepad.length + 1)];

  it("the window's controls, then the taskbar's as their own block, numbered on", () => {
    const text = renderChooseRequest(both, "the volume", "Advice.txt - Notepad");
    const lines = text.split("\n");
    const header = lines.indexOf("Taskbar (at the bottom of the screen, not part of the window):");
    expect(header).toBeGreaterThan(lines.indexOf("Controls:"));
    expect(lines[header + 1]).toBe('27. "Widgets 31°C Sunny" (Button, left end)');
    expect(text).toContain('41. "Volume Speakers (Realtek(R) Audio): 88%" (Button, right end)');
    // Every File-menu line is still above the taskbar block.
    expect(lines.findIndex((l) => l.includes('"File"'))).toBeLessThan(header);
  });

  it("with no taskbar, the request is exactly what it was before", () => {
    const text = renderChooseRequest(notepad, "the File menu", "Advice.txt - Notepad");
    expect(text).not.toContain("Taskbar");
    expect(text.split("\n").slice(0, 3)).toEqual(["Window: Advice.txt - Notepad", "", "Controls:"]);
  });

  it("an unreadable window says so, above the taskbar", () => {
    const text = renderChooseRequest(bar(), "bluetooth", "the window in front");
    expect(text).toContain("Its controls could not be read just now.");
    expect(text).not.toContain("Controls:");
    expect(text).toContain('15. "Volume');
  });
});

// ---------------------------------------------------------------------------
describe("the gate, with both blocks", () => {
  const search = (surface?: "taskbar"): Candidate => ({
    number: surface ? 2 : 1,
    name: "Search",
    controlType: "Button",
    position: "middle",
    enabled: true,
    rect: { x: surface ? 763 : 900, y: surface ? 1008 : 400, width: 65, height: 72 },
    ...(surface ? { surface } : {}),
  });

  it("a window's Search and the taskbar's Search are not twins: the block told them apart", () => {
    const list = [search(), search("taskbar")];
    expect(resolveChoice(list, { kind: "picked", number: 2 }, "search", "Explorer").surface).toBe("taskbar");
  });

  it("nothing found: the sentence says the taskbar was looked at too", () => {
    const list = [search(), search("taskbar")];
    try {
      resolveChoice(list, { kind: "none" }, "the bin", "Explorer");
      expect.unreachable();
    } catch (error) {
      expect((error as ElementNotFoundError).message).toBe(
        'I couldn\'t find "the bin" among the 2 controls I can see in Explorer and on the taskbar.',
      );
    }
  });
});

// ---------------------------------------------------------------------------
describe("the reader's TRAY reply", () => {
  it("parses a taskbar, 'none', and refuses anything else", () => {
    const b64 = Buffer.from(JSON.stringify({ windowTitle: "", windowClass: "Shell_TrayWnd", windowRect: { x: 0, y: 1008, width: 1920, height: 72 }, elements: [] }), "utf8").toString("base64");
    expect(parseTrayLine(`TRAY ${b64}`)).toEqual({
      windowTitle: "",
      windowClass: "Shell_TrayWnd",
      windowRect: { x: 0, y: 1008, width: 1920, height: 72 },
      elements: [],
    });
    expect(parseTrayLine("TRAY none")).toBeNull();
    expect(parseTrayLine("ERR uia-failed")).toBeUndefined();
    expect(parseTrayLine(`ENUM ${b64}`)).toBeUndefined();
  });
});

// THE EMPTY TASKBAR, READ ANOTHER WAY (finding 3.2, 2026-12-07). After Start or Search opens,
// Shell_TrayWnd's tree reads empty, once for 241 s, while its content window
// (DesktopWindowContentBridge) still reads every button. The host's TRAYKID reads that window;
// readTaskbarThrough decides when. The fake host answers from literal lines, as the real one
// would, and records what it was asked.
describe("reading an empty taskbar through its content window", () => {
  const payload = (elements: unknown[]): string =>
    Buffer.from(
      JSON.stringify({ windowTitle: "", windowClass: "Shell_TrayWnd", windowRect: { x: 0, y: 1008, width: 1920, height: 72 }, elements }),
      "utf8",
    ).toString("base64");
  const BRAVE = { name: "Brave - 1 running window", controlType: "Button", rect: { x: 1093, y: 1008, width: 66, height: 72 }, enabled: true, offscreen: false, focusable: true, automationId: "Appid: Brave" };
  const host = (replies: Record<string, string | Error>) => {
    const asked: string[] = [];
    const ask = async (command: string): Promise<string> => {
      asked.push(command);
      await Promise.resolve();
      const reply = replies[command];
      if (reply instanceof Error) throw reply;
      return reply ?? "ERR unknown-command";
    };
    return { ask, asked };
  };

  it("a taskbar with buttons is used as read, and the content window is never asked", async () => {
    const { ask, asked } = host({ TRAY: `TRAY ${payload([BRAVE])}` });
    const read = await readTaskbarThrough(ask);
    expect(read.taskbar?.elements).toHaveLength(1);
    expect(read.fallback).toBe("not needed");
    expect(asked).toEqual(["TRAY"]);
  });

  it("an EMPTY taskbar is read again through its content window, and that read is used", async () => {
    const { ask, asked } = host({ TRAY: `TRAY ${payload([])}`, TRAYKID: `TRAY ${payload([BRAVE])}` });
    const read = await readTaskbarThrough(ask);
    expect(asked).toEqual(["TRAY", "TRAYKID"]);
    expect(read.fallback).toBe("used");
    expect(read.taskbar?.elements.map((e) => e.automationId)).toEqual(["Appid: Brave"]);
    // The taskbar's own rect, so positions and the display are worked out as before.
    expect(read.taskbar?.windowRect).toEqual({ x: 0, y: 1008, width: 1920, height: 72 });
  });

  it("both empty: the empty read is returned, so pointAt says it can't be read just now", async () => {
    const { ask } = host({ TRAY: `TRAY ${payload([])}`, TRAYKID: `TRAY ${payload([])}` });
    const read = await readTaskbarThrough(ask);
    expect(read.taskbar).not.toBeNull();
    expect(read.taskbar?.elements).toEqual([]);
    expect(read.fallback).toBe("empty");
  });

  it("a content window that is missing, errs or fails never breaks the read", async () => {
    // And each says which way it went (R.3's first try ended "0 controls" with no way to tell).
    const cases: [string | Error, string][] = [
      ["TRAY none", "none"],
      ["ERR uia-failed", "failed"],
      [new Error("host timed out"), "failed"],
    ];
    for (const [second, fallback] of cases) {
      const { ask } = host({ TRAY: `TRAY ${payload([])}`, TRAYKID: second });
      const read = await readTaskbarThrough(ask);
      expect(read.taskbar?.elements).toEqual([]);
      expect(read.fallback).toBe(fallback);
    }
  });

  it("no taskbar, or an unreadable reply, is passed on as before without a second ask", async () => {
    for (const first of ["TRAY none", "ERR uia-failed"]) {
      const { ask, asked } = host({ TRAY: first, TRAYKID: `TRAY ${payload([BRAVE])}` });
      const read = await readTaskbarThrough(ask);
      expect(read.taskbar).toBe(first === "TRAY none" ? null : undefined);
      expect(read.line).toBe(first);
      expect(asked).toEqual(["TRAY"]);
    }
  });
});

// ---------------------------------------------------------------------------
// THE WHOLE PIPELINE, from the planner, against fakes.
// ---------------------------------------------------------------------------
const NO_CONTEXT: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: null };
const SAY = "Bluetooth is usually in Quick Settings.";

interface Wiring {
  trees?: WindowElements[];
  probeCounts?: number[];
  taskbar?: (WindowElements | null)[];
  failTaskbar?: Error;
  chooser: ElementChooser;
  switchedAway?: boolean;
  say?: string;
}

async function run(wiring: Wiring) {
  const shell = new MockShell({ context: NO_CONTEXT });
  const screen = new FakeScreen();
  const elements = new FakeElements({
    trees: wiring.trees ?? [TREES["notepad"]!],
    ...(wiring.probeCounts ? { probeCounts: wiring.probeCounts } : {}),
    ...(wiring.taskbar ? { taskbar: wiring.taskbar } : {}),
    ...(wiring.failTaskbar ? { failTaskbar: wiring.failTaskbar } : {}),
    ...(wiring.switchedAway ? { switchedAway: true } : {}),
  });
  const llm = new FakeLLM({
    kind: "tool",
    name: "pointAt",
    input: wiring.say === undefined ? { target: "it" } : { target: "it", say: wiring.say },
  });
  const planner = new Planner(
    llm,
    shell,
    buildRegistry({ gmail: false, pointing: true }),
    new NoopMemoryResolver(),
    new InMemoryActionLog(),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    screen,
    elements,
    wiring.chooser,
    async () => {},
  );
  const outcome = await planner.run("where is it?");
  return { outcome, screen, elements, chooser: wiring.chooser as FakeChooser };
}

// Volume, native 1705,1008 36x72, on the 1.5x display: 1137,672 24x48 DIP.
const VOLUME_DIP = { x: 1137, y: 672, width: 24, height: 48 };
const VOLUME = "Volume Speakers (Realtek(R) Audio): 88%";
// What is said and drawn for it (finding 1.1): the name without its live value.
const VOLUME_SAID = "Volume Speakers";

describe("pointing at the taskbar, through the planner", () => {
  it("from Notepad: the marker on the volume button, and the sentence names the taskbar", async () => {
    const { outcome, screen, chooser, elements } = await run({ taskbar: [TASKBAR], chooser: FakeChooser.picking("Volume") });
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe(`Pointing at "${VOLUME_SAID}" — right end of the taskbar.`);
    expect(screen.pointed).toEqual([{ rect: VOLUME_DIP, label: VOLUME_SAID, surface: "taskbar" }]);
    // M39i: the taskbar is not hugged (its boxes were watched centred, 14 of 14): nothing is read
    // inside its button.
    expect(elements.innerReads).toEqual([]);
    // One list: Notepad's 26, then the taskbar's 19.
    expect(chooser.asked[0]!.candidates).toHaveLength(45);
    expect(chooser.asked[0]!.candidates[26]!.number).toBe(27);
    // Only what is said and drawn is shortened (finding 1.1): the chooser saw the whole name.
    expect(chooser.asked[0]!.candidates.map((c) => c.name)).toContain(VOLUME);
  });

  it("the chooser's explanation goes first, as for a window", async () => {
    const { outcome } = await run({ taskbar: [TASKBAR], chooser: FakeChooser.picking_saying("Volume", "Click it, then the Bluetooth tile.") });
    expect(outcome.result).toBe(`Click it, then the Bluetooth tile. Pointing at "${VOLUME_SAID}" — right end of the taskbar.`);
  });

  it("still draws when the user has switched apps: the taskbar did not move", async () => {
    const { outcome, screen, elements } = await run({
      taskbar: [TASKBAR],
      chooser: FakeChooser.picking("Volume"),
      switchedAway: true,
    });
    expect(outcome.status).toBe("ok");
    expect(screen.pointed).toEqual([{ rect: VOLUME_DIP, label: VOLUME_SAID, surface: "taskbar" }]);
    expect(elements.verifications).toBe(0);
  });

  it("a WINDOW pick still refuses when the user switched apps, with the taskbar in the list", async () => {
    const { outcome, screen } = await run({
      taskbar: [TASKBAR],
      chooser: FakeChooser.picking("File"),
      switchedAway: true,
    });
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("switched away");
    expect(screen.pointed).toEqual([]);
  });

  it("refuses, drawing nothing, when the buttons moved before the marker", async () => {
    const { outcome, screen, elements } = await run({
      taskbar: [TASKBAR, taskbarShifted(66)],
      chooser: FakeChooser.picking("Volume"),
    });
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe("The taskbar changed while I was looking — ask me again and I'll read it fresh.");
    expect(screen.pointed).toEqual([]);
    expect(elements.taskbarReads).toBe(2);
  });

  it("draws when only the clock ticked between the two reads", async () => {
    const { outcome, screen } = await run({
      taskbar: [TASKBAR, taskbarRenamed((n) => n.replace("6:15", "6:16"))],
      chooser: FakeChooser.picking("Clock"),
    });
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe('Pointing at "Clock" — right end of the taskbar.');
    expect(screen.pointed).toHaveLength(1);
  });

  it("a taskbar that cannot be read leaves window pointing exactly as it was", async () => {
    const { outcome, screen, chooser } = await run({
      failTaskbar: new ElementNotFoundError("unreadable", "I couldn't read that window's controls just then."),
      chooser: FakeChooser.picking("File"),
    });
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe('Pointing at "File" — top left of Advice.txt - Notepad.');
    expect(screen.pointed).toEqual([{ rect: { x: 3, y: 33, width: 41, height: 32 }, label: "File" }]);
    expect(chooser.asked[0]!.candidates).toHaveLength(26);
  });
});

describe("an unreadable window in front (her desktop case)", () => {
  const bare = { trees: [TREES["claudeBare"]!], probeCounts: [14, 14, 14, 14] };

  it("points at the taskbar instead of refusing", async () => {
    const { outcome, screen, chooser } = await run({ ...bare, taskbar: [TASKBAR], chooser: FakeChooser.picking("Volume") });
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe(`Pointing at "${VOLUME_SAID}" — right end of the taskbar.`);
    expect(outcome.result).not.toContain(CANNOT_POINT_HERE);
    expect(screen.pointed).toEqual([{ rect: VOLUME_DIP, label: VOLUME_SAID, surface: "taskbar" }]);
    // The taskbar alone, numbered from 1, under a title that claims nothing about the window.
    expect(chooser.asked[0]!.candidates).toHaveLength(19);
    expect(chooser.asked[0]!.candidates[0]!.number).toBe(1);
    expect(chooser.asked[0]!.windowTitle).toBe("the window in front");
  });

  it("nothing on the taskbar either: the refusal from before, word for word", async () => {
    const before = await run({ ...bare, chooser: FakeChooser.saying_none() });
    const now = await run({ ...bare, taskbar: [TASKBAR], chooser: FakeChooser.saying_none() });
    expect(now.outcome.status).toBe("refused");
    expect(now.outcome.result).toBe(before.outcome.result);
    expect(now.outcome.result).toContain("can't read the controls");
    expect(now.screen.pointed).toEqual([]);
  });

  it("nothing on the taskbar, with something to say: the explanation and why there is no marker", async () => {
    const { outcome, screen } = await run({ ...bare, taskbar: [TASKBAR], chooser: FakeChooser.saying_none(), say: SAY });
    expect(outcome.result).toBe(`${SAY} ${CANNOT_POINT_HERE}`);
    expect(screen.pointed).toEqual([]);
  });

  it("no taskbar at all: the refusal from before, and the chooser is never asked", async () => {
    const chooser = FakeChooser.picking("Close");
    const { outcome } = await run({ ...bare, chooser });
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("can't read the controls");
    expect(chooser.asked).toHaveLength(0);
  });
});

// A TASKBAR THAT IS THERE BUT READS EMPTY (finding 3.2). Opening Start or Search empties the
// taskbar's whole UI Automation tree for 5-13 s, whatever app is in front
// (scripts/taskbar-watch.ps1, 2026-12-06): the reader then returns the taskbar with NO elements,
// which is what this fixture is. Before the fix that looked like "no taskbar": a taskbar question
// got the window's controls alone, a not-found sentence that never mentioned the taskbar, once a
// pick of a Claude control; and an empty re-read was refused as "the taskbar changed".
const EMPTY_TASKBAR: WindowElements = { ...TASKBAR, elements: [] };

describe("a taskbar that reads empty for now (finding 3.2)", () => {
  it("the chooser is told the taskbar could not be read, under the window's own controls", () => {
    const notepad = buildCandidates(TREES["notepad"]!);
    const text = renderChooseRequest(notepad, "brave", "Advice.txt - Notepad", null, true);
    const lines = text.split("\n");
    expect(lines).toContain(TASKBAR_UNREADABLE_LINE);
    expect(lines.indexOf(TASKBAR_UNREADABLE_LINE)).toBeGreaterThan(lines.indexOf("Controls:"));
    // ...and is told what to do with that.
    expect(CHOOSE_CONTROL_SYSTEM).toContain("If the taskbar could not be read");
  });

  it("not told so when the taskbar was read, or when there is none", () => {
    const notepad = buildCandidates(TREES["notepad"]!);
    expect(renderChooseRequest(notepad, "brave", "Advice.txt - Notepad", null, false)).not.toContain(TASKBAR_UNREADABLE_LINE);
    expect(renderChooseRequest(notepad, "brave", "Advice.txt - Notepad")).not.toContain(TASKBAR_UNREADABLE_LINE);
  });

  it("nothing found: the sentence says the taskbar could not be read, and when to ask again", async () => {
    const { outcome, screen, chooser } = await run({ taskbar: [EMPTY_TASKBAR], chooser: FakeChooser.saying_none() });
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe(
      `I couldn't find "it" among the 26 controls I can see in Advice.txt - Notepad. ${TASKBAR_UNREADABLE}`,
    );
    expect(chooser.asked[0]!.taskbarUnreadable).toBe(true);
    expect(screen.pointed).toEqual([]);
  });

  it("a window question still points at the window", async () => {
    const { outcome, screen } = await run({ taskbar: [EMPTY_TASKBAR], chooser: FakeChooser.picking("File") });
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe('Pointing at "File" — top left of Advice.txt - Notepad.');
    expect(screen.pointed).toHaveLength(1);
  });

  it("an empty RE-read refuses as unreadable for now, not as 'changed', and draws nothing", async () => {
    const { outcome, screen } = await run({ taskbar: [TASKBAR, EMPTY_TASKBAR], chooser: FakeChooser.picking("Volume") });
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe(TASKBAR_UNREADABLE);
    expect(screen.pointed).toEqual([]);
  });

  it("a re-read with the button moved is still 'changed'", async () => {
    const { outcome } = await run({ taskbar: [TASKBAR, taskbarShifted(66)], chooser: FakeChooser.picking("Volume") });
    expect(outcome.result).toBe("The taskbar changed while I was looking — ask me again and I'll read it fresh.");
  });

  it("an auto-hidden taskbar (buttons read, none on screen) is not 'unreadable'", async () => {
    const hidden: WindowElements = {
      ...TASKBAR,
      elements: TASKBAR.elements.map((e) => ({ ...e, rect: { ...e.rect, y: 1076 } })),
    };
    const { outcome, chooser } = await run({ taskbar: [hidden], chooser: FakeChooser.saying_none() });
    expect(chooser.asked[0]!.taskbarUnreadable).toBe(false);
    expect(outcome.result).not.toContain(TASKBAR_UNREADABLE);
  });

  it("on the desktop (window unreadable too): the window's refusal, then the taskbar's", async () => {
    const bare = { trees: [TREES["claudeBare"]!], probeCounts: [14, 14, 14, 14] };
    const before = await run({ ...bare, chooser: FakeChooser.saying_none() });
    const chooser = FakeChooser.picking("Close");
    const { outcome, screen } = await run({ ...bare, taskbar: [EMPTY_TASKBAR], chooser });
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe(`${before.outcome.result} ${TASKBAR_UNREADABLE}`);
    expect(chooser.asked).toHaveLength(0);
    expect(screen.pointed).toEqual([]);
  });

  it("on the desktop with something to say: the explanation and why there is no marker, as before", async () => {
    const bare = { trees: [TREES["claudeBare"]!], probeCounts: [14, 14, 14, 14] };
    const { outcome } = await run({ ...bare, taskbar: [EMPTY_TASKBAR], chooser: FakeChooser.saying_none(), say: SAY });
    expect(outcome.result).toBe(`${SAY} ${CANNOT_POINT_HERE}`);
  });
});

// TOO LONG TO HEAR (live finding 1.1). The sentence and the marker's label read the whole UI
// Automation name: "Pointing at "Volume Speakers (Realtek(R) Audio): 88%"". Taskbar names carry a
// live value after the label (a level, a time, a count of windows), and that value is what makes
// them long. Every name below is one her taskbar reported (tests/fixtures/uia/taskbar.json), after
// cleanName, as the candidate holds it, unless marked. The chooser still sees the full names:
// only what is said and drawn is shortened.
describe("the name said and drawn for a taskbar button (finding 1.1)", () => {
  it.each([
    ["Volume Speakers (Realtek(R) Audio): 88%", "Volume Speakers"],
    ["Clock 6:15 PM 12/6/2026", "Clock"],
    ["Network 304,305,306,307 Internet access", "Network"],
    ["Power Battery status: fully charged 100%", "Power Battery status"],
    ["Widgets 31°C Sunny", "Widgets"],
    ["Tray Input Indicator English (United States) US To switch input methods, press Windows key + space.", "Tray Input Indicator English"],
  ])("a status button loses its value: %s", (name, said) => {
    expect(taskbarShortName(name)).toBe(said);
  });

  it.each([
    ["Brave - 1 running window", "Brave"],
    ["WhatsApp - 1 running window", "WhatsApp"],
    ["File Explorer - 1 running window pinned", "File Explorer"],
    ["Chromium pinned", "Chromium"],
    // Not on her taskbar: the plural, and an app whose own name has a digit and a bracket, which
    // the status rule would cut to "Microsoft".
    ["Visual Studio Code - 2 running windows", "Visual Studio Code"],
    ["Microsoft 365 (Office) - 1 running window pinned", "Microsoft 365 (Office)"],
  ])("an app button keeps its app's name whole: %s", (name, said) => {
    expect(taskbarShortName(name)).toBe(said);
  });

  it.each(["Start", "Search", "Task View", "Show Hidden Icons", "Show Desktop"])(
    "a plain name is unchanged: %s",
    (name) => {
      expect(taskbarShortName(name)).toBe(name);
    },
  );

  it("a name that is all value is kept whole rather than emptied", () => {
    expect(taskbarShortName("53")).toBe("53");
    expect(taskbarShortName("7-Zip")).toBe("7-Zip");
  });
});
