import type { CommandBarApi } from "./preload.ts";
import type { PillApi } from "./pill.ts";
import type { SettingsApi } from "./settings.ts";
import type { ConfirmDialogApi } from "./confirm.ts";

// Makes `window.api` typed in the renderer — and `window.pill` in the status pill's page (M23),
// which is a different window with a different preload. Each exists only in its own window.
declare global {
  interface Window {
    api: CommandBarApi;
    pill: PillApi;
    settings: SettingsApi;
    // M39e: the confirm window's page only.
    confirmDialog: ConfirmDialogApi;
  }
}

export {};
