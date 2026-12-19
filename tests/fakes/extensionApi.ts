// M45e: the browser's extension API as extension/agent.js uses it, with the rules measured on Chrome 159
// (scripts/extension-check.ts) and X1: every call is async; a command to a tab that isn't attached rejects; the browser's
// own pages can't be attached to; a download is asked about before it gets a name, and waits for that answer.
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

class Event<A extends unknown[]> {
  readonly listeners = new Set<(...args: A) => unknown>();
  addListener = (listener: (...args: A) => unknown): void => void this.listeners.add(listener);
  removeListener = (listener: (...args: A) => unknown): void => void this.listeners.delete(listener);
  fire(...args: A): unknown[] {
    return [...this.listeners].map((listener) => listener(...args));
  }
}

export interface ApiTab {
  id: number;
  title: string;
  url: string;
  active: boolean;
  incognito: boolean;
}
export interface ApiWindow {
  id: number;
  type: "normal" | "popup" | "devtools";
  incognito: boolean;
  state: "normal" | "minimized" | "maximized";
  left: number;
  top: number;
  width: number;
  height: number;
  tabs: ApiTab[];
}

export class FakeExtensionApi {
  readonly windowList: ApiWindow[] = [];
  readonly attachedTo = new Set<number>();
  readonly sent: { tab: number; method: string; params: unknown }[] = [];
  readonly saved: number[] = [];
  reloads = 0;
  // What a command answers; a rejection's text is the browser's own, and can quote a page.
  answer: (method: string) => unknown = () => ({});
  // How long a new tab takes to have its page.
  opensIn = 30;
  private next = 100;
  private cancel: (id: number) => void = () => undefined;

  window(over: Partial<ApiWindow> = {}): ApiWindow {
    const window: ApiWindow = { id: this.next++, type: "normal", incognito: false, state: "normal", left: 40, top: 40, width: 1100, height: 820, tabs: [], ...over };
    this.windowList.push(window);
    return window;
  }

  tab(window: ApiWindow, over: Partial<ApiTab> = {}): ApiTab {
    const tab: ApiTab = { id: this.next++, title: "A page", url: "https://www.example.com/a", active: true, incognito: window.incognito, ...over };
    if (tab.active) for (const other of window.tabs) other.active = false;
    window.tabs.push(tab);
    return tab;
  }

  // A download begins somewhere in the browser.
  async download(id: number): Promise<void> {
    let cancelled = false;
    this.cancel = (which) => {
      if (which === id) cancelled = true;
    };
    this.downloads.onCreated.fire({ id });
    await Promise.all(
      [...this.downloads.onDeterminingFilename.listeners].map(
        (listener) =>
          new Promise<void>((resolve) => {
            if (listener({ id }, resolve) !== true) resolve();
          }),
      ),
    );
    if (!cancelled) this.saved.push(id);
  }

  // She pressed Cancel on the bar: every tab is let go.
  pressCancel(): void {
    for (const tabId of [...this.attachedTo]) {
      this.attachedTo.delete(tabId);
      this.debugger.onDetach.fire({ tabId }, "canceled_by_user");
    }
  }

  // A new tab has no address until its page is there, and an act before that can be lost (measured 2026-12-19: about 1
  // opening in 20 met it).
  private opening(window: ApiWindow, url: string): ApiTab {
    const tab = this.tab(window, { url: "", title: "" });
    setTimeout(() => Object.assign(tab, { url, title: url }), this.opensIn);
    return { ...tab };
  }

  private find(id: number): { window: ApiWindow; tab: ApiTab } {
    for (const window of this.windowList) {
      const tab = window.tabs.find((entry) => entry.id === id);
      if (tab !== undefined) return { window, tab };
    }
    throw new Error(`No tab with id: ${id}.`);
  }

  readonly debugger = {
    onEvent: new Event<[{ tabId: number }, string, unknown]>(),
    onDetach: new Event<[{ tabId: number }, string]>(),
    attach: async ({ tabId }: { tabId: number }, version: string): Promise<void> => {
      await tick();
      if (version !== "1.3") throw new Error("Requested protocol version is not supported");
      if (/^(chrome|edge|brave):/.test(this.find(tabId).tab.url)) throw new Error("Cannot access a chrome:// URL");
      this.attachedTo.add(tabId);
    },
    detach: async ({ tabId }: { tabId: number }): Promise<void> => {
      await tick();
      if (!this.attachedTo.delete(tabId)) throw new Error("Debugger is not attached to the tab");
    },
    sendCommand: async ({ tabId }: { tabId: number }, method: string, params: unknown): Promise<unknown> => {
      await tick();
      if (!this.attachedTo.has(tabId)) throw new Error("Debugger is not attached to the tab");
      this.sent.push({ tab: tabId, method, params });
      return await this.answer(method);
    },
  };
  readonly tabs = {
    onRemoved: new Event<[number]>(),
    get: async (id: number): Promise<ApiTab> => {
      await tick();
      return { ...this.find(id).tab };
    },
    create: async ({ url, windowId }: { url: string; windowId: number }): Promise<ApiTab> => {
      await tick();
      return this.opening(this.windowList.find(({ id }) => id === windowId)!, url);
    },
    update: async (id: number, { active }: { active: boolean }): Promise<void> => {
      await tick();
      const { window, tab } = this.find(id);
      for (const each of window.tabs) each.active = active && each === tab;
    },
    remove: async (id: number): Promise<void> => {
      await tick();
      const { window, tab } = this.find(id);
      window.tabs.splice(window.tabs.indexOf(tab), 1);
      this.tabs.onRemoved.fire(id);
    },
  };
  readonly windows = {
    getAll: async ({ windowTypes }: { windowTypes: string[] }): Promise<ApiWindow[]> => {
      await tick();
      return structuredClone(this.windowList.filter(({ type }) => windowTypes.includes(type)));
    },
    getLastFocused: async (): Promise<ApiWindow> => {
      await tick();
      const last = this.windowList.at(-1);
      if (last === undefined) throw new Error("No last-focused window");
      return structuredClone(last);
    },
    create: async ({ url }: { url: string }): Promise<ApiWindow> => {
      await tick();
      const window = this.window();
      this.opening(window, url);
      return structuredClone(window);
    },
    update: async (id: number, { state }: { state: ApiWindow["state"] }): Promise<void> => {
      await tick();
      this.windowList.find((window) => window.id === id)!.state = state;
    },
  };
  readonly downloads = {
    onCreated: new Event<[{ id: number }]>(),
    onDeterminingFilename: new Event<[{ id: number }, () => void]>(),
    cancel: async (id: number): Promise<void> => {
      await tick();
      this.cancel(id);
    },
  };
  readonly webNavigation = { onCreatedNavigationTarget: new Event<[{ tabId: number; sourceTabId: number }]>() };
  readonly runtime = { reload: (): void => void (this.reloads += 1) };
}
