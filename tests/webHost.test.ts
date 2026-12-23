// M45f: the UI Automation host's replies for a browser's window, parsed from LITERAL lines in the shapes PowerShell 5.1's
// ConvertTo-Json prints (a one-entry list can come as the entry alone, an empty one as null, a missing value as absent).
import { describe, expect, it } from "vitest";
import {
  parseReadBackLine,
  parseWebEnumLine,
  parseWebFindLine,
  parseWebFocusLine,
  parseWebLookLine,
} from "../src/main/uia/WindowsElements.ts";

const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
const RECT = { x: 0, y: 90, width: 1200, height: 810 };
const LOOK = {
  foreground: 7001,
  windowRect: { x: 0, y: 0, width: 1200, height: 900 },
  name: "Test page - Brave",
  tabs: [{ id: "42.1", selected: true }, { id: "42.2", selected: false }],
  pages: [{ id: "42.7.3", address: "http://127.0.0.1:4100/form", title: "Test page", rect: RECT }],
  asking: false,
};
const ROW = {
  name: "Send it", controlType: "Button", automationId: "send", rect: { x: 40, y: 200, width: 80, height: 24 },
  enabled: true, offscreen: false, focusable: true, password: false, actions: ["invoke"], states: {},
};

describe("WEBLOOK", () => {
  it("the browser's window: its frame's name, its tabs, its pages, a dialog", () => {
    expect(parseWebLookLine(`WEBLOOK ${b64(JSON.stringify(LOOK))}`)).toEqual(LOOK);
  });

  it("one tab or page comes as itself, none as null; a page with no address has none", () => {
    const one = { ...LOOK, tabs: { id: "42.1", selected: true }, pages: { id: "42.7.3", address: null, title: "", rect: RECT } };
    expect(parseWebLookLine(`WEBLOOK ${b64(JSON.stringify(one))}`)).toMatchObject({
      tabs: [{ id: "42.1", selected: true }], pages: [{ id: "42.7.3", address: null, title: "" }],
    });
    expect(parseWebLookLine(`WEBLOOK ${b64(JSON.stringify({ ...LOOK, tabs: null, pages: null, name: null }))}`)).toMatchObject({ tabs: [], pages: [], name: null });
  });

  it("anything but a plain false for the dialog is one; a tab or page with no id is left out", () => {
    const { asking: _, ...noAsking } = LOOK;
    expect(parseWebLookLine(`WEBLOOK ${b64(JSON.stringify(noAsking))}`)!.asking).toBe(true);
    expect(parseWebLookLine(`WEBLOOK ${b64(JSON.stringify({ ...LOOK, asking: "False" }))}`)!.asking).toBe(true);
    const odd = { ...LOOK, tabs: [{ id: "", selected: true }, { selected: true }], pages: [{ address: "x" }] };
    expect(parseWebLookLine(`WEBLOOK ${b64(JSON.stringify(odd))}`)).toMatchObject({ tabs: [], pages: [] });
    // Only a plain true says a tab is showing.
    const said = { ...LOOK, tabs: [{ id: "42.1", selected: "True" }] };
    expect(parseWebLookLine(`WEBLOOK ${b64(JSON.stringify(said))}`)!.tabs).toEqual([{ id: "42.1", selected: false }]);
  });

  it.each([["ERR uia-failed"], ["WEBLOOK"], ["WEBLOOK not-base64!"], [`WEBLOOK ${b64("[]")}`], [`WEBLOOK ${b64("nope")}`]])("refuses %j", (line) => {
    expect(parseWebLookLine(line)).toBeUndefined();
  });
});

