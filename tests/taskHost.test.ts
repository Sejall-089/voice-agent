// M44d: the hosts' task replies, parsed from LITERAL lines in the shapes the PowerShell hosts print (M13's lesson:
// the transport is live-only, the branching that decides what the app believes is not), and the real hands over
// async fakes of the two hosts. The fakes' failures are the real ones' shapes: the UIA host's refusals are
// ElementNotFoundError (WindowsElements.hostError), the input host's are a thrown Error or a timeout's
// "unconfirmed" result.
import { describe, expect, it } from "vitest";
import {
  parseDoActLine,
  parseFindLine,
  parseFocusLine,
  parseTargetFactsLine,
  parseTaskWindow,
  type DoActResult,
} from "../src/main/uia/WindowsElements.ts";
import { ALT_GAP_MS, comboLine, parseBringForwardReply, parseComboReply, parseHandBackReply, parseTypeToReply, type SentResult } from "../src/main/shell/WindowsInputInjector.ts";
import { parseCheckRect, parseOpenWindowsLine, parsePageRectLine, parseTaskFrontLine } from "../src/main/uia/WindowsElements.ts";
import { WindowsTaskHands, actOutcomeOf, keysOutcomeOf, virtualKeysOf } from "../src/main/task/WindowsTaskHands.ts";
import { ElementNotFoundError } from "../src/core/errors.ts";
import type { ActRequest, FindReply, FocusReply } from "../src/core/task/act.ts";
import { desktopKeyboard } from "../src/core/task/keyboard.ts";
import type { KeyMeant } from "../src/core/task/keyRisk.ts";
import { parseKeys, type KeyCombo } from "../src/core/task/keys.ts";
import type { TaskControl } from "../src/core/task/types.ts";

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("TASKENUM's payload", () => {
  it("reads each control's actions, states and password flag", () => {
    const json = JSON.stringify({
      windowTitle: "Untitled - Notepad",
      windowClass: "Notepad",
      windowRect: { x: 114, y: 114, width: 1319, height: 893 },
      elements: [
        { controlType: "MenuItem", name: "View", rect: { x: 281, y: 176, width: 75, height: 48 }, enabled: true, offscreen: false, focusable: true, automationId: "", password: false, actions: ["invoke", "expand"], states: { expand: "Collapsed" } },
        { controlType: "Document", name: "Text editor", rect: { x: 123, y: 226, width: 1301, height: 724 }, enabled: true, offscreen: false, focusable: true, automationId: "", password: false, actions: "value", states: { readOnly: "False" } },
      ],
    });
    const read = parseTaskWindow(json);
    expect(read.windowRect).toEqual({ x: 114, y: 114, width: 1319, height: 893 });
    expect(read.elements[0]).toMatchObject({ name: "View", actions: ["invoke", "expand"], states: { expand: "Collapsed" }, password: false });
    // PowerShell's JSON can write a one-item array as the item itself.
    expect(read.elements[1]).toMatchObject({ actions: ["value"], states: { readOnly: "False" } });
  });

  it("takes a password flag that is not plainly false as true, and a lone element as a list of one", () => {
    const json = JSON.stringify({
      windowTitle: "",
      windowClass: "",
      windowRect: { x: 0, y: 0, width: 10, height: 10 },
      elements: { controlType: "Edit", name: "Pin", rect: { x: 1, y: 1, width: 5, height: 5 }, enabled: true, actions: ["value"], states: {} },
    });
    const read = parseTaskWindow(json);
    expect(read.elements).toHaveLength(1);
    expect(read.elements[0]!.password).toBe(true);
  });
});

