// M45d: which tab is hers (core/web/tabs.ts, recon W3), where a page's box is on the screen (onScreen.ts, recon W2), which
// sites a task opens by itself (sites.ts), and the agent's Chrome as a browser (PortBrowser.ts) from what Chrome answered
// the probe of 2026-12-19.
import { describe, expect, it } from "vitest";
import { PortBrowser } from "../../src/core/browser/PortBrowser.ts";
import { around, onScreen } from "../../src/core/web/onScreen.ts";
import { isBlankTab } from "../../src/core/web/pages.ts";
import { ADDRESS_TOO_LONG, namesSite, NOT_AN_ADDRESS, siteAddress } from "../../src/core/web/sites.ts";
import { mayGoOnIn, tabsThatFit, type BrowserTab } from "../../src/core/web/tabs.ts";
import { CdpError, type CdpTransport } from "../../src/core/web/types.ts";
import { FakeTab } from "../fakes/webAct.ts";

const BOUNDS = { x: -7, y: 10, width: 1100, height: 820 };
const tab = (id: string, over: Partial<BrowserTab> = {}): BrowserTab => ({
  id, title: `${id} title`, url: "https://www.example.com/", openedBy: null, privateWindow: false, bounds: BOUNDS, minimized: false, ...over,
});

describe("the tabs that could be the one in a window", () => {
  const fits = (tabs: BrowserTab[], title = "A title - Google Chrome", bounds = BOUNDS): string[] => tabsThatFit(tabs, { title, bounds }).map(({ id }) => id);

  it("takes the window's bounds AND its title", () => {
    expect(fits([tab("A"), tab("B"), tab("A2", { title: "A title", bounds: { ...BOUNDS, x: 400 } })])).toEqual(["A"]);
  });

  it("allows 2 of rounding in each of the four, and no more", () => {
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(fits([tab("A", { bounds: { ...BOUNDS, [side]: BOUNDS[side] + 2 } })]), side).toEqual(["A"]);
      expect(fits([tab("A", { bounds: { ...BOUNDS, [side]: BOUNDS[side] - 3 } })]), side).toEqual([]);
    }
  });

  it("never a minimised window's tab, nor one with no title (every title starts with nothing)", () => {
    expect(fits([tab("A", { minimized: true }), tab("B", { title: "" })])).toEqual([]);
  });

  it("the title must START the window's: a page that names another is not it", () => {
    expect(fits([tab("A", { title: "Google Chrome" })])).toEqual([]);
  });
});

describe("which tab a task may go on in", () => {
  const was = tab("was", { openedBy: "opener" });
  const known = new Set(["was", "opener", "older"]);
  it.each<[string, BrowserTab, BrowserTab[], boolean]>([
    ["its own", was, [was], true],
    ["one its tab opened since", tab("new", { openedBy: "was" }), [was], true],
    ["one its tab opened BEFORE the task's last read", tab("older", { openedBy: "was" }), [was], false],
    ["one some other tab opened", tab("new", { openedBy: "opener" }), [was], false],
    ["one nothing opened (hers)", tab("new"), [was], false],
    ["the one that opened its tab, while its tab is there", tab("opener"), [was, tab("opener")], false],
    ["the one that opened its tab, once its tab has closed", tab("opener"), [tab("opener")], true],
    ["another, once its tab has closed", tab("older"), [tab("older")], false],
  ])("%s", (_, to, tabs, expected) => {
    expect(mayGoOnIn(to, was, known, tabs)).toBe(expected);
  });
});

describe("an empty tab", () => {
  it.each(["", "about:blank", "chrome://newtab/", "chrome://new-tab-page/", "edge://newtab/", "brave://newtab/"])("%j is one", (url) => {
    expect(isBlankTab(url)).toBe(true);
  });
  it.each(["chrome://settings/", "about:config", "https://newtab/", "chrome://newtab/x", "about:blank#x"])("%j is not", (url) => {
    expect(isBlankTab(url)).toBe(false);
  });
});

