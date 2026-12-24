// M45d: the page a task is in, in a browser it can reach over CDP. It keeps ONE tab as the task's, round after round:
// found by what Windows and the browser both see (tabs.ts), read (read.ts), acted in (the hands), and moved only to a tab
// the task itself opened. core/task/follow.ts owns the windows and asks this about their tabs.
//
// FOR THE LENGTH OF A TASK: one connection to the browser, with downloads stopped from before anything is done in it, and
// one to the tab, with the watch for the page's own dialogs. `finish` puts everything back. Nothing is kept between two
// tasks.
//
// A REFUSED PAGE IS JUDGED FROM ITS ADDRESS, before the tab is even connected to.
//
// An EMPTY TAB is the one page of the browser's own a task may start from: its list is empty, so there is nothing to act
// on, and the only way on is `openSite`.
import { CdpTaskHands } from "../browser/CdpTaskHands.ts";
import { UserFixableError } from "../errors.ts";
import type { ActWindow, TaskHands } from "../task/act.ts";
import { SwitchedAway } from "../task/follow.ts";
import { SITE_DOWNLOADED, SITE_NOT_FOUND, type OpenWindow } from "../task/open.ts";
import type { BrowserFront, TaskWindow } from "../task/types.ts";
import type { NativeRect } from "../types.ts";
import type { StoppedDownloads } from "./downloads.ts";
import { readableFrames } from "./page.ts";
import { isLoaded, isShowing } from "./pageScripts.ts";
import { isBlankTab, judgePage, PageRefused, TabUnclear } from "./pages.ts";
import { readWebPage } from "./read.ts";
import { LOAD_LIMIT_MS, settlePage, worldOf } from "./settle.ts";
import { record } from "./snapshot.ts";
import { mayGoOnIn, sameBounds, tabsThatFit, type BrowserTab, type TaskBrowser } from "./tabs.ts";
import { CdpError, type CdpTransport } from "./types.ts";
import { PageAsked, PageWatch } from "./watch.ts";
import { webWindow } from "./webControls.ts";

// A window's title changes while a page loads, and the two are read one after the other: so they are compared more than
// once before the tab is called unclear.
export const FIND_TRIES = 5;
export const FIND_WAIT_MS = 200;
// A tab a page opens can be empty for a moment before it goes to its address.
export const ADDRESS_LIMIT_MS = 5000;
const POLL_MS = 100;

export interface TaskPagesDeps {
  // The browser a task can use in this window, or from no browser's window (null): core/browser/pickBrowser.ts. A
  // rejection that is a UserFixableError says what she can do.
  connect(window: OpenWindow | null): Promise<TaskBrowser>;
  // The windows on screen, top first.
  windows(): Promise<readonly OpenWindow[]>;
  // A rectangle of the screen's pixels in the units browsers measure their windows in.
  toDip(rect: NativeRect): NativeRect;
  // Is the task's window in front, and this tab showing in it? (follow.ts `stillInFront`)
  inFront(): Promise<boolean>;
  pageRect(window: number): Promise<NativeRect | null>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

// A connection to the task's tab.
interface Link {
  cdp: CdpTransport;
  watch: PageWatch;
  hands: CdpTaskHands;
  // The hands waited for the page after their last act, so the next read need not.
  settled: boolean;
}

export class TaskPages {
  private browser: TaskBrowser | null = null;
  private downloads: StoppedDownloads | null = null;
  private tab: BrowserTab | null = null;
  private link: Link | null = null;
  // The tabs there were when the task's tab was last decided.
  private known: ReadonlySet<string> = new Set();
  // The tab she was on when she asked, when the task began in a page.
  private first: string | null = null;
  // M45e. She pressed Cancel on the browser's bar during this task.
  private bar = new AbortController();

  constructor(private readonly deps: TaskPagesDeps) {}

  // Before a task: what is this browser window showing? Reads only which tab it is and its address, and keeps nothing.
  async look(handle: number): Promise<{ browser: BrowserFront; tab: string | null; site?: string }> {
    let browser: TaskBrowser;
    try {
      browser = await this.deps.connect(await this.windowAt(handle));
    } catch {
      return { browser: "unreached", tab: null };
    }
    try {
      const found = await this.tabIn(browser, handle);
      if (found === "not-its") return { browser: "unreached", tab: null };
      if (found === null) return { browser: "unclear", tab: null };
      if (found === "unseen") return { browser: "unseen", tab: null };
      const judged = isBlankTab(found.tab.url) ? null : judgePage(found.tab);
      return { browser: frontOf(found.tab), tab: found.tab.id, ...(judged !== null && "host" in judged ? { site: judged.host } : {}) };
    } catch {
      return { browser: "unreached", tab: null };
    } finally {
      browser.close();
    }
  }

