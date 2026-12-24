// docs/keys-plan.md: which key asks, where. The places are written by hand, from what her apps reported on 2026-12-24
// (scripts/focus-facts-recon.ps1) and what seven sites' search boxes looked like (scripts/search-boxes-recon.ts).
import { describe, expect, it } from "vitest";
import type { FocusReply } from "../../src/core/task/act.ts";
import { desktopKeyboard, isHarmlesslyNamed, isNamedSearch, uiaKeyboard, type Keyboard, type KeyPlace } from "../../src/core/task/keyboard.ts";
import { keyNote, keyQuestion, placeMatters, stillMeant, whyKeyAsks } from "../../src/core/task/keyRisk.ts";
import { parseKeys, type KeyCombo } from "../../src/core/task/keys.ts";
import { KeyWishes, keyWordsIn } from "../../src/core/task/keyWords.ts";
import type { FormField, FormShape } from "../../src/core/web/facts.ts";
import { webKeyboard } from "../../src/core/web/keyboard.ts";
import type { LiveNode } from "../../src/core/web/pageScripts.ts";

const key = (label: string): KeyCombo => parseKeys(label) as KeyCombo;
const at = (does: KeyPlace, over: Partial<Keyboard> = {}): Keyboard => ({ kind: "Button", name: "X", does, field: null, ...over });

describe("does it ask?", () => {
  const PLACES: readonly (KeyPlace | null)[] = ["search", "press", "text", "risky", "other", null];
  it.each<[string, readonly (KeyPlace | null)[]]>([
    ["Enter", ["search", "press"]],
    ["Space", ["search", "press", "text"]],
    ["Delete", ["search", "text"]],
    ["Ctrl+Enter", []],
    ["Shift+Delete", []],
    ["Ctrl+C", PLACES],
    ["Ctrl+F", PLACES],
    ["Tab", PLACES],
  ])("%s doesn't in %j, and does everywhere else, whatever she asked for", (label, free) => {
    for (const wished of [true, false]) {
      expect(PLACES.filter((place) => whyKeyAsks(key(label), place === null ? null : at(place), wished) === null)).toEqual(free);
    }
  });

  it.each([["Ctrl+S"], ["Ctrl+V"], ["Ctrl+W"], ["Ctrl+Q"], ["Alt+F4"]])("%s only when her words didn't ask for it, wherever the keyboard is", (label) => {
    for (const place of PLACES) {
      const keyboard = place === null ? null : at(place);
      expect(whyKeyAsks(key(label), keyboard, true)).toBeNull();
      expect(whyKeyAsks(key(label), keyboard, false)).toBe("not-asked");
    }
  });

  it("says why, in codes", () => {
    expect(whyKeyAsks(key("Enter"), null, true)).toBe("no-keyboard");
    expect(whyKeyAsks(key("Enter"), at("risky"), false)).toBe("risky");
    expect(whyKeyAsks(key("Ctrl+Enter"), at("search"), false)).toBe("always");
  });
});

describe("looked at again just before the press", () => {
  const send = at("risky", { name: "Send" });
  it("not asked about: only where it still wouldn't be", () => {
    const meant = { confirmed: false, keyboard: at("search") };
    expect(stillMeant(key("Enter"), at("search", { name: "Another box" }), meant)).toBe(true);
    for (const now of [send, at("text"), null]) expect(stillMeant(key("Enter"), now, meant)).toBe(false);
    expect(stillMeant(key("Ctrl+Enter"), at("search"), meant)).toBe(false);
  });

  it("her yes holds for the one place she was asked about, or for none said", () => {
    const meant = { confirmed: true, keyboard: send };
    expect(stillMeant(key("Enter"), { ...send }, meant)).toBe(true);
    for (const now of [{ ...send, name: "Delete" }, { ...send, kind: "A" }, { ...send, does: "press" as const }, null]) expect(stillMeant(key("Enter"), now, meant)).toBe(false);
    expect(stillMeant(key("Enter"), send, { confirmed: true, keyboard: null })).toBe(true);
  });

  it("only the keys whose place matters are looked up", () => {
    expect(["Enter", "Space", "Delete", "Ctrl+Enter", "Shift+Delete", "Ctrl+V", "Ctrl+S", "Alt+F4", "Tab", "Ctrl+C"].filter((label) => placeMatters(key(label)))).toEqual([
      "Enter", "Space", "Delete", "Ctrl+Enter", "Shift+Delete", "Ctrl+V",
    ]);
  });
});

