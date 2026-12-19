// @ts-check
// M45e: what the Voice Agent extension does in a browser. background.js connects it to the app; this file is all it can do.
//
// IT DOES WHAT THE APP ASKS, WITHIN WHAT IS WRITTEN HERE. The rules of a task (what is risky, what is confirmed, what is
// refused) are the app's. These are the extension's own, and hold whatever it is asked:
//   - it works on http and https pages, and on an empty tab it made itself. Never a private window (the manifest says so),
//     never the browser's own pages;
//   - only the debugger commands the app needs (COMMANDS). None of them reads cookies, saved data or network traffic;
//   - it tells the app the address and title of the tab SHOWING in each window, and of no other tab;
//   - it closes only a tab it opened;
//   - when the app goes, or lets go, every tab is let go at once and downloads work again.
//
// Plain JavaScript on purpose: what is loaded into the browser is this file, as it can be read here.

/** The version of the messages between the extension and the app. */
export const PROTOCOL = 1;

const COMMANDS = new Set([
  "Accessibility.enable", "Accessibility.getFullAXTree", "Accessibility.getPartialAXTree",
  "DOM.describeNode", "DOM.focus", "DOM.getContentQuads", "DOM.getNodeForLocation", "DOM.resolveNode", "DOM.scrollIntoViewIfNeeded",
  "DOMSnapshot.captureSnapshot",
  "Input.dispatchKeyEvent", "Input.dispatchMouseEvent", "Input.insertText",
  "Page.createIsolatedWorld", "Page.enable", "Page.getFrameTree", "Page.getLayoutMetrics", "Page.navigate",
  "Runtime.callFunctionOn", "Runtime.releaseObjectGroup",
]);
const EVENTS = new Set(["Page.frameNavigated", "Page.frameStartedLoading", "Page.frameStoppedLoading", "Page.javascriptDialogOpening"]);

// An empty tab's page is there within some 50 ms.
const BLANK_LIMIT_MS = 2000;

/** @param {unknown} address */
const isWeb = (address) => typeof address === "string" && /^https?:\/\//i.test(address);

// What the app is told when something does not work. Never the browser's own words: they can quote a page.
class Refused extends Error {}
class Gone extends Error {}

/**
 * @param {any} chrome  the browser's extension API
 * @param {(message: object) => void} post  to the app
 */