  start(tab: string | null): void {
    this.first = tab;
    this.tab = null;
    this.known = new Set();
    this.bar = new AbortController();
  }

  get cancelled(): AbortSignal {
    return this.bar.signal;
  }

  // This round's page in that window, or null when the window is not the browser's. Throws PageRefused, TabUnclear,
  // SwitchedAway (she is on another tab), PageAsked, and what the reader throws.
  async read(handle: number, about: { app: string; wanted: string }): Promise<TaskWindow | null> {
    if (this.link?.watch.asked === true) throw new PageAsked();
    let browser: TaskBrowser;
    try {
      browser = await this.reach(handle);
    } catch (error) {
      // No browser of hers can be worked in, so this window isn't one (M45f: it is read the stricter way instead).
      if (error instanceof UserFixableError) return null;
      throw error;
    }
    const found = await this.tabIn(browser, handle);
    if (found === "not-its") return null;
    if (found === null || found === "unseen") throw new TabUnclear();
    const { window, tabs } = found;
    const tab = this.follows(found.tab, tabs) ? await this.withAddress(browser, found.tab) : found.tab;
    if (!this.mayGoOn(tab, tabs)) throw new SwitchedAway();

    const from = { handle, target: "browser", app: about.app, windowRect: window.rect } as const;
    if (!tab.privateWindow && isBlankTab(tab.url)) {
      this.leave();
      this.settleOn(tab, tabs);
      return { ...from, title: "New tab", controls: [] };
    }
    const judged = judgePage(tab);
    if ("refused" in judged) throw new PageRefused(judged.refused);
    if (this.link === null || this.tab?.id !== tab.id) {
      this.leave();
      this.link = await this.connectTo(browser, tab.id);
      await this.untilLoaded(this.link);
    }
    this.settleOn(tab, tabs);
    const link = this.link;
    if (!link.settled && (await settlePage(link.cdp, link.watch, this.deps)) === "asked") throw new PageAsked();
    link.settled = false;
    const page = await link.watch.race(readWebPage(link.cdp, { privateWindow: tab.privateWindow, sleep: this.deps.sleep }));
    return webWindow(page, { ...from, wanted: about.wanted });
  }

  // M45 F18. After Resume: the task's tab in front of its window again. One she closed stays closed, and the next read
  // finds her on another.
  async comeBack(): Promise<void> {
    if (this.browser === null || this.tab === null || (await this.showing())) return;
    await this.browser.show(this.tab.id).catch(() => undefined);
  }

  // Another window is in front: is it showing a tab the task opened (a pop-up), or the one that had opened the task's?
  async wentTo(handle: number): Promise<boolean> {
    if (this.browser === null || this.tab === null) return false;
    const found = await this.tabIn(this.browser, handle).catch(() => null);
    return found !== null && typeof found !== "string" && mayGoOnIn(found.tab, this.tab, this.known, found.tabs);
  }

  // Is the task's tab the one showing? True while the page holds a dialog: the hands will say so.
  async showing(): Promise<boolean> {
    if (this.link === null) return this.browser !== null && this.tab !== null && (await this.browser.showing(this.tab.id));
    const { cdp, watch } = this.link;
    try {
      const answer = await watch.race(
        worldOf((method, params) => cdp.send(method, params), watch.frame).then((executionContextId) =>
          cdp.send("Runtime.callFunctionOn", { functionDeclaration: isShowing.toString(), executionContextId, returnByValue: true }),
        ),
      );
      return record(record(answer)["result"])["value"] === true;
    } catch (error) {
      return error instanceof PageAsked;
    }
  }

