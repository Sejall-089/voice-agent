// M44d, "Do it": the pure rules, from literal inputs (CLAUDE.md, M14: never ask the code under test to produce its
// own input). The window facts are the shapes of her R3 runs; the found elements are written by hand in the shape
// the host's FIND reports; the control lists are her R1 fixtures.
import { describe, expect, it } from "vitest";
import { appRiskOf } from "../../src/core/task/appRisk.ts";
import { RISKY_NAMES, idWords, riskyNameIn, wordsOf } from "../../src/core/task/riskyNames.ts";
import { KEY_RULES, asksForAKeyNeverPressed, isCombo, parseKeys } from "../../src/core/task/keys.ts";
import { classifyTarget, notHereSentence, type TargetFacts } from "../../src/core/task/targets.ts";
import { ACT_RECT_SLACK, isWhereRead, judgeFind, judgeFocus, type FindReply, type FoundElement } from "../../src/core/task/act.ts";
import { taskWindow } from "../../src/core/task/controls.ts";
import { withLoggedArgs } from "../../src/core/loggedArgs.ts";
import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import type { ControlAction, TaskControl } from "../../src/core/task/types.ts";
import type { Tool } from "../../src/core/types.ts";
import { fixtureWindow } from "../fakes/task.ts";

describe("the risky-name list", () => {
  it("holds every name the plan approved, and the four added with it", () => {
    for (const name of [
      "delete", "send", "buy", "pay", "purchase", "remove", "submit", "post", "sign out", "log out", "uninstall",
      "reset", "erase", "format", "discard", "don't save", "empty", "transfer", "install", "overwrite", "replace",
      "sign off", "log off", "shut down", "restart",
    ]) {
      expect(RISKY_NAMES).toContain(name);
    }
  });

  it.each([
    ["Delete", "delete"],
    ["DELETE", "delete"],
    ["Send", "send"],
    ["Send/Receive", "send"],
    ["Don't save", "don't save"],
    ["Don\u2019t Save", "don't save"],
    ["Sign out", "sign out"],
    ["Empty Recycle Bin", "empty"],
    ["Pay now", "pay"],
    ["Restart now", "restart"],
    ["  Remove\u200b  item ", "remove"],
  ])("catches %j as a whole word (%s)", (name, phrase) => {
    expect(riskyNameIn(name, "")).toBe(phrase);
  });

  it.each([["Deleted Items"], ["Repost"], ["Sender"], ["Payment history"], ["Formatting"], ["Sign in"], ["Out of office"], ["Save"], ["Close Tab"]])(
    "does not catch %j: a word that only contains a risky one is not it",
    (name) => {
      expect(riskyNameIn(name, "")).toBeNull();
    },
  );

  it("needs a phrase's words together and in order", () => {
    expect(riskyNameIn("Sign in or out", "")).toBeNull();
    expect(riskyNameIn("Out sign", "")).toBeNull();
    expect(riskyNameIn("Don't", "")).toBeNull();
  });

  it("reads the automation id too, split at its case changes, digits and separators", () => {
    expect(idWords("DeleteButton")).toEqual(["delete", "button"]);
    expect(idWords("btnSignOut2")).toEqual(["btn", "sign", "out", "2"]);
    expect(idWords("remove_item")).toEqual(["remove", "item"]);
    expect(idWords("SENDButton")).toEqual(["send", "button"]);
    expect(riskyNameIn("OK", "DeleteButton")).toBe("delete");
    expect(riskyNameIn("", "btnSignOut")).toBe("sign out");
    expect(riskyNameIn("Continue", "submitForm")).toBe("submit");
    expect(riskyNameIn("Continue", "TitleBar")).toBeNull();
    // An id word that only contains a risky one is not it either.
    expect(riskyNameIn("OK", "PostcodeBox")).toBeNull();
  });

  it("cleans a name the way the model's list does before reading it", () => {
    expect(wordsOf("\u200eDelete\u200f\nfile")).toEqual(["delete", "file"]);
  });
});

