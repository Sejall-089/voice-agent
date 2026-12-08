import { describe, expect, it } from "vitest";
import { HistoryDeletes } from "../src/main/settings/historyDeletes.ts";
import {
  SettingsWindow,
  type SettingsWindowCreateOptions,
  type SettingsWindowDeps,
  type SettingsWindowLike,
} from "../src/main/settings/SettingsWindow.ts";
import { settingsWindowOptions, titleBarOverlay } from "../src/main/settings/settingsWindowOptions.ts";

// M39h. The Voice Agent window, driven with a fake window. It exists for one rule the mutation
// pass found no test could fail on: closing the window commits every History delete still waiting
// out its Undo. Removing that call left all 5019 tests green, because it lived in an
// electron-importing file and in main.ts.
//
// The fake behaves as Electron's window does where it matters here (CLAUDE.md, fakes no more
// lenient than the real thing):
//   - `close()` from the person and `destroy()` both fire "closed", once, and then the window is
//     destroyed; a destroyed window's handlers never fire again;
//   - `loadFile` / `loadURL` are async;
//   - "ready-to-show" comes later, when the page is drawn, not inside the constructor.

class FakeWindow implements SettingsWindowLike {
  destroyed = false;
  minimized = false;
  shown = 0;
  focused = 0;
  restored = 0;
  overlays: { color: string; symbolColor: string; height: number }[] = [];
  loaded: { url?: string; file?: string }[] = [];
  sent: string[] = [];
  openHandler: (() => { action: "deny" }) | null = null;
  private readonly listeners = new Map<string, (() => void)[]>();
  private readonly navigateListeners: ((event: { preventDefault(): void }) => void)[] = [];

  constructor(readonly options: SettingsWindowCreateOptions) {}

  readonly webContents = {
    send: (channel: string): void => void this.sent.push(channel),
    setWindowOpenHandler: (handler: () => { action: "deny" }): void => {
      this.openHandler = handler;
    },
    on: (_event: "will-navigate", listener: (event: { preventDefault(): void }) => void): void => {
      this.navigateListeners.push(listener);
    },
  };

  isDestroyed(): boolean {
    return this.destroyed;
  }
  isMinimized(): boolean {
    return this.minimized;
  }
  restore(): void {
    this.restored += 1;
    this.minimized = false;
  }
  show(): void {
    this.shown += 1;
  }
  focus(): void {
    this.focused += 1;
  }
  once(event: "ready-to-show", listener: () => void): void {
    const wrapped = (): void => {
      this.off(event, wrapped);
      listener();
    };
    this.add(event, wrapped);
  }
  on(event: "closed", listener: () => void): void {
    this.add(event, listener);
  }
  setTitleBarOverlay(options: { color: string; symbolColor: string; height: number }): void {
    if (this.destroyed) throw new Error("Object has been destroyed");
    this.overlays.push(options);
  }
  async loadURL(url: string): Promise<void> {
    await Promise.resolve();
    this.loaded.push({ url });
  }
  async loadFile(file: string): Promise<void> {
    await Promise.resolve();
    this.loaded.push({ file });
  }

  // The page drew itself.
  readyToShow(): void {
    this.fire("ready-to-show");
  }
  // The person closed it (the title bar's ×, Alt+F4), or main destroyed it: "closed", once.
  close(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.fire("closed");
    this.listeners.clear();
  }
  navigate(): boolean {
    let prevented = false;
    for (const listener of this.navigateListeners) listener({ preventDefault: () => (prevented = true) });
    return prevented;
  }

  private add(event: string, listener: () => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  private off(event: string, listener: () => void): void {
    this.listeners.set(event, (this.listeners.get(event) ?? []).filter((l) => l !== listener));
  }
  private fire(event: string): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener();
  }
}

function world(options: { hidden?: boolean; page?: SettingsWindowDeps<FakeWindow>["page"] } = {}) {
  const windows: FakeWindow[] = [];
  let dark = false;
  let themeListeners: (() => void)[] = [];
  let commits = 0;
  const window = new SettingsWindow<FakeWindow>({
    create: (createOptions) => {
      const win = new FakeWindow(createOptions);
      windows.push(win);
      return win;
    },
    theme: {
      dark: () => dark,
      onUpdated: (listener) => {
        themeListeners.push(listener);
        return () => {
          themeListeners = themeListeners.filter((l) => l !== listener);
        };
      },
    },
    preload: "C:/app/out/preload/settings.js",
    page: options.page ?? { file: "C:/app/out/renderer/settings.html" },
    commitDeletes: () => {
      commits += 1;
    },
    ...(options.hidden === undefined ? {} : { hidden: options.hidden }),
  });
  return {
    window,
    windows,
    commits: () => commits,
    setDark: (value: boolean) => {
      dark = value;
      for (const listener of [...themeListeners]) listener();
    },
    themeListeners: () => themeListeners.length,
  };
}