// The rows are what the host reported for a real message box, Save window and "Replace it?" (scripts/dialog-check.ts).
describe("an older dialog's button", () => {
  const save = { controlType: "Pane", name: "Save", rect: { x: 900, y: 700, width: 120, height: 32 }, enabled: true, offscreen: false, focusable: true, automationId: "1", password: false, actions: [], states: {}, own: { cls: "Button", kind: 1 } };
  const window = (row: object): string => JSON.stringify({ windowTitle: "Save As", windowClass: "#32770", windowRect: { x: 0, y: 0, width: 1200, height: 800 }, elements: [row] });
  const read = (row: object) => parseTaskWindow(window(row)).elements[0]!;

  it("is a button that can be pressed: in the list, when found again, and with the keyboard on it", () => {
    for (const kind of [0, 1]) expect(read({ ...save, own: { cls: "Button", kind } }), `kind ${kind}`).toMatchObject({ controlType: "Button", name: "Save", actions: ["invoke"] });
    const found = parseFindLine(`FIND 7 ${b64(JSON.stringify({ windowRect: { x: 0, y: 0, width: 1200, height: 800 }, found: [save] }))}`)!.found[0]!;
    expect(found).toMatchObject({ controlType: "Button", actions: ["invoke"], enabled: true });
    const place = (name: string) => desktopKeyboard(parseFocusLine(`FOCUS 7 1 0 ${b64(JSON.stringify({ ...save, name }))}`)!, 7)!.does;
    expect(place("Save")).toBe("press");
    expect(place("Yes")).toBe("risky");
  });

  it("nothing else is: a tick, a group box, one that draws itself, another class, or no window of its own", () => {
    for (const own of [{ cls: "Button", kind: 3 }, { cls: "Button", kind: 7 }, { cls: "Button", kind: 11 }, { cls: "Button", kind: -1 }, { cls: "Button" }, { cls: "Button", kind: "1" }, { cls: "WindowsForms10.BUTTON.app.0.1", kind: 0 }, { cls: "Static", kind: 0 }, "Button", null, undefined]) {
      expect(read({ ...save, own }), JSON.stringify(own)).toMatchObject({ controlType: "Pane", actions: [] });
    }
  });

  it("a control UI Automation can already describe is left as it is", () => {
    expect(read({ ...save, controlType: "CheckBox" })).toMatchObject({ controlType: "CheckBox", actions: [] });
    expect(read({ ...save, actions: ["scroll"] })).toMatchObject({ controlType: "Pane", actions: ["scroll"] });
  });
});

describe("TARGETFACTS", () => {
  it("reads the process, its level and ours, and the class, name and executable", () => {
    const line = `TARGETFACTS 4321 12288 8192 ${b64("Notepad")} ${b64("Notepad")} ${b64("C:\\Windows\\notepad.exe")}`;
    expect(parseTargetFactsLine(line)).toEqual({
      pid: 4321,
      integrity: 12288,
      ownIntegrity: 8192,
      className: "Notepad",
      processName: "Notepad",
      image: "C:\\Windows\\notepad.exe",
    });
  });

  it("keeps an unreadable level as -1 and an unreadable executable as empty", () => {
    expect(parseTargetFactsLine(`TARGETFACTS 4 -1 8192 ${b64("#32770")} ${b64("explorer")} `)).toMatchObject({ integrity: -1, image: "" });
  });

  it.each([["ERR no-target"], ["TARGETFACTS 1 2 3"], [`TARGETFACTS x 1 2 ${b64("a")} ${b64("b")} ${b64("c")}`], ["FIND 1 e30="]])("refuses %j", (line) => {
    expect(parseTargetFactsLine(line)).toBeUndefined();
  });
});

describe("FIND", () => {
  it("reads the window in front, its rect, and each found element with its Value's read-only state", () => {
    const payload = {
      windowRect: { x: 114, y: 114, width: 1319, height: 893 },
      found: [
        { controlType: "Edit", name: "Search", automationId: "SearchBox", rect: { x: 10, y: 20, width: 300, height: 32 }, enabled: true, password: false, actions: ["value"], states: { readOnly: "False" } },
        { controlType: "Edit", name: "Pin", automationId: "", rect: { x: 10, y: 60, width: 300, height: 32 }, enabled: true, password: true, actions: ["value"], states: { readOnly: "True" } },
        { controlType: "Edit", name: "Label", automationId: "", rect: { x: 10, y: 99, width: 300, height: 32 }, enabled: false, password: false, actions: [], states: {} },
      ],
    };
    const reply = parseFindLine(`FIND 4242 ${b64(JSON.stringify(payload))}`)!;
    expect(reply.foreground).toBe(4242);
    expect(reply.windowRect).toEqual({ x: 114, y: 114, width: 1319, height: 893 });
    expect(reply.found.map((element) => [element.name, element.readOnly, element.password, element.enabled])).toEqual([
      ["Search", false, false, true],
      ["Pin", true, true, true],
      ["Label", null, false, false],
    ]);
  });

  it("reads an empty search as nothing found, and a lone element as one", () => {
    expect(parseFindLine(`FIND 7 ${b64(JSON.stringify({ windowRect: { x: 0, y: 0, width: 1, height: 1 }, found: [] }))}`)!.found).toEqual([]);
    const lone = { windowRect: { x: 0, y: 0, width: 1, height: 1 }, found: { controlType: "Button", name: "OK", rect: { x: 0, y: 0, width: 1, height: 1 }, enabled: true, password: false, actions: "invoke", states: {} } };
    expect(parseFindLine(`FIND 7 ${b64(JSON.stringify(lone))}`)!.found).toHaveLength(1);
  });

  it.each([["ERR uia-failed"], ["FIND"], ["FIND abc e30="], ["FIND 1 not-base64!"], [`FIND 1 ${b64("not json")}`]])("refuses %j", (line) => {
    expect(parseFindLine(line)).toBeUndefined();
  });
});