// Her table (docs/dialogs-plan.md, approved 2026-12-25), written out.
describe("which acts in a desktop app ask", () => {
  const risk = (name: string, action: ControlAction = "invoke", automationId = "") => appRiskOf({ name, automationId }, action);

  it("M44's names ask, whatever the act", () => {
    for (const action of ["invoke", "toggle", "expand", "select"] as const) {
      expect(risk("Delete", action), action).toBe("name");
      expect(risk("Fine", action, "btnSend"), action).toBe("name");
    }
  });

  it("the web words ask on a press and on a switch, by name or id", () => {
    for (const name of ["Place order", "Checkout", "Subscribe", "Book now", "Publish", "Share", "Upgrade", "Close account"]) {
      expect(risk(name), name).toBe("word");
      expect(risk(name, "toggle"), name).toBe("word");
    }
    expect(risk("Fine", "invoke", "placeOrderButton")).toBe("word");
  });

  it("but not when something is only selected or opened: a file may be called anything", () => {
    for (const name of ["order", "Share", "Accept", "OK", "Yes"]) {
      expect(risk(name, "select"), name).toBeNull();
      expect(risk(name, "expand"), name).toBeNull();
    }
  });

  it("an answer that doesn't say what it agrees to asks on a press, by the name", () => {
    for (const name of ["OK", "ok", "Okay", "Yes", "Yes to All", "No", "Continue", "Proceed", "Finish", "Apply", "Go ahead", "Got it"]) expect(risk(name), name).toBe("answer");
    for (const name of ["Confirm", "Accept", "Allow", "Agree", "Approve", "Authorize"]) expect(risk(name), name).toBe("word");
    // A switch called "OK" or "Continue where I left off" is only turned over.
    expect(risk("Continue where I left off", "toggle")).toBeNull();
    // Many apps call the button pressed by default "okButton", whatever it says.
    expect(risk("Print", "invoke", "okButton")).toBeNull();
  });

  it("a button that says something harmless doesn't", () => {
    for (const name of ["Save", "Cancel", "Close", "Open", "Next", "Start", "Done", "Go", "View", "Close Tab", "No results", "Now playing", "Bookmarks", "Sort by date"]) expect(risk(name), name).toBeNull();
  });
});

describe("the closed list of keys", () => {
  // Her table (docs/keys-plan.md, approved 2026-12-24), written out: the list is not asked what it holds.
  it("holds these keys, each with its own rule, and no other", () => {
    const table = {
      where: ["Enter", "Space", "Delete"],
      always: ["Ctrl+Enter", "Shift+Delete"],
      wished: ["Ctrl+S", "Ctrl+V", "Ctrl+W", "Ctrl+Q", "Alt+F4"],
      never: [
        "Tab", "Shift+Tab", "Up", "Down", "Left", "Right", "Escape", "Home", "End", "Page Up", "Page Down", "Backspace", "Ctrl+A", "Ctrl+C", "Ctrl+F",
        "Ctrl+Z", "Alt",
      ],
    };
    for (const [asks, labels] of Object.entries(table)) for (const label of labels) expect(parseKeys(label), label).toMatchObject({ label, asks });
    expect(Object.keys(KEY_RULES).sort()).toEqual(Object.values(table).flat().sort());
  });

  it.each([
    ["enter", "Enter"],
    ["Return", "Enter"],
    ["control + s", "Ctrl+S"],
    ["ctrl+enter", "Ctrl+Enter"],
    ["shift+del", "Shift+Delete"],
    ["ALT+F4", "Alt+F4"],
    ["space bar", "Space"],
    ["esc", "Escape"],
    ["Shift + Tab", "Shift+Tab"],
    ["page down", "Page Down"],
    ["PgUp", "Page Up"],
    ["arrowdown", "Down"],
    ["Ctrl+z", "Ctrl+Z"],
    ["ctrl+v", "Ctrl+V"],
    ["alt", "Alt"],
  ])("%j is %s", (raw, label) => {
    expect(parseKeys(raw)).toMatchObject({ label });
  });

  it("knows none of the browser's own keys (Ctrl+F is for windows: a page refuses it)", () => {
    for (const keys of ["Ctrl+L", "Ctrl+T", "Ctrl+R", "F5", "Alt+Left", "Ctrl+Tab"]) expect(isCombo(parseKeys(keys)), keys).toBe(false);
  });

  it("orders modifiers Ctrl, Shift, Alt whatever order they were written in", () => {
    expect(parseKeys("Delete+Shift")).toEqual({ refused: "unknown" });
    expect(parseKeys("shift+ctrl+tab")).toEqual({ refused: "not-allowed" });
  });

  it.each([
    ["Ctrl+Shift+V", "not-allowed"],
    ["V", "not-allowed"],
    ["Ctrl+Alt+Delete", "not-allowed"],
    ["F5", "unknown"],
    ["Win", "unknown"],
    ["Win+R", "unknown"],
    ["Ctrl", "unknown"],
    ["Ctrl+Ctrl+S", "unknown"],
    ["Enter+Enter", "unknown"],
    ["Ctrl+Alt", "unknown"],
    ["", "empty"],
    ["  +  ", "empty"],
    ["Shift+A", "not-allowed"],
  ])("refuses %j (%s)", (raw, why) => {
    expect(parseKeys(raw)).toEqual({ refused: why });
  });

  it("carries the virtual-key codes, with the extended flag on navigation keys only", () => {
    expect(parseKeys("Ctrl+S")).toMatchObject({ modifiers: ["ctrl"], key: { vk: 0x53, extended: false } });
    expect(parseKeys("Up")).toMatchObject({ modifiers: [], key: { vk: 0x26, extended: true } });
    expect(parseKeys("Delete")).toMatchObject({ key: { vk: 0x2e, extended: true } });
    expect(parseKeys("Alt+F4")).toMatchObject({ modifiers: ["alt"], key: { vk: 0x73, extended: false } });
    expect(parseKeys("Enter")).toMatchObject({ key: { vk: 0x0d, extended: false } });
  });
});

