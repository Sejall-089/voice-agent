// M45f: what the UI Automation tier makes of a browser window and its page (core/web/plain.ts). The window names, frames
// and controls are the shapes scripts/uia-page-recon.mjs measured on the local test site in Chrome, Brave and Edge.
import { describe, expect, it } from "vitest";
import {
  fieldOf,
  isOwn,
  isPlainBrowser,
  judgeFrame,
  judgeLook,
  plainActions,
  plainFacts,
  isPlainRisky,
  plainWindow,
  type PlainRead,
} from "../../src/core/web/plain.ts";
import { button, checkBox, edit, el, link, look, OTHER_SITE, page, radio, SITE, VIEW, WINDOW } from "../fakes/plain.ts";

describe("which browsers, and which of their windows", () => {
  it("only the three measured browsers are worked in this way; any other stays Show me", () => {
    expect(["chrome", "msedge", "brave", "Brave"].map(isPlainBrowser)).toEqual([true, true, true, true]);
    expect(["firefox", "opera", "vivaldi", "arc", "notepad", ""].map(isPlainBrowser)).toEqual([false, false, false, false, false, false]);
  });

  it.each<[string | null, string, "ordinary" | "private" | "unknown"]>([
    ["Test page - Google Chrome", "chrome", "ordinary"],
    ["Test page - Google Chrome - Work", "chrome", "ordinary"],
    ["Test page - Brave", "brave", "ordinary"],
    ["Test page - Microsoft Edge", "msedge", "ordinary"],
    ["Test page - Profile 1 - Microsoft Edge", "msedge", "ordinary"],
    ["Test page - Google Chrome (Incognito)", "chrome", "private"],
    ["Test page - Brave (Private)", "brave", "private"],
    ["Test page - Microsoft Edge (InPrivate)", "msedge", "private"],
    // A guest window is worked in as an ordinary one (her call, 2026-12-23); in another language it reads as private.
    ["Test page - Google Chrome (Guest)", "chrome", "ordinary"],
    ["Test page - Microsoft Edge (Guest)", "msedge", "ordinary"],
    ["Test page - Google Chrome (Gast)", "chrome", "private"],
    ["Test page - Google Chrome - Work (Guest)", "chrome", "private"],
    ["Fake (Guest) - Brave (Private)", "brave", "private"],
    // In another language the mark is another word, still in brackets.
    ["Test page - Google Chrome (Inkognito)", "chrome", "private"],
    // The title is the page's to write: only the last mark counts.
    ["Fake - Brave - Brave (Private)", "brave", "private"],
    ["Test page - Google Chrome - Work (Incognito)", "chrome", "private"],
    ["Test page - Google Chrome - Work (main)", "chrome", "private"],
    ["Test page - Google Chrome-ish", "chrome", "unknown"],
    ["Test page", "chrome", "unknown"],
    ["Test page - Brave", "chrome", "unknown"],
    [null, "brave", "unknown"],
    ["Test page - Mozilla Firefox", "firefox", "unknown"],
  ])("%s in %s: %s", (name, program, kind) => {
    expect(judgeFrame(name, program)).toBe(kind);
  });
});

describe("the page she is on", () => {
  it("an ordinary page: its tab, its document and its host", () => {
    const seen = judgeLook(look(), "brave");
    expect(seen).toEqual({ tab: "42.1", page: page("p1", `${SITE}/form`), host: "127.0.0.1:4100" });
  });

  it("a private window is refused, before anything else about it", () => {
    expect(judgeLook(look({ name: "Test page - Brave (Private)", asking: true }), "brave")).toEqual({ refused: "private" });
  });

  it("a window with no browser's name (an app's own window, a pop-up) is not this tier's", () => {
    expect(judgeLook(look({ name: "Test page" }), "brave")).toBe("unknown");
    expect(judgeLook(look({ name: null }), "brave")).toBe("unknown");
  });

  it("a dialog of the page's: asking, whatever else is there", () => {
    expect(judgeLook(look({ asking: true, pages: [] }), "brave")).toBe("asking");
  });

  it("unclear: no tab or two showing, no page, two pages (a split view), or no address", () => {
    const one = [{ id: "42.1", selected: true }];
    expect(judgeLook(look({ tabs: [{ id: "42.1", selected: false }] }), "brave")).toBe("unclear");
    expect(judgeLook(look({ tabs: [...one, { id: "42.2", selected: true }] }), "brave")).toBe("unclear");
    expect(judgeLook(look({ pages: [] }), "brave")).toBe("unclear");
    expect(judgeLook(look({ pages: [page("p1", `${SITE}/a`), page("p2", `${SITE}/b`)] }), "brave")).toBe("unclear");
    expect(judgeLook(look({ pages: [page("p1", null)] }), "brave")).toBe("unclear");
  });

  it("an empty tab is the one page of the browser's own a task may start from", () => {
    expect(judgeLook(look({ pages: [page("p1", "")] }), "brave")).toEqual({ blank: "42.1" });
    expect(judgeLook(look({ pages: [page("p1", "about:blank")] }), "brave")).toEqual({ blank: "42.1" });
  });

  it.each([
    ["chrome://settings/", "browser-page"],
    ["brave://settings/", "browser-page"],
    ["chrome-error://chromewebdata/", "browser-page"],
    ["https://accounts.google.com/signin", "google-account"],
    ["https://chromewebstore.google.com/", "extension-store"],
  ])("%s is refused", (address, refused) => {
    expect(judgeLook(look({ pages: [page("p1", address)] }), "brave")).toEqual({ refused });
  });
});

