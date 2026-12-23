// M45d: the agent's Chrome, over its debugging port, as a browser a task can work in (core/web/tabs.ts `TaskBrowser`).
// It reports and carries out; which tab is hers, and where a task may go, is judged in core/web.
//
// What each answer rests on was asked of Chrome 159 (the probe of 2026-12-19): SystemInfo.getProcessInfo names the
// browser's own process; Target.getTargets gives each tab's opener; a private window's tabs are in another browser
// context than `defaultBrowserContextId`; a tab made by Target.createTarget is the one showing.
import { UserFixableError } from "../errors.ts";
import { CHROME_NOT_RUNNING, type ChromeEndpoint } from "./chromeEndpoint.ts";
import { listPages, nothingListening } from "./CdpClient.ts";
import { PortTransport } from "./PortTransport.ts";
import { stopDownloads, type StoppedDownloads } from "../web/downloads.ts";
import { isShowing } from "../web/pageScripts.ts";
import { worldOf } from "../web/settle.ts";
import { list, numeric, record } from "../web/snapshot.ts";
import type { BrowserTab, TaskBrowser } from "../web/tabs.ts";
import { CdpError, type CdpTransport } from "../web/types.ts";

// A tab that does not say within this long whether it is showing (a page's dialog holds it) is taken as not.
export const SHOWING_LIMIT_MS = 2000;

export class PortBrowser implements TaskBrowser {
  readonly seesEveryWindow = true;

  constructor(
    readonly pid: number,
    private readonly browser: CdpTransport,
    private readonly toTab: (id: string, timeoutMs?: number) => Promise<CdpTransport>,
  ) {}

  // Rejects with a UserFixableError when the agent's Chrome is not open, or is open to the network. An address from .env
  // is never checked by its endpoint, so a Chrome that is not open is met here (M45 F1). Any other failure is itself: the
  // caller must not take a Chrome that is there for one that isn't.
  static async connect(endpoint: ChromeEndpoint): Promise<PortBrowser> {
    const base = await endpoint.url();
    const browser = await PortTransport.toBrowser(base).catch((error: unknown) => {
      throw nothingListening(error) ? new UserFixableError(CHROME_NOT_RUNNING) : error;
    });
    try {
      return new PortBrowser(await browserPid(browser), browser, async (id, timeoutMs) => {
        const target = (await listPages(base, timeoutMs)).find((page) => page.id === id);
        if (target === undefined) throw new CdpError("closed", "Target.attachToTarget");
        return await PortTransport.toTab(target, timeoutMs);
      });
    } catch (error) {
      browser.close();
      throw error;
    }
  }

  async tabs(): Promise<readonly BrowserTab[]> {
    const [targets, contexts] = await Promise.all([this.browser.send("Target.getTargets"), this.browser.send("Target.getBrowserContexts")]);
    const ordinary = record(contexts)["defaultBrowserContextId"];
    const pages = list(record(targets)["targetInfos"]).map(record).filter((target) => target["type"] === "page");
    const tabs = await Promise.all(pages.map((page) => this.tab(page, ordinary)));
    return tabs.filter((tab) => tab !== null);
  }

  // Null: a page in no window (Chrome loads some ahead of time), or one closed meanwhile.
  private async tab(page: Readonly<Record<string, unknown>>, ordinary: unknown): Promise<BrowserTab | null> {
    const id = String(page["targetId"]);
    let window: unknown;
    try {
      window = await this.browser.send("Browser.getWindowForTarget", { targetId: id });
    } catch (error) {
      if (error instanceof CdpError && error.kind === "rejected") return null;
      throw error;
    }
    const bounds = record(record(window)["bounds"]);
    return {
      id,
      title: String(page["title"] ?? ""),
      url: String(page["url"] ?? ""),
      openedBy: typeof page["openerId"] === "string" ? page["openerId"] : null,
      // Fails closed: a Chrome that does not say which context is the ordinary one has only private windows.
      privateWindow: typeof ordinary !== "string" || page["browserContextId"] !== ordinary,
      bounds: { x: numeric(bounds["left"]), y: numeric(bounds["top"]), width: numeric(bounds["width"]), height: numeric(bounds["height"]) },
      minimized: bounds["windowState"] === "minimized",
    };
  }

  async showing(id: string): Promise<boolean> {
    let tab: CdpTransport;
    try {
      tab = await this.toTab(id, SHOWING_LIMIT_MS);
    } catch {
      return false;
    }
    try {
      return await tabIsShowing(tab);
    } catch {
      return false;
    } finally {
      tab.close();
    }
  }

  attach(id: string): Promise<CdpTransport> {
    return this.toTab(id);
  }

  async newTab(): Promise<string> {
    const { targetId } = record(await this.browser.send("Target.createTarget", { url: "about:blank" }));
    if (typeof targetId !== "string") throw new CdpError("rejected", "Target.createTarget");
    await this.show(targetId);
    return targetId;
  }

  // Restores its window when that is minimised.
  async show(id: string): Promise<void> {
    await this.browser.send("Target.activateTarget", { targetId: id });
  }

  async closeTab(id: string): Promise<void> {
    await this.browser.send("Target.closeTarget", { targetId: id });
  }

  stopDownloads(): Promise<StoppedDownloads> {
    return stopDownloads(this.browser);
  }

  close(): void {
    this.browser.close();
  }
}

// Is the tab this connection is on the one its window shows? Asked in the app's own world, so the page cannot answer.
export async function tabIsShowing(tab: CdpTransport): Promise<boolean> {
  const frame = record(record(record(await tab.send("Page.getFrameTree"))["frameTree"])["frame"]);
  const answer = await tab.send("Runtime.callFunctionOn", {
    functionDeclaration: isShowing.toString(),
    executionContextId: await worldOf((method, params) => tab.send(method, params), String(frame["id"])),
    returnByValue: true,
  });
  return record(record(answer)["result"])["value"] === true;
}

async function browserPid(browser: CdpTransport): Promise<number> {
  const processes = list(record(await browser.send("SystemInfo.getProcessInfo"))["processInfo"]).map(record);
  const own = processes.find((entry) => entry["type"] === "browser")?.["id"];
  if (typeof own !== "number" || own <= 0) throw new CdpError("rejected", "SystemInfo.getProcessInfo");
  return own;
}