export function createAgent(chrome, post) {
  /** @type {Set<number>} the tabs the debugger is on */
  const held = new Set();
  /** @type {Set<number>} the tabs opened here */
  const made = new Set();
  /** @type {Map<number, number>} a tab, and the tab whose page opened it */
  const openedBy = new Map();
  let stopping = false;

  /** @param {{ id: number }} item */
  const cancel = (item) => {
    post({ event: "download" });
    chrome.downloads.cancel(item.id).catch(() => undefined);
  };
  // The browser waits for this answer before it gives a download its name, so even a tiny file is cancelled before it is
  // saved.
  /** @param {{ id: number }} item @param {() => void} go */
  const naming = (item, go) => {
    chrome.downloads.cancel(item.id).catch(() => undefined).then(() => go());
    return true;
  };
  const stopDownloads = () => {
    if (stopping) return;
    stopping = true;
    chrome.downloads.onCreated.addListener(cancel);
    // Not every Chromium browser has this one.
    chrome.downloads.onDeterminingFilename?.addListener(naming);
  };
  const putBack = () => {
    stopping = false;
    chrome.downloads.onCreated.removeListener(cancel);
    chrome.downloads.onDeterminingFilename?.removeListener(naming);
  };

  chrome.webNavigation.onCreatedNavigationTarget.addListener((/** @type {any} */ went) => openedBy.set(went.tabId, went.sourceTabId));
  chrome.tabs.onRemoved.addListener((/** @type {number} */ tab) => {
    openedBy.delete(tab);
    made.delete(tab);
    held.delete(tab);
  });
  chrome.debugger.onEvent.addListener((/** @type {any} */ from, /** @type {string} */ method, /** @type {unknown} */ params) => {
    if (held.has(from.tabId) && EVENTS.has(method)) post({ event: "cdp", tab: from.tabId, method, params });
  });
  chrome.debugger.onDetach.addListener((/** @type {any} */ from, /** @type {string} */ reason) => {
    if (held.delete(from.tabId)) post({ event: "detached", tab: from.tabId, cancelled: reason === "canceled_by_user" });
  });

  async function tabs() {
    const windows = await chrome.windows.getAll({ populate: true, windowTypes: ["normal", "popup"] });
    return windows.filter((/** @type {any} */ window) => !window.incognito).flatMap((/** @type {any} */ window) => {
      const minimized = window.state === "minimized";
      return window.tabs.map((/** @type {any} */ tab) => {
        const showing = tab.active && !minimized;
        return {
          id: tab.id, showing, minimized, openedBy: openedBy.get(tab.id) ?? null,
          title: showing ? tab.title ?? "" : "", url: showing ? tab.url ?? "" : "",
          bounds: { x: window.left, y: window.top, width: window.width, height: window.height },
        };
      });
    });
  }

  /** @param {number} tab */
  async function attach(tab) {
    const { url, incognito } = await chrome.tabs.get(tab).catch(() => { throw new Gone(); });
    if (incognito || !(isWeb(url) || (made.has(tab) && url === "about:blank"))) throw new Refused();
    if (held.has(tab)) return;
    await chrome.debugger.attach({ tabId: tab }, "1.3");
    held.add(tab);
  }

  /** @param {number} tab */
  async function detach(tab) {
    if (held.delete(tab)) await chrome.debugger.detach({ tabId: tab }).catch(() => undefined);
  }

  async function newTab() {
    const window = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    let tab;
    if (window === null || window.incognito) [tab] = (await chrome.windows.create({ url: "about:blank" })).tabs;
    else {
      tab = await chrome.tabs.create({ url: "about:blank", active: true, windowId: window.id });
      if (window.state === "minimized") await chrome.windows.update(window.id, { state: "normal" });
    }
    made.add(tab.id);
    // The browser answers before the empty page is there. Attaching then is refused, and going to a site can be lost.
    for (const end = Date.now() + BLANK_LIMIT_MS; Date.now() < end; await new Promise((done) => setTimeout(done, 10))) {
      const { url, status } = await chrome.tabs.get(tab.id);
      if (url === "about:blank" && status !== "loading") return tab.id;
    }
    await chrome.tabs.remove(tab.id);
    throw new Refused();
  }

  /** @param {any} asked */
  async function answer(asked) {
    const { tab } = asked;
    switch (asked.do) {
      case "tabs": return await tabs();
      case "attach": return await attach(tab);
      case "detach": return await detach(tab);
      case "new-tab": return await newTab();
      case "show": return void (await chrome.tabs.update(tab, { active: true }));
      case "close":
        if (!made.has(tab)) throw new Refused();
        return void (await chrome.tabs.remove(tab));
      case "stop-downloads": return stopDownloads();
      case "put-back": return putBack();
      // The app has put a newer copy of these files in place.
      case "reload": return void setTimeout(() => chrome.runtime.reload(), 100);
      case "cdp":
        if (!held.has(tab)) throw new Gone();
        if (!COMMANDS.has(asked.method) || (asked.method === "Page.navigate" && !isWeb(asked.params?.url))) throw new Refused();
        return await chrome.debugger.sendCommand({ tabId: tab }, asked.method, asked.params ?? {}).catch(async (/** @type {unknown} */ error) => {
          // Cancel on the bar fails the command and then says so: the app is told in that order too.
          await new Promise((done) => setTimeout(done, 50));
          throw error;
        });
      default: throw new Refused();
    }
  }

  async function letGo() {
    putBack();
    await Promise.all([...held].map(detach));
  }

  return {
    letGo,
    /** One message from the app. Always answered. @param {any} asked */
    async handle(asked) {
      try {
        const result = (await answer(asked)) ?? null;
        post({ id: asked.id, result });
      } catch (error) {
        const gone = error instanceof Gone || (asked.do === "cdp" && !held.has(asked.tab));
        post({ id: asked.id, error: gone ? "closed" : "rejected" });
      }
    },
  };
}
