// M45d: a browser as a task sees it, and which of its tabs is the one she is looking at (docs/M45-plan.md, recon W3).
//
// Windows says which WINDOW is in front; the browser says what its TABS are. Nothing joins the two by number, so they are
// matched by what both can see. Her W3 runs are why it takes three things: two maximised windows had the same bounds, and
// every window has one tab that is "visible". So a tab is hers only when its window has the bounds of the window in front,
// the window has the tab's title, and the tab is the one showing. EXACTLY ONE must pass: with none or several the task
// does not start, because a page is never guessed at.
import type { NativeRect } from "../types.ts";
import type { CdpTransport } from "./types.ts";
import type { StoppedDownloads } from "./downloads.ts";

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  // The tab that opened it, or null. Said by the browser for a link with `target=_blank`, for `noopener` and for a
  // pop-up window alike (probed 2026-12-19).
  openedBy: string | null;
  // A private window's tab, or one the browser could not say about.
  privateWindow: boolean;
  // Its window, in the browser's own units (DIP).
  bounds: NativeRect;
  minimized: boolean;
}

// A browser a task can work in, whichever tier reaches it (M45d: the agent's Chrome over its port; M45e: the extension).
// Every method rejects with a CdpError when the browser is gone.
export interface TaskBrowser {
  // The process that owns its windows.
  readonly pid: number;
  // M45e. False when it has windows it doesn't tell of: an extension is told of no private window, and of none of another
  // profile's.
  readonly seesEveryWindow: boolean;
  // M45e. Aborted when she pressed Cancel on the browser's own "is debugging this browser" bar. It does nothing after.
  readonly cancelled?: AbortSignal;
  tabs(): Promise<readonly BrowserTab[]>;
  // Is this tab the one its window is showing? False when it cannot say.
  showing(id: string): Promise<boolean>;
  attach(id: string): Promise<CdpTransport>;
  // A new empty tab, brought to the front of its window. Its id.
  newTab(): Promise<string>;
  // Bring a tab to the front of its window.
  show(id: string): Promise<void>;
  // Only ever a tab `newTab` just made.
  closeTab(id: string): Promise<void>;
  // Stopped until `putBack`. Rejects when it cannot stop them.
  stopDownloads(): Promise<StoppedDownloads>;
  close(): void;
}

const BOUNDS_SLACK = 2;

export function sameBounds(a: NativeRect, b: NativeRect): boolean {
  return (
    Math.abs(a.x - b.x) <= BOUNDS_SLACK &&
    Math.abs(a.y - b.y) <= BOUNDS_SLACK &&
    Math.abs(a.width - b.width) <= BOUNDS_SLACK &&
    Math.abs(a.height - b.height) <= BOUNDS_SLACK
  );
}

// The tabs that could be the one in this window. `bounds` is the window's, in DIP. Which of them is SHOWING is asked of
// the browser next: a hidden tab can have the same title as the one in front of it.
export function tabsThatFit(tabs: readonly BrowserTab[], window: { title: string; bounds: NativeRect }): BrowserTab[] {
  return tabs.filter(
    (tab) => !tab.minimized && sameBounds(tab.bounds, window.bounds) && tab.title.length > 0 && window.title.startsWith(tab.title),
  );
}

// May the task go on in this tab? `was`: the tab it was in; `known`: the tabs there were then; `tabs`: the tabs now.
//   - the same tab;
//   - one that its tab opened since (what the task pressed opened it);
//   - the tab that had opened its tab, once its tab has closed (a pop-up that closes itself gives back to its opener).
// Anything else is her going to another tab.
export function mayGoOnIn(tab: BrowserTab, was: BrowserTab, known: ReadonlySet<string>, tabs: readonly BrowserTab[]): boolean {
  if (tab.id === was.id) return true;
  if (tab.openedBy === was.id && !known.has(tab.id)) return true;
  return tab.id === was.openedBy && !tabs.some(({ id }) => id === was.id);
}
