// M41b (plan approved by Sejal, 2026-12-10): CAN HOLD-TO-TALK REST ON POLLING THE KEYBOARD?
//
// Electron's global shortcuts are Win32 RegisterHotKey (scripts/hotkey-mechanism-recon.cjs), which
// delivers presses only, never a release. M41d's plan: while a recording is live, poll
// GetAsyncKeyState for the hotkey's keys, as WindowsPointerWatcher already polls mouse buttons, and
// treat "still held 400 ms after the press" as hold mode, where releasing sends.
//
// This asks the real thing, with a person at the keyboard:
//   1. Does GetAsyncKeyState still see the keys as held while RegisterHotKey owns the combination?
//   2. How many hotkey callbacks does ONE long hold fire? Windows repeats WM_HOTKEY on auto-repeat
//      unless MOD_NOREPEAT is set. Whether Electron sets it decides whether a hold re-enters the
//      press handler every ~30 ms.
//   3. How late is a release seen, at a 20 ms poll?
//   4. Optional: the same over an elevated window (UIPI).
//
// READS ONLY. It sends no keys and types nothing. It registers the app's own combinations
// (Ctrl+Shift+Space and Ctrl+M) if they are free, and falls back to Ctrl+Alt+F11 when Voice Agent
// is running and owns them (it says which). While it runs, those combinations do nothing else.
//
//   npx electron scripts/key-hold-recon.cjs [--seconds 40] [--out <file.json>]
//   (with ELECTRON_RUN_AS_NODE cleared)
//
// What to do while it listens:
//   - tap the combination once;
//   - hold it for about 2 seconds, then release;
//   - hold it for about 5 seconds, then release;
//   - optionally, the same with an elevated Notepad in front (it needs a UAC prompt).
const { app, globalShortcut } = require("electron");
const { spawn } = require("node:child_process");
const { writeFileSync, mkdtempSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

const POLL_MS = 20;
// Virtual-key codes: Ctrl, Shift, Alt, Space, M, F11.
const KEYS = { 0x11: "Ctrl", 0x10: "Shift", 0x12: "Alt", 0x20: "Space", 0x4d: "M", 0x7a: "F11" };

const PS = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class KeyPoll {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  public static void Run(int[] vks, int pollMs) {
    bool[] down = new bool[vks.Length];
    Console.Out.WriteLine("READY " + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    Console.Out.Flush();
    while (true) {
      for (int i = 0; i < vks.Length; i++) {
        bool now = (GetAsyncKeyState(vks[i]) & 0x8000) != 0;
        if (now != down[i]) {
          down[i] = now;
          Console.Out.WriteLine((now ? "DOWN " : "UP ") + vks[i] + " " + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
          Console.Out.Flush();
        }
      }
      System.Threading.Thread.Sleep(pollMs);
    }
  }
}
'@
[KeyPoll]::Run(@(${Object.keys(KEYS).join(",")}), ${POLL_MS})
`;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

app.whenReady().then(() => {
  const seconds = Number(arg("seconds", "40"));
  const out = arg("out", undefined);
  const events = [];
  const t0 = Date.now();
  const rel = (ms) => `${((ms - t0) / 1000).toFixed(3)} s`;

  // The app's own combinations first, so the measurement is of what the app will register.
  const combos = [];
  for (const [accelerator, label, vks] of [
    ["CommandOrControl+Shift+Space", "Ctrl+Shift+Space", [0x11, 0x10, 0x20]],
    ["CommandOrControl+M", "Ctrl+M", [0x11, 0x4d]],
  ]) {
    const ok = globalShortcut.register(accelerator, () => {
      const at = Date.now();
      events.push({ kind: "hotkey", combo: label, at });
      console.log(`${rel(at)}  hotkey callback: ${label}`);
    });
    console.log(`register ${label}: ${ok ? "ok" : "TAKEN (Voice Agent running?)"}`);
    if (ok) combos.push({ label, vks });
  }
  if (combos.length === 0) {
    const ok = globalShortcut.register("CommandOrControl+Alt+F11", () => {
      const at = Date.now();
      events.push({ kind: "hotkey", combo: "Ctrl+Alt+F11", at });
      console.log(`${rel(at)}  hotkey callback: Ctrl+Alt+F11`);
    });
    console.log(`register Ctrl+Alt+F11 instead: ${ok ? "ok" : "FAILED"}`);
    if (ok) combos.push({ label: "Ctrl+Alt+F11", vks: [0x11, 0x12, 0x7a] });
  }
  if (combos.length === 0) {
    console.log("No combination could be registered; nothing to measure.");
    app.quit();
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "keyhold-"));
  const file = join(dir, "poll.ps1");
  writeFileSync(file, PS, "utf8");
  const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], { windowsHide: true });
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      const parts = line.split(" ");
      if (parts[0] === "READY") {
        console.log(`poller ready ${rel(Number(parts[1]))} after start (poll ${POLL_MS} ms).`);
        console.log(`Listening ${seconds} s on ${combos.map((c) => c.label).join(" and ")}:`);
        console.log("  tap once; hold ~2 s and release; hold ~5 s and release; optionally the same over an elevated Notepad.");
      } else if (parts[0] === "DOWN" || parts[0] === "UP") {
        const vk = Number(parts[1]);
        const at = Number(parts[2]);
        events.push({ kind: parts[0] === "DOWN" ? "down" : "up", key: KEYS[vk] ?? String(vk), at });
        console.log(`${rel(at)}  ${KEYS[vk] ?? vk} ${parts[0]}`);
      }
    }
  });
  child.stderr.on("data", (d) => console.log(`poller stderr: ${String(d).trim()}`));

  setTimeout(() => {
    child.kill();
    globalShortcut.unregisterAll();
    // One row per hotkey "episode": a run of callbacks while the combination's keys stayed held.
    const summary = summarize(events, combos);
    for (const row of summary) {
      console.log(
        `${row.combo}: pressed at ${rel(row.firstCallback)}, ${row.callbacks} callback(s), ` +
          (row.releasedAt === null
            ? "release NOT seen by the poller"
            : `released at ${rel(row.releasedAt)} (held ${row.heldMs} ms; last callback ${row.lastCallbackBeforeReleaseMs} ms before release)`),
      );
    }
    if (out !== undefined) {
      writeFileSync(out, `${JSON.stringify({ pollMs: POLL_MS, electron: process.versions.electron, combos: combos.map((c) => c.label), events, summary }, null, 2)}\n`);
      console.log(`wrote ${out}`);
    }
    app.quit();
  }, seconds * 1000);
});

function summarize(events, combos) {
  const rows = [];
  const callbacks = events.filter((e) => e.kind === "hotkey");
  let i = 0;
  while (i < callbacks.length) {
    const first = callbacks[i];
    const combo = combos.find((c) => c.label === first.combo);
    // The episode ends when any of the combination's keys is first seen released after `first`.
    const names = combo.vks.map((vk) => KEYS[vk]);
    const release = events.find((e) => e.kind === "up" && names.includes(e.key) && e.at >= first.at);
    const end = release === undefined ? Infinity : release.at;
    const inEpisode = callbacks.filter((c, j) => j >= i && c.combo === first.combo && c.at <= end);
    rows.push({
      combo: first.combo,
      firstCallback: first.at,
      callbacks: inEpisode.length,
      releasedAt: release === undefined ? null : release.at,
      heldMs: release === undefined ? null : release.at - first.at,
      lastCallbackBeforeReleaseMs: release === undefined ? null : release.at - inEpisode[inEpisode.length - 1].at,
    });
    i += inEpisode.length;
  }
  return rows;
}
