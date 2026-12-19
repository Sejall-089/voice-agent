// Shared pieces of M45a's CDP recons (W1 web-tree-recon, W2 web-rect-recon, W3 web-front-recon): a minimal CDP
// client (the recons must not depend on the code they measure), finding Chrome, a throwaway Chrome, finding the
// agent's Chrome, and a UI Automation read through PowerShell. Nothing here clicks, types, scrolls or sends a key.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import WebSocket from "ws";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function connect(wsUrl) {
  const socket = new WebSocket(wsUrl, { maxPayload: 256 * 1024 * 1024 });
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  let next = 1;
  const pending = new Map();
  const listeners = new Map();
  socket.on("message", (data) => {
    const message = JSON.parse(data.toString("utf8"));
    if (typeof message.method === "string") {
      for (const fn of listeners.get(message.method) ?? []) fn(message.params ?? {}, message.sessionId);
      return;
    }
    if (typeof message.id !== "number") return;
    const waiter = pending.get(message.id);
    if (waiter === undefined) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  return {
    send(method, params = {}) {
      const id = next++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, 30_000);
        pending.set(id, {
          resolve: (v) => { clearTimeout(timer); resolve(v); },
          reject: (e) => { clearTimeout(timer); reject(e); },
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    // Events: on() returns a function that removes the listener; once() resolves with the next one, or null after ms.
    on(method, fn) {
      const list = listeners.get(method) ?? [];
      list.push(fn);
      listeners.set(method, list);
      return () => listeners.set(method, (listeners.get(method) ?? []).filter((f) => f !== fn));
    },
    once(method, ms) {
      return new Promise((resolve) => {
        const off = this.on(method, (params) => {
          clearTimeout(timer);
          off();
          resolve(params);
        });
        const timer = setTimeout(() => {
          off();
          resolve(null);
        }, ms);
      });
    },
    close: () => socket.close(),
  };
}

export async function json(base, path, init) {
  const response = await fetch(`${base}${path}`, init);
  return response.json();
}

export function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export function findChrome() {
  const roots = [process.env.ProgramFiles, process.env.LOCALAPPDATA, process.env["ProgramFiles(x86)"]].filter(Boolean);
  return roots.map((root) => join(root, "Google", "Chrome", "Application", "chrome.exe")).find((p) => existsSync(p)) ?? null;
}

export async function waitFor(base, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      await json(base, "/json/version");
      return true;
    } catch {
      await sleep(200);
    }
  }
  return false;
}

// A throwaway Chrome: a temporary profile, deleted after. `headless` false opens a real window (UI Automation can
// read only a real one); `extra` adds switches, `prefs` the profile's starting preferences. Returns { base, pid, close }.
// `load`: an unpacked extension's folder (M45e). Chrome takes one at its start only over a debugging PIPE, with this switch.
export async function throwawayChrome({ headless, extra = [], prefs = null, load = null }) {
  const chrome = findChrome();
  if (chrome === null) throw new Error("Google Chrome is not installed where Chrome installs itself.");
  const profile = mkdtempSync(join(tmpdir(), "va-web-recon-"));
  if (prefs !== null) {
    mkdirSync(join(profile, "Default"));
    writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify(prefs));
  }
  const port = await freePort();
  const child = spawn(
    chrome,
    [
      ...(headless ? ["--headless=new"] : []),
      `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check",
      ...(load === null ? [] : ["--remote-debugging-pipe", "--enable-unsafe-extension-debugging"]),
      ...extra, "about:blank",
    ],
    { stdio: load === null ? "ignore" : ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const base = `http://127.0.0.1:${port}`;
  const close = async () => {
    child.kill();
    await sleep(1000);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      console.log("(The temporary profile is still in use; Windows will clear the temp folder.)");
    }
  };
  if (!(await waitFor(base, 15_000))) {
    await close();
    throw new Error("the throwaway Chrome did not start in time");
  }
  if (load !== null) {
    const answer = new Promise((resolve) => child.stdio[4].once("data", (bytes) => resolve(String(bytes))));
    child.stdio[3].write(`${JSON.stringify({ id: 1, method: "Extensions.loadUnpacked", params: { path: load } })}\0`);
    if (!(await answer).includes('"result"')) {
      await close();
      throw new Error("the throwaway Chrome did not take the extension");
    }
  }
  return { base, pid: child.pid, close };
}

// The agent's Chrome: the browser process (no --type=) whose --user-data-dir is the app's chrome-profile folder, as
// core/browser/chromeHelper.ts finds it. Returns { port, pid } or null.
export function agentChrome() {
  const profile = join(process.env.APPDATA ?? "", "voice-agent", "chrome-profile").toLowerCase();
  const out = execFileSync(
    "powershell",
    [
      "-NoProfile", "-Command",
      "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }",
    ],
    { encoding: "utf8" },
  );
  for (const line of out.split(/\r?\n/)) {
    const lower = line.toLowerCase();
    if (lower.includes("--type=") || !lower.includes(profile)) continue;
    const match = /--remote-debugging-port=(\d+)/.exec(line);
    if (match) return { port: Number(match[1]), pid: Number(line.split("\t")[0]) };
  }
  return null;
}

export function loopbackOnly(port) {
  const out = execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" });
  const rows = out.split(/\r?\n/).filter((l) => /LISTENING/.test(l) && new RegExp(`:${port}\\s`).test(l));
  return rows.length > 0 && rows.every((l) => /\s127\.0\.0\.1:/.test(l));
}

// Runs a PowerShell script (written to a temporary file) and parses the JSON it prints last. What it prints goes to
// this process only, never to the console, so names read through it are compared here and never shown.
export function powershellJson(script, args = []) {
  const dir = mkdtempSync(join(tmpdir(), "va-uia-"));
  const file = join(dir, "read.ps1");
  writeFileSync(file, `\uFEFF${script}`, "utf8");
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file, ...args], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const lines = out.trim().split(/\r?\n/);
    return JSON.parse(lines[lines.length - 1]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The preamble every UI Automation read starts with: per-monitor DPI aware (as WindowsElements.ts), so rectangles
// are physical pixels, and UTF-8 output.
export const UIA_PREAMBLE = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class ReconWin {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
  public static string Title(long h) { var s = new StringBuilder(1024); GetWindowText(new IntPtr(h), s, 1024); return s.ToString(); }
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
}
'@
[void][ReconWin]::SetProcessDpiAwarenessContext([IntPtr](-4))
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$TW = [System.Windows.Automation.TreeWalker]::RawViewWalker
function Rect($r) { if ($r.IsEmpty) { return $null }; return @([math]::Round($r.Left), [math]::Round($r.Top), [math]::Round($r.Width), [math]::Round($r.Height)) }
`;
