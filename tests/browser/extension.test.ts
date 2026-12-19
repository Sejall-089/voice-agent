// M45e: her browser through the extension. extension/agent.js (what is loaded into the browser) and ExtensionBrowser (the
// app's side) are tested TOGETHER, over a link that carries their messages as text, so neither can drift from the other.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROTOCOL as SPOKEN } from "../../src/core/browser/browserLinks.ts";
import { ANSWER_LIMIT_MS, ExtensionBrowser, ExtensionLink } from "../../src/core/browser/ExtensionBrowser.ts";
import { CdpError } from "../../src/core/web/types.ts";
import { FakeExtensionApi } from "../fakes/extensionApi.ts";
// @ts-expect-error plain JavaScript on purpose: it is loaded into the browser as it is
import { createAgent, PROTOCOL } from "../../extension/agent.js";

interface Agent {
  handle(asked: unknown): Promise<void>;
  letGo(): Promise<void>;
}
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));
const why = (work: Promise<unknown>): Promise<string> =>
  work.then(() => "answered", (error: unknown) => (error instanceof CdpError ? error.kind : "not a CdpError"));

function world() {
  const api = new FakeExtensionApi();
  const told: Record<string, unknown>[] = [];
  const hold: { link?: ExtensionLink } = {};
  const agent = createAgent(api, (message: object) => {
    const text = JSON.stringify(message);
    told.push(JSON.parse(text) as Record<string, unknown>);
    setImmediate(() => hold.link?.receive(JSON.parse(text) as Record<string, unknown>));
  }) as Agent;
  const link = (hold.link = new ExtensionLink(77, (message) => setImmediate(() => void agent.handle(JSON.parse(message)))));
  const ask = (what: object): Promise<unknown> => link.ask({ ...what }, "test").catch((error: unknown) => (error as CdpError).kind);
  return { api, agent, link, told, ask, browser: new ExtensionBrowser(link) };
}

afterEach(() => void vi.useRealTimers());

describe("the tabs", () => {
  it("each window's bounds, which tab shows, and who opened it", async () => {
    const { api, browser } = world();
    const window = api.window({ left: 10, top: 20, width: 900, height: 700 });
    const behind = api.tab(window, { title: "Behind" });
    const shown = api.tab(window, { title: "Shown", url: "https://shop.example.com/cart?id=1" });
    const popUp = api.tab(api.window({ type: "popup" }), { title: "Pop-up" });
    api.webNavigation.onCreatedNavigationTarget.fire({ tabId: popUp.id, sourceTabId: shown.id });
    const tabs = await browser.tabs();
    expect(tabs.find(({ id }) => id === String(shown.id))).toEqual({
      id: String(shown.id), title: "Shown", url: "https://shop.example.com/cart?id=1", openedBy: null, privateWindow: false,
      bounds: { x: 10, y: 20, width: 900, height: 700 }, minimized: false,
    });
    expect(tabs.find(({ id }) => id === String(popUp.id))!.openedBy).toBe(String(shown.id));
    expect([await browser.showing(String(shown.id)), await browser.showing(String(behind.id))]).toEqual([true, false]);
  });

  it("the address and title of a tab that isn't showing never leave the browser", async () => {
    const { api, browser, told } = world();
    const window = api.window();
    api.tab(window, { title: "Her bank", url: "https://bank.example.com/accounts" });
    api.tab(window, { title: "Shown" });
    api.tab(api.window({ state: "minimized" }), { title: "Her letter", url: "https://mail.example.com/letter" });
    await browser.tabs();
    expect(JSON.stringify(told)).toContain("Shown");
    expect(JSON.stringify(told)).not.toMatch(/bank|letter/i);
  });

  it("a private window isn't told of, and a window of developer tools isn't one", async () => {
    const { api, browser } = world();
    api.tab(api.window({ incognito: true }), { title: "Private" });
    api.tab(api.window({ type: "devtools" }), { title: "Tools" });
    expect(await browser.tabs()).toEqual([]);
    expect(browser.seesEveryWindow).toBe(false);
  });
});