describe("another site's frames", () => {
  const frames = [null, `${OTHER_SITE}/frame`, null, `${SITE}/same-frame`];
  it("the page's own elements, and those in a frame of the same site", () => {
    expect(isOwn({ frames: [] }, frames, `${SITE}/frames`)).toBe(true);
    expect(isOwn({ frames: [2, 3] }, frames, `${SITE}/frames`)).toBe(true);
  });
  it("not in another site's frame, nor in a frame whose document gave no address", () => {
    expect(isOwn({ frames: [0, 1] }, frames, `${SITE}/frames`)).toBe(false);
    expect(isOwn({ frames: [0] }, frames, `${SITE}/frames`)).toBe(false);
    // Another port is another site.
    expect(isOwn({ frames: [1] }, [`http://127.0.0.1:4101/`], `${SITE}/x`)).toBe(false);
  });
  it("a page that is not http or https owns nothing", () => {
    expect(isOwn({ frames: [] }, [], "file:///C:/x.html")).toBe(false);
  });
});

describe("one control", () => {
  it("what can be done: a check box is ticked, not pressed or typed in; a radio chosen; a field typed in", () => {
    expect(plainActions(checkBox("Subscribe"))).toEqual(["toggle"]);
    expect(plainActions(radio("By phone"))).toEqual(["select"]);
    expect(plainActions(edit("Your name"))).toEqual(["value"]);
    expect(plainActions(button("Send it"))).toEqual(["invoke"]);
    expect(plainActions(link("Docs", `${SITE}/docs`))).toEqual(["invoke"]);
    expect(plainActions(el("Topic", "ComboBox", { actions: ["expand", "value"] }))).toEqual(["expand", "value"]);
  });

  it.each([
    // UI Automation knows a password field only by type=password.
    [edit("Anything", { password: true }), "password"],
    // autocomplete=current-password on type=text looks like any field: its words say what it is.
    [edit("Your password"), "password"],
    [edit("", { automationId: "user-pwd" }), "password"],
    [edit("PIN"), "password"],
    [edit("Card number"), "card"],
    [edit("Name on card"), "card"],
    [edit("Security code"), "card"],
    [edit("", { automationId: "cvv2" }), "card"],
    [edit("Expiry (MM/YY)"), "card"],
    [el("Expiry month", "ComboBox", { actions: ["expand", "value"] }), "card"],
    [edit("Code from your phone"), "code"],
    [edit("", { automationId: "otpInput" }), "code"],
    [edit("Verification code"), "code"],
    // A file field: a Button that takes a value.
    [el("Attach a file: No file chosen", "Button", { actions: ["invoke", "value"], value: "No file chosen" }), "file"],
  ] as const)("%# refused as %s", (element, field) => {
    expect(fieldOf(element)).toBe(field);
  });

  it.each([
    edit("Your name"),
    edit("Shipping address"),
    edit("Search"),
    edit("Discount code"),
    // A colour input is a Button with a value too.
    el("Pick a colour", "Button", { actions: ["invoke", "value"], value: "0% red 50% green 100% blue" }),
    // Words on a button refuse nothing: only places that take text are fields.
    button("Show password"),
    checkBox("Remember my card"),
  ])("%# is not a field she fills in", (element) => {
    expect(fieldOf(element)).toBeNull();
  });

  it("a link's address is kept; nothing else's value is", () => {
    expect(plainFacts(link("Docs", `${SITE}/docs`))).toEqual({ field: null, address: `${SITE}/docs` });
    expect(plainFacts(el("Pick a colour", "Button", { actions: ["invoke", "value"], value: "0% red" }))).toEqual({ field: null, address: null });
  });
});

