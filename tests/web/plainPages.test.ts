// M45f: the task's tab and its hands in a browser without the extension (core/web/plainPages.ts), against a fake host
// built from the recon's measurements (tests/fakes/plain.ts): asynchronous, and failing with the real host's error type.
import type { KeyMeant } from "../../src/core/task/keyRisk.ts";
import { describe, expect, it } from "vitest";
import { handsFor, type ActWindow, type TaskHands } from "../../src/core/task/act.ts";
import { SwitchedAway } from "../../src/core/task/follow.ts";
import { parseKeys, type KeyCombo } from "../../src/core/task/keys.ts";
import type { TaskControl, TaskWindow } from "../../src/core/task/types.ts";
import { PageRefused, TabUnclear } from "../../src/core/web/pages.ts";
import { PLAIN_TAB, PlainPages } from "../../src/core/web/plainPages.ts";
import { WebReadFailed } from "../../src/core/web/types.ts";
import { PageAsked } from "../../src/core/web/watch.ts";
import { BRAVE, button, checkBox, edit, FakePlainHost, link, look, OTHER_SITE, page, SITE } from "../fakes/plain.ts";

const ABOUT = { app: "Brave", wanted: "", program: "brave" };
const key = (label: string): KeyCombo => parseKeys(label) as KeyCombo;

function world() {
  const host = new FakePlainHost({
    frames: [null, `${OTHER_SITE}/pay`],
    elements: [
      edit("Your name"),
      button("Send it"),
      link("Docs", `${SITE}/docs`),
      checkBox("Dark mode"),
      edit("Card number"),
      edit("Secret", { password: true }),
      edit("Card number", { frames: [0, 1], automationId: "pay" }),
      button("Pay now", { frames: [0, 1] }),
    ],
  });
  const pages = new PlainPages(host);
  return { host, pages };
}

async function started(): Promise<{ host: FakePlainHost; pages: PlainPages; window: TaskWindow }> {
  const { host, pages } = world();
  pages.start(`${PLAIN_TAB}42.1`);
  const window = (await pages.read(BRAVE, BRAVE, ABOUT))!;
  return { host, pages, window };
}
const control = (window: TaskWindow, name: string): TaskControl => window.controls.find((entry) => entry.name === name)!;
const actWindow = (window: TaskWindow): ActWindow => ({ handle: window.handle, windowRect: window.windowRect, ...(window.plain === undefined ? {} : { plain: window.plain }) });

const focusOn = (host: FakePlainHost, element = edit("Your name"), frames: (string | null)[] = [], at = "p1") => {
  host.focusAt = { element, page: at, frames };
};
const SHE_SAID_YES: KeyMeant = { confirmed: true, keyboard: null };

describe("before a task: what is this browser window?", () => {
  it("a page: done this way, from its tab", async () => {
    const { pages } = world();
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "plain", tab: `${PLAIN_TAB}42.1`, site: "127.0.0.1:4100" });
  });

  it("an empty tab, a private window, a browser's page, a tab that can't be told", async () => {
    const { host, pages } = world();
    host.current = look({ pages: [page("p1", "")] });
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "blank", tab: `${PLAIN_TAB}42.1` });
    host.current = look({ name: "Test page - Brave (Private)" });
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "private", tab: null });
    // A guest window is worked in (her call, 2026-12-23).
    host.current = look({ name: "Test page - Microsoft Edge (Guest)" });
    expect(await pages.look(BRAVE, "msedge")).toEqual({ browser: "plain", tab: `${PLAIN_TAB}42.1`, site: "127.0.0.1:4100" });
    host.current = look({ pages: [page("p1", "brave://settings/")] });
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "browser-page", tab: null });
    host.current = look({ tabs: [] });
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "unclear", tab: null });
  });

  it("a browser not measured, a window with no browser's name, a dialog up or a host that fails: Show me only", async () => {
    const { host, pages } = world();
    expect(await pages.look(BRAVE, "firefox")).toEqual({ browser: "unreached", tab: null });
    host.current = look({ name: "Test page" });
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "unreached", tab: null });
    host.current = look({ asking: true });
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "unreached", tab: null });
    host.failing = true;
    expect(await pages.look(BRAVE, "brave")).toEqual({ browser: "unreached", tab: null });
  });
});