describe("DOACT and FOCUS", () => {
  it.each(["ok", "late", "unsupported", "disabled", "none", "failed", "stale", "not-front"])("reads DOACT %s", (result) => {
    expect(parseDoActLine(`DOACT ${result}`)).toBe(result);
  });

  it.each([["DOACT"], ["DOACT done"], ["DOACT ok extra"], ["ERR uia-failed"]])("refuses %j", (line) => {
    expect(parseDoActLine(line)).toBeUndefined();
  });

  it("reads FOCUS's window, inside and password flags", () => {
    expect(parseFocusLine("FOCUS 4242 1 0 -")).toEqual({ foreground: 4242, inside: true, password: false, element: null });
    expect(parseFocusLine("FOCUS 9 0 1 -")).toEqual({ foreground: 9, inside: false, password: true, element: null });
    for (const bad of ["FOCUS 9 2 0 -", "FOCUS 9 1", "FOCUS 9 1 0", "FOCUS 9 1 0 - -"]) expect(parseFocusLine(bad), bad).toBeUndefined();
  });

  it("reads the focused element's row; one that can't be read is no element", () => {
    const row = { controlType: "Edit", name: "Search", automationId: "box", rect: { x: 1, y: 2, width: 3, height: 4 }, enabled: true, offscreen: false, focusable: true, password: false, actions: ["value"], states: { readOnly: "False" } };
    expect(parseFocusLine(`FOCUS 7 1 0 ${b64(JSON.stringify(row))}`)!.element).toMatchObject({ controlType: "Edit", name: "Search", actions: ["value"], states: { readOnly: "False" }, password: false });
    expect(parseFocusLine("FOCUS 7 1 0 !!")!.element).toBeNull();
  });
});

describe("the input host's task replies", () => {
  it.each<[string, SentResult | undefined]>([
    ["TYPETO OK 22", { kind: "ok" }],
    ["TYPETO MOVED 0 22", { kind: "moved", sent: 0 }],
    ["TYPETO MOVED 8 22", { kind: "moved", sent: 8 }],
    ["TYPETO ERR 4 22 5", { kind: "blocked", sent: 4 }],
    ["COMBO OK 4", { kind: "ok" }],
    ["COMBO MOVED", { kind: "moved", sent: 0 }],
    ["COMBO ERR 0 4 5", { kind: "blocked", sent: 0 }],
    ["TYPE OK 22", undefined],
    ["ERR something", undefined],
  ])("%j", (line, expected) => {
    const parsed = line.startsWith("COMBO") ? parseComboReply(line) : parseTypeToReply(line);
    expect(parsed).toEqual(expected);
  });

  // Keys K5. Notepad ignores Alt+F4 sent in one go (her re-watch, and scripts/alt-f4-recon.ps1).
  it.each([
    ["Alt+F4", "COMBO 7 18 115 0 40"],
    ["Ctrl+S", "COMBO 7 17 83 0 0"],
    ["Shift+Delete", "COMBO 7 16 46 1 0"],
    ["Enter", "COMBO 7 - 13 0 0"],
    ["Alt", "COMBO 7 - 18 0 0"],
  ])("%s is asked for as %j: apart only when it holds Alt down", (keys, line) => {
    expect(comboLine(7, virtualKeysOf(parseKeys(keys) as KeyCombo))).toBe(line);
    expect(ALT_GAP_MS).toBe(40);
  });

  it("maps a send to a key outcome: nothing sent is clean, anything partial is partial, never ok", () => {
    expect(keysOutcomeOf({ kind: "ok" })).toBe("ok");
    expect(keysOutcomeOf({ kind: "moved", sent: 0 })).toBe("not-front");
    expect(keysOutcomeOf({ kind: "moved", sent: 3 })).toBe("partial");
    expect(keysOutcomeOf({ kind: "blocked", sent: 0 })).toBe("failed");
    expect(keysOutcomeOf({ kind: "blocked", sent: 2 })).toBe("partial");
    expect(keysOutcomeOf({ kind: "unconfirmed" })).toBe("partial");
  });

  it("maps a stale DOACT to a failure, everything else to itself", () => {
    expect(actOutcomeOf("stale")).toBe("failed");
    expect(actOutcomeOf("late")).toBe("late");
    expect(actOutcomeOf("not-front")).toBe("not-front");
  });
});

