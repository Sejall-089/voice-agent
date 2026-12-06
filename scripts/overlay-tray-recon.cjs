// Taskbar pointing, live finding R.1 — reconnaissance: does the pointing marker's window itself
// change the taskbar?
//
//   npx electron scripts/overlay-tray-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. In R.1 the label said "Volume Speakers" and the box sat on the battery icon.
// UI Automation's read put Volume at native 1705 (and still did afterwards, matching the pixels),
// but the photo taken while the marker was up shows a Do Not Disturb bell after the clock, which
// was not there before or after: a bell takes room at the right end and shifts every tray icon
// left. The suspicion is that the marker window, which covers the whole display, is taken by
// Windows for a full-screen app, and the "turn on do not disturb when using an app in full-screen
// mode" rule fires.
//
// For each shape of window below it reads the tray (every on-screen control's name and native
// rect, through the same UIA condition the app uses) before showing it, 1.5 s after, and 1.5 s
// after taking it away:
//   - "display": PointerOverlay's window, exactly the display's bounds;
//   - "one px short": the same, one DIP shorter, so it no longer matches the display;
//   - "top DIP off": one DIP shorter by starting one DIP lower, the shape PointerOverlay uses
//     since this finding (overlayBounds), so it still reaches the taskbar at the bottom.
// The window is transparent and draws NOTHING. IT CLICKS NOTHING, PRESSES NOTHING AND TAKES NO
// FOCUS. Like the marker, it is click-through.
//
// What it measured on 2026-12-06: see spec.md §9, taskbar pointing, finding R.1.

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
}
"@
[D]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::FromHandle([D]::FindWindow("Shell_TrayWnd", $null))
$cond = New-Object System.Windows.Automation.AndCondition(
  [System.Windows.Automation.Automation]::ControlViewCondition,
  (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsOffscreenProperty, $false)))
$rows = foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
  $r = $e.Current.BoundingRectangle
  if ($r.X -ge 1400 -and $e.Current.ControlType.ProgrammaticName -eq "ControlType.Button") {
    $first = (($e.Current.Name -replace '\s+', ' ').Trim() -split ' ')[0]
    "$first@$($r.X)"
  }
}
($rows -join "  ")
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const scratch = mkdtempSync(join(tmpdir(), "va-tray-"));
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

function overlay(bounds) {
  const win = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setBounds(bounds);
  return win;
}

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const shapes = [
    ["display", display.bounds],
    ["one px short", { ...display.bounds, height: display.bounds.height - 1 }],
    ["top DIP off", { ...display.bounds, y: display.bounds.y + 1, height: display.bounds.height - 1 }],
  ];
  for (const [name, bounds] of shapes) {
    console.log(`[recon] ${name}: ${JSON.stringify(bounds)}`);
    console.log(`[recon]   before: ${readTray()}`);
    const win = overlay(bounds);
    await win.loadURL("data:text/html,<body style='margin:0;background:transparent'></body>");
    win.showInactive();
    win.setAlwaysOnTop(true, "screen-saver");
    await sleep(1500);
    console.log(`[recon]   shown:  ${readTray()}`);
    win.destroy();
    await sleep(1500);
    console.log(`[recon]   after:  ${readTray()}`);
  }
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
