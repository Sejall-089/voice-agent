import type { StartWithWindows } from "../core/settingsForm.ts";
import type { SettingsStore } from "../core/settings.ts";

// Starting with Windows (M47f), so a routine doesn't miss its time. No electron import: `app` is handed in.
//
// ON BY DEFAULT (Sejal, 2026-12-25), and the default is applied ONCE. The installed app turns it on at its first start with
// an OpenAI key in place, and writes down that it did. From then on the choice is hers: turned off on the Routines page
// or in Task Manager, it stays off, through updates too. `Delete all my data` takes it away, and the start after it does
// not bring it back.
//
// WHAT IS SHOWN IS WINDOWS' OWN ANSWER, asked each time, never what the app last asked for.

// On the command line of a start Windows made at sign-in: no window opens then (main.ts).
export const AT_LOGIN = "--at-login";

export const LOGIN_DECIDED = "app.startWithWindowsDecided";

export const ONLY_INSTALLED = "Only the installed app can start with Windows. This one was started from its code.";
export const OFF_IN_WINDOWS = "It is turned off in Task Manager, under Startup apps. Tick it to turn it back on.";
export const NOT_CHANGED = "Windows didn't save that. You can change it in Task Manager, under Startup apps.";

interface LaunchItem {
  name: string;
  enabled: boolean;
}

// Just enough of electron's `app`.
export interface LoginItemApp {
  getLoginItemSettings(options: { path: string; args: string[] }): { launchItems: LaunchItem[] };
  setLoginItemSettings(settings: { openAtLogin: boolean; enabled: boolean; name: string; path: string; args: string[] }): void;
}

export interface LoginItemDeps {
  app: LoginItemApp;
  // The name of the entry in Windows, which the uninstaller looks for (build/installer.nsh, APP_PACKAGE_NAME).
  name: string;
  exe: string;
  packaged: boolean;
  store: SettingsStore;
  log: (line: string) => void;
}

export class LoginItem {
  constructor(private readonly deps: LoginItemDeps) {}

  view(): StartWithWindows {
    if (!this.deps.packaged) return { on: false, canChange: false, note: ONLY_INSTALLED };
    const item = this.read();
    return { on: item?.enabled === true, canChange: true, note: item?.enabled === false ? OFF_IN_WINDOWS : null };
  }

  // Her own press on the page.
  set(on: boolean): StartWithWindows {
    if (!this.deps.packaged) return this.view();
    this.write(on);
    const view = this.view();
    this.deps.log(`[settings] start with Windows: ${view.on ? "on" : "off"}${view.on === on ? "" : ", which is not what was asked"}`);
    return view.on === on ? view : { ...view, note: NOT_CHANGED };
  }

  // Once per start of the app. `wiped`: this start follows Delete all my data.
  onStart({ firstRun, wiped }: { firstRun: boolean; wiped: boolean }): void {
    const { packaged, store, log } = this.deps;
    if (!packaged || store.get(LOGIN_DECIDED) !== null) return;
    if (wiped) {
      store.set(LOGIN_DECIDED, "1");
      return;
    }
    // Nothing can run without a key, so nothing starts by itself either.
    if (firstRun) return;
    store.set(LOGIN_DECIDED, "1");
    // Already there, on or off: not the app's to change.
    if (this.read() !== null) return;
    this.write(true);
    log(`[main] start with Windows: ${this.view().on ? "turned on, as by default" : "could not be turned on"}`);
  }

  // Delete all my data.
  remove(): void {
    if (this.deps.packaged) this.write(false);
  }

  private read(): LaunchItem | null {
    const { app, exe, name } = this.deps;
    return app.getLoginItemSettings({ path: exe, args: [AT_LOGIN] }).launchItems.find((item) => item.name === name) ?? null;
  }

  private write(on: boolean): void {
    const { app, exe, name } = this.deps;
    app.setLoginItemSettings({ openAtLogin: on, enabled: true, name, path: exe, args: [AT_LOGIN] });
  }
}

// A restart she asked for opens the window again, whatever started this copy.
export function restartArgs(argv: readonly string[]): string[] {
  return argv.slice(1).filter((arg) => arg !== AT_LOGIN);
}
