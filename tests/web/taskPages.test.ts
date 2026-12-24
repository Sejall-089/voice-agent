// M45d: the page a task is in, round after round (core/web/taskPages.ts), on the fake Chrome (tests/fakes/webBrowser.ts).
// scripts/web-task-check.ts runs the same class on a real one.
import { describe, expect, it } from "vitest";
import { SwitchedAway } from "../../src/core/task/follow.ts";
import type { TaskWindow } from "../../src/core/task/types.ts";
import { UserFixableError } from "../../src/core/errors.ts";
import type { TaskBrowser } from "../../src/core/web/tabs.ts";
import { CdpError } from "../../src/core/web/types.ts";
import { TabUnclear } from "../../src/core/web/pages.ts";
import { TaskPages } from "../../src/core/web/taskPages.ts";
import { PageAsked } from "../../src/core/web/watch.ts";
import { FakeChrome, SCALE } from "../fakes/webBrowser.ts";

const HERS = 4242;
const ABOUT = { app: "Chrome", wanted: "" };

function world() {
  const chrome = new FakeChrome();
  chrome.window(HERS);
  let clock = 0;
  const deps = {
    connect: (_window?: { handle: number } | null): Promise<TaskBrowser> => chrome.connect(),
    windows: async () => {
      await new Promise((resolve) => setImmediate(resolve));
      return chrome.list();
    },
    toDip: (rect: { x: number; y: number; width: number; height: number }) => ({
      x: rect.x / SCALE, y: rect.y / SCALE, width: rect.width / SCALE, height: rect.height / SCALE,
    }),
    inFront: async () => true,
    pageRect: async () => null,
    sleep: async (ms: number) => {
      clock += ms;
      onSleep.current?.(clock);
      await new Promise((resolve) => setTimeout(resolve, 1));
    },
    now: () => clock,
  };
  const onSleep: { current: ((clock: number) => void) | null } = { current: null };
  const pages = new TaskPages(deps);
  return { chrome, pages, deps, onSleep };
}
const names = (window: TaskWindow | null): string[] => window!.controls.map(({ name }) => name);

