import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import type { ChromeLocation } from "../../core/browser/chromeEndpoint.ts";
import {
  browserIdOf,
  chromeCandidates,
  findChrome,
  locateAgentChrome,
  runChromeCheck,
  stopAgentChrome,
  type ChromeCheck,
  type ChromeContext,
  type ChromeIo,
} from "../../core/browser/chromeHelper.ts";
import type { SettingsStore } from "../../core/settings.ts";

// The real IO behind "Launch Chrome for the agent" (M35, B3). Every decision is in
// core/browser/chromeHelper.ts and tested there; this file only finds files, starts and stops a
// process, picks a free port, runs netstat, reads one process's command line and asks Chrome's two
// HTTP endpoints. scripts/chrome-helper-recon.ts runs it against a real Chrome.

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 10_000 }, (_error, stdout) => resolve(String(stdout ?? "")));
  });
}

async function getJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch {
    return null;
  }
}

export function createChromeIo(env: Readonly<Record<string, string | undefined>> = process.env): ChromeIo {
  return {
    findChrome: () => findChrome(chromeCandidates(env), existsSync),
    // Bind port 0 on loopback, read what the OS gave, release it. Chrome binds it a moment later; if
    // something else got there first, the check sees a stranger on the port and tries another.
    freePort: () =>
      new Promise((resolve, reject) => {
        const server = createServer();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;
          server.close(() => resolve(port));
        });
      }),
    spawn: (exe, args) => {
      // DETACHED and unreferenced: it is the user's browser window, and it outlives the app.
      const child = spawn(exe, args, { detached: true, stdio: "ignore" });
      child.on("error", () => undefined); // reported as "didn't start in time" by the check
      child.unref();
      return child.pid ?? null;
    },
    kill: async (pid) => {
      if (Number.isInteger(pid) && pid > 0) await run("taskkill", ["/PID", String(pid), "/T", "/F"]);
    },
    netstat: async () => {
      const [v4, v6] = await Promise.all([run("netstat", ["-ano", "-p", "TCP"]), run("netstat", ["-ano", "-p", "TCPv6"])]);
      return `${v4}\n${v6}`;
    },
    commandLine: async (pid) => {
      if (!Number.isInteger(pid) || pid <= 0) return null;
      const text = await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ]);
      return text.trim() === "" ? null : text.trim();
    },
    browserId: async (port) => browserIdOf(await getJson(`http://127.0.0.1:${port}/json/version`)),
    pageUrls: async (port) => {
      const list = await getJson(`http://127.0.0.1:${port}/json/list`);
      if (!Array.isArray(list)) return [];
      return list
        .filter((target): target is { type: string; url: string } => typeof target === "object" && target !== null)
        .filter((target) => target.type === "page" && typeof target.url === "string")
        .map((target) => target.url);
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  };
}

// One per app run, shared by the Settings buttons and by every use of Gmail and Notion, so the
// browser it has confirmed is remembered between them.
export class ChromeLauncher {
  private readonly context: ChromeContext;

  constructor(profileDir: string, store: SettingsStore, io: ChromeIo = createChromeIo()) {
    this.context = { io, store, profileDir, memo: { confirmed: null } };
  }

  launch(): Promise<ChromeCheck> {
    return runChromeCheck(this.context, { launch: true });
  }

  check(): Promise<ChromeCheck> {
    return runChromeCheck(this.context, { launch: false });
  }

  locate(): Promise<ChromeLocation> {
    return locateAgentChrome(this.context);
  }

  stop(): Promise<"stopped" | "not-running" | "not-ours"> {
    return stopAgentChrome(this.context);
  }
}
