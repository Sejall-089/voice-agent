import { join } from "node:path";
import { BrowserWindow, app, ipcMain } from "electron";
import type { IpcHandler } from "./settingsHandlers.ts";

// The settings window (M35) — the fourth window, asked for (spec §2). An ordinary framed window:
// it takes focus, sits in the taskbar, and is NOT always on top, unlike the bar and the pill. All
// it can do is what src/preload/settings.ts exposes, and every one of those is answered by
// src/main/settings/settingsHandlers.ts only for this window.

export interface SettingsWindowOptions {
  // Built output folder that holds preload/ and renderer/ (`__dirname/..` in the app).
  outDir: string;
  // Hidden (recon scripts). Default false.
  hidden?: boolean;
}

export class SettingsWindow {
  private win: BrowserWindow | null = null;

  constructor(private readonly options: SettingsWindowOptions) {}

  // Opens it, or brings the open one forward.
  open(): BrowserWindow {
    if (this.win !== null && !this.win.isDestroyed()) {
      if (this.options.hidden !== true) {
        if (this.win.isMinimized()) this.win.restore();
        this.win.show();
        this.win.focus();
      }
      return this.win;
    }
    const win = new BrowserWindow({
      width: 560,
      height: 760,
      show: false,
      title: "Voice Agent — Settings",
      autoHideMenuBar: true,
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
    win.on("closed", () => {
      if (this.win === win) this.win = null;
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