describe("a tab it works in", () => {
  it("carries commands, their answers and the page's events, until it is closed", async () => {
    const { api, browser } = world();
    const tab = api.tab(api.window());
    const cdp = await browser.attach(String(tab.id));
    api.answer = (method) => ({ from: method });
    expect(await cdp.send("Page.getFrameTree", { a: 1 })).toEqual({ from: "Page.getFrameTree" });
    expect(api.sent).toEqual([{ tab: tab.id, method: "Page.getFrameTree", params: { a: 1 } }]);
    const heard: unknown[] = [];
    const off = cdp.on("Page.frameNavigated", (params) => heard.push(params));
    api.debugger.onEvent.fire({ tabId: tab.id }, "Page.frameNavigated", { frame: 1 });
    api.debugger.onEvent.fire({ tabId: tab.id + 1 }, "Page.frameNavigated", { frame: 2 });
    api.debugger.onEvent.fire({ tabId: tab.id }, "Page.frameStartedLoading", { frame: 3 });
    await settled();
    off();
    api.debugger.onEvent.fire({ tabId: tab.id }, "Page.frameNavigated", { frame: 4 });
    await settled();
    expect(heard).toEqual([{ frame: 1 }]);
    cdp.close();
    await settled();
    expect(api.attachedTo.size).toBe(0);
    expect(await why(cdp.send("Page.getFrameTree"))).toBe("closed");
  });

  it("an event the app has no use for isn't passed on", async () => {
    const { api, browser, told } = world();
    const tab = api.tab(api.window());
    await browser.attach(String(tab.id));
    api.debugger.onEvent.fire({ tabId: tab.id }, "Network.responseReceived", { response: "her mail" });
    api.debugger.onEvent.fire({ tabId: tab.id + 1 }, "Page.frameNavigated", { frame: { url: "her mail" } });
    expect(JSON.stringify(told)).not.toContain("her mail");
  });

  it.each(["chrome://settings/", "edge://settings", "file:///C:/a.html", "about:blank", "devtools://x", "view-source:https://a.com"])(
    "never %s",
    async (url) => {
      const { api, browser } = world();
      const tab = api.tab(api.window(), { url });
      expect(await why(browser.attach(String(tab.id)))).toBe("rejected");
      expect(api.attachedTo.size).toBe(0);
    },
  );

  it("never a private tab", async () => {
    const { api, browser } = world();
    const tab = api.tab(api.window({ incognito: true }));
    expect(await why(browser.attach(String(tab.id)))).toBe("rejected");
  });

  it("only the commands the app needs, and only in a tab it is on", async () => {
    const { api, ask } = world();
    const tab = api.tab(api.window()).id;
    // Its own rule, not only the browser's: the debugger may be on a tab the extension has let go of.
    api.attachedTo.add(tab);
    expect(await ask({ do: "cdp", tab, method: "Page.getFrameTree" })).toBe("closed");
    expect(api.sent).toEqual([]);
    await ask({ do: "attach", tab });
    for (const method of ["Network.getAllCookies", "Storage.getCookies", "Runtime.evaluate", "Page.captureScreenshot", "Target.attachToTarget"]) {
      expect(await ask({ do: "cdp", tab, method }), method).toBe("rejected");
    }
    expect(await ask({ do: "cdp", tab, method: "Page.navigate", params: { url: "file:///C:/a.html" } })).toBe("rejected");
    expect(api.sent).toEqual([]);
    expect(await ask({ do: "something-else" })).toBe("rejected");
  });

  it("the browser's own words about a failure never leave it", async () => {
    const { api, browser, told } = world();
    const cdp = await browser.attach(String(api.tab(api.window()).id));
    api.answer = () => Promise.reject(new Error("could not find 'Her private note'"));
    expect(await why(cdp.send("DOM.focus"))).toBe("rejected");
    expect(JSON.stringify(told)).not.toContain("private note");
  });

  // What the page engine sends, read from its source: an allowlist that fell behind would break a task only in a real browser.
  it("every command and event the page engine uses is let through", () => {
    const files = (folder: string): string[] =>
      readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? files(join(folder, name)) : [join(folder, name)]));
    const source = [...files("src/core/web"), "src/core/browser/CdpTaskHands.ts"].map((file) => readFileSync(file, "utf8")).join("\n");
    const used = new Set([...source.matchAll(/"((?:Accessibility|DOM|DOMSnapshot|Input|Page|Runtime)\.[A-Za-z]+)"/g)].map(([, name]) => name!));
    const agent = readFileSync("extension/agent.js", "utf8");
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((name) => !agent.includes(`"${name}"`))).toEqual([]);
  });
});