describe("before a task: what is the window in front?", () => {
  it("a page, and which tab; it keeps no connection and stops nothing", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "links");
    const tab = chrome.tab(HERS, "form");
    expect(await pages.look(HERS)).toEqual({ browser: "page", tab: tab.id, site: "www.example.com" });
    expect([chrome.open, chrome.downloads]).toEqual([0, "on"]);
    // The page itself was not connected to.
    expect(tab.page.sent).toEqual([]);
  });

  it("two tabs of her window with one title: the one showing", async () => {
    const { chrome, pages } = world();
    const hidden = chrome.tab(HERS, "links", { title: "Same" });
    const tab = chrome.tab(HERS, "form", { title: "Same" });
    expect(await pages.look(HERS)).toEqual({ browser: "page", tab: tab.id, site: "www.example.com" });
    chrome.show(hidden.id);
    expect(await pages.look(HERS)).toEqual({ browser: "page", tab: hidden.id, site: "www.example.com" });
  });

  it.each([
    ["chrome://settings/", false, "browser-page"],
    ["https://accounts.google.com/signin", false, "google-account"],
    ["https://chromewebstore.google.com/", false, "extension-store"],
    ["https://www.example.com/", true, "private"],
    // An empty tab of a private window is a private window.
    ["chrome://newtab/", true, "private"],
    ["chrome://newtab/", false, "blank"],
  ] as const)("%s (private %s) is %s", async (url, privateWindow, browser) => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "form", { url, privateWindow });
    expect((await pages.look(HERS)).browser).toBe(browser);
  });

  it("another browser's window, or no browser, is one it can't reach", async () => {
    const { chrome, pages, deps } = world();
    chrome.tab(HERS, "form");
    const list = deps.windows;
    deps.windows = async () => (await list()).map((window) => ({ ...window, pid: 5 }));
    expect(await pages.look(HERS)).toEqual({ browser: "unreached", tab: null });
    deps.windows = list;
    chrome.gone = true;
    expect(await pages.look(HERS)).toEqual({ browser: "unreached", tab: null });
  });

  it("two windows that could both be it: never a guess", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "form");
    chrome.window(2);
    chrome.tab(2, "form");
    expect(await pages.look(HERS)).toEqual({ browser: "unclear", tab: null });
    expect(chrome.open).toBe(0);
  });

  // M45e: the extension is told of no private window.
  it("a window the browser tells nothing of is unseen, unless the browser tells of every window", async () => {
    const { chrome, pages, deps } = world();
    chrome.tab(HERS, "form");
    const list = deps.windows;
    deps.windows = async () => (await list()).map((window) => ({ ...window, title: "Something else - Google Chrome" }));
    expect((await pages.look(HERS)).browser).toBe("unclear");
    chrome.seesEveryWindow = false;
    expect(await pages.look(HERS)).toEqual({ browser: "unseen", tab: null });
    pages.start(null);
    await expect(pages.read(HERS, ABOUT)).rejects.toThrow(TabUnclear);
    await pages.finish();
    // Two that could both be it are told of: that is not a private window.
    deps.windows = list;
    chrome.window(2);
    chrome.tab(2, "form");
    expect((await pages.look(HERS)).browser).toBe("unclear");
  });

  it("the browser is chosen by the window she is in, and by none from the desktop", async () => {
    const { chrome, pages, deps } = world();
    chrome.tab(HERS, "form");
    const asked: (number | null)[] = [];
    deps.connect = (window?: { handle: number } | null) => {
      asked.push(window?.handle ?? null);
      return chrome.connect();
    };
    await pages.look(HERS);
    pages.start(null);
    await pages.read(HERS, ABOUT);
    await pages.read(HERS, ABOUT);
    await pages.finish();
    pages.start(null);
    await pages.open("https://www.example.com/search");
    await pages.finish();
    expect(asked).toEqual([HERS, HERS, null]);
  });

  it("no browser to work in: the window is read as any other", async () => {
    const { chrome, pages, deps } = world();
    chrome.tab(HERS, "form");
    deps.connect = () => Promise.reject(new UserFixableError("I have no browser I can open that in."));
    pages.start(null);
    expect(await pages.read(HERS, ABOUT)).toBeNull();
    deps.connect = () => Promise.reject(new CdpError("closed", "connect"));
    await expect(pages.read(HERS, ABOUT)).rejects.toThrow(CdpError);
  });

  it("Cancel on the browser's bar is this task's, not the next one's", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "form");
    pages.start(null);
    const first = pages.cancelled;
    await pages.read(HERS, ABOUT);
    expect(first.aborted).toBe(false);
    chrome.bar.abort();
    expect(first.aborted).toBe(true);
    await pages.finish();
    pages.start(null);
    expect(pages.cancelled.aborted).toBe(false);
  });

  it("a title that is changing is asked for again", async () => {
    const { chrome, pages, deps } = world();
    const tab = chrome.tab(HERS, "form");
    const list = deps.windows;
    let reads = 0;
    deps.windows = async () => {
      reads += 1;
      return (await list()).map((window) => (reads < 3 ? { ...window, title: "Loading - Google Chrome" } : window));
    };
    expect(await pages.look(HERS)).toEqual({ browser: "page", tab: tab.id, site: "www.example.com" });
  });
});

