// M39a — reconnaissance: does Electron's Mica background work on this PC, behind a transparent page?
//
//   npx electron scripts/mica-recon.cjs --out=<folder for the pictures>
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. M39g gives the Voice Agent window (today's Settings window) Windows 11's Mica
// material: `backgroundMaterial: "mica"`, with the page's own background transparent so the material
// shows through. Nothing in this app has used it, the Settings page today paints an opaque background
// (settings.css), and Mica only shows on Windows 11 22H2 or later, and only while the window is
// active. So this opens a window shaped like the new one (a sidebar and a pane, both see-through where
// Mica should show), in light and in dark, and saves a picture of each from the composed desktop for
// a person to look at.
//
// The window is shown normally (Mica needs an active window); launched from a terminal, Windows may
// not let it take the foreground, in which case the pictures show the inactive look, and the script
// says which it got. IT CLICKS NOTHING AND PRESSES NOTHING. Expect a window in the middle of the screen
// for about ten seconds.

const { app, BrowserWindow, nativeTheme, screen } = require("electron");
const { execFileSync } = require("node:child_process");
const { mkdirSync, writeFileSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir, release } = require("node:os");
const { join } = require("node:path");

const OUT = (process.argv.find((a) => a.startsWith("--out=")) || "").slice(6);
if (!OUT) {
  console.log("[recon] --out=<folder> is required: the pictures are the result");
  process.exit(1);
}

const SHOT = String.raw`
param([int]$X, [int]$Y, [int]$W, [int]$H, [string]$Path)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[D]::SetProcessDPIAware() | Out-Null
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size $W, $H))
$bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
"saved"
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PAGE = (dark) =>
  "data:text/html," +
  encodeURIComponent(`<body style="margin:0;font:13px 'Segoe UI',sans-serif;color:${dark ? "#f2f2f4" : "#1b1b1f"};background:transparent;height:100vh;display:flex">
<div style="width:180px;padding:12px 8px;box-sizing:border-box">
  <div style="padding:8px 10px;border-radius:6px;background:${dark ? "rgba(255,255,255,.07)" : "rgba(0,0,0,.05)"}">History</div>
  <div style="padding:8px 10px">Accounts</div><div style="padding:8px 10px">Voice and privacy</div>
  <div style="padding:8px 10px">Your data</div><div style="padding:8px 10px">Status</div>
</div>
<div style="flex:1;margin-top:0;border-top-left-radius:8px;background:${dark ? "rgba(32,32,36,.55)" : "rgba(255,255,255,.55)"};padding:16px">
  <div style="font-size:19px;margin-bottom:12px">History</div>
  <div style="background:${dark ? "rgba(255,255,255,.06)" : "rgba(255,255,255,.8)"};border-radius:8px;padding:10px 12px;margin-bottom:8px">Summarise my latest email</div>
  <div style="background:${dark ? "rgba(255,255,255,.06)" : "rgba(255,255,255,.8)"};border-radius:8px;padding:10px 12px">Where do I change the font?</div>
</div></body>`);

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  mkdirSync(OUT, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), "va-mica-"));
  const shotPath = join(scratch, "shot.ps1");
  writeFileSync(shotPath, SHOT);
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const work = display.workArea;
  console.log(`[recon] Windows ${release()} (Mica needs build 22621 or later); scale ${scale}`);

  for (const dark of [false, true]) {
    nativeTheme.themeSource = dark ? "dark" : "light";
    const size = { width: 760, height: 480 };
    const win = new BrowserWindow({
      ...size,
      x: Math.round(work.x + (work.width - size.width) / 2),
      y: Math.round(work.y + (work.height - size.height) / 2),
      show: false,
      title: "Voice Agent",
      autoHideMenuBar: true,
      backgroundMaterial: "mica",
      backgroundColor: "#00000000",
    });
    await win.loadURL(PAGE(dark));
    win.show();
    win.focus();
    await sleep(1800);
    const b = win.getBounds();
    const file = join(OUT, `mica-${dark ? "dark" : "light"}.png`);
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", shotPath,
        "-X", String(Math.round(b.x * scale)), "-Y", String(Math.round(b.y * scale)),
        "-W", String(Math.round(b.width * scale)), "-H", String(Math.round(b.height * scale)),
        "-Path", file,
      ],
      { encoding: "utf8" },
    ).trim();
    console.log(`[recon] ${dark ? "dark " : "light"}: focused=${win.isFocused()} ${out} ${file}`);
    win.destroy();
    await sleep(400);
  }
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
