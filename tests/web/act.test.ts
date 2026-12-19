// M45c: the judge of an act in a page (core/web/act.ts), from literal reports.
import { describe, expect, it } from "vitest";
import { gained, hasSize, holds, judgeDocument, judgeHit, judgePath, pointIn, takesText, type WebControl } from "../../src/core/web/act.ts";
import type { LiveNode } from "../../src/core/web/pageScripts.ts";

const node = (over: Partial<LiveNode> = {}): LiveNode => ({
  same: false, labels: false, tag: "DIV", type: "", inForm: false, download: false, autocomplete: "", role: "", id: "", name: "",
  ariaLabel: "", link: false, takesFocus: false, editable: false, readOnly: false, disabled: false, text: "", field: null, ...over,
});
const control = (over: Partial<WebControl["web"]> = {}, name = "Next"): WebControl => ({
  number: 1, name, controlType: "Button", position: "top left", enabled: true, rect: { x: 0, y: 0, width: 10, height: 10 },
  automationId: "", actions: ["invoke"], password: false,
  web: {
    frameId: "f", loaderId: "l", backendNodeId: 7, axRole: "button", tag: "BUTTON", idAttr: "", nameAttr: "", ariaLabel: "",
    submits: false, downloads: false, field: null, optionOf: null, outOfView: null, value: null, ...over,
  },
});
const own = node({ same: true, tag: "BUTTON", type: "button", text: "Next" });
const hit = (...path: LiveNode[]) => judgeHit({ visible: true, connected: true, focused: false, path }, control(), "invoke");

describe("the document", () => {
  const tree = (url: string, loaderId: string) => {
    const { origin } = new URL(url);
    return { frame: { id: "top", loaderId, url, securityOrigin: origin }, childFrames: [] };
  };
  it("is the one that was read, at an address that may still be acted in", () => {
    const wanted = { frameId: null, loaderId: "l" };
    expect(judgeDocument(tree("https://www.example.com/a", "l"), wanted)).toBe("ok");
    expect(judgeDocument(tree("https://www.example.com/a", "m"), wanted)).toBe("page-changed");
    expect(judgeDocument(tree("https://www.example.com/a", "l"), { frameId: "gone", loaderId: "l" })).toBe("page-changed");
    expect(judgeDocument(tree("https://accounts.google.com/signin", "l"), wanted)).toBe("page-changed");
  });
});

describe("where a click lands", () => {
  it("on the control, or on something plain inside it", () => {
    expect(hit(own, node())).toBe("ok");
    expect(hit(node({ tag: "SPAN", text: "Next" }), node({ tag: "SVG" }), own)).toBe("ok");
  });

  it.each<[string, Partial<LiveNode>]>([
    ["a button", { tag: "BUTTON", type: "button", text: "Delete" }],
    ["a link", { tag: "A", link: true, text: "Elsewhere" }],
    ["a field", { tag: "INPUT", type: "text" }],
    ["something with a control's role", { role: "Button", text: "Delete" }],
    ["something made to take the focus or a press", { takesFocus: true, text: "Delete" }],
    ["an editable box", { editable: true, text: "Delete" }],
    ["another field's label", { tag: "LABEL", text: "Agree", field: node({ tag: "INPUT", type: "checkbox" }) }],
  ])("%s inside it is another control", (_, over) => {
    expect(hit(node(over), own)).toBe("covered");
  });

  it("the control drawn twice, with its own words, is still the control", () => {
    expect(hit(node({ tag: "BUTTON", type: "button", text: " Next\n" }), own)).toBe("ok");
    expect(hit(node({ tag: "A", link: true, ariaLabel: "Next", text: "→" }), own)).toBe("ok");
    // An anchor with no address is not a link.
    expect(hit(node({ tag: "A", text: "?" }), own)).toBe("ok");
  });

  it("a label of the control counts as the control", () => {
    const box = node({ tag: "INPUT", type: "checkbox", same: true });
    expect(hit(node({ tag: "SPAN" }), node({ tag: "LABEL", labels: true, field: box }))).toBe("ok");
  });

  it("not on it at all; gone; another tab showing", () => {
    expect(hit(node(), node())).toBe("covered");
    expect(judgeHit({ visible: true, connected: false, focused: false, path: [own] }, control(), "invoke")).toBe("none");
    expect(judgeHit({ visible: false, connected: true, focused: false, path: [own] }, control(), "invoke")).toBe("not-front");
  });
});

