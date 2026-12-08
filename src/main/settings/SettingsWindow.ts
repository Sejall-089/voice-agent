import { join } from "node:path";
import { BrowserWindow, app, ipcMain, nativeTheme } from "electron";
import type { SettingsTarget } from "../../core/notch/look.ts";
import type { IpcHandler } from "./settingsHandlers.ts";
import { SettingsNavigation, settingsWindowOptions, titleBarOverlay } from "./settingsWindowOptions.ts";

// The Voice Agent window (M35's settings window, renamed and redrawn in M39g): History, Accounts,
// Voice and privacy, Your data and Status. An ordinary window: it takes focus, sits in the
// taskbar, and is NOT always on top, unlike the notch and the jobs notch. All it can do is what
// src/preload/settings.ts exposes, and every one of those is answered by
// src/main/settings/settingsHandlers.ts only for this window. Its shape is in
// settingsWindowOptions.ts, where a test reads it.

export interface SettingsWindowOptions {
  // Built output folder that holds preload/ and renderer/ (`__dirname/..` in the app).
  outDir: string;
  // Hidden (recon scripts). Default false.
  hidden?: boolean;
  // The window closed: main commits every History delete still waiting out its Undo.
  onClosed?: () => void;
}

export class SettingsWindow {
  private win: BrowserWindow | null = null;
  readonly navigation = new SettingsNavigation();

  constructor(private readonly options: SettingsWindowOptions) {}

  // Opens it, or brings the open one forward. With a target, the page goes to that card: taken
  // when the page loads, or at once when it is already open (`settings:navigate` is a ping; the
  // page then takes the target over `settings:take-target`).
  open(target?: SettingsTarget): BrowserWindow {
    if (target !== undefined) this.navigation.request(target);
    if (this.win !== null && !this.win.isDestroyed()) {
      if (this.options.hidden !== true) {
        if (this.win.isMinimized()) this.win.restore();
        this.win.show();
        this.win.focus();
      }
      if (target !== undefined) this.win.webContents.send("settings:navigate");
      return this.win;
    }
    const win = new BrowserWindow({
      ...settingsWindowOptions(nativeTheme.shouldUseDarkColors),
      webPreferences: {
        preload: join(this.options.outDir, "preload", "settings.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    if (this.options.hidden !== true) win.once("ready-to-show", () => win.show());
    // The window buttons' symbols follow Windows' light and dark.
    const onTheme = (): void => {
      if (!win.isDestroyed()) win.setTitleBarOverlay(titleBarOverlay(nativeTheme.shouldUseDarkColors));
    };
    nativeTheme.on("updated", onTheme);
    win.on("closed", () => {
      nativeTheme.removeListener("updated", onTheme);
      if (this.win === win) this.win = null;
      this.options.onClosed?.();
    });
    const devUrl = process.env["ELECTRON_RENDERER_URL"];
    if (!app.isPackaged && devUrl) void win.loadURL(`${devUrl}/settings.html`);
    else void win.loadFile(join(this.options.outDir, "renderer", "settings.html"));
    this.win = win;
    return win;
  }

  window(): BrowserWindow | null {
    return this.win !== null && !this.win.isDestroyed() ? this.win : null;
  }

  // The sender check every settings channel makes: this window's webContents, and only it.
  isSender(event: unknown): boolean {
    const win = this.window();
    return win !== null && (event as { sender?: unknown } | null)?.sender === win.webContents;
  }
}

// Registers the handlers (src/main/settings/settingsHandlers.ts). Returns how to remove them.
export function registerSettingsIpc(handlers: Record<string, IpcHandler>): () => void {
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);
  return () => {
    for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
  };
}