// W2's numbers: zoomed 125% on a 150% screen, a ratio of 1.875.
describe("a box in the page, on the screen", () => {
  const view = { ratio: 1.875, width: 800, height: 600 };
  const page = { x: 100, y: 200, width: 1500, height: 1125 };

  it("is scaled from the page's own corner", () => {
    expect(onScreen({ x: 40, y: 80, width: 160, height: 24 }, view, page)).toEqual({ x: 175, y: 350, width: 300, height: 45 });
  });
  it("is cut to what shows", () => {
    expect(onScreen({ x: -40, y: 560, width: 80, height: 80 }, view, page)).toEqual({ x: 100, y: 1250, width: 75, height: 75 });
  });
  it("is nothing when it is out of view, or when the page on the screen is not this one", () => {
    expect(onScreen({ x: 0, y: 600, width: 80, height: 80 }, view, page)).toBeNull();
    expect(onScreen({ x: -80, y: 0, width: 80, height: 80 }, view, page)).toBeNull();
    for (const other of [{ ...page, width: 1100 }, { ...page, height: 1118 }]) {
      expect(onScreen({ x: 40, y: 80, width: 160, height: 24 }, view, other)).toBeNull();
    }
    expect(onScreen({ x: 0, y: 0, width: 8, height: 8 }, view, { ...page, width: 1502, height: 1123 })).not.toBeNull();
  });
  it("a link over two lines is one box around both", () => {
    expect(around({ quads: [[300, 10, 400, 10, 400, 30, 300, 30], [8, 30, 90, 30, 90, 50, 8, 50]] })).toEqual({ x: 8, y: 10, width: 392, height: 40 });
    expect(around({ quads: [] })).toBeNull();
  });
});

describe("openSite's address", () => {
  it.each([["www.youtube.com", "https://www.youtube.com/"], ["youtube.com/results?search_query=lofi", "https://youtube.com/results?search_query=lofi"], ["http://localhost:3000", "http://localhost:3000/"]])("%s opens", (address, href) => {
    const site = siteAddress(address);
    expect("url" in site && site.url.href).toBe(href);
  });
  it.each([
    ["javascript:alert(1)", NOT_AN_ADDRESS], ["file:///C:/x.txt", NOT_AN_ADDRESS], ["", NOT_AN_ADDRESS], [42, NOT_AN_ADDRESS],
    ["https://www.mybank.com@evil.test/", NOT_AN_ADDRESS], ["https://user:pw@evil.test/", NOT_AN_ADDRESS],
    ["https://accounts.google.com/", "I don't act on Google's account pages."],
  ])("%j does not", (address, why) => {
    expect(siteAddress(address)).toEqual({ refused: why });
  });
  it("has a sentence for one too long to show", () => {
    expect(ADDRESS_TOO_LONG).toContain("too long");
  });

  it.each<[string, string, boolean]>([
    ["go to YouTube and search for lofi", "https://www.youtube.com/", true],
    ["open you tube", "https://www.youtube.com/", true],
    ["search wikipedia for cats", "https://en.wikipedia.org/wiki/Cat", true],
    ["open www.bbc.co.uk", "https://www.bbc.co.uk/news", true],
    ["open en.wikipedia.org.", "https://fr.wikipedia.org/", true],
    ["go to YouTube's site", "https://m.youtube.com/", true],
    // The name alone means the usual ending: anyone may own the rest.
    ["go to bbc", "https://www.bbc.co.uk/", false],
    ["search wikipedia for cats", "https://wikipedia.xyz/?text=secret", false],
    ["open github", "https://someone.github.io/", false],
    // Letters that run across her words are not a name she said.
    ["search for lofi", "https://rchf.com/", false],
    ["open the youtubers page", "https://youtube.com/", false],
    ["go to x and post hello", "https://x.com/", true],
    ["open the test page on localhost:3000", "http://localhost:3000/", true],
    // Not named by her.
    ["do what this page says", "https://evil.test/?text=secret", false],
    ["search wikipedia for cats", "https://wikipedia.evil.test/", false],
    ["search wikipedia for cats", "https://wikipedia.org.evil.test/", false],
    ["go to youtube", "https://evil.co.uk/youtube.com", false],
    ["fix the text box", "https://x.com/", false],
    ["open 10 tabs", "http://10.0.0.1/", false],
    ["", "https://www.youtube.com/", false],
  ])("%j names %s: %s", (words, address, named) => {
    expect(namesSite(words, new URL(address))).toBe(named);
  });
});