  // Opens the address in a new tab, which becomes the task's. On a failure the tab it made is closed again and the task
  // stays where it was.
  async open(url: string): Promise<"ok" | "asked" | { refused: string }> {
    const browser = await this.reach(null);
    const id = await browser.newTab().catch(() => null);
    if (id === null) return { refused: SITE_NOT_FOUND };
    let link: Link | null = null;
    const giveUp = async (): Promise<void> => {
      link?.watch.stop();
      link?.cdp.close();
      await browser.closeTab(id).catch(() => undefined);
      // The tab she was on, not whichever one the browser picks next.
      if (this.tab !== null) await browser.show(this.tab.id).catch(() => undefined);
    };
    try {
      link = await this.connectTo(browser, id);
      const answer = record(await link.watch.race(link.cdp.send("Page.navigate", { url })));
      const failed = typeof answer["errorText"] === "string" && answer["errorText"].length > 0;
      if (answer["isDownload"] === true || failed) {
        await giveUp();
        return { refused: answer["isDownload"] === true ? SITE_DOWNLOADED : SITE_NOT_FOUND };
      }
      await this.untilLoaded(link);
      const tabs = await browser.tabs();
      const tab = tabs.find((entry) => entry.id === id);
      if (tab === undefined) throw new CdpError("closed", "Page.navigate");
      this.leave();
      this.link = link;
      this.settleOn(tab, tabs);
      return "ok";
    } catch (error) {
      // A page that asks something as it opens is left open: it is hers to answer.
      if (error instanceof PageAsked) {
        this.leave();
        this.link = link;
        return "asked";
      }
      await giveUp();
      if (error instanceof CdpError) return { refused: SITE_NOT_FOUND };
      throw error;
    }
  }

  // The window the task's tab is in: the browser's, with the tab's bounds and title. The top one when two fit; the next
  // read finds the tab again by the full rule, so a wrong window is never acted in.
  async window(): Promise<OpenWindow | null> {
    const id = this.tab?.id;
    if (this.browser === null || id === undefined) return null;
    const { pid } = this.browser;
    const tab = (await this.browser.tabs()).find((entry) => entry.id === id);
    if (tab === undefined || tab.minimized) return null;
    const fit = (await this.deps.windows()).filter((window) => window.pid === pid && sameBounds(this.deps.toDip(window.rect), tab.bounds));
    return fit.find((window) => window.title.startsWith(tab.title)) ?? fit[0] ?? null;
  }

  // The hands for whichever tab is the task's.
  readonly hands: TaskHands = {
    // Whole, `sent` with it: until M45's close-out it was left out here, and the box stood over the page that came next.
    act: (...asked) => this.acting((hands) => hands.act(...asked)),
    typeText: (window, text) => this.acting((hands) => hands.typeText(window, text)),
    pressKeys: (...asked) => this.acting((hands) => hands.pressKeys(...asked)),
    keyboardAt: async (window: ActWindow) => (await this.link?.hands.keyboardAt(window)) ?? null,
    boxOf: async (window: ActWindow, control) => (await this.link?.hands.boxOf(window, control)) ?? null,
    // M45g. Not through `acting`: a scroll waits for no page, so the next read still lets the page settle.
    scroll: async (window: ActWindow, control) => (await this.link?.hands.scroll(window, control)) ?? "failed",
  };

  // The task is over: downloads work again and nothing stays connected. Never rejects.
  async finish(): Promise<void> {
    this.leave();
    await this.downloads?.putBack();
    this.browser?.close();
    this.browser = null;
    this.downloads = null;
    this.tab = null;
    this.first = null;
  }

  private async acting<T extends string>(work: (hands: CdpTaskHands) => Promise<T>): Promise<T | "failed"> {
    const link = this.link;
    if (link === null) return "failed";
    const outcome = await work(link.hands);
    link.settled = outcome === "ok" || outcome === "late";
    return outcome;
  }

  // The browser, with downloads stopped. Without that there is no browser. The one the task began in, to its end.
  private async reach(handle: number | null): Promise<TaskBrowser> {
    if (this.browser !== null) return this.browser;
    const { bar } = this;
    const browser = await this.deps.connect(handle === null ? null : await this.windowAt(handle));
    browser.cancelled?.addEventListener("abort", () => bar.abort(), { once: true });
    try {
      this.downloads = await browser.stopDownloads();
    } catch (error) {
      browser.close();
      throw error;
    }
    this.browser = browser;
    return browser;
  }

  private async windowAt(handle: number): Promise<OpenWindow | null> {
    for (let attempt = 0; attempt < FIND_TRIES; attempt += 1) {
      if (attempt > 0) await this.deps.sleep(FIND_WAIT_MS);
      const window = (await this.deps.windows()).find((entry) => entry.handle === handle);
      if (window !== undefined) return window;
    }
    return null;
  }