describe("a round's page", () => {
  it("is the page's own, with its host, and no field's text", async () => {
    const { window } = await started();
    expect(window.controls.map(({ name }) => name)).toEqual(["Your name", "Send it", "Docs", "Dark mode", "Card number", "Secret"]);
    expect(window.plain).toEqual({ host: "127.0.0.1:4100", page: "p1", notListed: 0, framesNotRead: 1 });
  });

  it("a browser it does not work in this way is not its", async () => {
    const { pages } = world();
    pages.start(null);
    expect(await pages.read(BRAVE, BRAVE, { ...ABOUT, program: "firefox" })).toBeNull();
  });

  it("a window over the browser's frame, or a dialog of the page's, stops the run", async () => {
    const { host, pages } = world();
    pages.start(null);
    await expect(pages.read(BRAVE, 9999, ABOUT)).rejects.toBeInstanceOf(PageAsked);
    host.current = look({ asking: true, pages: [] });
    await expect(pages.read(BRAVE, BRAVE, ABOUT)).rejects.toBeInstanceOf(PageAsked);
  });

  it("a private window, a browser's page and an unclear tab are said as such", async () => {
    const { host, pages } = world();
    pages.start(null);
    host.current = look({ name: "Test page - Microsoft Edge (InPrivate)" });
    await expect(pages.read(BRAVE, BRAVE, { ...ABOUT, program: "msedge" })).rejects.toBeInstanceOf(PageRefused);
    host.current = look({ tabs: [] });
    await expect(pages.read(BRAVE, BRAVE, ABOUT)).rejects.toBeInstanceOf(TabUnclear);
  });

  it("a page that went away while it was read", async () => {
    const { host, pages } = world();
    pages.start(null);
    const read = host.read.bind(host);
    host.read = async (handle, id) => {
      const answer = await read(handle, id);
      host.current = look({ pages: [page("p9", `${SITE}/other`)] });
      return answer;
    };
    await expect(pages.read(BRAVE, BRAVE, ABOUT)).rejects.toBeInstanceOf(WebReadFailed);
  });

  it("is read again until it holds still", async () => {
    const { host, pages } = world();
    pages.start(null);
    let reads = 0;
    const read = host.read.bind(host);
    host.read = async (handle, id) => {
      reads += 1;
      const answer = await read(handle, id);
      return reads === 1 ? { frames: [], elements: answer!.elements.slice(0, 2) } : answer;
    };
    const window = (await pages.read(BRAVE, BRAVE, ABOUT))!;
    expect(reads).toBe(3);
    expect(window.controls).toHaveLength(6);
  });

  it("an empty tab: nothing to act on", async () => {
    const { host, pages } = world();
    host.current = look({ pages: [page("p1", "about:blank")] });
    pages.start(`${PLAIN_TAB}42.1`);
    expect((await pages.read(BRAVE, BRAVE, ABOUT))!.controls).toEqual([]);
  });
});

describe("which tab is the task's", () => {
  it("the one she started in; another one showing is her moving on", async () => {
    const { host, pages } = world();
    host.current = look({ tabs: [{ id: "42.1", selected: false }, { id: "42.2", selected: true }] });
    pages.start(`${PLAIN_TAB}42.1`);
    await expect(pages.read(BRAVE, BRAVE, ABOUT)).rejects.toBeInstanceOf(SwitchedAway);
  });

  it("a tab started by the extension's tier is not this one's", async () => {
    const { pages } = world();
    pages.start("42.1");
    expect(await pages.read(BRAVE, BRAVE, ABOUT)).not.toBeNull();
  });

  it("a new tab showing just after an act is the act's, and followed", async () => {
    const { host, pages, window } = await started();
    host.afterAct = (h) => {
      h.current = look({ tabs: [{ id: "42.1", selected: false }, { id: "42.2", selected: false }, { id: "42.3", selected: true }], pages: [page("p7", `${SITE}/docs`)] });
    };
    expect(await pages.hands.act(actWindow(window), control(window, "Docs"), { action: "invoke" })).toBe("ok");
    expect((await pages.read(BRAVE, BRAVE, ABOUT))!.plain!.page).toBe("p7");
    expect(await pages.showing()).toBe(true);
  });

  it("a tab that was there before is not, act or no act", async () => {
    const { host, pages, window } = await started();
    host.afterAct = (h) => {
      h.current = look({ tabs: [{ id: "42.1", selected: false }, { id: "42.2", selected: true }] });
    };
    await pages.hands.act(actWindow(window), control(window, "Docs"), { action: "invoke" });
    await expect(pages.read(BRAVE, BRAVE, ABOUT)).rejects.toBeInstanceOf(SwitchedAway);
  });

  it("a new tab with no act before it is not followed", async () => {
    const { host, pages } = await started();
    host.current = look({ tabs: [{ id: "42.1", selected: false }, { id: "42.2", selected: false }, { id: "42.3", selected: true }] });
    await expect(pages.read(BRAVE, BRAVE, ABOUT)).rejects.toBeInstanceOf(SwitchedAway);
    expect(await pages.showing()).toBe(false);
  });
});

