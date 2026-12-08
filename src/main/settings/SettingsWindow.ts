import type { SettingsTarget } from "../../core/notch/look.ts";
import { SettingsNavigation, settingsWindowOptions, titleBarOverlay } from "./settingsWindowOptions.ts";

// The Voice Agent window (M35's settings window, renamed and redrawn in M39g): History, Accounts,
// Voice and privacy, Your data and Status. An ordinary window: it takes focus, sits in the
// taskbar, and is NOT always on top, unlike the notch and the jobs notch. All it can do is what
// src/preload/settings.ts exposes, and every one of those is answered by
// src/main/settings/settingsHandlers.ts only for this window. Its shape is in
// settingsWindowOptions.ts.
//
// NO ELECTRON IMPORT (M39h). The window, Windows' theme and the page's address are handed in, as
// ConfirmWindow and PillWindow have them, so tests/settingsWindow.test.ts drives all of it with a
// fake window. src/main/settings/electronSettingsWindow.ts hands in the real ones. This was done
// for one rule the mutation pass found no test could fail on: CLOSING THE WINDOW COMMITS EVERY
// HISTORY DELETE STILL WAITING OUT ITS UNDO. It lived in an electron-importing file and in
// main.ts, and removing it left the whole suite green. `commitDeletes` is therefore required, not
// an optional callback: a caller that forgets it does not type-check.

// What is passed to the window factory: the shape, plus the page's locked-down preferences.
export type SettingsWindowCreateOptions = ReturnType<typeof settingsWindowOptions> & {
  webPreferences: { preload: string; contextIsolation: true; nodeIntegration: false; sandbox: true };
};

// The parts of a BrowserWindow this uses. Electron's own type satisfies it.
export interface SettingsWindowLike {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  once(event: "ready-to-show", listener: () => void): unknown;
  on(event: "closed", listener: () => void): unknown;
  setTitleBarOverlay(options: { color: string; symbolColor: string; height: number }): void;
  loadURL(url: string): Promise<unknown>;
  loadFile(path: string): Promise<unknown>;
  webContents: {
    send(channel: string): void;
    setWindowOpenHandler(handler: () => { action: "deny" }): void;
    on(event: "will-navigate", listener: (event: { preventDefault(): void }) => void): unknown;
  };
}

export interface SettingsWindowDeps<W extends SettingsWindowLike> {
  create(options: SettingsWindowCreateOptions): W;
  // Windows' light or dark, and a way to hear it change (returns how to stop hearing it).
  theme: { dark(): boolean; onUpdated(listener: () => void): () => void };
  // The preload script's path, and where the page is loaded from: the dev server's URL, or the
  // built file.
  preload: string;
  page: { url: string } | { file: string };
  // The window closed: commit every History delete still waiting out its Undo
  // (HistoryDeletes.commitAll). Required, see above.
  commitDeletes(): void;
  // Hidden (recon scripts). Default false.
  hidden?: boolean;
}

export class SettingsWindow<W extends SettingsWindowLike> {
  private win: W | null = null;
  readonly navigation = new SettingsNavigation();

  constructor(private readonly deps: SettingsWindowDeps<W>) {}

  // Opens it, or brings the open one forward. With a target, the page goes to that card: taken
  // when the page loads, or at once when it is already open (`settings:navigate` is a ping; the
  // page then takes the target over `settings:take-target`).
  open(target?: SettingsTarget): W {
    if (target !== undefined) this.navigation.request(target);
    if (this.win !== null && !this.win.isDestroyed()) {
      if (this.deps.hidden !== true) {
        if (this.win.isMinimized()) this.win.restore();
        this.win.show();
        this.win.focus();
      }
      if (target !== undefined) this.win.webContents.send("settings:navigate");
      return this.win;
    }
    const win = this.deps.create({
      ...settingsWindowOptions(this.deps.theme.dark()),
      webPreferences: { preload: this.deps.preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    if (this.deps.hidden !== true) win.once("ready-to-show", () => win.show());
    // The window buttons' symbols follow Windows' light and dark.
    const stopHearing = this.deps.theme.onUpdated(() => {
      if (!win.isDestroyed()) win.setTitleBarOverlay(titleBarOverlay(this.deps.theme.dark()));
    });
    win.on("closed", () => {
      stopHearing();
      if (this.win === win) this.win = null;
      // Every delete still waiting out its Undo goes now: the page that could undo it is gone.
      this.deps.commitDeletes();
    });
    const page = this.deps.page;
    if ("url" in page) void win.loadURL(page.url);
    else void win.loadFile(page.file);
    this.win = win;
    return win;
  }

  window(): W | null {
    return this.win !== null && !this.win.isDestroyed() ? this.win : null;
  }

  // The sender check every settings channel makes: this window's webContents, and only it.
  isSender(event: unknown): boolean {
    const win = this.window();
    return win !== null && (event as { sender?: unknown } | null)?.sender === win.webContents;
  }
}