describe("the question", () => {
  it.each<[string, Keyboard | null, string]>([
    ["Enter", at("risky", { name: "Send" }), 'Press Enter on "Send" in Slack?'],
    ["Enter", at("other", { kind: "ListItem", name: "Inbox" }), 'Press Enter on "Inbox" in Slack?'],
    ["Delete", at("other", { kind: "ListItem", name: "notes.txt" }), 'Press Delete on "notes.txt" in Slack? Anything else selected there goes too.'],
    ["Shift+Delete", at("other", { kind: "ListItem", name: "notes.txt" }), 'Press Shift+Delete on "notes.txt" in Slack? Anything else selected there goes too.'],
    ["Enter", at("text", { kind: "Edit", name: "Message Priya" }), "Press Enter in Slack? I can't tell what it will do there."],
    ["Enter", at("other", { kind: "Pane", name: "The window's title" }), "Press Enter in Slack? I can't tell what it will do there."],
    ["Enter", at("risky", { name: "" }), "Press Enter in Slack? I can't tell what it will do there."],
    ["Enter", null, "Press Enter in Slack? I can't tell what it will do there."],
    ["Ctrl+Enter", null, "Press Ctrl+Enter in Slack?"],
    ["Ctrl+S", at("risky", { name: "Send" }), "Press Ctrl+S in Slack?"],
    ["Ctrl+V", null, "Press Ctrl+V in Slack? It pastes what's on your clipboard."],
  ])("%s", (label, keyboard, question) => {
    expect(keyQuestion(key(label), keyboard, " in Slack")).toBe(question);
  });

  it("the log has codes, never the name", () => {
    expect(keyNote(key("Enter"), at("risky", { name: "Pay Priya" }), "risky")).toBe("key Enter | on Button (risky) | asks risky");
    expect(keyNote(key("Delete"), null, "no-keyboard")).toBe("key Delete | on - | asks no-keyboard");
    expect(keyNote(key("Ctrl+S"), null, null)).toBe("key Ctrl+S | asks no");
  });
});