// The two hosts as the hands use them, async with a delay each (two PowerShell round trips in the real thing).
class FakeHosts {
  readonly calls: string[] = [];
  findReply: FindReply | Error = { foreground: 4242, windowRect: WINDOW(), found: [] };
  actResult: DoActResult = "ok";
  focus: FocusReply = { foreground: 4242, inside: true, password: false, element: null };
  // What each look at the focus finds, in turn; then `focus`.
  readonly focuses: FocusReply[] = [];
  sent: SentResult = { kind: "ok" };
  readonly typed: string[] = [];
  readonly combos: { modifiers: readonly number[]; vk: number; extended: boolean }[] = [];
  readonly acts: { index: number; request: ActRequest }[] = [];

  async findForAct(handle: number, controlType: string): Promise<FindReply> {
    this.calls.push(`find ${handle} ${controlType}`);
    await delay(2);
    if (this.findReply instanceof Error) throw this.findReply;
    return this.findReply;
  }
  async doAct(index: number, request: ActRequest): Promise<DoActResult> {
    this.calls.push(`act ${index}`);
    this.acts.push({ index, request });
    await delay(2);
    return this.actResult;
  }
  async focusIn(handle: number): Promise<FocusReply> {
    this.calls.push(`focus ${handle}`);
    await delay(2);
    return this.focuses.shift() ?? this.focus;
  }
  async typeInto(handle: number, text: string): Promise<SentResult> {
    this.calls.push(`type ${handle}`);
    this.typed.push(text);
    await delay(2);
    return this.sent;
  }
  async pressCombo(handle: number, combo: { modifiers: readonly number[]; vk: number; extended: boolean }): Promise<SentResult> {
    this.calls.push(`combo ${handle}`);
    this.combos.push(combo);
    await delay(2);
    return this.sent;
  }
}

const NOT_ASKED: KeyMeant = { confirmed: false, keyboard: null };

function WINDOW() {
  return { x: 114, y: 114, width: 1319, height: 893 };
}

const VIEW: TaskControl = {
  number: 12,
  name: "View",
  controlType: "MenuItem",
  position: "top left",
  enabled: true,
  rect: { x: 281, y: 176, width: 75, height: 48 },
  automationId: "",
  actions: ["invoke", "expand"],
  password: false,
};

const viewFound = {
  name: "View",
  controlType: "MenuItem",
  automationId: "",
  rect: { x: 281, y: 176, width: 75, height: 48 },
  enabled: true,
  password: false,
  readOnly: null,
  actions: ["invoke", "expand"],
};

