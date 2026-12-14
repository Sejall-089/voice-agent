import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { NsisUpdater } from "electron-updater";
import type { Updater } from "./updates.ts";

// M42f. The thin half of updates.ts: electron-updater, reading `app-update.yml` beside the app (written by
// electron-builder from electron-builder.yml `publish`). Every decision is in updates.ts.

// The library makes up a random id for this PC, keeps it in `.updaterId`, and sends it with every request,
// for staged roll-outs that aren't used here. PRIVACY.md says no id is sent, so every PC sends the same one.
export const NO_ID = "00000000-0000-0000-0000-000000000000";

export function createElectronUpdater(): Updater {
  const updater = new NsisUpdater();
  // Its own lines hold whole stacks and paths; updates.ts logs what matters.
  updater.logger = null;
  updater.requestHeaders = { "x-user-staging-id": NO_ID };
  // Installing is only ever updates.ts's decision. Left on, the library installs at any quit, the app's own
  // restarts included.
  updater.autoInstallOnAppQuit = false;
  updater.disableWebInstaller = true;
  let file: string | null = null;

  return {
    async check() {
      const result = await updater.checkForUpdates();
      if (result === null || !result.isUpdateAvailable) return null;
      const downloading = result.downloadPromise ?? Promise.reject(new Error("no download was started"));
      return {
        version: result.updateInfo.version,
        downloaded: downloading.then((files) => {
          file = files[0] ?? null;
        }),
      };
    },
    install(startAfter) {
      if (file === null || !existsSync(file)) return false;
      // Silent: the same folder, no questions. It quits the app itself.
      updater.quitAndInstall(true, startAfter);
      return true;
    },
  };
}

// Windows' own answer to "may something nobody asked for come up now?" (SHQueryUserNotificationState). 5 is
// yes; the rest are a full-screen app, a presentation, a locked PC, or the first hour of a new account.
const ASK = `$t = Add-Type -PassThru -Name Q -Namespace VoiceAgent -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);'
$s = 0; [void]$t::SHQueryUserNotificationState([ref]$s); Write-Output $s`;

export function windowsAllowsNotices(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", ASK],
      { windowsHide: true, timeout: 20_000 },
      (_error, stdout) => resolve(String(stdout ?? "").trim() === "5"),
    );
  });
}
