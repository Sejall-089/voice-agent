// M39 live 3.6 (Sejal, 2026-12-10): over an elevated Notepad, Ctrl+M started dictation but Enter
// did not stop it. Both are Electron global shortcuts. This asks HOW Electron registers each one.
//
// SENDS NOTHING TO THE DESKTOP. For about three seconds it holds two global shortcuts, a plain
// Enter and Ctrl+Alt+F11 (Ctrl+M belongs to the running app). While it holds them, a PowerShell
// child calls Win32 RegisterHotKey for the same keys. If Electron took a key with RegisterHotKey,
// Windows refuses the second claim (error 1409, "hot key is already registered"). If Electron
// watches for the key some other way (a keyboard hook), the second claim succeeds.
//
// Measured 2026-12-10 on her PC: both refused with 1409, so Electron 33 registers a plain Enter
// and a combination the same way, with RegisterHotKey. The open question is what Windows does
// with each while an elevated window is in front, which only a person can set up (it takes a UAC
// prompt): that is the listen mode below.
//
// An Enter pressed during those three seconds is taken by this script. Do not type meanwhile.
//
//   npx electron scripts/hotkey-mechanism-recon.cjs              (ELECTRON_RUN_AS_NODE cleared)
//
// LISTEN MODE, for a person: `--listen 20` then keeps both keys for 20 seconds and prints each one
// that reaches it, with the time. Click into an elevated Notepad, press Enter, then Ctrl+Alt+F11,
// and once more each in an ordinary Notepad. Enter is taken by this script while it listens, so
// nothing is typed. Close Voice Agent's dictation first (nothing being dictated).
const { app, globalShortcut } = require("electron");
const { execFileSync } = require("node:child_process");
const { writeFileSync, mkdtempSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

const PS = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Hk {
  [DllImport("user32.dll", SetLastError = true)] public static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h, int id);
}
'@
function Try-Claim($name, $mods, $vk) {
  $ok = [Hk]::RegisterHotKey([IntPtr]::Zero, 7001, $mods, $vk)
  $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  if ($ok) { [void][Hk]::UnregisterHotKey([IntPtr]::Zero, 7001) }
  "{0}: second claim {1} (error {2})" -f $name, $(if ($ok) { "SUCCEEDED" } else { "refused" }), $err
}
Try-Claim "Enter" 0 0x0D
Try-Claim "Ctrl+Alt+F11" 0x0003 0x7A
`;

app.whenReady().then(() => {
  const t0 = Date.now();
  const at = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
  const enter = globalShortcut.register("Return", () => console.log(`${at()}  Enter reached this script`));
  const combo = globalShortcut.register("CommandOrControl+Alt+F11", () => console.log(`${at()}  Ctrl+Alt+F11 reached this script`));
  console.log(`electron ${process.versions.electron}: registered Enter=${enter}, Ctrl+Alt+F11=${combo}`);
  const dir = mkdtempSync(join(tmpdir(), "hk-"));
  const file = join(dir, "claim.ps1");
  writeFileSync(file, PS, "utf8");
  try {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], { encoding: "utf8" });
    console.log(out.trim());
  } catch (error) {
    console.log(`powershell failed: ${error.message}`);
  }
  console.log("Reading: 'refused (error 1409)' = Electron used RegisterHotKey; 'SUCCEEDED' = it did not.");
  const i = process.argv.indexOf("--listen");
  const seconds = i === -1 ? 0 : Number(process.argv[i + 1] ?? "20");
  if (seconds > 0) {
    console.log(`Listening ${seconds} s: press Enter and Ctrl+Alt+F11 in an elevated window, then in an ordinary one.`);
    setTimeout(() => {
      console.log("Done listening.");
      globalShortcut.unregisterAll();
      app.quit();
    }, seconds * 1000);
    return;
  }
  globalShortcut.unregisterAll();
  app.quit();
});
