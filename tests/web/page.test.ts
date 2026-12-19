// M45b: a page built from Chrome's own answers (core/web/page.ts, facts.ts, snapshot.ts). The captures are the local
// test site's pages at a device scale of 1.5 (scripts/web-capture.mjs).
import { describe, expect, it } from "vitest";
import { buildWebPage, readableFrames, type RawPage } from "../../src/core/web/page.ts";
import { WebReadFailed, type WebElement, type WebPage } from "../../src/core/web/types.ts";
import { capture, type CaptureName } from "../fakes/web.ts";

const page = (name: CaptureName): WebPage => buildWebPage(capture(name), "127.0.0.1:8745");

function named(from: WebPage, name: string): WebElement {
  const found = from.elements.filter((element) => element.name === name);
  expect(found, name).toHaveLength(1);
  return found[0]!;
}

describe("what sends a form", () => {
  it("is read from the page's structure, for every kind of button in a form", () => {
    const form = page("form");
    const submits = Object.fromEntries(
      form.elements.filter((element) => element.role === "button").map(({ name, facts }) => [name, facts.submits]),
    );
    expect(submits).toEqual({
      "Send it": true,
      "Send now": true,
      Go: true,
      "Send from outside": true,
      Preview: false,
      Clear: false,
    });
  });

  it("goes up from a control to the button it sits in, and knows an unknown type submits", () => {
    const odd = page("odd");
    const wrapped = odd.elements.filter(({ name }) => name === "Send wrapped");
    expect(wrapped.map(({ facts }) => [facts.tag, facts.submits])).toEqual([
      ["BUTTON", true],
      ["SPAN", true],
    ]);
    expect(named(odd, "Odd type").facts.submits).toBe(true);
  });

  it("catches the button a table's broken form owns, which has no form above it", () => {
    expect(named(page("odd"), "Table send").facts.submits).toBe(true);
  });

  it("does not call a plain button outside any form a send", () => {
    expect(named(page("widgets"), "Options").facts.submits).toBe(false);
    expect(named(page("checkout"), "Continue").facts.submits).toBe(false);
  });
});

describe("downloads", () => {
  it("are known from the download attribute only", () => {
    const links = page("links");
    expect(named(links, "Get the notes").facts.downloads).toBe(true);
    expect(named(links, "Go to the widgets page").facts.downloads).toBe(false);
    // The server decides this one: only the download guard (M45c) can stop it.
    expect(named(links, "Get the report (the server says it is a download)").facts.downloads).toBe(false);
  });
});

describe("fields that are refused", () => {
  it("are told apart by type and autocomplete, and offer nothing", () => {
    const fields = page("fields");
    const refused = fields.elements.filter(({ facts }) => facts.field !== null);
    expect(refused.map(({ name, facts, actions }) => [name, facts.field, actions])).toEqual([
      ["Password", "password", []],
      ["New password (text type, marked by autocomplete only)", "password", []],
      ["Code from your phone", "code", []],
      ["Card number", "card", []],
      ["Expiry", "card", []],
      ["Security code", "card", []],
      ["Attach a file", "file", []],
    ]);
    expect(named(fields, "Username").actions).toEqual(["value"]);
  });

  it("finds a card field among other autocomplete words, and a file box behind a label drawn as a button", () => {
    const odd = page("odd");
    expect(named(odd, "Card").facts.field).toBe("card");
    expect(named(odd, "Choose a picture")).toMatchObject({ actions: [], facts: { field: "file", tag: "LABEL" } });
  });

  it("judges a label by every element with its id, when a page uses one id twice", () => {
    expect(named(page("more"), "Add a photo")).toMatchObject({ actions: [], facts: { field: "file" } });
  });

  it("never carry their value, while an ordinary field does", () => {
    // Both values are in what Chrome answered, so this can fail.
    const raw = JSON.stringify(capture("odd"));
    expect(raw).toContain("hunter2-not-real");
    expect(raw).toContain("4111111111111111");
    const odd = page("odd");
    expect(JSON.stringify(odd)).not.toContain("hunter2");
    expect(JSON.stringify(odd)).not.toContain("4111");
    expect(JSON.stringify(odd)).not.toContain("•");
    expect(named(odd, "City").facts.value).toBe("Pune");
    expect(JSON.stringify(page("fields"))).not.toContain("No file chosen");
  });

  it("cuts a long value at 100 characters", () => {
    const raw = JSON.parse(JSON.stringify(capture("odd")).replaceAll('"Pune"', JSON.stringify("x".repeat(300)))) as RawPage;
    expect(named(buildWebPage(raw, "h"), "City").facts.value).toBe(`${"x".repeat(100)}...`);
  });
});