describe("what it would do, from the live page", () => {
  const judged = (...path: LiveNode[]) => judgePath(path, control(), "invoke");

  it("sends, downloads, or holds a risky word: not without a confirm", () => {
    expect(judged({ ...own, type: "submit", inForm: true })).toBe("unconfirmed");
    expect(judged({ ...own, tag: "INPUT", type: "image", inForm: true })).toBe("unconfirmed");
    expect(judged({ ...own, type: "submit" })).toBe("ok");
    expect(judged(own, node({ tag: "A", link: true, download: true }))).toBe("unconfirmed");
    expect(judged({ ...own, id: "place-order" })).toBe("unconfirmed");
    expect(judged({ ...own, ariaLabel: "Delete" })).toBe("unconfirmed");
    expect(judged(node({ id: "delete-icon" }), own)).toBe("unconfirmed");
    // What merely holds the control is not it: a "checkout" section would make every button in it a confirm.
    expect(judged(own, node({ tag: "SECTION", id: "checkout" }))).toBe("ok");
  });

  it("is let through when it was confirmed, or when it only sets text", () => {
    expect(judgePath([{ ...own, type: "submit", inForm: true }], control({ submits: true }), "invoke")).toBe("ok");
    expect(judgePath([{ ...own, type: "submit", inForm: true }], control({}, "Delete"), "invoke")).toBe("ok");
    expect(judgePath([node({ same: true, tag: "INPUT", type: "text", id: "order" })], control(), "value")).toBe("ok");
  });

  it("a refused field on the way is refused, confirmed or not, even behind a label", () => {
    const password = node({ tag: "INPUT", type: "password" });
    expect(judgePath([password, own], control({ submits: true }), "invoke")).toBe("password");
    expect(judged(own, node({ tag: "LABEL", field: node({ tag: "INPUT", type: "file" }) }))).toBe("file");
  });
});

describe("the point", () => {
  const view = { width: 1000, height: 800 };
  const quad = (x: number, y: number, width: number, height: number) => [x, y, x + width, y, x + width, y + height, x, y + height];

  it("is the centre of what shows of the largest box", () => {
    expect(pointIn({ quads: [quad(10, 10, 100, 20)] }, view)).toEqual({ x: 60, y: 20 });
    expect(pointIn({ quads: [quad(0, 0, 10, 10), quad(100, 100, 50, 10), quad(0, 0, 5, 5)] }, view)).toEqual({ x: 125, y: 105 });
    expect(pointIn({ quads: [quad(-100, 780, 200, 100)] }, view)).toEqual({ x: 50, y: 790 });
  });

  it("is nothing when none of it shows or it has no size", () => {
    expect(pointIn({ quads: [quad(10, 900, 100, 20)] }, view)).toBeNull();
    expect(pointIn({ quads: [] }, view)).toBeNull();
    expect(pointIn({ quads: [quad(10, 10, 0, 0)] }, view)).toBeNull();
    expect(hasSize({ quads: [quad(10, 10, 0, 0)] })).toBe(false);
    // Out of view is not the same as without size.
    expect(hasSize({ quads: [quad(10, 900, 100, 20)] })).toBe(true);
  });
});

describe("text", () => {
  it("read back is what was wanted", () => {
    expect(holds("one two", "one\ntwo", "INPUT")).toBe(true);
    expect(holds("one two", "one\ntwo", "TEXTAREA")).toBe(false);
    expect(holds("one\ntwo", "one\r\ntwo", "TEXTAREA")).toBe(true);
    expect(holds("1234", "123456", "INPUT")).toBe(false);
    expect(holds("x", "", "INPUT")).toBe(false);
  });

  it("typed is there, and was not all along", () => {
    expect(gained("ab", "abc", "c")).toBe(true);
    expect(gained("abc", "abc", "c")).toBe(false);
    expect(gained("ab", "abd", "c")).toBe(false);
  });

  it("goes only into what takes text", () => {
    expect(takesText(node({ tag: "INPUT", type: "search" }))).toBe(true);
    expect(takesText(node({ tag: "TEXTAREA" }))).toBe(true);
    expect(takesText(node({ editable: true }))).toBe(true);
    expect(takesText(node({ tag: "INPUT", type: "checkbox" }))).toBe(false);
    expect(takesText(node({ tag: "INPUT", type: "text", readOnly: true }))).toBe(false);
    expect(takesText(node({ tag: "TEXTAREA", disabled: true }))).toBe(false);
    expect(takesText(node())).toBe(false);
  });
});