describe("a task's page", () => {
  it("is read as numbered controls, with downloads stopped, and everything is put back at the end", async () => {
    const { chrome, pages } = world();
    const tab = chrome.tab(HERS, "form");
    pages.start(tab.id);
    const window = await pages.read(HERS, ABOUT);
    expect(window).toMatchObject({ handle: HERS, target: "browser", app: "Chrome" });
    expect(window!.web).toBeDefined();
    expect(names(window)).toContain("Send it");
    expect([chrome.open, chrome.downloads]).toEqual([1, "stopped"]);
    // One connection for the whole task.
    await pages.read(HERS, ABOUT);
    expect(chrome.connections).toBe(1);
    await pages.finish();
    expect([chrome.open, chrome.downloads, chrome.putBacks]).toEqual([0, "on", 1]);
  });

  // M45 F18.
  it("after Resume its tab is put in front again; one she closed is not opened again", async () => {
    const { chrome, pages } = world();
    const tab = chrome.tab(HERS, "links", { title: "Same" });
    const other = chrome.tab(HERS, "form", { title: "Other" });
    chrome.show(tab.id);
    pages.start(tab.id);
    await pages.read(HERS, ABOUT);
    chrome.show(other.id);
    await expect(pages.read(HERS, ABOUT)).rejects.toThrow(SwitchedAway);
    await pages.comeBack();
    expect(names(await pages.read(HERS, ABOUT)).length).toBeGreaterThan(0);
    chrome.show(other.id);
    chrome.closeTab(tab.id);
    await pages.comeBack();
    await expect(pages.read(HERS, ABOUT)).rejects.toThrow(SwitchedAway);
  });

  it("after Resume a tab that is showing is left alone", async () => {
    const { chrome, pages } = world();
    const tab = chrome.tab(HERS, "links");
    pages.start(tab.id);
    await pages.read(HERS, ABOUT);
    const shown: string[] = [];
    const show = chrome.show.bind(chrome);
    chrome.show = (id) => {
      shown.push(id);
      show(id);
    };
    await pages.comeBack();
    expect(shown).toEqual([]);
  });

  // M45g. scrollTo's scroll goes to the hands of the task's tab, as an act does.
  it("a scroll goes to the task's tab, into view, pressing nothing", async () => {
    const { chrome, pages } = world();
    const tab = chrome.tab(HERS, "long");
    pages.start(tab.id);
    const window = (await pages.read(HERS, { app: "Chrome", wanted: "open the archive" }))!;
    const archive = window.controls.find(({ name }) => name === "Open the archive")!;
    expect(archive.web?.outOfView).toBe("below");
    expect(await pages.hands.scroll!({ handle: window.handle, windowRect: window.windowRect, web: window.web! }, archive)).toBe("ok");
    expect(tab.page.sent.map(({ method }) => method)).toContain("DOM.scrollIntoViewIfNeeded");
    expect(tab.page.inputs()).toEqual([]);
  });

  // Found at M45's close-out: `sent` was dropped on the way to the page's hands, so the box was never taken down early.
  it("an act says when it is sent, and waits for the box to go before it presses", async () => {
    const { chrome, pages } = world();
    const tab = chrome.tab(HERS, "form");
    pages.start(tab.id);
    const window = (await pages.read(HERS, ABOUT))!;
    const send = window.controls.find(({ name }) => name === "Send it")!;
    const clicks: number[] = [];
    const boxGoes = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      clicks.push(tab.page.clicks());
    };
    expect(await pages.hands.act({ handle: window.handle, windowRect: window.windowRect, web: window.web! }, send, { action: "invoke" }, boxGoes)).toBe("ok");
    expect(clicks).toEqual([0]);
    expect(tab.page.clicks()).toBe(1);
  });

  it("a new task knows nothing of the one before it", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "links");
    await pages.read(HERS, ABOUT);
    const other = chrome.tab(HERS, "form");
    pages.start(other.id);
    expect(names(await pages.read(HERS, ABOUT))).toContain("Send it");
  });

  it("an empty tab of a private window is refused, not worked in", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "form", { url: "chrome://newtab/", privateWindow: true });
    await expect(pages.read(HERS, ABOUT)).rejects.toMatchObject({ kind: "private" });
  });

  it("downloads that can't be stopped: no page is read, and nothing stays connected", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "form");
    chrome.refuseDownloads = true;
    await expect(pages.read(HERS, ABOUT)).rejects.toMatchObject({ kind: "rejected" });
    expect(chrome.open).toBe(0);
  });

  it("is not read when she was on another tab as she asked", async () => {
    const { chrome, pages } = world();
    const asked = chrome.tab(HERS, "form");
    chrome.tab(HERS, "links");
    pages.start(asked.id);
    await expect(pages.read(HERS, ABOUT)).rejects.toBeInstanceOf(SwitchedAway);
  });

  it("is left when she goes to another tab, and it is no longer the one showing", async () => {
    const { chrome, pages } = world();
    const other = chrome.tab(HERS, "links");
    chrome.tab(HERS, "form");
    await pages.read(HERS, ABOUT);
    expect(await pages.showing()).toBe(true);
    chrome.show(other.id);
    expect(await pages.showing()).toBe(false);
    await expect(pages.read(HERS, ABOUT)).rejects.toBeInstanceOf(SwitchedAway);
  });

  it("a tab she opened herself is not followed; one the page opened is, and back when it closes", async () => {
    const { chrome, pages } = world();
    const first = chrome.tab(HERS, "links");
    await pages.read(HERS, ABOUT);
    const opened = chrome.tab(HERS, "form", { openedBy: first.id });
    expect(names(await pages.read(HERS, ABOUT))).toContain("Send it");
    // One that tab opens is followed from there; the first is no longer its to go to.
    chrome.show(first.id);
    await expect(pages.read(HERS, ABOUT)).rejects.toBeInstanceOf(SwitchedAway);
    chrome.show(opened.id);
    await pages.read(HERS, ABOUT);
    chrome.closeTab(opened.id);
    expect(names(await pages.read(HERS, ABOUT))).toContain("Go to the widgets page");
    chrome.tab(HERS, "form");
    await expect(pages.read(HERS, ABOUT)).rejects.toBeInstanceOf(SwitchedAway);
  });

  it("an opened tab with no address yet is waited for, not taken for an empty one", async () => {
    const { chrome, pages, onSleep } = world();
    const first = chrome.tab(HERS, "links");
    await pages.read(HERS, ABOUT);
    const opened = chrome.tab(HERS, "form", { openedBy: first.id, url: "" });
    onSleep.current = (clock) => {
      if (clock >= 300) opened.url = "https://www.example.com/form";
    };
    expect(names(await pages.read(HERS, ABOUT))).toContain("Send it");
  });

  it("a page nothing is done in ends it, and is never connected to", async () => {
    const { chrome, pages } = world();
    const first = chrome.tab(HERS, "links");
    await pages.read(HERS, ABOUT);
    const opened = chrome.tab(HERS, "form", { openedBy: first.id, url: "https://accounts.google.com/signin" });
    await expect(pages.read(HERS, ABOUT)).rejects.toMatchObject({ kind: "google-account" });
    expect(opened.page.sent).toEqual([]);
  });

  it("a page that asked her something is not read again", async () => {
    const { chrome, pages } = world();
    const tab = chrome.tab(HERS, "form");
    await pages.read(HERS, ABOUT);
    tab.page.ask("alert");
    await expect(pages.read(HERS, ABOUT)).rejects.toBeInstanceOf(PageAsked);
    // Still its tab, as far as anyone can say: the hands will say the page asked.
    expect(await pages.showing()).toBe(true);
  });

  it("the tab can't be told from another: the run ends saying so", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "form");
    chrome.window(2);
    chrome.tab(2, "form");
    await expect(pages.read(HERS, ABOUT)).rejects.toBeInstanceOf(TabUnclear);
  });

  it("an empty tab has nothing to act on", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "form", { url: "chrome://newtab/", title: "New Tab" });
    const window = await pages.read(HERS, ABOUT);
    expect(window).toEqual({ handle: HERS, target: "browser", app: "Chrome", title: "New tab", windowRect: chrome.list()[0]!.rect, controls: [] });
  });
});