describe("where the keyboard is, in a window", () => {
  const element = (controlType: string, name: string, over: Partial<{ automationId: string; actions: string[]; states: Record<string, string>; password: boolean }> = {}) => ({
    controlType, name, automationId: "", actions: ["value"], states: { readOnly: "False" }, password: false, ...over,
  });
  const does = (...args: Parameters<typeof element>): KeyPlace => uiaKeyboard(element(...args), null).does;

  it("her apps, as they reported it", () => {
    expect(does("Document", "Text editor")).toBe("text");
    // A FILE says it can be edited. Taken for text, Delete would delete it without asking.
    expect(does("ListItem", "notes.txt", { actions: ["invoke", "select", "value"] })).toBe("other");
    expect(does("Edit", "Search Documents")).toBe("search");
    expect(does("Edit", "Find a setting", { automationId: "SearchTextBox" })).toBe("search");
    for (const kind of ["Pane", "Group", "Text", "Document"]) expect(does(kind, "Delete all", { actions: [], states: {} }), kind).toBe("other");
  });

  it("text is a text box that can be written in, and no password", () => {
    expect(does("Edit", "Name")).toBe("text");
    expect(does("Edit", "Name", { states: { readOnly: "True" } })).toBe("other");
    expect(does("Edit", "Name", { states: {} })).toBe("other");
    expect(does("Edit", "Search", { password: true })).toBe("other");
    expect(does("ComboBox", "Search with Google or enter address")).toBe("search");
    expect(does("ComboBox", "Font")).toBe("other");
    expect(does("DataItem", "A1")).toBe("other");
  });

  it("a button, link or menu item is as harmless as its name", () => {
    for (const kind of ["Button", "Hyperlink", "MenuItem"]) {
      expect(does(kind, "View")).toBe("press");
      expect(does(kind, "Place order")).toBe("risky");
      expect(does(kind, "")).toBe("risky");
    }
    expect(does("Button", "View", { automationId: "btnSend" })).toBe("risky");
    for (const kind of ["CheckBox", "TabItem", "ListItem", "SplitButton"]) expect(does(kind, "View"), kind).toBe("other");
  });

  it("a window's reply: null when it isn't in front, or the keyboard isn't in it", () => {
    const reply = (over: Partial<FocusReply>): FocusReply => ({
      foreground: 7, inside: true, password: false,
      element: { ...element("Edit", "Search"), rect: { x: 0, y: 0, width: 1, height: 1 }, enabled: true, offscreen: false, focusable: true }, ...over,
    });
    expect(desktopKeyboard(reply({}), 7)).toMatchObject({ does: "search" });
    for (const over of [{ foreground: 8 }, { inside: false }, { element: null }]) expect(desktopKeyboard(reply(over), 7)).toBeNull();
    // Either report of a password is enough.
    expect(desktopKeyboard(reply({ password: true }), 7)).toMatchObject({ does: "other", field: "password" });
  });
});

describe("names", () => {
  const named = (name: string, id = "") => ({ name, id });
  it("harmless, or not", () => {
    for (const name of ["View", "Next page", "Go to top", "No results", "Wi-Fi", "Start menu", "Open", "Cancel"]) expect(isHarmlesslyNamed(named(name)), name).toBe(true);
    for (const name of [
      "OK", "Yes", "Yes, I'm sure", "Continue", "Continue to payment", "Confirm", "Next", "Go", "No", "Done", "Apply", "Allow", "Accept all", "I agree",
      "Delete", "Send", "Pay ₹499", "Buy now", "Place order", "Don\u2019t save", "Sign out", "", "→",
    ]) expect(isHarmlesslyNamed(named(name)), name).toBe(false);
    expect(isHarmlesslyNamed(named("Fine", "btnOk"))).toBe(false);
    expect(isHarmlesslyNamed({ ...named("Fine"), ariaLabel: "Confirm" })).toBe(false);
    expect(isHarmlesslyNamed({ ...named("Fine"), nameAttr: "place-order" })).toBe(false);
  });

  it("a search box, or one that is written in", () => {
    for (const name of ["Search", "Search GitHub", "Type here to search", "Search Documents", "Find", "Find what:"]) expect(isNamedSearch(named(name)), name).toBe(true);
    expect(isNamedSearch(named("", "SearchTextBox"))).toBe(true);
    for (const name of ["Message Priya", "Search or send a message", "Search or start a new chat", "Add a comment", "Name", "Research", "Find and replace", ""]) {
      expect(isNamedSearch(named(name)), name).toBe(false);
    }
    expect(isNamedSearch(named("Search", "message-box"))).toBe(false);
  });
});