describe("a new tab", () => {
  it("is made empty in her last window, and only it can be closed", async () => {
    const { api, browser } = world();
    const window = api.window({ state: "minimized" });
    const hers = api.tab(window);
    const id = await browser.newTab();
    expect(window.tabs.map((tab) => [String(tab.id), tab.active])).toEqual([[String(hers.id), false], [id, true]]);
    expect(window.state).toBe("normal");
    await browser.attach(id);
    expect(await why(browser.closeTab(String(hers.id)))).toBe("rejected");
    await browser.closeTab(id);
    expect(window.tabs).toEqual([hers]);
  });

  it("is handed over only once its empty page is there; one that never comes is closed again", async () => {
    const { api, browser } = world();
    const window = api.window();
    const id = await browser.newTab();
    expect(window.tabs.find((tab) => String(tab.id) === id)!.url).toBe("about:blank");
    api.opensIn = 60_000;
    expect(await why(browser.newTab())).toBe("rejected");
    expect(window.tabs.map((tab) => String(tab.id))).toEqual([id]);
  });

  it("is never put in a private window, and gets a window when there is none", async () => {
    const { api, browser } = world();
    const secret = api.window({ incognito: true });
    api.tab(secret);
    await browser.newTab();
    expect([secret.tabs.length, api.windowList.length]).toEqual([1, 2]);
    const none = world();
    await none.browser.newTab();
    expect(none.api.windowList.length).toBe(1);
  });

  it("showing a tab brings it to the front of its window", async () => {
    const { api, browser } = world();
    const window = api.window();
    const first = api.tab(window);
    api.tab(window);
    await browser.show(String(first.id));
    expect(await browser.showing(String(first.id))).toBe(true);
  });
});

describe("downloads", () => {
  it("are stopped for the task, counted once each, and work before and after", async () => {
    const { api, browser } = world();
    await api.download(1);
    const stopped = await browser.stopDownloads();
    await api.download(2);
    await api.download(3);
    await settled();
    expect(stopped.count()).toBe(2);
    await stopped.putBack();
    await api.download(4);
    expect(api.saved).toEqual([1, 4]);
  });

  it("a browser that doesn't ask about names is still stopped", async () => {
    const { api, browser } = world();
    (api.downloads as { onDeterminingFilename?: unknown }).onDeterminingFilename = undefined;
    const stopped = await browser.stopDownloads();
    expect(api.downloads.onCreated.listeners.size).toBe(1);
    await stopped.putBack();
    expect(api.downloads.onCreated.listeners.size).toBe(0);
  });

  it("that can't be stopped are put back, and it says so", async () => {
    const { api, browser } = world();
    api.downloads.onDeterminingFilename.addListener = () => {
      throw new Error("no");
    };
    expect(await why(browser.stopDownloads())).toBe("rejected");
    expect(api.downloads.onCreated.listeners.size).toBe(0);
  });
});

describe("Cancel on the browser's bar", () => {
  it("ends everything in this browser, for good", async () => {
    const { api, browser } = world();
    const one = await browser.attach(String(api.tab(api.window()).id));
    const other = api.tab(api.window());
    const stopped = await browser.stopDownloads();
    expect(browser.cancelled.aborted).toBe(false);
    api.pressCancel();
    await settled();
    expect(browser.cancelled.aborted).toBe(true);
    expect(await why(one.send("Page.getFrameTree"))).toBe("closed");
    expect(await why(browser.attach(String(other.id)))).toBe("closed");
    expect(await why(browser.newTab())).toBe("closed");
    expect(api.attachedTo.size).toBe(0);
    // But downloads are hers again.
    await stopped.putBack();
    await api.download(9);
    expect(api.saved).toEqual([9]);
  });

  it("is told before the failure of the command it broke", async () => {
    const { api, browser } = world();
    const cdp = await browser.attach(String(api.tab(api.window()).id));
    api.answer = () => {
      setTimeout(() => api.pressCancel(), 5);
      return Promise.reject(new Error("Detached while handling command."));
    };
    await why(cdp.send("DOM.focus"));
    expect(browser.cancelled.aborted).toBe(true);
  });

  it("the next task is not held to it", async () => {
    const { api, browser, link } = world();
    const tab = String(api.tab(api.window()).id);
    await browser.attach(tab);
    api.pressCancel();
    await settled();
    browser.close();
    const next = new ExtensionBrowser(link);
    expect(await why(next.attach(tab))).toBe("answered");
    expect(next.cancelled.aborted).toBe(false);
  });

  it("a tab that was closed is not Cancel", async () => {
    const { api, browser } = world();
    const tab = api.tab(api.window());
    const cdp = await browser.attach(String(tab.id));
    api.debugger.onDetach.fire({ tabId: tab.id }, "target_closed");
    await settled();
    expect(browser.cancelled.aborted).toBe(false);
    expect(await why(cdp.send("Page.getFrameTree"))).toBe("closed");
  });
});