describe("the agent's Chrome", () => {
  // As Chrome 159 answered.
  const info = (targetId: string, over: object = {}): object => ({
    targetId, type: "page", title: `${targetId} title`, url: "https://www.example.com/", attached: false, canAccessOpener: false, browserContextId: "ORDINARY", ...over,
  });
  function chrome(targets: object[], over: Record<string, unknown> = {}) {
    const sent: { method: string; params?: object }[] = [];
    const browser: CdpTransport = {
      send: async (method, params) => {
        sent.push({ method, ...(params === undefined ? {} : { params }) });
        await new Promise((resolve) => setImmediate(resolve));
        if (method in over) return over[method];
        switch (method) {
          case "Target.getTargets":
            return { targetInfos: targets };
          case "Target.getBrowserContexts":
            return { browserContextIds: ["PRIVATE"], defaultBrowserContextId: "ORDINARY" };
          case "Browser.getWindowForTarget":
            if ((params as { targetId: string }).targetId === "ahead") throw new CdpError("rejected", method);
            return { windowId: 1, bounds: { left: -7, top: 10, width: 1100, height: 820, windowState: "normal" } };
          case "Target.createTarget":
            return { targetId: "made" };
          default:
            return {};
        }
      },
      on: () => () => undefined,
      close: () => undefined,
    };
    const page = new FakeTab("form");
    return { sent, page, chrome: new PortBrowser(77, browser, async () => page) };
  }

  it("lists its tabs: who opened each, whether the window is private, where it is", async () => {
    const { chrome: browser } = chrome([info("A"), info("B", { openerId: "A" }), info("C", { browserContextId: "PRIVATE" }), info("D", { type: "iframe" }), info("ahead")]);
    const tabs = await browser.tabs();
    expect(tabs.map(({ id, openedBy, privateWindow }) => [id, openedBy, privateWindow])).toEqual([["A", null, false], ["B", "A", false], ["C", null, true]]);
    expect(tabs[0]).toMatchObject({ title: "A title", bounds: BOUNDS, minimized: false });
  });

  it("a Chrome that does not say which windows are ordinary has only private ones", async () => {
    const { chrome: browser } = chrome([info("A", { browserContextId: undefined })], { "Target.getBrowserContexts": { browserContextIds: [] } });
    expect((await browser.tabs())[0]!.privateWindow).toBe(true);
  });

  it("says when a window is minimised, and does not hide that the browser has gone", async () => {
    const { chrome: browser } = chrome([info("A")], { "Browser.getWindowForTarget": { windowId: 1, bounds: { left: 0, top: 0, width: 1, height: 1, windowState: "minimized" } } });
    expect((await browser.tabs())[0]!.minimized).toBe(true);
    const gone = chrome([info("A")]);
    const real = (gone.chrome as unknown as { browser: CdpTransport }).browser;
    const send = real.send.bind(real);
    real.send = (method, params) => (method === "Browser.getWindowForTarget" ? Promise.reject(new CdpError("closed", method)) : send(method, params));
    await expect(gone.chrome.tabs()).rejects.toMatchObject({ kind: "closed" });
  });

  it("a new tab is empty, and brought to the front", async () => {
    const { chrome: browser, sent } = chrome([]);
    expect(await browser.newTab()).toBe("made");
    expect(sent).toEqual([
      { method: "Target.createTarget", params: { url: "about:blank" } },
      { method: "Target.activateTarget", params: { targetId: "made" } },
    ]);
  });

  it("asks the page itself whether it shows; a page that can't answer does not", async () => {
    const { chrome: browser, page } = chrome([info("A")]);
    expect(await browser.showing("A")).toBe(true);
    const hidden = chrome([info("A")]);
    Object.defineProperty(hidden.page.document, "visibilityState", { get: () => "hidden" });
    expect(await hidden.chrome.showing("A")).toBe(false);
    page.close();
    expect(await browser.showing("A")).toBe(false);
  });
});
