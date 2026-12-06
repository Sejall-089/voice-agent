// Taskbar pointing, live finding 3.2 — reconnaissance: when does the taskbar read come back EMPTY?
//
//   npx electron scripts/taskbar-empty-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. In Sejal's 3.2 runs the taskbar read gave `[pointing] taskbar: 0 controls` in
// 4-6 ms, four times, while she opened or switched apps; at other moments the same read gave 33 in
// about 150 ms. A taskbar question then saw only the window's controls. The hypothesis: a window
// covering the taskbar makes Windows report every taskbar button as off screen, and the host's
// filter (IsControlElement AND NOT IsOffscreen, `$NARROW` in WindowsElements.ts) drops them all.
//
// For each state below it shows a plain grey window, waits, and reads Shell_TrayWnd the way the
// host's TRAY command does, reporting:
//   - narrow: how many controls pass the host's filter, and how long the read took;
//   - all:    how many control elements there are with the off-screen test left out;
//   - the taskbar window's rect and whether Windows calls it visible.
// States: nothing shown; a maximized window (the taskbar stays visible); a window in true full
// screen (setFullScreen); a window exactly the display's size without the full-screen API.
//
// IT CLICKS NOTHING AND PRESSES NOTHING. It shows a grey window over the screen for a few seconds
// per state, and that window takes focus like an app would.
//
// What it measured on 2026-12-06: every state read 33-35 controls, never empty, so a covering
// window is not the cause. The cause (Start or Search opening) was found by
// scripts/taskbar-watch.ps1; see docs/taskbar-live-checklist.md, Findings.

const { app, BrowserWindow, screen } = require("electron");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const READ = String.raw`
Add-Type @"
using System; using System.Runtime.InteropServices;
public class D {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
}
"@
[D]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen  = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW    = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)
$h = [D]::FindWindow("Shell_TrayWnd", $null)
$r = New-Object D+R
[D]::GetWindowRect($h, [ref]$r) | Out-Null
$el = $AE::FromHandle($h)
$w = [Diagnostics.Stopwatch]::StartNew()
$narrow = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, $NARROW).Count
$ms = $w.ElapsedMilliseconds
$all = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, $isControl).Count
"narrow $narrow in $ms ms; all $all; tray rect $($r.L),$($r.T)-$($r.Ri),$($r.B); visible $([D]::IsWindowVisible($h))"
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const scratch = mkdtempSync(join(tmpdir(), "va-tbe-"));
const readPath = join(scratch, "read.ps1");
writeFileSync(readPath, READ);

function readTray() {
  try {
    return execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", readPath], {
      encoding: "utf8",
    }).trim();
  } catch (error) {
    return `read failed: ${String(error.stderr || error.message).slice(0, 200)}`;
  }
}

function grey() {
  const win = new BrowserWindow({ show: false, backgroundColor: "#444444", autoHideMenuBar: true });
  return win;
}

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  console.log(`[recon] nothing shown: ${readTray()}`);

  const states = [
    ["maximized", (win) => { win.show(); win.maximize(); }],
    ["full screen", (win) => { win.show(); win.setFullScreen(true); }],
    ["display-sized", (win) => { win.setBounds(display.bounds); win.show(); }],
  ];
  for (const [name, put] of states) {
    const win = grey();
    await win.loadURL("data:text/html,<body style='background:#444'></body>");
    put(win);
    await sleep(1500);
    console.log(`[recon] ${name}: ${readTray()}`);
    win.destroy();
    await sleep(1200);
    console.log(`[recon]   after: ${readTray()}`);
  }
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