describe("an act", () => {
  it("is done on the control found again, in the same page and tab", async () => {
    const { host, pages, window } = await started();
    expect(await pages.hands.act(actWindow(window), control(window, "Dark mode"), { action: "toggle" })).toBe("ok");
    expect(host.done).toEqual([{ what: "act", detail: "toggle Dark mode" }]);
  });

  it.each([
    ["another page in the tab", (host: FakePlainHost) => { host.current = look({ pages: [page("p2", `${SITE}/form`)] }); }, "page-changed"],
    ["the same document at another address", (host: FakePlainHost) => { host.current = look({ pages: [page("p1", `${SITE}/form#x`)] }); }, "page-changed"],
    ["another tab", (host: FakePlainHost) => { host.current = look({ tabs: [{ id: "42.1", selected: false }, { id: "42.2", selected: true }] }); }, "not-front"],
    ["a dialog up", (host: FakePlainHost) => { host.current = look({ asking: true }); }, "asked"],
    ["another window in front", (host: FakePlainHost) => { host.current = look({ foreground: 1234 }); }, "not-front"],
    ["the window moved", (host: FakePlainHost) => { host.current = look({ windowRect: { x: 9, y: 0, width: 1200, height: 900 } }); }, "moved"],
  ] as const)("not done: %s", async (_, change, refused) => {
    const { host, pages, window } = await started();
    change(host);
    expect(await pages.hands.act(actWindow(window), control(window, "Dark mode"), { action: "toggle" })).toBe(refused);
    expect(host.done).toEqual([]);
  });

  it("a field she fills in, and a control of another site's frame, are never acted on", async () => {
    const { host, pages, window } = await started();
    expect(await pages.hands.act(actWindow(window), control(window, "Card number"), { action: "value", text: "4111" })).toBe("card");
    // The other site's "Pay now" is never in the list; a control made to look like it matches nothing there.
    expect(window.controls.some(({ name }) => name === "Pay now")).toBe(false);
    const element = host.pages.get("p1")!.elements.find(({ name }) => name === "Pay now")!;
    const theirs: TaskControl = { ...control(window, "Send it"), name: "Pay now", rect: element.rect };
    expect(await pages.hands.act(actWindow(window), theirs, { action: "invoke" })).toBe("none");
    expect(host.done).toEqual([]);
  });

  it("text set is read back; a field that kept something else says so", async () => {
    const { host, pages, window } = await started();
    expect(await pages.hands.act(actWindow(window), control(window, "Your name"), { action: "value", text: "Test" })).toBe("ok");
    host.keeps = () => "";
    expect(await pages.hands.act(actWindow(window), control(window, "Your name"), { action: "value", text: "Test" })).toBe("different");
  });

  it("a page that opens a dialog after a press: the run hears of it", async () => {
    const { host, pages, window } = await started();
    host.afterAct = (h) => { h.current = look({ asking: true, pages: [] }); };
    expect(await pages.hands.act(actWindow(window), control(window, "Send it"), { action: "invoke" })).toBe("asked");
  });

  it("a link is waited on longer than a button, and the wait ends once the page has gone", async () => {
    const { host, pages, window } = await started();
    const before = host.now();
    await pages.hands.act(actWindow(window), control(window, "Send it"), { action: "invoke" });
    const press = host.now() - before;
    const start = host.now();
    await pages.hands.act(actWindow(window), control(window, "Docs"), { action: "invoke" });
    expect(host.now() - start).toBeGreaterThan(press * 2);
    host.afterAct = (h) => { h.current = look({ pages: [page("p5", `${SITE}/docs`)] }); };
    const quick = host.now();
    await pages.hands.act(actWindow(window), control(window, "Docs"), { action: "invoke" });
    expect(host.now() - quick).toBeLessThan(press);
  });

  // Found at M45's close-out: the box stood over the next page for as long as the act watched it.
  it("the box goes before the control is found and pressed, not after the page has settled", async () => {
    const { host, pages, window } = await started();
    const at: { acts: number; finds: number; clock: number }[] = [];
    const finds = host.finds.length;
    const boxGoes = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      at.push({ acts: host.done.length, finds: host.finds.length - finds, clock: host.now() });
    };
    expect(await pages.hands.act(actWindow(window), control(window, "Docs"), { action: "invoke" }, boxGoes)).toBe("ok");
    expect(at).toHaveLength(1);
    expect(at[0]).toMatchObject({ acts: 0, finds: 0 });
    expect(host.done).toHaveLength(1);
    expect(host.now() - at[0]!.clock).toBeGreaterThan(1000);
  });

  it("a host that fails: failed, nothing more", async () => {
    const { host, pages, window } = await started();
    host.failing = true;
    expect(await pages.hands.act(actWindow(window), control(window, "Send it"), { action: "invoke" })).toBe("failed");
  });

  it("nothing is done for a round that was not this tier's", async () => {
    const { host, pages, window } = await started();
    const { plain: _, ...desktop } = actWindow(window);
    expect(await pages.hands.act(desktop, control(window, "Send it"), { action: "invoke" })).toBe("failed");
    expect(host.done).toEqual([]);
  });
});

