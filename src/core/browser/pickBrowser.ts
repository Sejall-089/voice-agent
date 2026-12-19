// M45e: which browser a task works in (docs/M45-plan.md, question 1 and "openSite").
//
//   - In a browser window: that browser, by the process that owns the window. Through the extension when it is connected
//     there; otherwise the agent's Chrome, which says itself whether the window is its own (core/web/taskPages.ts).
//   - From anywhere else ("go to YouTube and..." said over Notepad): the browser with the extension whose window is
//     nearest the front, then the agent's Chrome, then a browser with the extension and no window open.
//
// Two of her profiles in one browser are one process and two connections, so the one that has the window's tab is taken.
import { UserFixableError } from "../errors.ts";
import { NO_BROWSER, type OpenWindow } from "../task/open.ts";
import type { NativeRect } from "../types.ts";
import { tabsThatFit, type TaskBrowser } from "../web/tabs.ts";
import { ExtensionBrowser } from "./ExtensionBrowser.ts";
import type { BrowserLinks } from "./browserLinks.ts";

export interface PickDeps {
  links: Pick<BrowserLinks, "forProcess" | "usable">;
  // The agent's Chrome, or null when it isn't set up. Rejects when it isn't open.
  agent: (() => Promise<TaskBrowser>) | null;
  windows(): Promise<readonly OpenWindow[]>;
  toDip(rect: NativeRect): NativeRect;
}

// `window`: the browser window the task is in, or null when it is in none.
export async function pickBrowser(window: OpenWindow | null, deps: PickDeps): Promise<TaskBrowser> {
  const own = window ?? (await deps.windows()).find(({ pid }) => deps.links.forProcess(pid).length > 0) ?? null;
  const links = own === null ? [] : deps.links.forProcess(own.pid);
  if (links.length === 1) return new ExtensionBrowser(links[0]!);
  for (const link of links) {
    const browser = new ExtensionBrowser(link);
    const tabs = await browser.tabs().catch(() => []);
    if (tabsThatFit(tabs, { title: own!.title, bounds: deps.toDip(own!.rect) }).length > 0) return browser;
    browser.close();
  }
  // Neither profile has that tab: the first says so (it is in a window neither can see).
  if (links.length > 0) return new ExtensionBrowser(links[0]!);
  const closed = window === null ? deps.links.usable()[0] : undefined;
  if (deps.agent === null && closed === undefined) throw new UserFixableError(NO_BROWSER);
  if (deps.agent === null) return new ExtensionBrowser(closed!);
  try {
    return await deps.agent();
  } catch (error) {
    if (closed === undefined) throw error;
    return new ExtensionBrowser(closed);
  }
}