describe("a pop-up window", () => {
  it("is the task's when its tab opened it, and no other window is", async () => {
    const { chrome, pages } = world();
    const first = chrome.tab(HERS, "links");
    chrome.window(2, { x: 300, y: 300, width: 400, height: 300 });
    const hers = chrome.tab(2, "widgets");
    await pages.read(HERS, ABOUT);
    chrome.window(3, { x: 200, y: 200, width: 500, height: 400 });
    const popUp = chrome.tab(3, "form", { openedBy: first.id });
    expect([await pages.wentTo(2), await pages.wentTo(3), await pages.wentTo(99)]).toEqual([false, true, false]);
    expect(names(await pages.read(3, ABOUT))).toContain("Send it");
    expect([hers.page.sent.length, popUp.page.sent.length > 0]).toEqual([0, true]);
    // It closes itself: back to the page that opened it.
    chrome.closeTab(popUp.id);
    expect([await pages.wentTo(2), await pages.wentTo(HERS)]).toEqual([false, true]);
  });
});

describe("opening a site", () => {
  async function reading() {
    const w = world();
    const first = w.chrome.tab(HERS, "links");
    const last = w.chrome.tab(HERS, "widgets");
    w.chrome.show(first.id);
    await w.pages.read(HERS, ABOUT);
    return { ...w, first, last };
  }

  it("is a new tab, which is the task's from then on, in the window it is in", async () => {
    const { chrome, pages } = await reading();
    expect(await pages.open("https://www.example.org/")).toBe("ok");
    expect(chrome.tabs.at(-1)).toMatchObject({ url: "https://www.example.org/" });
    expect((await pages.window())!.handle).toBe(HERS);
    expect(await pages.showing()).toBe(true);
    expect((await pages.read(HERS, ABOUT))!.web!.host).toMatch(/^127\.0\.0\.1/);
    expect(chrome.downloads).toBe("stopped");
  });

  it.each([
    ["a name that isn't there", { errorText: "net::ERR_NAME_NOT_RESOLVED" }, "That site didn't open."],
    ["a download", { errorText: "net::ERR_ABORTED", isDownload: true }, "That address is a download, and I don't download anything during a task."],
  ])("%s: the tab it made is closed, and she is back on hers", async (_, navigated, why) => {
    const { chrome, pages, first } = await reading();
    chrome.next = { page: "search", title: "Search", navigated };
    expect(await pages.open("https://nowhere.test/")).toEqual({ refused: why });
    expect(chrome.closedTabs).toHaveLength(1);
    expect(chrome.windows[0]!.showing).toBe(first.id);
    // The task goes on where it was.
    expect(names(await pages.read(HERS, ABOUT))).toContain("Go to the widgets page");
  });

  it("a page that asks something as it opens is left for her", async () => {
    const { chrome, pages } = await reading();
    chrome.next = { page: "form", title: "Form", before: (page) => page.before.set("Page.navigate", () => page.ask("alert")) };
    expect(await pages.open("https://www.example.org/")).toBe("asked");
    expect(chrome.closedTabs).toEqual([]);
    await expect(pages.read(HERS, ABOUT)).rejects.toBeInstanceOf(PageAsked);
  });

  it("from the desktop: the browser is connected to, with downloads stopped, only now", async () => {
    const { chrome, pages } = world();
    chrome.tab(HERS, "links");
    pages.start(null);
    expect([chrome.connections, await pages.wentTo(HERS)]).toEqual([0, false]);
    expect(await pages.open("https://www.example.org/")).toBe("ok");
    expect([chrome.connections, chrome.downloads]).toEqual([1, "stopped"]);
    await pages.finish();
    expect([chrome.open, chrome.downloads]).toEqual([0, "on"]);
  });

  it("the window is found by its bounds and title among the browser's own, and not while minimised", async () => {
    const { chrome, pages, deps } = await reading();
    await pages.open("https://www.example.org/");
    const list = deps.windows;
    deps.windows = async () => [{ ...(await list())[0]!, handle: 7, pid: 5 }, ...(await list())];
    expect((await pages.window())!.handle).toBe(HERS);
    chrome.windows[0]!.minimized = true;
    expect(await pages.window()).toBeNull();
  });
});

describe("the next task", () => {
  it("knows nothing of the last one's tab", async () => {
    const { chrome, pages } = world();
    const first = chrome.tab(HERS, "links");
    await pages.read(HERS, ABOUT);
    await pages.finish();
    const second = chrome.tab(HERS, "form");
    pages.start(second.id);
    expect(names(await pages.read(HERS, ABOUT))).toContain("Send it");
    expect(first.id).not.toBe(second.id);
  });
});