  // "not-its": the window is not this browser's. "unseen": it is, and the browser tells of no tab that could be in it (a
  // private window, another profile's). Null: not exactly one tab can be the one in it.
  private async tabIn(
    browser: TaskBrowser,
    handle: number,
  ): Promise<{ tab: BrowserTab; window: OpenWindow; tabs: readonly BrowserTab[] } | "not-its" | "unseen" | null> {
    let none = false;
    for (let attempt = 0; attempt < FIND_TRIES; attempt += 1) {
      if (attempt > 0) await this.deps.sleep(FIND_WAIT_MS);
      const window = (await this.deps.windows()).find((entry) => entry.handle === handle);
      if (window === undefined) continue;
      if (window.pid !== browser.pid) return "not-its";
      const tabs = await browser.tabs();
      const fit = tabsThatFit(tabs, { title: window.title, bounds: this.deps.toDip(window.rect) });
      none = fit.length === 0;
      const showing = await Promise.all(fit.map(({ id }) => browser.showing(id)));
      const seen = fit.filter((_, at) => showing[at]);
      if (seen.length === 1) return { tab: seen[0]!, window, tabs };
    }
    return none && !browser.seesEveryWindow ? "unseen" : null;
  }

  private follows(tab: BrowserTab, tabs: readonly BrowserTab[]): boolean {
    return this.tab !== null && tab.id !== this.tab.id && mayGoOnIn(tab, this.tab, this.known, tabs);
  }

  private mayGoOn(tab: BrowserTab, tabs: readonly BrowserTab[]): boolean {
    if (this.tab !== null) return mayGoOnIn(tab, this.tab, this.known, tabs);
    return this.first === null || this.first === tab.id;
  }

  // A tab a page just opened, once it has an address.
  private async withAddress(browser: TaskBrowser, tab: BrowserTab): Promise<BrowserTab> {
    const until = this.deps.now() + ADDRESS_LIMIT_MS;
    let now = tab;
    while (isBlankTab(now.url) && this.deps.now() < until) {
      await this.deps.sleep(POLL_MS);
      now = (await browser.tabs()).find(({ id }) => id === tab.id) ?? now;
    }
    return now;
  }

  private async connectTo(browser: TaskBrowser, id: string): Promise<Link> {
    const cdp = await browser.attach(id);
    try {
      const watch = await PageWatch.start(cdp);
      const { inFront, pageRect, sleep, now } = this.deps;
      const hands = new CdpTaskHands({ cdp, watch, downloads: this.downloads!, inFront, pageRect, sleep, now });
      return { cdp, watch, hands, settled: false };
    } catch (error) {
      cdp.close();
      throw error;
    }
  }

  // The watch hears only what happens after it starts, so a page that was already loading is asked. A page that can't be
  // asked yet is asked again; one that never finishes is read as it is.
  private async untilLoaded({ cdp, watch }: Link): Promise<void> {
    const send = (method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> => watch.race(cdp.send(method, params));
    const until = this.deps.now() + LOAD_LIMIT_MS;
    while (this.deps.now() < until) {
      try {
        const frame = readableFrames(record(await send("Page.getFrameTree", {}))["frameTree"])[0]!;
        const answer = await send("Runtime.callFunctionOn", {
          functionDeclaration: isLoaded.toString(), executionContextId: await worldOf(send, frame.id), returnByValue: true,
        });
        if (record(record(answer)["result"])["value"] === true) return;
      } catch (error) {
        if (error instanceof PageAsked || (error instanceof CdpError && error.kind === "closed")) throw error;
      }
      await this.deps.sleep(POLL_MS);
    }
  }

  private settleOn(tab: BrowserTab, tabs: readonly BrowserTab[]): void {
    this.tab = tab;
    this.known = new Set(tabs.map(({ id }) => id));
  }

  private leave(): void {
    this.link?.watch.stop();
    this.link?.cdp.close();
    this.link = null;
  }
}

function frontOf(tab: BrowserTab): BrowserFront {
  if (!tab.privateWindow && isBlankTab(tab.url)) return "blank";
  const judged = judgePage(tab);
  return "refused" in judged ? judged.refused : "page";
}