describe("the real hands, over fakes of the two hosts", () => {
  it("finds, judges, then acts on the judged element by its place in FIND's report", async () => {
    const hosts = new FakeHosts();
    const label = { ...viewFound, name: "View", controlType: "MenuItem", rect: { x: 900, y: 900, width: 10, height: 10 } };
    hosts.findReply = { foreground: 4242, windowRect: WINDOW(), found: [label, viewFound] };
    const hands = new WindowsTaskHands(hosts, hosts);
    const outcome = await hands.act({ handle: 4242, windowRect: WINDOW() }, VIEW, { action: "expand", open: true });
    expect(outcome).toBe("ok");
    expect(hosts.calls).toEqual(["find 4242 MenuItem", "act 1"]);
    expect(hosts.acts[0]!.request).toEqual({ action: "expand", open: true });
  });

  it("never acts when core refuses what FIND found (several, moved, not in front)", async () => {
    for (const reply of [
      { foreground: 4242, windowRect: WINDOW(), found: [viewFound, viewFound] },
      { foreground: 4242, windowRect: { ...WINDOW(), x: 0 }, found: [viewFound] },
      { foreground: 77, windowRect: WINDOW(), found: [viewFound] },
    ]) {
      const hosts = new FakeHosts();
      hosts.findReply = reply;
      const outcome = await new WindowsTaskHands(hosts, hosts).act({ handle: 4242, windowRect: WINDOW() }, VIEW, { action: "invoke" });
      expect(["several", "moved", "not-front"]).toContain(outcome);
      expect(hosts.acts).toEqual([]);
    }
  });

  it("reports a host failure as a failure, without acting", async () => {
    const hosts = new FakeHosts();
    hosts.findReply = new ElementNotFoundError("unreadable", "Reading that window's controls took too long.");
    expect(await new WindowsTaskHands(hosts, hosts).act({ handle: 4242, windowRect: WINDOW() }, VIEW, { action: "invoke" })).toBe("failed");
    expect(hosts.acts).toEqual([]);
  });

  it("checks the focus before typing, and types only when it is inside the window and not a password field", async () => {
    for (const [focus, expected, typed] of [
      [{ foreground: 4242, inside: true, password: false }, "ok", 1],
      [{ foreground: 4242, inside: true, password: true }, "password", 0],
      [{ foreground: 4242, inside: false, password: false }, "not-in-window", 0],
      [{ foreground: 1, inside: true, password: false }, "not-front", 0],
    ] as const) {
      const hosts = new FakeHosts();
      hosts.focus = { ...focus, element: null };
      expect(await new WindowsTaskHands(hosts, hosts).typeText({ handle: 4242, windowRect: WINDOW() }, "hello")).toBe(expected);
      expect(hosts.typed).toHaveLength(typed);
      if (typed === 1) expect(hosts.calls).toEqual(["focus 4242", "type 4242"]);
    }
  });

  it("sends a combination's codes from the closed list: modifiers, the key, and its extended flag", async () => {
    const hosts = new FakeHosts();
    const hands = new WindowsTaskHands(hosts, hosts);
    await hands.pressKeys({ handle: 4242, windowRect: WINDOW() }, parseKeys("Shift+Tab") as KeyCombo, NOT_ASKED);
    await hands.pressKeys({ handle: 4242, windowRect: WINDOW() }, parseKeys("Ctrl+S") as KeyCombo, NOT_ASKED);
    await hands.pressKeys({ handle: 4242, windowRect: WINDOW() }, parseKeys("Down") as KeyCombo, NOT_ASKED);
    expect(hosts.calls).toEqual(["combo 4242", "combo 4242", "combo 4242"]);
    expect(hosts.combos).toEqual([
      { modifiers: [0x10], vk: 0x09, extended: false },
      { modifiers: [0x11], vk: 0x53, extended: false },
      { modifiers: [], vk: 0x28, extended: true },
    ]);
  });

  it("reports a typing that another window cut short as partial", async () => {
    const hosts = new FakeHosts();
    hosts.sent = { kind: "moved", sent: 6 };
    expect(await new WindowsTaskHands(hosts, hosts).typeText({ handle: 4242, windowRect: WINDOW() }, "hello")).toBe("partial");
  });
});

