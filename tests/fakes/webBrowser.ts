// M45d's fake browser: windows and tabs, each tab a page of the local test site (webAct.ts). Written from what Chrome and
// Windows did (recon W3, and the probe of 2026-12-19), not from the code that reads them:
//
// - ONE tab shows in each window; a new tab, or one brought forward, shows and the one before it is hidden. A covered or
//   hidden tab's title and address are still reported;
// - Windows' title for a window is its showing tab's title and the browser's name, and knows nothing of the other tabs;
// - the browser gives a window's bounds in DIP, Windows in screen pixels (here 1.5 to 1);
// - a tab opened by a page says which tab opened it, and a pop-up has a window of its own;
// - closing a tab shows the LAST tab of that window, whichever that is;
// - everything is async, and a browser that has gone fails with the CdpError a real connection gives;
// - downloads stay stopped until they are put back, or the connection closes.
import type { OpenWindow } from "../../src/core/task/open.ts";
import type { StoppedDownloads } from "../../src/core/web/downloads.ts";
import type { BrowserTab, TaskBrowser } from "../../src/core/web/tabs.ts";
import { CdpError, type CdpTransport } from "../../src/core/web/types.ts";
import type { NativeRect } from "../../src/core/types.ts";
import { FakeTab } from "./webAct.ts";
import type { CaptureName } from "./web.ts";

export const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
export const SCALE = 1.5;
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Tab {
  id: string;
  title: string;
  url: string;
  openedBy: string | null;
  privateWindow: boolean;
  window: number;
  page: FakeTab;
}
interface Win {
  handle: number;
  bounds: NativeRect; // DIP
  minimized: boolean;
  showing: string;
}

// The browser itself, which outlives a connection to it.
export class FakeChrome {
  readonly pid = 77;
  readonly tabs: Tab[] = [];
  readonly windows: Win[] = [];
  downloads: "on" | "stopped" = "on";
  // Every connection made, and those still open.
  connections = 0;
  open = 0;
  closedTabs: string[] = [];
  // Asked to put the downloads back, rather than left to the connection's close.
  putBacks = 0;
  // What going to an address comes to, for the next new tab: the page it is, or how it fails.
  next: { page: CaptureName; title: string; navigated?: object; before?: (page: FakeTab) => void } = { page: "search", title: "Search" };
  // Failures, in the shapes the port gives.
  refuseDownloads = false;
  gone = false;
  // M45e, as the extension is: told of no private window. And Cancel on the browser's bar.
  seesEveryWindow = true;
  readonly bar = new AbortController();
  private made = 0;

  window(handle: number, bounds: NativeRect = { x: 40, y: 40, width: 1100, height: 820 }): Win {
    const window = { handle, bounds, minimized: false, showing: "" };
    this.windows.push(window);
    return window;
  }

  // A tab in that window, showing.
  tab(window: number, page: CaptureName, over: Partial<Tab> = {}): Tab {
    this.made += 1;
    const tab: Tab = {
      id: `T${this.made}`, title: `${page} page`, url: `https://www.example.com/${page}`, openedBy: null, privateWindow: false, window, page: new FakeTab(page), ...over,
    };
    // The page itself says whether it shows, as Chrome's does.
    Object.defineProperty(tab.page.document, "visibilityState", {
      configurable: true, get: () => (this.windows.some(({ showing, minimized }) => showing === tab.id && !minimized) ? "visible" : "hidden"),
    });
    this.tabs.push(tab);
    this.windows.find(({ handle }) => handle === window)!.showing = tab.id;
    return tab;
  }

  show(id: string): void {
    const tab = this.tabs.find((entry) => entry.id === id)!;
    const window = this.windows.find(({ handle }) => handle === tab.window)!;
    window.showing = id;
    window.minimized = false;
  }

