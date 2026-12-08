import type { SettingsTarget } from "../../core/notch/look.ts";

// M39g. The Voice Agent window's shape, and where it opens, with no electron import so a test
// can read both (src/main/settings/SettingsWindow.ts only applies them).
//
// MICA (M39a, scripts/mica-recon.cjs): `backgroundMaterial: "mica"` with a fully transparent
// background, so the page's own see-through areas show the material. It shows on Windows 11
// 22H2 and later while the window is active; elsewhere the page's fallback colour shows.
//
// THE TITLE BAR IS HIDDEN (M39a change 5): the native one takes the accent colour and sat as a
// blue band above the Mica. `titleBarOverlay` keeps Windows' own minimise, maximise and close
// buttons, drawn over the page's top strip (which the page marks as the drag region). Their
// symbols follow light and dark, so main sets the overlay again when Windows changes theme.

export const SETTINGS_TITLE = "Voice Agent";
export const TITLE_BAR_HEIGHT = 40;

export function titleBarOverlay(dark: boolean): { color: string; symbolColor: string; height: number } {
  return { color: "#00000000", symbolColor: dark ? "#ffffff" : "#1b1b1b", height: TITLE_BAR_HEIGHT };
}

export function settingsWindowOptions(dark: boolean) {
  return {
    width: 900,
    height: 640,
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: SETTINGS_TITLE,
    autoHideMenuBar: true,
    backgroundMaterial: "mica" as const,
    backgroundColor: "#00000000",
    titleBarStyle: "hidden" as const,
    titleBarOverlay: titleBarOverlay(dark),
  };
}

// Where the window should open next. A "Set up" button (or the first run) names a page and a
// card; the page TAKES it, once, when it has loaded or when main pings it that there is one.
// Pulled rather than pushed, so a target asked for while the page is still loading is never lost
// (a push sent before the page listens is dropped).
export class SettingsNavigation {
  private pending: SettingsTarget | null = null;

  request(target: SettingsTarget): void {
    this.pending = target;
  }

  take(): SettingsTarget | null {
    const target = this.pending;
    this.pending = null;
    return target;
  }
}
