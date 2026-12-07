// M39a — reconnaissance: is the app's OWN confirm window in front of everything else the app draws?
//
//   npx electron scripts/own-confirm-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. M39 replaces dialog.showMessageBox with the app's own frameless window. The native
// dialog was kept in front by being OWNED by the bar (scripts/confirm-zorder-recon.cjs: 9/9 parented,
// 0/9 not). The new window must be readable and clickable over the island (always on top), the jobs
// notch (always on top, not focusable) and the pointing overlay (always on top at "screen-saver"
// level, click-through). The overlay is click-through, so WindowFromPoint looks straight through it
// and cannot say whether it covers the dialog. So this reads what is DRAWN: the confirm page is pure
// red, and nine points across its rectangle are read from the composed desktop (BitBlt with
// CAPTUREBLT). "9/9" means red at every point: nothing covers it.
//
// Arrangements tried (each with a fresh confirm window, as M39e will make one per confirm):
//   the confirm at the default always-on-top level, over the island;
//   at "screen-saver" level, over the island, the jobs notch and the overlay;
//   the overlay shown AFTER the confirm (a marker drawn while a confirm is up);
//   the island re-shown while the confirm is up;
//   the confirm owned by the island (the native dialog's way), with the overlay over it.
//
// Every window is shown with showInactive. IT CLICKS NOTHING AND PRESSES NOTHING. Expect coloured
// rectangles to flash in the middle of the primary display for about twenty seconds.
//
// What it cannot show: keyboard focus. Launched from a terminal this process does not own the
// foreground, so Windows will not hand it focus whatever the code does (confirm-zorder-recon's note).
// That is the live checklist's job.

