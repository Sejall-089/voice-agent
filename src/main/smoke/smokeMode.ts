import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { release, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { app } from "electron";
import { resolveConfig } from "../../core/config.ts";
import { createDatabase } from "../../core/memory/db.ts";
import { readStoredSettings, SavedSecrets } from "../../core/secrets.ts";
import { electronSecretBox } from "../secretBox.ts";
import { SqliteSettings } from "../../core/settings.ts";
import { WindowsElements } from "../uia/WindowsElements.ts";
import { WindowsInputInjector } from "../shell/WindowsInputInjector.ts";
import { describeFailure } from "../runInstruction.ts";
import { comesWith } from "../browser/BrowserSetup.ts";
import { runSmoke, type SmokeDeps } from "./runSmoke.ts";
import { readSpeechDefaults } from "../speech/VoiceDownloader.ts";
import { exitCodeFor, formatReport, POLICY_PROBE } from "./smokeReport.ts";

// `--smoke-test` (M35, B6): the real effects behind src/main/smoke/runSmoke.ts. main.ts calls
// `runSmokeMode` INSTEAD of starting the app: no window, no hotkey, no tray, no single-instance
// lock (so it also runs beside a running copy), no wipe, no file log. Exit code 0 = passed (warnings
// allowed), 1 = a check failed, 2 = the smoke test itself broke. The report goes to a file, because
// an installed app has no console, and is printed too.

export const DEFAULT_RESULT_FILE = "smoke-test.txt";
const WATCHDOG_MS = 120_000;

export function realSmokeDeps(options: { resolveAsInstalled: boolean }): SmokeDeps {
  const userData = app.getPath("userData");
  // M42 F5: the app's own box, async.
  const box = electronSecretBox((line) => console.log(line));
  return {
    appPath: app.getAppPath(),
    forBrowsers: comesWith({ packaged: app.isPackaged, resources: process.resourcesPath, appPath: app.getAppPath() }),
    exists: (path) => existsSync(path),
    size: (path) => {
      try {
        return statSync(path).size;
      } catch {
        return null;
      }
    },
    readText: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    },
    tryDatabase: () => {
      const folder = mkdtempSync(join(tmpdir(), "va-smoke-db-"));
      try {
        const db = createDatabase(join(folder, "smoke.db"));
        const store = new SqliteSettings(db);
        store.set("smoke.check", "1");
        const back = store.get("smoke.check");
        db.close();
        if (back !== "1") throw Object.assign(new Error("read back a different value"), { code: "READBACK" });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    keyStorage: async () => {
      const available = await box.available();
      if (!available) return { available, roundTrip: false };
      const probe = `smoke-${Date.now()}`;
      return { available, roundTrip: (await box.decrypt(await box.encrypt(probe))) === probe };
    },
    readSettings: async () => {
      const path = join(userData, "memory.db");
      // The downloaded voice pack's paths too (B7), exactly as the app resolves them.
      const defaults = readSpeechDefaults(userData);
      const resolve = (stored: Record<string, string>) =>
        resolveConfig({ packaged: options.resolveAsInstalled, env: process.env, stored, defaults }).config;
      // No database yet (a first run): the configuration is still what the app would use — from
      // source, .env; installed, the release defaults.
      if (!existsSync(path)) return { config: resolve({}), unreadable: [], saved: false };
      // READ-ONLY: the running app (if any) owns this database; the smoke test only looks.
      const db = new Database(path, { readonly: true, fileMustExist: true });
      try {
        const store = new SqliteSettings(db);
        const stored = readStoredSettings(store, await SavedSecrets.load(store, box));
        return { config: resolve(stored.values), unreadable: stored.unreadable, saved: true };
      } finally {
        db.close();
      }
    },
    runBinary: (exe, args, timeoutMs) => {
      const run = spawnSync(exe, args, { windowsHide: true, timeout: timeoutMs, stdio: "ignore" });
      const errorCode = (run.error as NodeJS.ErrnoException | undefined)?.code ?? null;
      return { status: run.status, errorCode: errorCode === "ETIMEDOUT" ? null : errorCode, timedOut: errorCode === "ETIMEDOUT" };
    },
    startTypingHelper: async () => {
      const injector = new WindowsInputInjector();
      try {
        // Reads which window is in front — and nothing is done with it (its title is private).
        await injector.getForegroundWindow();
      } finally {
        injector.dispose();
      }
    },
    startWindowReader: async () => {
      const reader = new WindowsElements({ ownWindows: () => [], target: () => null });
      try {
        await reader.snapshotForeground();
      } finally {
        reader.dispose();
      }
    },
    policyProbe: () =>
      new Promise((resolve) => {
        const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", POLICY_PROBE], {
          windowsHide: true,
        });
        let out = "";
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => (out += chunk));
        const timer = setTimeout(() => {
          child.kill();
          resolve(null);
        }, 30_000);
        child.on("error", () => {
          clearTimeout(timer);
          resolve(null);
        });
        child.on("close", () => {
          clearTimeout(timer);
          resolve(out.trim() === "" ? null : out.trim());
        });
      }),
  };
}

// Runs the checks, writes the report, exits. Never returns.
export async function runSmokeMode(options: { resultPath: string | null; resolveAsInstalled: boolean }): Promise<void> {
  const path = options.resultPath ?? join(app.getPath("userData"), DEFAULT_RESULT_FILE);
  const meta = {
    App: `Voice Agent ${app.getVersion()}${app.isPackaged ? "" : " (from source)"}`,
    Electron: process.versions.electron ?? "?",
    Windows: release(),
    Time: new Date().toISOString(),
  };
  const finish = (text: string, code: number): void => {
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, "utf8");
    } catch (error) {
      console.error(`[smoke] the report could not be written to the result file (${describeFailure(error)})`);
    }
    try {
      // An installed GUI app may have no console at all; the file above is the real result.
      process.stdout.write(text);
    } catch {
      // nothing to print to
    }
    app.exit(code);
  };
  const watchdog = setTimeout(() => finish(`Voice Agent smoke test: BROKEN (no result after ${WATCHDOG_MS / 1000} s)\r\nExit code: 2\r\n`, 2), WATCHDOG_MS);
  try {
    const checks = await runSmoke(realSmokeDeps(options));
    clearTimeout(watchdog);
    finish(formatReport(checks, meta), exitCodeFor(checks));
  } catch (error) {
    clearTimeout(watchdog);
    finish(`Voice Agent smoke test: BROKEN (${describeFailure(error)})\r\nExit code: 2\r\n`, 2);
  }
}
