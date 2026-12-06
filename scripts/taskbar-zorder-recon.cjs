// Taskbar pointing — reconnaissance: is the pointing marker drawn ABOVE the Windows taskbar?
//
//   npx electron scripts/taskbar-zorder-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. The marker window and the taskbar are both topmost windows, and which of two
// topmost windows is in front is decided by Windows, not by anything the app logs (CLAUDE.md: a
// log line proves what the app decided, not what the user saw). Before taskbar pointing nothing
// was ever drawn over the taskbar, so nothing had checked.
//
// It builds a window with PointerOverlay.ts's exact options, covers the primary display with it
// (as point() does), draws a red box where the taskbar is, shows it the way point() does
// (showInactive, then setAlwaysOnTop "screen-saver"), and walks Windows' z-order from the top to
// see which comes first: this window or Shell_TrayWnd. It checks again over twelve seconds,
// because the taskbar repaints itself (the clock) and could climb back over it.
//
// WindowFromPoint cannot answer this: the overlay ignores the mouse (WS_EX_TRANSPARENT), so
// Windows skips it when asked what is under a point. The z-order walk does not skip it.
//
// IT CLICKS NOTHING, PRESSES NOTHING AND TAKES NO FOCUS. Expect a red box over the taskbar for
// about fifteen seconds. Like PointerOverlay, the window is click-through.
//
// What it measured on 2026-12-06 (1920x1080 at 150%): see spec.md §9, taskbar pointing.

const { app, BrowserWindow, screen } = require("electron");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

// Walks the z-order from the top window down and reports the position of our window and of the
// taskbar, and whether each is topmost (WS_EX_TOPMOST, 0x8).
const PROBE = String.raw`
param([long]$Ours)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Z {
  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
}
"@
$tray = [Z]::FindWindow("Shell_TrayWnd", $null)
$h = [Z]::GetTopWindow([IntPtr]::Zero)
$i = 0; $ourAt = -1; $trayAt = -1
while ($h -ne [IntPtr]::Zero -and $i -lt 5000) {
  if ($h.ToInt64() -eq $Ours) { $ourAt = $i }
  if ($h -eq $tray) { $trayAt = $i }
  $h = [Z]::GetWindow($h, 2); $i++
}
$ourTop = ([Z]::GetWindowLong([IntPtr]$Ours, -20) -band 8) -ne 0
$trayTop = ([Z]::GetWindowLong($tray, -20) -band 8) -ne 0
$verdict = if ($ourAt -ge 0 -and $trayAt -ge 0 -and $ourAt -lt $trayAt) { "MARKER ABOVE TASKBAR" } else { "TASKBAR ABOVE MARKER (or not found)" }
"$verdict  marker at z=$ourAt topmost=$ourTop visible=$([Z]::IsWindowVisible([IntPtr]$Ours))  taskbar at z=$trayAt topmost=$trayTop"
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const scratch = mkdtempSync(join(tmpdir(), "va-tbz-"));
const probePath = join(scratch, "probe.ps1");
writeFileSync(probePath, PROBE);

function probe(handle) {
  try {
    return execFileSync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", probePath, "-Ours", String(handle)],
      { encoding: "utf8" },
    ).trim();
  } catch (error) {
    return `probe failed: ${String(error.stderr || error.message).slice(0, 300)}`;
  }
}

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  // PointerOverlay.ensureWindow(), verbatim where it matters to z-order.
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
  win.setBounds(display.bounds);

  // A red box over the taskbar strip: the bounds minus the work area, in DIP.
  const bar = display.bounds.height - display.workArea.height;
  const html =
    `<body style="margin:0;background:transparent"><div style="position:fixed;left:40%;width:20%;` +
    `top:${display.bounds.height - bar}px;height:${bar}px;outline:4px solid red;` +
    `background:rgba(255,0,0,.25)"></div></body>`;
  await win.loadURL(`data:text/html,${encodeURIComponent(html)}`);

  // PointerOverlay.point(): show without focus, then re-assert topmost.
  win.showInactive();
  win.setAlwaysOnTop(true, "screen-saver");
  const handle = Number(win.getNativeWindowHandle().readBigUInt64LE(0));

  const started = Date.now();
  for (const at of [500, 3000, 8000, 12000]) {
    await sleep(Math.max(0, at - (Date.now() - started)));
    console.log(`[recon] after ${Date.now() - started} ms: ${probe(handle)}`);
  }

  win.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