const { app, BrowserWindow, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const SAMPLER = String.raw`
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class S {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr h);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleBitmap(IntPtr h, int w, int y);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr h, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint op);
  [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr h, int x, int y);
  static IntPtr screenDc, memDc;
  public static void Init() {
    SetProcessDPIAware();
    screenDc = GetDC(IntPtr.Zero);
    memDc = CreateCompatibleDC(screenDc);
    SelectObject(memDc, CreateCompatibleBitmap(screenDc, 1, 1));
  }
  public static char Read(int x, int y) {
    BitBlt(memDc, 0, 0, 1, 1, screenDc, x, y, 0x00CC0020 | 0x40000000);
    uint c = GetPixel(memDc, 0, 0);
    int r = (int)(c & 0xff), g = (int)((c >> 8) & 0xff), b = (int)((c >> 16) & 0xff);
    if (r > 200 && g < 60 && b < 60) return 'r';
    if (b > 200 && r < 60 && g < 60) return 'b';
    if (g > 200 && r < 60 && b < 60) return 'g';
    if (r > 200 && b > 200 && g < 60) return 'm';
    return '.';
  }
}
"@
[S]::Init()
[Console]::Out.WriteLine("READY"); [Console]::Out.Flush()
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null -or $l -eq "quit") { break }
  $q = $l.Split(' '); $sb = New-Object System.Text.StringBuilder
  for ($i = 0; $i -lt $q.Length; $i += 2) { [void]$sb.Append([S]::Read([int]$q[$i], [int]$q[$i + 1])) }
  [Console]::Out.WriteLine($sb.ToString()); [Console]::Out.Flush()
}
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const page = (colour) => `data:text/html,<body style='margin:0;background:${colour}'></body>`;

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const work = display.workArea;
  const scratch = mkdtempSync(join(tmpdir(), "va-own-confirm-"));
  const samplerPath = join(scratch, "sampler.ps1");
  writeFileSync(samplerPath, SAMPLER);
  const sampler = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", samplerPath]);
  let buffer = "";
  const lines = [];
  let waiting = null;
  sampler.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (waiting) {
        const resolve = waiting;
        waiting = null;
        resolve(line);
      } else lines.push(line);
    }
  });
  const nextLine = () =>
    lines.length > 0 ? Promise.resolve(lines.shift()) : new Promise((resolve) => (waiting = resolve));
  console.log(`[recon] sampler: ${await nextLine()}; work area ${work.width}x${work.height} DIP at scale ${scale}`);

  // The confirm, centred: 360 x 240 DIP.
  const C = { width: 360, height: 240 };
  C.x = Math.round(work.x + (work.width - C.width) / 2);
  C.y = Math.round(work.y + (work.height - C.height) / 2);
  const points = [];
  for (const fx of [0.15, 0.5, 0.85]) for (const fy of [0.15, 0.5, 0.85]) {
    points.push(Math.round((C.x + C.width * fx) * scale), Math.round((C.y + C.height * fy) * scale));
  }
  const read = async () => {
    sampler.stdin.write(points.join(" ") + "\n");
    const seen = await nextLine();
    return `${[...seen].filter((c) => c === "r").length}/9 red (seen: ${seen})`;
  };

  const base = { show: false, frame: false, skipTaskbar: true, resizable: false, movable: false };
  // The island at its tallest (70% of the work area), as main.ts makes it: it reaches the middle.
  const islandH = Math.floor(work.height * 0.7);
  const island = new BrowserWindow({
    ...base,
    transparent: true,
    alwaysOnTop: true,
    width: 588,
    height: islandH,
    x: Math.round(work.x + (work.width - 588) / 2),
    y: work.y,
  });
  await island.loadURL(page("rgb(0,0,255)"));
  // The jobs notch, made bigger than it will be so it reaches the middle too (its list open).
  const jobs = new BrowserWindow({
    ...base,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    width: 440,
    height: Math.floor(work.height * 0.6),
    x: Math.round(work.x + (work.width - 440) / 2),
    y: work.y,
  });
  await jobs.loadURL(page("rgb(0,255,0)"));
  // The pointing overlay, PointerOverlay's options: the display less one DIP at the top.
  const overlay = new BrowserWindow({
    ...base,
    transparent: true,
    focusable: false,
    hasShadow: false,
    x: display.bounds.x,
    y: display.bounds.y + 1,
    width: display.bounds.width,
    height: display.bounds.height - 1,
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setIgnoreMouseEvents(true, { forward: true });
  // A marker-sized magenta box drawn right over the middle, where the confirm opens.
  await overlay.loadURL(
    "data:text/html," +
      encodeURIComponent(
        `<body style="margin:0;background:transparent"><div style="position:absolute;left:${C.x - display.bounds.x - 40}px;` +
          `top:${C.y - display.bounds.y - 41}px;width:${C.width + 80}px;height:${C.height + 80}px;background:rgb(255,0,255)"></div></body>`,
      ),
  );

  const makeConfirm = async ({ level, parent }) => {
    const win = new BrowserWindow({
      ...base,
      ...C,
      focusable: true,
      alwaysOnTop: true,
      parent: parent ?? undefined,
    });
    if (level) win.setAlwaysOnTop(true, level);
    await win.loadURL(page("rgb(255,0,0)"));
    return win;
  };
  const hideAll = () => {
    for (const w of [island, jobs, overlay]) w.hide();
  };

  async function arrangement(label, run) {
    hideAll();
    await sleep(300);
    const result = await run();
    console.log(`[recon] ${label}\n          ${result}`);
    hideAll();
    await sleep(300);
  }

  await arrangement("confirm at the default level, shown after the island", async () => {
    island.showInactive();
    await sleep(300);
    const c = await makeConfirm({});
    c.showInactive();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm at the default level, shown after the overlay (marker up)", async () => {
    overlay.showInactive();
    overlay.moveTop();
    await sleep(300);
    const c = await makeConfirm({});
    c.showInactive();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm at screen-saver level, shown after island, jobs notch and overlay", async () => {
    island.showInactive();
    jobs.showInactive();
    overlay.showInactive();
    overlay.moveTop();
    await sleep(300);
    const c = await makeConfirm({ level: "screen-saver" });
    c.showInactive();
    c.moveTop();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm at screen-saver level; the overlay shown and raised AFTER it", async () => {
    const c = await makeConfirm({ level: "screen-saver" });
    c.showInactive();
    c.moveTop();
    await sleep(300);
    overlay.showInactive();
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.moveTop();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm at screen-saver level; the island re-shown while it is up", async () => {
    const c = await makeConfirm({ level: "screen-saver" });
    c.showInactive();
    c.moveTop();
    await sleep(300);
    island.showInactive();
    island.moveTop();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm OWNED by the island (the native dialog's way), overlay up", async () => {
    island.showInactive();
    overlay.showInactive();
    overlay.moveTop();
    await sleep(300);
    const c = await makeConfirm({ parent: island });
    c.showInactive();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });

  await arrangement("confirm OWNED by the island; the island re-shown and raised while it is up", async () => {
    island.showInactive();
    await sleep(300);
    const c = await makeConfirm({ parent: island });
    c.showInactive();
    await sleep(300);
    island.showInactive();
    island.moveTop();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm OWNED by the HIDDEN island (a detached job's confirm), nothing else up", async () => {
    const c = await makeConfirm({ parent: island });
    c.showInactive();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm OWNED by the island; the jobs notch shown and raised AFTER it", async () => {
    island.showInactive();
    await sleep(300);
    const c = await makeConfirm({ parent: island });
    c.showInactive();
    await sleep(300);
    jobs.showInactive();
    jobs.moveTop();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });
  await arrangement("confirm OWNED by the island; overlay raised after, then the confirm raised again", async () => {
    island.showInactive();
    await sleep(300);
    const c = await makeConfirm({ parent: island });
    c.showInactive();
    await sleep(300);
    overlay.showInactive();
    overlay.moveTop();
    await sleep(300);
    c.moveTop();
    await sleep(600);
    const r = await read();
    c.destroy();
    return r;
  });

  sampler.stdin.write("quit\n");
  for (const w of [island, jobs, overlay]) w.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