describe("closing the Voice Agent window commits the History deletes waiting out their Undo (M39h)", () => {
  it("THE RULE: a delete still inside its 5 s is committed when the window closes, not lost and not left waiting", () => {
    // A real HistoryDeletes, whose timer never fires here: only the close can commit.
    const committed: string[] = [];
    const deletes = new HistoryDeletes({
      commit: (id) => {
        committed.push(id);
        return { deleted: true, rows: 1, compacted: true };
      },
      log: () => undefined,
      setTimer: () => "never",
      clearTimer: () => undefined,
    });
    const window = new SettingsWindow<FakeWindow>({
      create: (options) => new FakeWindow(options),
      theme: { dark: () => false, onUpdated: () => () => undefined },
      preload: "p",
      page: { file: "f" },
      commitDeletes: () => deletes.commitAll(),
    });
    const win = window.open();
    deletes.schedule("entry-1");
    deletes.schedule("entry-2");
    // The precondition: both are waiting, nothing is committed yet.
    expect([...deletes.hidden()].sort()).toEqual(["entry-1", "entry-2"]);
    expect(committed).toEqual([]);

    win.close();

    expect(committed.sort()).toEqual(["entry-1", "entry-2"]);
    expect(deletes.hidden().size).toBe(0);
    // And nothing is left to undo: the page that could have undone it is gone.
    expect(deletes.undo("entry-1")).toBe(false);
  });

  it("commits once per close, and again for a window opened after it", () => {
    const w = world();
    w.window.open().close();
    expect(w.commits()).toBe(1);
    const second = w.window.open();
    expect(w.windows).toHaveLength(2);
    expect(w.commits()).toBe(1);
    second.close();
    expect(w.commits()).toBe(2);
  });

  it("nothing is committed while the window stays open, however often it is brought forward", () => {
    const w = world();
    w.window.open();
    w.window.open();
    w.window.open({ page: "accounts", card: "linear" });
    expect(w.commits()).toBe(0);
  });
});

describe("the Voice Agent window's other behaviour, now testable (M39h)", () => {
  it("is made with the window's own options, Windows' theme, and a locked-down page", () => {
    const w = world();
    w.setDark(true);
    const win = w.window.open();
    expect(win.options).toEqual({
      ...settingsWindowOptions(true),
      webPreferences: { preload: "C:/app/out/preload/settings.js", contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    expect(win.openHandler?.()).toEqual({ action: "deny" });
    expect(win.navigate()).toBe(true);
  });

  it("loads the built file, or the dev server's page when it is given one", async () => {
    const built = world();
    const a = built.window.open();
    await Promise.resolve();
    await Promise.resolve();
    expect(a.loaded).toEqual([{ file: "C:/app/out/renderer/settings.html" }]);
    const dev = world({ page: { url: "http://localhost:5173/settings.html" } });
    const b = dev.window.open();
    await Promise.resolve();
    await Promise.resolve();
    expect(b.loaded).toEqual([{ url: "http://localhost:5173/settings.html" }]);
  });

  it("shows itself when the page is drawn, not before; a hidden one never", () => {
    const w = world();
    const win = w.window.open();
    expect(win.shown).toBe(0);
    win.readyToShow();
    expect(win.shown).toBe(1);
    const hidden = world({ hidden: true });
    const quiet = hidden.window.open();
    quiet.readyToShow();
    expect(quiet.shown).toBe(0);
  });

  it("a second open brings the same window forward, restoring it if minimised; a target pings the page", () => {
    const w = world();
    const win = w.window.open();
    win.minimized = true;
    expect(w.window.open({ page: "accounts", card: "slack" })).toBe(win);
    expect(w.windows).toHaveLength(1);
    expect(win.restored).toBe(1);
    expect(win.focused).toBe(1);
    expect(win.sent).toEqual(["settings:navigate"]);
    expect(w.window.navigation.take()).toEqual({ page: "accounts", card: "slack" });
    w.window.open();
    expect(win.sent).toEqual(["settings:navigate"]);
  });

  it("follows Windows' theme for the window buttons while open, and stops listening when closed", () => {
    const w = world();
    const win = w.window.open();
    expect(w.themeListeners()).toBe(1);
    w.setDark(true);
    expect(win.overlays).toEqual([titleBarOverlay(true)]);
    win.close();
    expect(w.themeListeners()).toBe(0);
    // A theme change after the close touches nothing (the real window would throw).
    expect(() => w.setDark(false)).not.toThrow();
  });

  it("the sender check: this window's page only, and nothing once it has closed", () => {
    const w = world();
    expect(w.window.isSender({ sender: {} })).toBe(false);
    const win = w.window.open();
    expect(w.window.isSender({ sender: win.webContents })).toBe(true);
    expect(w.window.isSender({ sender: {} })).toBe(false);
    expect(w.window.isSender(null)).toBe(false);
    win.close();
    expect(w.window.window()).toBeNull();
    expect(w.window.isSender({ sender: win.webContents })).toBe(false);
  });
});