describe("typing and keys", () => {

  it("text goes into a field of the page's own", async () => {
    const { host, pages, window } = await started();
    focusOn(host);
    expect(await pages.hands.typeText(actWindow(window), "hello")).toBe("ok");
    expect(host.done).toEqual([{ what: "type", detail: "hello" }]);
  });

  it.each([
    ["nowhere", (host: FakePlainHost) => { host.focusAt = null; }, "not-in-window"],
    ["the address bar (no page)", (host: FakePlainHost) => { host.focusAt = { element: edit("Address and search bar"), page: null as unknown as string, frames: [] }; }, "no-focus"],
    ["a button", (host: FakePlainHost) => focusOn(host, button("Send it")), "no-focus"],
    ["a password field", (host: FakePlainHost) => focusOn(host, edit("Secret", { password: true })), "password"],
    ["a card field", (host: FakePlainHost) => focusOn(host, edit("Card number")), "card"],
    ["another site's frame", (host: FakePlainHost) => focusOn(host, edit("Name"), [null, OTHER_SITE]), "another-site"],
    ["another page", (host: FakePlainHost) => focusOn(host, edit("Your name"), [], "p2"), "page-changed"],
    ["another tab", (host: FakePlainHost) => { focusOn(host); host.current = look({ tabs: [{ id: "42.2", selected: true }] }); }, "not-front"],
    ["another window", (host: FakePlainHost) => { focusOn(host); host.current = look({ foreground: 5 }); }, "not-front"],
  ] as const)("not typed: %s", async (_, set, refused) => {
    const { host, pages, window } = await started();
    set(host);
    expect(await pages.hands.typeText(actWindow(window), "hello")).toBe(refused);
    expect(host.done).toEqual([]);
  });

  it("in a field she fills in, only the keys that leave it", async () => {
    const { host, pages, window } = await started();
    focusOn(host, edit("Card number"));
    expect(await pages.hands.pressKeys(actWindow(window), key("Tab"), SHE_SAID_YES)).toBe("ok");
    expect(await pages.hands.pressKeys(actWindow(window), key("Escape"), SHE_SAID_YES)).toBe("ok");
    expect(await pages.hands.pressKeys(actWindow(window), key("Enter"), SHE_SAID_YES)).toBe("card");
    expect(await pages.hands.pressKeys(actWindow(window), key("Ctrl+V"), SHE_SAID_YES)).toBe("card");
    focusOn(host, edit("Name"), [null, OTHER_SITE]);
    expect(await pages.hands.pressKeys(actWindow(window), key("Space"), SHE_SAID_YES)).toBe("another-site");
    expect(host.done.map(({ detail }) => detail)).toEqual(["Tab", "Escape"]);
  });

  it("a key on the page itself, with nothing focused in it, goes to the page", async () => {
    const { host, pages, window } = await started();
    host.focusAt = { element: { ...edit("Test page"), controlType: "Document", actions: ["value"] }, page: "p1", frames: [] };
    expect(await pages.hands.pressKeys(actWindow(window), key("Page Down"), SHE_SAID_YES)).toBe("ok");
  });
});