// Her call (2026-12-23): as on the other tiers, a risky word in the name or HTML id is what asks first. What UI Automation
// can't see (a submit, a download) is not caught here; SECURITY.md says so.
describe("what is confirmed on this tier", () => {
  const risk = (element: ReturnType<typeof el>, action: Parameters<typeof isPlainRisky>[1]) => isPlainRisky(element, action);

  it("a press, tick, option or opening with a risky word in its name", () => {
    for (const name of ["Send it", "Place order", "Delete", "Buy now", "Subscribe"]) expect(risk(button(name), "invoke"), name).toBe(true);
    expect(risk(link("Unsubscribe", `${SITE}/u`), "invoke")).toBe(true);
    expect(risk(checkBox("I agree to the terms"), "toggle")).toBe(true);
    expect(risk(el("Share", "Button", { actions: ["expand"] }), "expand")).toBe(true);
  });

  it("or in its HTML id, whatever its name says", () => {
    expect(risk(radio("Monthly", { automationId: "subscribe-monthly" }), "select")).toBe(true);
    expect(risk(button("Go", { automationId: "place-order" }), "invoke")).toBe(true);
  });

  it("anything else is not, buttons included", () => {
    for (const name of ["Preview", "Next", "Open menu", "Search"]) expect(risk(button(name), "invoke"), name).toBe(false);
    expect(risk(el("Bold", "Button", { actions: ["toggle"] }), "toggle")).toBe(false);
    expect(risk(el("File", "MenuItem", { actions: ["expand"] }), "expand")).toBe(false);
    expect(risk(link("Docs", `${SITE}/docs`), "invoke")).toBe(false);
    expect(risk(link("Run", "javascript:void(0)"), "invoke")).toBe(false);
    expect(risk(checkBox("Dark mode"), "toggle")).toBe(false);
    expect(risk(radio("By phone"), "select")).toBe(false);
  });

  it("setting text never is, whatever the field is called", () => {
    expect(risk(edit("Confirm your email"), "value")).toBe(false);
    expect(risk(edit("Send to", { automationId: "delete-note" }), "value")).toBe(false);
  });
});

describe("one round's list", () => {
  const from = { handle: 7001, target: "browser" as const, app: "Brave", windowRect: WINDOW, wanted: "" };
  const seen = { tab: "42.1", page: page("p1", `${SITE}/frames`), host: "127.0.0.1:4100" };

  it("the page's own controls only; another site's frame is left out whole and counted", () => {
    const read: PlainRead = {
      frames: [null, `${OTHER_SITE}/pay`],
      elements: [
        edit("Your name"),
        button("Pay now", { frames: [0, 1] }),
        edit("Card number", { frames: [0, 1] }),
        button("Send it"),
        el("Just text", "Text"),
      ],
    };
    const window = plainWindow(read, seen, from);
    expect(window.controls.map(({ name }) => name)).toEqual(["Your name", "Send it"]);
    expect(window.plain).toEqual({ host: "127.0.0.1:4100", page: "p1", notListed: 0, framesNotRead: 1 });
    expect(window.web).toBeUndefined();
  });

  it("a field she fills in is listed, marked as one; a password field is a password", () => {
    const window = plainWindow({ frames: [], elements: [edit("Card number"), edit("Secret", { password: true })] }, seen, from);
    expect(window.controls.map(({ plain, password }) => [plain?.field, password])).toEqual([["card", false], ["password", true]]);
  });

  it("what is off the screen, or has no name, is not listed", () => {
    const read: PlainRead = { frames: [], elements: [button("Far down", { offscreen: true }), button(""), button("Here")] };
    expect(plainWindow(read, seen, from).controls.map(({ name }) => name)).toEqual(["Here"]);
  });

  it("the states as the model sees them, from the patterns' own words", () => {
    const window = plainWindow({ frames: [], elements: [checkBox("Dark mode", true), radio("By phone", { states: { selected: "True" } })] }, seen, from);
    expect(window.controls.map(({ toggled, selected }) => [toggled, selected])).toEqual([["on", undefined], [undefined, true]]);
  });

  it("over the cap, the ones with her words are kept, in the page's order, and the rest counted", () => {
    const many = Array.from({ length: 160 }, (_, at) => button(`Item ${at}`, { rect: { x: 40, y: 100 + at * 4, width: 100, height: 3 } }));
    const wanted = button("Basket checkout", { rect: { x: 40, y: 880, width: 100, height: 10 } });
    const window = plainWindow({ frames: [], elements: [...many, wanted] }, seen, { ...from, wanted: "go to the basket" });
    expect(window.controls).toHaveLength(150);
    expect(window.controls.at(-1)!.name).toBe("Basket checkout");
    expect(window.plain!.notListed).toBe(11);
    expect(window.controls.every(({ rect }) => rect.y >= VIEW.y)).toBe(true);
  });
});