  closeTab(id: string): void {
    const at = this.tabs.findIndex((entry) => entry.id === id);
    const [tab] = this.tabs.splice(at, 1);
    this.closedTabs.push(id);
    const left = this.tabs.filter(({ window }) => window === tab!.window);
    if (left.length === 0) this.windows.splice(this.windows.findIndex(({ handle }) => handle === tab!.window), 1);
    else this.windows.find(({ handle }) => handle === tab!.window)!.showing = left.at(-1)!.id;
  }

  // As Windows lists them, top first.
  list(): OpenWindow[] {
    return this.windows
      .filter(({ minimized }) => !minimized)
      .map(({ handle, bounds, showing }) => ({
        handle, pid: this.pid, image: CHROME, title: `${this.tabs.find(({ id }) => id === showing)!.title} - Google Chrome`,
        rect: { x: bounds.x * SCALE, y: bounds.y * SCALE, width: bounds.width * SCALE, height: bounds.height * SCALE },
      }));
  }

  async connect(): Promise<TaskBrowser> {
    await tick();
    if (this.gone) throw new CdpError("closed", "connect");
    this.connections += 1;
    this.open += 1;
    return new Connection(this);
  }
}

class Connection implements TaskBrowser {
  readonly pid: number;
  readonly seesEveryWindow: boolean;
  readonly cancelled: AbortSignal;
  private closed = false;
  private stopped = false;

  constructor(private readonly chrome: FakeChrome) {
    this.pid = chrome.pid;
    this.seesEveryWindow = chrome.seesEveryWindow;
    this.cancelled = chrome.bar.signal;
  }

  private async turn(): Promise<void> {
    await tick();
    if (this.closed || this.chrome.gone) throw new CdpError("closed", "browser");
  }

  async tabs(): Promise<readonly BrowserTab[]> {
    await this.turn();
    return this.chrome.tabs.map(({ id, title, url, openedBy, privateWindow, window }) => {
      const { bounds, minimized } = this.chrome.windows.find(({ handle }) => handle === window)!;
      return { id, title, url, openedBy, privateWindow, bounds: { ...bounds }, minimized };
    });
  }

  async showing(id: string): Promise<boolean> {
    await this.turn();
    return this.chrome.windows.some((window) => window.showing === id && !window.minimized);
  }

  async attach(id: string): Promise<CdpTransport> {
    await this.turn();
    const tab = this.chrome.tabs.find((entry) => entry.id === id);
    if (tab === undefined) throw new CdpError("closed", "attach");
    return shared(tab.page);
  }

  async newTab(): Promise<string> {
    await this.turn();
    const { page, title, navigated, before } = this.chrome.next;
    const tab = this.chrome.tab(this.chrome.windows[0]!.handle, page, { title: "about:blank", url: "about:blank" });
    before?.(tab.page);
    tab.page.navigated = (url) => {
      if (navigated !== undefined) return navigated;
      Object.assign(tab, { url, title });
      return {};
    };
    return tab.id;
  }

  async show(id: string): Promise<void> {
    await this.turn();
    this.chrome.show(id);
  }

  async closeTab(id: string): Promise<void> {
    await this.turn();
    this.chrome.closeTab(id);
  }

  async stopDownloads(): Promise<StoppedDownloads> {
    await this.turn();
    if (this.chrome.refuseDownloads) throw new CdpError("rejected", "Browser.setDownloadBehavior");
    this.chrome.downloads = "stopped";
    this.stopped = true;
    return {
      count: () => 0,
      putBack: async () => {
        await tick();
        if (!this.closed) this.chrome.putBacks += 1;
        this.chrome.downloads = "on";
      },
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.chrome.open -= 1;
    if (this.stopped) this.chrome.downloads = "on";
  }
}

// One connection to a tab; closing it leaves the tab as it was, so it can be attached to again.
function shared(page: FakeTab): CdpTransport {
  let closed = false;
  return {
    send: (method, params) => (closed ? Promise.reject(new CdpError("closed", method)) : page.send(method, params)),
    on: (event, listener) => page.on(event, listener),
    close: () => {
      closed = true;
    },
  };
}
