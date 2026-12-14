import { join } from "node:path";
import { BrowserWindow, app, ipcMain, nativeTheme } from "electron";
import type { IpcHandler } from "./settingsHandlers.ts";
import { SettingsWindow } from "./SettingsWindow.ts";

// The Voice Agent window's electron half (M39h): the real BrowserWindow, Windows' theme and where
// the page loads from, handed to SettingsWindow, which has no electron import so a test can drive
// it. Nothing here decides anything.

export function createSettingsWindow(options: {
  // Built output folder that holds preload/ and renderer/ (`__dirname/..` in the app).
  outDir: string;
  // HistoryDeletes.commitAll, called when the window closes.
  commitDeletes: () => void;
  hidden?: boolean;
  // M42b. Each new window, so that its page is guarded (recovery/PageGuard.ts).
  created?: (win: BrowserWindow) => void;
}): SettingsWindow<BrowserWindow> {
  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  return new SettingsWindow<BrowserWindow>({
    create: (windowOptions) => {
      const win = new BrowserWindow(windowOptions);
      options.created?.(win);
      return win;
    },
    theme: {
      dark: () => nativeTheme.shouldUseDarkColors,
      onUpdated: (listener) => {
        nativeTheme.on("updated", listener);
        return () => nativeTheme.removeListener("updated", listener);
      },
    },
    preload: join(options.outDir, "preload", "settings.js"),
    page: !app.isPackaged && devUrl ? { url: `${devUrl}/settings.html` } : { file: join(options.outDir, "renderer", "settings.html") },
    commitDeletes: options.commitDeletes,
    ...(options.hidden === undefined ? {} : { hidden: options.hidden }),
  });
}

// Registers the handlers (src/main/settings/settingsHandlers.ts). Returns how to remove them.
export function registerSettingsIpc(handlers: Record<string, IpcHandler>): () => void {
  for (const [channel, handler] of Object.entries(handlers)) ipcMain.handle(channel, handler);
  return () => {
    for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
  };
}