describe("the app or the browser going away", () => {
  it("the app gone: every tab is let go and downloads work again", async () => {
    const { api, agent, browser } = world();
    await browser.attach(String(api.tab(api.window()).id));
    await browser.stopDownloads();
    await agent.letGo();
    expect(api.attachedTo.size).toBe(0);
    await api.download(1);
    expect(api.saved).toEqual([1]);
  });

  it("the browser gone: what was asked fails at once, and so does anything after", async () => {
    const { api, browser, link } = world();
    const cdp = await browser.attach(String(api.tab(api.window()).id));
    api.answer = () => new Promise(() => undefined);
    const held = why(cdp.send("Page.getFrameTree"));
    link.end();
    expect(await held).toBe("closed");
    expect(await why(cdp.send("Page.getFrameTree"))).toBe("closed");
    expect(await why(browser.tabs())).toBe("closed");
    expect(browser.cancelled.aborted).toBe(false);
  });

  it("closing the browser's connection lets its own tabs go, and no other's", async () => {
    const { api, browser, link } = world();
    const mine = api.tab(api.window()).id;
    const theirs = api.tab(api.window()).id;
    await browser.attach(String(mine));
    await new ExtensionBrowser(link).attach(String(theirs));
    browser.close();
    await settled();
    expect([...api.attachedTo]).toEqual([theirs]);
  });

  it("no answer in time, and a message too long for a browser", async () => {
    vi.useFakeTimers();
    const silent = new ExtensionLink(77, () => undefined);
    const asked = why(silent.ask({ do: "tabs" }, "tabs"));
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
    expect(await asked).toBe("timeout");
    const posted: string[] = [];
    const link = new ExtensionLink(77, (message) => posted.push(message));
    // Counted in bytes: these are two each.
    expect(await why(link.ask({ text: "é".repeat(600_000) }, "cdp"))).toBe("rejected");
    expect(posted).toEqual([]);
  });

  it("an answer to nothing asked is ignored", () => {
    const { link } = world();
    expect(() => link.receive({ id: 99, result: 1 })).not.toThrow();
    expect(() => link.receive({})).not.toThrow();
  });

  it("asked to load its new version, it does", async () => {
    const { api, ask } = world();
    await ask({ do: "reload" });
    await vi.waitFor(() => expect(api.reloads).toBe(1));
  });
});

describe("what the extension may do", () => {
  const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8")) as Record<string, unknown>;

  it("exactly these permissions, no site access, no private windows, no network", () => {
    expect(manifest["permissions"]).toEqual(["debugger", "nativeMessaging", "tabs", "downloads", "webNavigation", "alarms"]);
    for (const more of ["host_permissions", "optional_permissions", "content_scripts", "externally_connectable", "web_accessible_resources"]) {
      expect(manifest[more], more).toBeUndefined();
    }
    expect(manifest["incognito"]).toBe("not_allowed");
    expect(manifest["content_security_policy"]).toEqual({ extension_pages: "default-src 'none'; script-src 'self'" });
    const code = readFileSync("extension/agent.js", "utf8") + readFileSync("extension/background.js", "utf8");
    expect(code).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|eval\(|importScripts|onMessageExternal|onConnectExternal/);
  });

  it("speaks the app's version of the messages", () => {
    expect(PROTOCOL).toBe(SPOKEN);
  });
});