describe("what a control can do and how it stands", () => {
  it("reads fields, choices, switches and menus", () => {
    const form = page("form");
    expect(named(form, "Your name")).toMatchObject({ role: "textbox", actions: ["value"], readOnly: false });
    expect(named(form, "By email")).toMatchObject({ actions: ["select"], selected: true });
    expect(named(form, "By phone")).toMatchObject({ actions: ["select"], selected: false });
    expect(named(form, "Send me the newsletter")).toMatchObject({ actions: ["toggle"], toggled: "off" });
    const widgets = page("widgets");
    expect(named(widgets, "Options")).toMatchObject({ actions: ["invoke", "expand"], expanded: false });
    expect(named(widgets, "Appearance")).toMatchObject({ actions: ["select"], selected: false });
    const odd = page("odd");
    expect(named(odd, "Bold")).toMatchObject({ actions: ["invoke", "toggle"], toggled: "on" });
    expect(named(odd, "Not now").enabled).toBe(false);
    expect(named(odd, "Account name").readOnly).toBe(true);
    expect(named(odd, "Note")).toMatchObject({ actions: ["value"], facts: { tag: "DIV" } });
  });

  it("reads the kinds of field Chrome names its own way", () => {
    const more = page("more");
    expect(named(more, "More about this")).toMatchObject({ actions: ["expand"], expanded: false, facts: { tag: "SUMMARY" } });
    const shown = ["Arrival", "Meeting", "Wake up at", "Month", "Colour", "Volume"].map((name) => named(more, name));
    expect(shown.map(({ role, actions, facts }) => [role, actions, facts.value])).toEqual([
      ["Date", [], "2026-12-24"],
      ["DateTime", [], null],
      ["InputTime", [], null],
      ["DateTime", [], null],
      ["ColorWell", [], "#000000"],
      ["slider", [], "50"],
    ]);
    expect(named(more, "Guests")).toMatchObject({ role: "spinbutton", actions: ["value"], facts: { value: "2" } });
    expect(named(more, "Town")).toMatchObject({ role: "combobox", actions: ["value"] });
    expect(named(more, "Dark mode")).toMatchObject({ actions: ["toggle"], toggled: "on" });
    // Its own box has no size, so it is found and clicked at its label.
    const offers = named(more, "Email me offers");
    expect(offers).toMatchObject({ actions: ["toggle"], toggled: "off", facts: { tag: "INPUT", outOfView: null } });
    expect(offers.rect.width).toBeGreaterThan(50);
    expect(named(more, "Toppings")).toMatchObject({ role: "select", actions: [] });
    // An editable box with no role and no name.
    expect(named(more, "unnamed field")).toMatchObject({
      role: "textbox",
      actions: ["value"],
      facts: { tag: "DIV", value: "A plain editable box" },
    });
  });

  it("leaves out the pieces Chrome draws inside a date field, which the snapshot does not know", () => {
    expect(JSON.stringify(capture("more").ax)).toContain("Show date picker");
    const names = page("more").elements.map(({ name }) => name);
    expect(names.filter((name) => /picker|Hours|AM\/PM/.test(name))).toEqual([]);
    expect(names).not.toContain("Inside the details");
  });

  it("ties a drop-down's options to it, in its place", () => {
    const form = page("form");
    const topic = named(form, "Topic");
    expect(topic).toMatchObject({ role: "select", actions: [], expanded: null, facts: { value: "Choose one" } });
    const options = form.elements.filter(({ facts }) => facts.optionOf === topic.facts.backendNodeId);
    expect(options.map(({ name, selected }) => [name, selected])).toEqual([
      ["Choose one", true],
      ["A question", false],
      ["A bug", false],
      ["An idea", false],
    ]);
    for (const { rect } of options) expect(rect).toEqual(topic.rect);
  });

  it("counts a button with no name instead of listing it, and keeps a field with none", () => {
    const odd = page("odd");
    expect(odd.unnamed).toBe(1);
    expect(odd.elements.some(({ facts }) => facts.idAttr === "icon-only")).toBe(false);
    const raw = JSON.parse(JSON.stringify(capture("search")).replaceAll('"value":"Search for"', '"value":""')) as RawPage;
    expect(named(buildWebPage(raw, "h"), "unnamed field").actions).toEqual(["value"]);
  });

  it("does not offer a control the snapshot does not know, because nothing can say what it does", () => {
    const raw = capture("checkout");
    const top = readableFrames(raw.frameTree)[0]!.id;
    const nodes = raw.ax[top] as { name?: { value: string }; role: { value: string }; backendDOMNodeId: number }[];
    const button = nodes.find((node) => node.role.value === "button" && node.name?.value === "Continue")!;
    button.backendDOMNodeId = 999_999;
    expect(buildWebPage(raw, "h").elements.map(({ name }) => name)).not.toContain("Continue");
  });
});