// docs/keys-plan.md.
describe("a key that depends on where the keyboard is", () => {
  const NOT_ASKED: KeyMeant = { confirmed: false, keyboard: null };

  it("says where it is in the page; elsewhere, or with no answer, is null", async () => {
    const { host, pages, window } = await started();
    const at = () => pages.hands.keyboardAt!(actWindow(window));
    expect(await at()).toBeNull();
    focusOn(host, edit("Search"));
    expect(await at()).toEqual({ kind: "Edit", name: "Search", does: "search", field: null });
    focusOn(host, edit("Card number"));
    expect(await at()).toMatchObject({ does: "other", field: "card" });
    focusOn(host, edit("Search"), [null, OTHER_SITE]);
    expect(await at()).toBeNull();
    focusOn(host, edit("Search"), [], "p2");
    expect(await at()).toBeNull();
    focusOn(host, edit("Search"));
    host.failing = true;
    expect(await at()).toBeNull();
  });

  it("not asked about: pressed only while it still wouldn't be", async () => {
    const { host, pages, window } = await started();
    const press = (keys: string, meant = NOT_ASKED) => pages.hands.pressKeys(actWindow(window), key(keys), meant);
    focusOn(host, edit("Search"));
    expect(await press("Enter")).toBe("ok");
    focusOn(host, edit("Message Priya"));
    expect(await press("Enter")).toBe("unconfirmed");
    expect(await press("Space")).toBe("ok");
    focusOn(host, button("Send it"));
    expect(await press("Enter")).toBe("unconfirmed");
    expect(await press("Enter", { confirmed: true, keyboard: { kind: "Button", name: "Send it", does: "risky", field: null } })).toBe("ok");
    expect(await press("Enter", { confirmed: true, keyboard: { kind: "Button", name: "Preview", does: "press", field: null } })).toBe("unconfirmed");
    expect(await press("Ctrl+V")).toBe("no-focus");
    focusOn(host, edit("Your name"));
    expect(await press("Ctrl+V")).toBe("ok");
    expect(host.done.map(({ detail }) => detail)).toEqual(["Enter", "Space", "Enter", "Ctrl+V"]);
  });
});

describe("whose hands", () => {
  it("a page seen this way gets this tier's; a page over CDP the page's; anything else Windows'", async () => {
    const used: string[] = [];
    const record = (who: string): TaskHands => ({
      act: async () => { used.push(`${who} act`); return "ok"; },
      typeText: async () => { used.push(`${who} type`); return "ok"; },
      // What let the key through must reach whoever presses it (CLAUDE.md, M45 R2).
      pressKeys: async (_window, _combo, meant) => { used.push(meant === SHE_SAID_YES ? `${who} keys` : "lost"); return "ok"; },
      boxOf: async () => { used.push(`${who} box`); return null; },
      keyboardAt: async () => ({ kind: who, name: "", does: "other", field: null }),
    });
    const hands = handsFor(record("web"), record("desktop"), record("plain"));
    const { window } = await started();
    const plain = actWindow(window);
    const { plain: _, ...desktop } = plain;
    const web = { ...desktop, web: { host: "x", loaderId: "L", outline: [], notListed: { inView: 0, outOfView: 0, unnamed: 0 }, framesNotRead: 0 } };
    const send = control(window, "Send it");
    const kinds: (string | undefined)[] = [];
    for (const at of [plain, web, desktop]) {
      kinds.push((await hands.keyboardAt!(at))?.kind);
      await hands.act(at, send, { action: "invoke" });
      await hands.typeText(at, "x");
      await hands.pressKeys(at, key("Tab"), SHE_SAID_YES);
    }
    expect(kinds).toEqual(["plain", "web", "desktop"]);
    expect(used).toEqual(["plain act", "plain type", "plain keys", "web act", "web type", "web keys", "desktop act", "desktop type", "desktop keys"]);
  });
});