describe("where the keyboard is, in a page", () => {
  const node = (over: Partial<LiveNode> = {}): LiveNode => ({
    same: true, labels: false, tag: "INPUT", type: "text", inForm: false, download: false, autocomplete: "", role: "", id: "", name: "", ariaLabel: "",
    link: false, takesFocus: false, editable: false, readOnly: false, disabled: false, text: "", field: null, form: null, acts: false, ...over,
  });
  const field = (over: Partial<FormField> = {}): FormField =>
    ({ tag: "INPUT", type: "text", autocomplete: "", role: "", id: "", name: "", ariaLabel: "", placeholder: "", editable: false, ...over });
  const BUTTON = field({ tag: "BUTTON", type: "submit" });
  const form = (fields: FormField[], over: Partial<FormShape> = {}): FormShape =>
    ({ method: "get", action: "", role: "", buttonMethod: null, buttonAction: null, more: false, fields: [...fields, BUTTON], ...over });
  const look = (path: LiveNode[], name = "") => webKeyboard({ visible: true, connected: true, focused: true, path }, name);
  const inForm = (shape: FormShape, over: Partial<LiveNode> = {}) => look([node({ inForm: true, form: shape, ...over }), node({ same: false, tag: "FORM", type: "" })]).does;
  const FORM = node({ same: false, tag: "FORM", type: "" });

  it("the search boxes of real sites", () => {
    // YouTube, Wikipedia, Amazon, Spotify: an input in a form that only fetches.
    expect(inForm(form([field({ name: "search_query", role: "combobox" })]))).toBe("search");
    expect(inForm(form([field({ type: "search" }), field({ type: "hidden" })]), { type: "search" })).toBe("search");
    // GitHub: no form, so only its name says it.
    expect(look([node({ ariaLabel: "Search GitHub" })], "Search GitHub").does).toBe("search");
    // Google: a textarea that says it is one line.
    const google = form([field({ tag: "TEXTAREA", type: "", name: "q", role: "combobox" })]);
    expect(inForm(google, { tag: "TEXTAREA", type: "", role: "combobox" })).toBe("search");
    expect(inForm(google, { tag: "TEXTAREA", type: "" })).toBe("text");
    // As a Brave window gets it: a picture picker first, and buttons that send nothing.
    const brave = (holdsFile: boolean) => ({
      ...google,
      fields: [field({ type: "file", holdsFile }), google.fields[0]!, field({ tag: "BUTTON", type: "button", ariaLabel: "AI Mode" }), field({ tag: "BUTTON", type: "button" })],
    });
    expect(inForm(brave(false), { tag: "TEXTAREA", type: "", role: "combobox" })).toBe("search");
    expect(inForm(brave(true), { tag: "TEXTAREA", type: "", role: "combobox" })).toBe("text");
  });

  it.each<[string, FormShape]>([
    ["a form that sends", form([field({ type: "search" })], { method: "post" })],
    ["another field in it", form([field({ type: "search" }), field({ name: "email" })])],
    ["a long text beside it", form([field({ type: "search" }), field({ tag: "TEXTAREA", type: "" })])],
    ["a button that sends it elsewhere", { ...form([field({ type: "search" })]), fields: [field({ type: "search" }), { ...BUTTON, elsewhere: true }] }],
    ["a button with a risky id", { ...form([field({ type: "search" })]), fields: [field({ type: "search" }), { ...BUTTON, id: "buy-now" }] }],
    ["a box that says nothing of a search", form([field({ name: "email" })])],
  ])("no search: %s", (_, shape) => {
    expect(inForm(shape)).toBe("text");
  });

  it("no search with no form: a chat box, a plain field, one in a form that can't be told", () => {
    expect(look([node()], "Search or send a message").does).toBe("text");
    expect(look([node({ type: "search", id: "chat" })], "").does).toBe("text");
    expect(look([node()], "Your name").does).toBe("text");
    expect(look([node(), FORM], "Search").does).toBe("text");
    expect(look([node({ tag: "DIV", type: "", editable: true })], "Search").does).toBe("text");
    expect(look([node({ type: "search" })], "").does).toBe("search");
  });

  it("a button, a link: by what it does and what it's called", () => {
    const button = (over: Partial<LiveNode> = {}, name = "Preview") => look([node({ tag: "BUTTON", type: "button", ...over })], name).does;
    expect(button()).toBe("press");
    expect(button({ type: "submit", inForm: true, form: form([field({ name: "email" })]) })).toBe("risky");
    expect(button({ type: "submit", inForm: true, form: form([field({ type: "search" })]) }, "Search")).toBe("press");
    expect(button({ type: "submit", inForm: true, form: null })).toBe("risky");
    expect(button({ download: true })).toBe("risky");
    expect(button({ id: "place-order" })).toBe("risky");
    expect(button({}, "Pay")).toBe("risky");
    expect(button({}, "")).toBe("risky");
    expect(button({ type: "reset" })).toBe("other");
    expect(button({ role: "switch" })).toBe("other");
    expect(look([node({ tag: "A", type: "", link: true })], "Docs").does).toBe("press");
    expect(look([node({ tag: "A", type: "" })], "Docs").does).toBe("other");
    expect(look([node({ tag: "DIV", type: "", role: "Button" })], "Docs").does).toBe("press");
    // Inside something that downloads: a click travels up.
    expect(look([node({ tag: "BUTTON", type: "button" }), node({ same: false, tag: "A", type: "", link: true, download: true })], "Notes").does).toBe("risky");
  });

  it("a field she fills in, and a tag a page made up", () => {
    expect(look([node({ type: "password" })], "Search")).toMatchObject({ does: "other", field: "password" });
    expect(look([node({ autocomplete: "cc-number", type: "search" })], "Search")).toMatchObject({ does: "other", field: "card" });
    expect(look([node({ tag: "MY-SECRET-TAG", type: "" })], "x").kind).toBe("other");
    expect(look([node({ type: "checkbox" })], "x")).toMatchObject({ kind: "INPUT", does: "other" });
  });
});