// docs/keys-plan.md. The elements are as her apps reported them on 2026-12-24 (scripts/focus-facts-recon.ps1).
describe("a key that depends on where the keyboard is, in a window", () => {
  const AT = { handle: 4242, windowRect: WINDOW() };
  const on = (controlType: string, name: string, actions: string[], over: Partial<FocusReply> = {}): FocusReply => ({
    foreground: 4242, inside: true, password: false, ...over,
    element: {
      name, controlType, automationId: "", rect: { x: 0, y: 0, width: 9, height: 9 }, enabled: true, offscreen: false, focusable: true, password: false,
      actions, states: actions.includes("value") ? { readOnly: "False" } : {},
    },
  });
  const search = on("Edit", "Search", ["value"]);
  const file = on("ListItem", "notes.txt", ["invoke", "select", "value"]);
  const press = (hosts: FakeHosts, keys: string, meant: KeyMeant) => new WindowsTaskHands(hosts, hosts, () => delay(1)).pressKeys(AT, parseKeys(keys) as KeyCombo, meant);

  it("says where it is; nowhere in this window, or no answer, is null", async () => {
    const hosts = new FakeHosts();
    const hands = new WindowsTaskHands(hosts, hosts);
    hosts.focuses.push(search, file, { ...search, inside: false }, { ...search, foreground: 5 }, { ...search, element: null });
    expect(await hands.keyboardAt(AT)).toEqual({ kind: "Edit", name: "Search", does: "search", field: null });
    // A file can be renamed, so it says it can be edited. It is no text.
    expect(await hands.keyboardAt(AT)).toMatchObject({ kind: "ListItem", does: "other" });
    for (let i = 0; i < 3; i += 1) expect(await hands.keyboardAt(AT)).toBeNull();
    hosts.focusIn = () => Promise.reject(new ElementNotFoundError("unreadable", "x"));
    expect(await hands.keyboardAt(AT)).toBeNull();
  });

  it("not asked about: pressed only if it still wouldn't be, looked at just before", async () => {
    const seen = { kind: "Edit", name: "Search", does: "search" as const, field: null };
    const hosts = new FakeHosts();
    hosts.focuses.push(search);
    expect(await press(hosts, "Enter", { confirmed: false, keyboard: seen })).toBe("ok");
    expect(hosts.calls).toEqual(["focus 4242", "combo 4242"]);
    for (const [moved, why] of [[file, "unconfirmed"], [{ ...search, element: null }, "unconfirmed"], [{ ...search, inside: false }, "unconfirmed"], [{ ...search, foreground: 5 }, "not-front"]] as const) {
      const other = new FakeHosts();
      other.focus = moved;
      expect(await press(other, "Enter", { confirmed: false, keyboard: seen })).toBe(why);
      expect(other.combos).toEqual([]);
    }
  });

  it("her yes was for one place, which the window may take a moment to give the keyboard back to", async () => {
    const seen = { kind: "ListItem", name: "notes.txt", does: "other" as const, field: null };
    const hosts = new FakeHosts();
    hosts.focuses.push({ ...file, element: null }, file);
    expect(await press(hosts, "Delete", { confirmed: true, keyboard: seen })).toBe("ok");
    const other = new FakeHosts();
    other.focus = on("ListItem", "thesis.docx", ["invoke", "select", "value"]);
    expect(await press(other, "Delete", { confirmed: true, keyboard: seen })).toBe("unconfirmed");
    expect(other.combos).toEqual([]);
    // She was told it can't be said what it would do there, and said yes to that.
    expect(await press(other, "Delete", { confirmed: true, keyboard: null })).toBe("ok");
  });

  it("a key that always asks is never sent without her yes", async () => {
    const hosts = new FakeHosts();
    hosts.focus = search;
    expect(await press(hosts, "Shift+Delete", NOT_ASKED)).toBe("unconfirmed");
    expect(hosts.combos).toEqual([]);
  });

  // Dialogs D2 (2026-12-25): Windows says so for up to 1 ms as the question closes.
  it("no window in front for a moment, after her yes: looked at again, whichever key it is", async () => {
    const seen = { kind: "ListItem", name: "notes.txt", does: "other" as const, field: null };
    for (const [key, then] of [["Delete", file], ["Ctrl+S", file]] as const) {
      const hosts = new FakeHosts();
      hosts.focuses.push({ ...file, foreground: 0, element: null }, then);
      hosts.focus = { ...file, foreground: 5 };
      expect(await press(hosts, key, { confirmed: true, keyboard: seen }), key).toBe("ok");
      expect(hosts.calls, key).toEqual(["focus 4242", "focus 4242", "combo 4242"]);
      // Still none after a few looks: Delete is refused here, and any other key by the injector's own check.
      const none = new FakeHosts();
      none.focus = { ...file, foreground: 0, element: null };
      none.sent = { kind: "moved", sent: 0 } as SentResult;
      expect(await press(none, key, { confirmed: true, keyboard: seen }), key).toBe("not-front");
    }
  });

  it("pastes as text is typed: inside the window, never into a password, card or code field", async () => {
    for (const [focus, expected] of [
      [search, "ok"], [{ ...search, password: true }, "password"], [{ ...search, inside: false }, "not-in-window"], [{ ...search, foreground: 1 }, "not-front"],
      [on("Edit", "Card number", ["value"]), "card"], [on("Edit", "Verification code", ["value"]), "code"],
    ] as const) {
      const hosts = new FakeHosts();
      hosts.focus = focus;
      expect(await press(hosts, "Ctrl+V", NOT_ASKED)).toBe(expected);
      expect(hosts.combos).toHaveLength(expected === "ok" ? 1 : 0);
    }
  });
});