describe("where things are", () => {
  it("is in CSS pixels, although the snapshot's boxes are device pixels", () => {
    // DOM.getBoxModel's own number for this field, from the capture run: 159,119.
    const field = named(page("search"), "Search for").rect;
    expect([Math.round(field.x), Math.round(field.y)]).toEqual([159, 119]);
    expect(page("long").view).toMatchObject({ x: 0, y: 0, height: 722 });
  });

  it("moves with the page's scroll, 3000 CSS pixels down in this capture", () => {
    const still = named(page("long"), "Open item 1").rect;
    const scrolled = named(page("long-scrolled"), "Open item 1");
    expect(Math.round(still.y - scrolled.rect.y)).toBe(3000);
    expect(scrolled.facts.outOfView).toBe("above");
    expect(named(page("long-scrolled"), "Open the archive").facts.outOfView).toBe("below");
    expect(named(page("long-scrolled"), "Open item 90").facts.outOfView).toBeNull();
  });

  it("calls a control whose centre is outside the view out of view, and keeps it", () => {
    const long = page("long");
    expect(long.elements).toHaveLength(200);
    expect(long.elements.filter(({ facts }) => facts.outOfView === null)).toHaveLength(18);
  });

  it("refuses to read a page whose scale it cannot measure, rather than guess one", () => {
    const raw = capture("search");
    delete (raw.metrics as Record<string, unknown>)["visualViewport"];
    expect(() => buildWebPage(raw, "h")).toThrow(WebReadFailed);
  });
});

describe("frames", () => {
  it("reads this site's frame in its place, and never another site's", () => {
    // The other site's frame holds the same button, and Chrome did answer with its tree.
    expect(Object.keys(capture("frames").ax)).toHaveLength(3);
    const frames = page("frames");
    const button = named(frames, "Press me in the frame");
    // The frame's box starts at 159,149 and the button sits 16 down inside it.
    expect([Math.round(button.rect.x), Math.round(button.rect.y)]).toEqual([159, 165]);
    expect(button.facts.frameId).not.toBe(readableFrames(capture("frames").frameTree)[0]!.id);
    expect(frames.framesNotRead).toBe(1);
  });

  it("moves what is in a frame by the frame's own scroll, and calls it out of view when its frame cuts it off", () => {
    type Docs = { documents: { scrollOffsetY: number; nodes: { contentDocumentIndex: { index: number[] } }; layout: { nodeIndex: number[]; bounds: number[][] } }[] };
    const name = "Press me in the frame";
    const scrolled = capture("frames");
    // 150 device pixels are 100 CSS ones here.
    (scrolled.snapshot as Docs).documents[1]!.scrollOffsetY = 150;
    const up = named(buildWebPage(scrolled, "h"), name);
    expect([Math.round(up.rect.y), up.facts.outOfView]).toEqual([65, "above"]);

    const short = capture("frames");
    const top = (short.snapshot as Docs).documents[0]!;
    const frame = top.layout.nodeIndex.indexOf(top.nodes.contentDocumentIndex.index[0]!);
    top.layout.bounds[frame]![3] = 20;
    const cut = named(buildWebPage(short, "h"), name);
    expect([Math.round(cut.rect.y), cut.facts.outOfView]).toEqual([165, "below"]);
  });

  it("gives up on a same-site frame inside another site's frame too", () => {
    const { frameTree } = capture("frames") as { frameTree: { childFrames: { childFrames?: unknown[] }[] } };
    const [same, other] = frameTree.childFrames;
    other!.childFrames = [structuredClone(same)];
    expect(readableFrames(frameTree)).toHaveLength(2);
  });

  it("reads a frame written into the page, and says a sandboxed one was not read", () => {
    const odd = page("odd");
    expect(named(odd, "Inside srcdoc").facts.frameId).not.toBe(named(odd, "City").facts.frameId);
    expect(odd.framesNotRead).toBe(1);
  });
});

it("cuts a page's title like a name, because the page writes it", () => {
  const raw = JSON.parse(JSON.stringify(capture("search")).replaceAll("Search the test site", "word ".repeat(5000))) as RawPage;
  expect(buildWebPage(raw, "h").title.length).toBeLessThanOrEqual(103);
});

describe("an answer in another shape", () => {
  it.each([["frameTree"], ["snapshot"], ["metrics"]] as const)("is not read as an empty page: %s", (part) => {
    expect(() => buildWebPage({ ...capture("search"), [part]: {} }, "h")).toThrow(WebReadFailed);
  });
});