describe("her words", () => {
  const NOTHING = { save: false, paste: false, close: "no" };
  it.each<[string, Partial<ReturnType<typeof keyWordsIn>>]>([
    ["save it and close", { save: true, close: "window" }],
    ["please save this", { save: true }],
    ["Type hello, then save the file.", { save: true }],
    ["can you save", { save: true }],
    ["turn on word wrap and save it as notes", { save: true }],
    ["close Notepad", { close: "window" }],
    ["quit Google Chrome", { close: "window" }],
    ["close this window now", { close: "window" }],
    ["close the tab", { close: "tab" }],
    ["close this file", { close: "tab" }],
    ["close the tab and close Notepad", { close: "window" }],
    ["close without saving", { close: "window" }],
    ["close it and don\u2019t save", { close: "window" }],
    ["paste it in the search box", { paste: true }],
    ["open Notepad and paste what I copied", { paste: true }],
  ])("%s", (words, found) => {
    expect(keyWordsIn(words)).toEqual({ ...NOTHING, ...found });
  });

  it.each([
    ["don't save"], ["don\u2019t save it and close"], ["do not close the window"], ["never save this"], ["find a caf\u00e9 close to me"], ["close friends list"],
    ["search for how to save money"], ["save money tips"], ["how do I save it and close"], ["is it saved"], ["close the menu"], ["close the dialog"], ["close the deal"],
    ['type "save it"'], ["type \u201csave it and close\u201d"], ["type 'save it' here"], ["find the save button"], ["press enter"], ["exit full screen"], ["delete this file"],
    ["search for copy and paste tricks without me asking to paste".replace("and paste tricks ", "")],
  ])("nothing in %j", (words) => {
    expect(keyWordsIn(words)).toEqual(NOTHING);
  });

  it("one request covers one press, and a tab is not the window", () => {
    const tab = new KeyWishes("close the tab and save it");
    expect(["Ctrl+W", "Alt+F4", "Ctrl+Q", "Ctrl+S", "Ctrl+V", "Enter"].filter((label) => tab.allows(label))).toEqual(["Ctrl+W", "Ctrl+S"]);
    tab.use("Ctrl+W");
    tab.use("Tab");
    expect(["Ctrl+W", "Ctrl+S"].map((label) => tab.allows(label))).toEqual([false, true]);
    const window = new KeyWishes("close Notepad");
    expect(["Ctrl+W", "Alt+F4", "Ctrl+Q"].every((label) => window.allows(label))).toBe(true);
    window.use("Alt+F4");
    expect(["Ctrl+W", "Alt+F4", "Ctrl+Q"].some((label) => window.allows(label))).toBe(false);
  });
});