describe("WEBENUM", () => {
  it("the page's rows, each with its frames and a link's or button's value", () => {
    const payload = {
      frames: [null, "http://127.0.0.1:4200/pay"],
      elements: [{ ...ROW, value: null, frames: [] }, { ...ROW, name: "Pay", value: null, frames: [0, 1] }, { ...ROW, controlType: "Hyperlink", value: "http://x/" }],
    };
    const read = parseWebEnumLine(`WEBENUM ${b64(JSON.stringify(payload))}`)!;
    expect(read.frames).toEqual([null, "http://127.0.0.1:4200/pay"]);
    expect(read.elements.map(({ name, value, frames }) => [name, value, frames])).toEqual([["Send it", null, []], ["Pay", null, [0, 1]], ["Send it", "http://x/", []]]);
  });

  it("one frame as itself; a password flag that is not plainly false is a password", () => {
    const payload = { frames: "http://127.0.0.1:4200/pay", elements: { ...ROW, frames: 0, password: "False" } };
    const read = parseWebEnumLine(`WEBENUM ${b64(JSON.stringify(payload))}`)!;
    expect(read.frames).toEqual(["http://127.0.0.1:4200/pay"]);
    expect(read.elements[0]).toMatchObject({ frames: [0], password: true });
  });

  it("a page that is gone, and lines it can't read", () => {
    expect(parseWebEnumLine("WEBENUM gone")).toBeNull();
    for (const line of ["ERR no-target", "WEBENUM", `WEBENUM ${b64("[1]")}`]) expect(parseWebEnumLine(line), line).toBeUndefined();
  });
});

describe("WEBFIND", () => {
  it("the rows for judgeFind, the same rows with their frames, and the look", () => {
    const payload = { windowRect: LOOK.windowRect, found: [{ ...ROW, states: { readOnly: "False" }, frames: [] }], frames: [], look: LOOK };
    const reply = parseWebFindLine(`WEBFIND 7001 ${b64(JSON.stringify(payload))}`)!;
    expect(reply.foreground).toBe(7001);
    expect(reply.found).toEqual([{ name: "Send it", controlType: "Button", automationId: "send", rect: ROW.rect, enabled: true, password: false, readOnly: false, actions: ["invoke"] }]);
    expect(reply.elements[0]!.frames).toEqual([]);
    expect(reply.look.pages[0]!.id).toBe("42.7.3");
  });

  it("a page not found: nothing to act on", () => {
    const payload = { windowRect: LOOK.windowRect, found: [], frames: [], look: { ...LOOK, pages: [] } };
    expect(parseWebFindLine(`WEBFIND 7001 ${b64(JSON.stringify(payload))}`)!.found).toEqual([]);
  });

  it.each([["WEBFIND x e30="], ["WEBFIND 1"], [`FIND 1 ${b64("{}")}`]])("refuses %j", (line) => {
    expect(parseWebFindLine(line)).toBeUndefined();
  });
});

describe("WEBFOCUS", () => {
  it("where the keyboard is: the page, the frames on the way, the element and the look", () => {
    const payload = { foreground: 7001, inside: true, password: false, page: "42.7.3", frames: ["http://127.0.0.1:4200/pay"], element: { ...ROW, controlType: "Edit", frames: 0 }, look: LOOK };
    expect(parseWebFocusLine(`WEBFOCUS ${b64(JSON.stringify(payload))}`)).toMatchObject({
      foreground: 7001, inside: true, password: false, page: "42.7.3", frames: ["http://127.0.0.1:4200/pay"], element: { controlType: "Edit", frames: [0] },
    });
  });

  it("nothing focused, the address bar (no page), and a password flag that can't be read", () => {
    const payload = { foreground: 7001, inside: true, page: null, frames: null, element: null, look: LOOK };
    expect(parseWebFocusLine(`WEBFOCUS ${b64(JSON.stringify(payload))}`)).toMatchObject({ page: null, frames: [], element: null, password: true });
    expect(parseWebFocusLine(`WEBFOCUS ${b64(JSON.stringify({ ...payload, inside: "True", page: "" }))}`)).toMatchObject({ inside: false, page: null });
  });

  it.each([["WEBFOCUS"], ["WEBFOCUS !!"], ["FOCUS 1 1 0"]])("refuses %j", (line) => {
    expect(parseWebFocusLine(line)).toBeUndefined();
  });
});

describe("READBACK", () => {
  it("what the field holds, an empty field, none", () => {
    expect(parseReadBackLine(`READBACK ${b64("Test ünïcode")}`)).toBe("Test ünïcode");
    expect(parseReadBackLine("READBACK ")).toBe("");
    expect(parseReadBackLine("READBACK none")).toBeNull();
    expect(parseReadBackLine("READBACK !!")).toBeUndefined();
    expect(parseReadBackLine("ERR x")).toBeUndefined();
  });
});