describe("a request that is only a key never pressed (M45 F12)", () => {
  const only = (words: string): boolean => asksForAKeyNeverPressed(words.split(" "));
  it("says so for a key or combination off the list", () => {
    for (const words of [
      "press f5", "hit f5", "press the f5 key", "press ctrl+t", "press ctrl plus t", "press ctrl t", "press control shift t", "press alt+left",
      "press ctrl+tab", "press win+l", "press windows+enter", "press windows r", "press the windows key", "press print screen", "press caps lock", "press ctrl+f5",
    ]) expect(only(words), words).toBe(true);
  });

  it("never for a key that can be pressed, or anything that could be a button", () => {
    for (const words of [
      "press enter", "press ctrl+s", "press alt+f4", "press the delete key", "press shift tab", "press send", "press the windows button", "press windows",
      "press a", "press 5", "press search", "press control panel", "press f5 and then save", "press", "f5", "refresh the page", "press shift to start",
      "press the key", "press home", "press the ctrl key", "press the windows alt key", "open f5", "what is f5", "find ctrl+t", "press alternative options",
    ]) expect(only(words), words).toBe(false);
  });
});

describe("what kind of window is in front (her R3 runs)", () => {
  const OWN_PID = 7000;
  const base: TargetFacts = {
    className: "Notepad",
    processName: "Notepad",
    image: "C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad\\Notepad\\Notepad.exe",
    pid: 1234,
    integrity: 8192,
    ownIntegrity: 8192,
  };

  it.each<[string, Partial<TargetFacts>, string]>([
    ["an ordinary Notepad", {}, "ordinary"],
    ["the elevated Notepad (12288 against 8192)", { integrity: 12288 }, "elevated"],
    ["Calculator's hosted window at 4096 (low): a lower level is not refused", { integrity: 4096 }, "ordinary"],
    ["a level that cannot be read", { integrity: -1 }, "unreadable"],
    ["our own level unreadable", { ownIntegrity: -1 }, "unreadable"],
    ["the app's own window, by its process id", { pid: OWN_PID, processName: "Voice Agent" }, "own"],
    ["the installed app, by its executable", { processName: "Voice Agent", image: "C:\\Users\\x\\AppData\\Local\\Programs\\voice-agent\\Voice Agent.exe" }, "own"],
    ["a dev run: electron.exe under the repo folder", { processName: "electron", image: "C:\\Users\\x\\voice-agent\\node_modules\\electron\\dist\\electron.exe" }, "own"],
    ["Windows Terminal", { className: "CASCADIA_HOSTING_WINDOW_CLASS", processName: "WindowsTerminal" }, "terminal"],
    ["its hidden pseudo-console (powershell)", { className: "PseudoConsoleWindow", processName: "powershell" }, "terminal"],
    ["a classic console", { className: "ConsoleWindowClass", processName: "conhost" }, "terminal"],
    ["pwsh by process", { className: "SomeHost", processName: "pwsh" }, "terminal"],
    ["the Run box (#32770 of explorer)", { className: "#32770", processName: "explorer" }, "run-box"],
    ["Brave", { className: "Chrome_WidgetWin_1", processName: "brave" }, "browser"],
    ["Edge", { className: "Chrome_WidgetWin_1", processName: "msedge" }, "browser"],
    ["Firefox", { className: "MozillaWindowClass", processName: "firefox" }, "browser"],
    ["VS Code (an Electron app, not a browser)", { className: "Chrome_WidgetWin_1", processName: "Code" }, "ordinary"],
    ["the taskbar", { className: "Shell_TrayWnd", processName: "explorer" }, "taskbar"],
    ["a second taskbar", { className: "Shell_SecondaryTrayWnd", processName: "explorer" }, "taskbar"],
    ["the desktop", { className: "Progman", processName: "explorer" }, "desktop"],
    ["the desktop's other class", { className: "WorkerW", processName: "explorer" }, "desktop"],
    ["the touch keyboard and emoji panel", { className: "Windows.UI.Core.CoreWindow", processName: "TextInputHost" }, "text-input"],
    ["File Explorer itself", { className: "CabinetWClass", processName: "explorer" }, "ordinary"],
  ])("%s", (_name, facts, kind) => {
    expect(classifyTarget({ ...base, ...facts }, OWN_PID)).toBe(kind);
  });

  it("refuses an elevated terminal as elevated: the level is checked first", () => {
    expect(classifyTarget({ ...base, className: "CASCADIA_HOSTING_WINDOW_CLASS", processName: "WindowsTerminal", integrity: 12288 }, OWN_PID)).toBe("elevated");
  });

  it("has a fixed sentence for every refused kind", () => {
    expect(notHereSentence("browser")).toBe("I can only show you the steps in this browser, not do them.");
    expect(notHereSentence("elevated")).toBe("That window runs as administrator, so I can't act in it.");
    expect(notHereSentence("own")).toBe("I don't act in my own windows.");
  });
});

