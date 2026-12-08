// M23: the REAL status pill page, in a real window — what it draws, and whether a real click
// on a real row button reaches main as the request it should be.
//
//   npm run build
//   npx electron scripts/pill-render-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS A SMALL WINDOW AT THE TOP CENTRE (the jobs notch, M39d; until then the pill at the
// bottom right), MOVES THE REAL MOUSE POINTER AND CLICKS in it, four times, for about ten seconds, and puts the pointer back. Do not touch the mouse while
// it runs. Nothing is approved, sent or opened: main is a recorder here.
//
// WHY THIS EXISTS. src/renderer/pill/render.test.ts draws the pill into jsdom and clicks its
// buttons there; tests/pill.test.ts asserts the window's options on a fake. Neither can say
// what the BUILT page looks like in a frameless transparent window, whether its preload bridge
// is the one the page expects, or whether a physical click on "Review…" in a window that
// cannot take focus arrives at main as `pill:action(<job id>, "review")`. CLAUDE.md: anything
// that ends in a window, a key press or a click needs a script against the real thing.
//
// It uses the built output (the real pill.html, the real bundled script, the real pill.js
// preload) and PillWindow's options, copied below — keep them in step with
// src/main/pill/PillWindow.ts.
//
// With a png dir it also saves a screenshot of each state for a person to look at.

const { app, BrowserWindow, ipcMain, screen } = require("electron");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync, existsSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

const buildDir = resolve(process.argv[2] ?? "out");
const pngDir = process.argv[3] ? resolve(process.argv[3]) : null;

// src/main/pill/PillWindow.ts — PILL_WINDOW_OPTIONS, verbatim.
const PILL_WINDOW_OPTIONS = {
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
};