// M44e-3. The two host replies the window reader reads (core/task/follow.ts judges them).
describe("M44e host replies: TASKFRONT, CHECK's rect, HANDBACK", () => {
  it("TASKFRONT: the window in front and its root owner; anything else is not a reply", () => {
    expect(parseTaskFrontLine("TASKFRONT 132456 132400")).toEqual({ handle: 132456, rootOwner: 132400 });
    expect(parseTaskFrontLine("TASKFRONT 0 0\r")).toEqual({ handle: 0, rootOwner: 0 });
    for (const bad of ["TASKFRONT 12", "TASKFRONT a b", "TASKFRONT -1 2", "FG 1 2", "ERR no target window", ""]) {
      expect(parseTaskFrontLine(bad), bad).toBeUndefined();
    }
  });

  it("CHECK: the rect after the window in front; a short or broken line is no rect", () => {
    expect(parseCheckRect("CHECK 77 10 -8 800 600")).toEqual({ x: 10, y: -8, width: 800, height: 600 });
    for (const bad of ["CHECK 77 10 20 800", "CHECK 77 10 20 800 x", "TASKFRONT 1 2", "ERR gone"]) {
      expect(parseCheckRect(bad), bad).toBeNull();
    }
  });

  it("HANDBACK: what the host did, never whether it worked; anything else is not a reply", () => {
    expect(parseHandBackReply("HANDBACK ALREADY")).toBe("already");
    expect(parseHandBackReply("HANDBACK NOT-OURS")).toBe("not-ours");
    expect(parseHandBackReply("HANDBACK SENT 2 1")).toBe("sent");
    expect(parseHandBackReply("HANDBACK SENT 2 0")).toBe("sent");
    for (const bad of ["HANDBACK SENT", "HANDBACK SENT 2 5", "HANDBACK OK", "ERR unknown-command", ""]) {
      expect(parseHandBackReply(bad), bad).toBeUndefined();
    }
  });
});

describe("M45d host replies: TASKWINDOWS, PAGERECT, BRINGFORWARD", () => {
  const line = (json: string): string => `TASKWINDOWS ${b64(json)}`;

  it("TASKWINDOWS: the windows in the order they came, one or many", () => {
    const notepad = '{"rect":{"x":10,"y":-8,"width":800,"height":600},"title":"caf\u00e9.txt - Notepad","handle":132456,"image":"C:\\\\Windows\\\\notepad.exe","pid":10}';
    const locked = '{"rect":{"x":0,"y":0,"width":5,"height":5},"title":"x","handle":7,"image":"","pid":4}';
    expect(parseOpenWindowsLine(line(`{"windows":[${notepad},${locked}]}`))).toEqual([
      { handle: 132456, pid: 10, title: "caf\u00e9.txt - Notepad", image: "C:\\Windows\\notepad.exe", rect: { x: 10, y: -8, width: 800, height: 600 } },
      { handle: 7, pid: 4, title: "x", image: "", rect: { x: 0, y: 0, width: 5, height: 5 } },
    ]);
    // PowerShell's JSON can write a one-item array as the item itself, and none as null.
    expect(parseOpenWindowsLine(line(`{"windows":${locked}}`))).toHaveLength(1);
    expect(parseOpenWindowsLine(line('{"windows":[{"handle":"7"}]}'))).toEqual([]);
    for (const bad of ["TASKWINDOWS", "TASKWINDOWS a b", "TASKFRONT 1 2", "ERR gone"]) expect(parseOpenWindowsLine(bad), bad).toBeUndefined();
  });

  it("PAGERECT: where the page is, or nothing", () => {
    expect(parsePageRectLine("PAGERECT -8 131 1650 1024\r")).toEqual({ x: -8, y: 131, width: 1650, height: 1024 });
    for (const bad of ["PAGERECT none", "PAGERECT 1 2 3", "PAGERECT 1 2 -3 4", "ERR gone", ""]) expect(parsePageRectLine(bad), bad).toBeNull();
  });

  it("BRINGFORWARD: what the host did, never whether it worked", () => {
    expect(parseBringForwardReply("BRINGFORWARD ALREADY")).toBe("already");
    expect(parseBringForwardReply("BRINGFORWARD MOVED\r")).toBe("moved");
    expect(parseBringForwardReply("BRINGFORWARD SENT 1 0")).toBe("sent");
    for (const bad of ["BRINGFORWARD SENT", "BRINGFORWARD OK", "HANDBACK ALREADY", "ERR unknown-command", ""]) {
      expect(parseBringForwardReply(bad), bad).toBeUndefined();
    }
  });
});