describe("finding a control again before an act (her R2 runs)", () => {
  const WINDOW = { x: 114, y: 114, width: 1319, height: 893 };
  const view: TaskControl = {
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
  const found = (over: Partial<FoundElement> = {}): FoundElement => ({
    name: "View",
    controlType: "MenuItem",
    automationId: "",
    rect: { x: 281, y: 176, width: 75, height: 48 },
    enabled: true,
    password: false,
    readOnly: null,
    actions: ["invoke", "expand"],
    ...over,
  });
  const reply = (elements: FoundElement[], over: Partial<FindReply> = {}): FindReply => ({
    foreground: 4242,
    windowRect: WINDOW,
    found: elements,
    ...over,
  });
  const wanted = { handle: 4242, windowRect: WINDOW, control: view, action: "invoke" as const };

  it("acts on the one element that matches type, id and rect, by its place in the reply", () => {
    const text = found({ controlType: "Text", rect: { x: 296, y: 186, width: 45, height: 28 } });
    expect(judgeFind(reply([text, found()]), wanted)).toEqual({ index: 1 });
  });

  it("refuses when another window is in front", () => {
    expect(judgeFind(reply([found()], { foreground: 999 }), wanted)).toEqual({ refused: "not-front" });
  });

  it("refuses when the window moved or changed size by even a pixel (a stale read is never rescued)", () => {
    expect(judgeFind(reply([found()], { windowRect: { ...WINDOW, x: 115 } }), wanted)).toEqual({ refused: "moved" });
    expect(judgeFind(reply([found()], { windowRect: { ...WINDOW, height: 892 } }), wanted)).toEqual({ refused: "moved" });
  });

  it(`allows ${ACT_RECT_SLACK} px on each edge and no more`, () => {
    expect(ACT_RECT_SLACK).toBe(4);
    expect(judgeFind(reply([found({ rect: { x: 285, y: 172, width: 79, height: 44 } })]), wanted)).toEqual({ index: 0 });
    expect(judgeFind(reply([found({ rect: { x: 286, y: 176, width: 75, height: 48 } })]), wanted)).toEqual({ refused: "none" });
    expect(judgeFind(reply([found({ rect: { x: 281, y: 176, width: 75, height: 53 } })]), wanted)).toEqual({ refused: "none" });
  });

  it("matches the automation id exactly, an empty id only an empty one", () => {
    expect(judgeFind(reply([found({ automationId: "ViewMenu" })]), wanted)).toEqual({ refused: "none" });
    const withId = { ...wanted, control: { ...view, automationId: "ViewMenu" } };
    expect(judgeFind(reply([found()]), withId)).toEqual({ refused: "none" });
    expect(judgeFind(reply([found({ automationId: "ViewMenu" })]), withId)).toEqual({ index: 0 });
  });

  it("matches the name as the list cleaned it, and no other name", () => {
    expect(judgeFind(reply([found({ name: "Vie" })]), wanted)).toEqual({ refused: "none" });
    expect(judgeFind(reply([found({ name: "View " + "\u200b" })]), wanted)).toEqual({ index: 0 });
    expect(judgeFind(reply([found({ name: "\nView\n" })]), wanted)).toEqual({ index: 0 });
    // A name longer than the list's 100 characters is compared cut, as the model was shown it.
    const long = "x".repeat(140);
    const cut = { ...wanted, control: { ...view, name: `${"x".repeat(100)}...` } };
    expect(judgeFind(reply([found({ name: long })]), cut)).toEqual({ index: 0 });
  });

  it("matches the control type", () => {
    expect(judgeFind(reply([found({ controlType: "Button" })]), wanted)).toEqual({ refused: "none" });
  });

  it("refuses two matches (Explorer's twins at one rect), whichever it would have picked", () => {
    expect(judgeFind(reply([found(), found({ rect: { x: 282, y: 176, width: 75, height: 48 } })]), wanted)).toEqual({ refused: "several" });
  });

  // M45 R1.
  it("knows whether a control she is shown is still where it was read", () => {
    const there = (elements: FoundElement[], control: TaskControl = view, over: Partial<FindReply> = {}) => isWhereRead(reply(elements, over), { handle: 4242, windowRect: WINDOW, control });
    expect(there([found()])).toBe(true);
    // Disabled for a moment, or twice at one place: still there.
    expect(there([found({ enabled: false, actions: [] })])).toBe(true);
    expect(there([found(), found()])).toBe(true);
    // The menu closed; it moved up one row, with another item where it was; the window moved.
    expect(there([])).toBe(false);
    expect(there([found({ rect: { x: 281, y: 128, width: 75, height: 48 } }), found({ name: "Exit" })])).toBe(false);
    expect(there([found()], view, { windowRect: { ...WINDOW, x: 115 } })).toBe(false);
    expect(there([found({ controlType: "Text" })])).toBe(false);
    // A button with an id can change its words; another id is another control, whatever it is called.
    const play = { ...view, automationId: "PlayPause" };
    expect(there([found({ automationId: "PlayPause", name: "Pause" })], play)).toBe(true);
    expect(there([found({ automationId: "Other" })], play)).toBe(false);
    expect(there([found({ automationId: "Other" })])).toBe(false);
    // Another window in front: this can't say, so it is not called gone.
    expect(there([], view, { foreground: 999 })).toBe(true);
  });

  it("refuses a disabled element, and one that no longer offers the pattern", () => {
    expect(judgeFind(reply([found({ enabled: false })]), wanted)).toEqual({ refused: "disabled" });
    expect(judgeFind(reply([found({ actions: ["expand"] })]), wanted)).toEqual({ refused: "unsupported" });
  });

  it("never sets text in a password field, a read-only field, or one whose Value says neither", () => {
    const field = { ...wanted, action: "value" as const, control: { ...view, controlType: "Edit", actions: ["value" as const] } };
    const edit = (over: Partial<FoundElement>): FoundElement => found({ controlType: "Edit", actions: ["value"], readOnly: false, ...over });
    expect(judgeFind(reply([edit({})]), field)).toEqual({ index: 0 });
    expect(judgeFind(reply([edit({ password: true })]), field)).toEqual({ refused: "password" });
    expect(judgeFind(reply([edit({ readOnly: true })]), field)).toEqual({ refused: "readonly" });
    expect(judgeFind(reply([edit({ readOnly: null })]), field)).toEqual({ refused: "readonly" });
  });

  it("judges the focus before typing: in front, inside the window, not a password field", () => {
    expect(judgeFocus({ foreground: 4242, inside: true, password: false, element: null }, 4242)).toBe("ok");
    expect(judgeFocus({ foreground: 5, inside: true, password: false, element: null }, 4242)).toBe("not-front");
    expect(judgeFocus({ foreground: 4242, inside: false, password: false, element: null }, 4242)).toBe("not-in-window");
    expect(judgeFocus({ foreground: 4242, inside: true, password: true, element: null }, 4242)).toBe("password");
  });
});

describe("the control list for a task (her R1 windows)", () => {
  it("keeps Notepad's text area, too large for pointing, because text can be set in it", () => {
    const window = taskWindow(fixtureWindow("notepad"));
    const editor = window.controls.find((control) => control.controlType === "Document");
    expect(editor).toMatchObject({ number: 1, actions: ["value"], readOnly: false, rect: { width: 1301, height: 724 } });
    // Precondition: it IS more than half the window, so pointing's size rule would drop it.
    expect(1301 * 724).toBeGreaterThan(1319 * 893 * 0.5);
  });

  it("does not keep a large field that is read-only, or a password field, or a large control with no Value", () => {
    const read = fixtureWindow("notepad");
    const editor = read.elements.find((element) => element.controlType === "Document")!;
    const without = (over: Partial<typeof editor>) =>
      taskWindow({ ...read, elements: read.elements.map((element) => (element === editor ? { ...element, ...over } : element)) }).controls.some(
        (control) => control.controlType === "Document",
      );
    expect(without({})).toBe(true);
    expect(without({ states: { readOnly: "True" } })).toBe(false);
    expect(without({ password: true })).toBe(false);
    expect(without({ actions: [] })).toBe(false);
  });

  it("offers no set text on a Window (Settings' and Calculator's title bars claim Value)", () => {
    for (const which of ["settings", "calculator"] as const) {
      const read = fixtureWindow(which);
      // Precondition: the title bar is there and claims Value.
      expect(read.elements.some((element) => element.controlType === "Window" && element.actions.includes("value"))).toBe(true);
      const titleBars = taskWindow(read).controls.filter((control) => control.controlType === "Window");
      for (const bar of titleBars) expect(bar.actions).not.toContain("value");
    }
  });

  it("still offers set text on Settings' search box", () => {
    const search = taskWindow(fixtureWindow("settings")).controls.filter((control) => control.actions.includes("value"));
    expect(search.map((control) => control.controlType)).toEqual(["Edit"]);
  });

  it("carries the handle and the window's kind from the read, for the hands", () => {
    const window = taskWindow({ ...fixtureWindow("notepad"), handle: 99, target: "terminal" });
    expect(window).toMatchObject({ handle: 99, target: "terminal", windowRect: { x: 114, y: 114, width: 1319, height: 893 } });
  });
});

describe("the action log keeps typed text as its length (loggedArgs)", () => {
  const typing = { name: "typeText", loggedArgs: (args: Record<string, unknown>) => ({ textChars: String(args["text"]).length }) } as unknown as Tool;

  it("rewrites the arguments of a tool that declares it, on every row, and leaves others alone", () => {
    const inner = new InMemoryActionLog();
    const log = withLoggedArgs(inner, (name) => (name === "typeText" ? typing : undefined));
    log.logAction({ ts: "t", instruction: "i", tool: "typeText", arguments: { text: "my secret search" }, result: "Done.", status: "ok" });
    log.logAction({ ts: "t", instruction: "i", tool: "typeText", arguments: { text: "abc" }, result: null, status: "cancelled" });
    log.logAction({ ts: "t", instruction: "i", tool: "openApp", arguments: { app: "notepad" }, result: "ok", status: "ok" });
    log.logMiss("nothing");
    expect(inner.entries.map((entry) => entry.arguments)).toEqual([{ textChars: 16 }, { textChars: 3 }, { app: "notepad" }, null]);
    expect(JSON.stringify(inner.entries)).not.toContain("secret");
    expect(log.getLast()).toBe(inner.getLast());
  });
});