const CLICK = String.raw`
param([int]$X, [int]$Y)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
}
"@
$was = New-Object M+POINT; [void][M]::GetCursorPos([ref]$was)
[void][M]::SetCursorPos($X, $Y); Start-Sleep -Milliseconds 150
[M]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
[M]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 200
[void][M]::SetCursorPos($was.X, $was.Y)
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scratch = mkdtempSync(join(tmpdir(), "va-pillrender-"));
writeFileSync(join(scratch, "click.ps1"), CLICK);
// PowerShell is not DPI-aware, so its cursor coordinates are DIP (measured by
// scripts/pill-click-recon.cjs on this machine).
const clickAt = (x, y) =>
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(scratch, "click.ps1"), String(Math.round(x)), String(Math.round(y))], { encoding: "utf8" });

// M39d: core/jobs/pillView.ts's shape (compact, each row's service, ended rows [open, dismiss]).
const EXPANDED = {
  mode: "needs-you",
  compact: { service: "slack", word: "Needs your OK", tone: "amber", spinner: false, more: 2, full: true },
  pulse: false,
  expanded: true,
  muted: false,
  items: [
    { id: "job-review", title: "post the summary to #bugs", state: "needs-you", detail: "Needs your OK", actions: ["review", "cancel"], service: "slack" },
    { id: "job-failed", title: "file this bug in Linear", state: "failed", detail: "Linear said no.", actions: ["open", "dismiss"], service: "linear" },
    { id: "job-running", title: "summarize these notes", state: "running", detail: "Summarizing", actions: ["cancel"], service: "app" },
  ],
};
// core/jobs/pill.ts, copied (keep in step): the open list's width; the notch's window is its
// 280 px shape plus a 14 px shoulder each side, 34 tall.
const OPEN = { width: 360, height: 330 };
const COMPACT = { width: 308, height: 34 };

app.whenReady().then(async () => {
  const preload = join(buildDir, "preload", "pill.js");
  const page = join(buildDir, "renderer", "pill.html");
  if (!existsSync(preload) || !existsSync(page)) {
    console.log(`[recon] no build at ${buildDir} (need preload/pill.js and renderer/pill.html) - run npm run build`);
    app.exit(1);
    return;
  }

  const received = [];
  ipcMain.on("pill:action", (_e, id, action) => received.push(`action(${id}, ${action})`));
  ipcMain.on("pill:expand", (_e, expanded) => received.push(`expand(${expanded})`));
  ipcMain.on("pill:mute", (_e, muted) => received.push(`mute(${muted})`));
  ipcMain.on("pill:hover", (_e, inside) => received.push(`hover(${inside})`));

  const { workArea } = screen.getPrimaryDisplay();
  // M39d: against the work area's top edge, centred (core/jobs/pill.ts jobsNotchBounds).
  const place = (win, { width, height }) =>
    win.setBounds({ x: Math.round(workArea.x + (workArea.width - width) / 2), y: workArea.y, width, height });

  const win = new BrowserWindow({
    ...PILL_WINDOW_OPTIONS,
    ...COMPACT,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  win.setContentProtection(true);
  await win.loadFile(page);

  const dom = (js) => win.webContents.executeJavaScript(js);
  const shot = async (name) => {
    if (pngDir === null) return;
    const image = await win.webContents.capturePage();
    writeFileSync(join(pngDir, `${name}.png`), image.toPNG());
  };
  const centreOf = async (selector) => {
    const rect = await dom(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const bounds = win.getBounds();
    return { x: bounds.x + rect.x, y: bounds.y + rect.y };
  };

  // --- Expanded ---
  place(win, OPEN);
  win.webContents.send("pill:view", EXPANDED);
  win.showInactive();
  await sleep(700);

  console.log(`[recon] window.pill is the bridge the page got: ${await dom("Object.keys(window.pill).sort().join(',')")}`);
  console.log(`[recon] window.api (the BAR's bridge) is absent from this window: ${await dom("typeof window.api === 'undefined'")}`);
  console.log(`[recon] rows drawn:      ${JSON.stringify(await dom("[...document.querySelectorAll('.row .title')].map(n => n.textContent)"))}`);
  console.log(`[recon] buttons drawn:   ${JSON.stringify(await dom("[...document.querySelectorAll('button')].map(n => n.textContent)"))}`);
  console.log(`[recon] root classes:    ${await dom("document.getElementById('pill').className")}`);
  console.log(`[recon] overflowing horizontally: ${await dom("document.documentElement.scrollWidth > document.documentElement.clientWidth")}`);
  await shot("pill-expanded");

  const review = await centreOf(".action-review");
  clickAt(review.x, review.y);
  await sleep(300);
  console.log(`[recon] real click on "Review…"  ->  main received: ${JSON.stringify(received)}  pillFocused=${win.isFocused()}`);

  // The × beside "Review…" cancels the waiting job (M39d): it is revealed when the pointer is on
  // the row's buttons, which the move to it does first.
  received.length = 0;
  const cancel = await centreOf(".x.action-cancel");
  clickAt(cancel.x, cancel.y);
  await sleep(300);
  console.log(`[recon] real click on the waiting row's ×  ->  main received: ${JSON.stringify(received)}  (expect action(job-review, cancel))`);

  received.length = 0;
  const mute = await centreOf(".mute");
  clickAt(mute.x, mute.y);
  await sleep(300);
  console.log(`[recon] real click on the bell  ->  ${JSON.stringify(received)}`);

  // --- Collapsed, pulsing ---
  received.length = 0;
  place(win, COMPACT);
  win.webContents.send("pill:view", { ...EXPANDED, expanded: false, pulse: true });
  await sleep(500);
  console.log(`[recon] compact word: ${JSON.stringify(await dom("document.querySelector('.notch-content .word').textContent"))}  list present: ${await dom("document.querySelector('.list') !== null")}`);
  console.log(`[recon] pulse animation running: ${await dom("getComputedStyle(document.querySelector('.notch-content')).animationName")}`);
  await shot("pill-collapsed");
  // Resting on the notch sends hover(true), which opens the list in the app; the click after it
  // must send expand(true) only (a click never closes, M39d). main is a recorder here, so the
  // view does not change between the two.
  const notch = await centreOf(".notch");
  clickAt(notch.x, notch.y);
  await sleep(300);
  console.log(`[recon] real click on the notch  ->  ${JSON.stringify(received)}  (expect hover(true) then expand(true))  focused=${win.isFocused()}`);

  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
