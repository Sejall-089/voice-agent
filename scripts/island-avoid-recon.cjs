// SUPERSEDED AT M39i (2026-12-09). It measures the island moving to the BOTTOM of the work area to
// keep clear of the marker, and M39i removed that move (live finding F5: the answer appeared at the
// bottom centre). The island now stays at the top and folds to one row over a marker; that is
// checked by scripts/notch-page-recon.cjs (fold) and by a person. Kept for its M38 record; its
// result no longer says anything about the app.
//
// Notepad-font F3 — reconnaissance: does the island get out of the marker's way ON SCREEN, before
// the marker shows, and does it come back to the top cleanly on the next show?
//
//   npx electron scripts/island-avoid-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. Sejal's re-watch (2026-12-07): "point to View" drew the marker on top of the
// island, which covered Notepad's View menu. The fix moves the island to the bottom of the work
// area before the marker is drawn (IslandPlacement.avoid, then PointerOverlay.point). Tests prove
// the ORDER OF CALLS; what is on screen is decided by Windows (CLAUDE.md: a page's frame is not
// the screen's frame), and the bar is made `movable: false`, so whether setBounds moves it at all,
// and how soon, is read here from the composed desktop (BitBlt with CAPTUREBLT), not the page.
//
// Each round, built like the app:
//   1. an ISLAND (blue card, the bar's options) is shown at the top centre of the primary work area,
//      300 DIP tall, as after an answer, and left a moment;
//   2. avoid: it is moved to the bottom centre with setBounds, and in the same tick a FRESH marker
//      window (PointerOverlay's options) starts loading a green box over a "View" target under the
//      island's top place; it is shown once loaded, as MarkerLifecycle does;
//   3. sampled for 900 ms from just before the move, at three points (physical pixels):
//        T  the target's centre (green once the marker shows),
//        U  a point of the island's TOP place the marker does not paint (blue while it is there),
//        D  a point of the island's BOTTOM place (blue once it has moved);
//   4. placeForShow: the island is hidden, moved back to the top WHILE HIDDEN, and shown, sampled
//      the same way: blue at D after that show is the old place flashing.
// A pass: in every round U is no longer blue at the first green at T, and D is never blue after
// the show in step 4.
//
// The windows have the app's options EXCEPT content protection, which would hide them from the
// very capture this reads. Both are shown with showInactive: IT TAKES NO FOCUS, CLICKS NOTHING
// AND PRESSES NOTHING. Expect a blue card to jump between the top and bottom of the primary
// display and green boxes to flash, for about half a minute.

const { app, BrowserWindow, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const ROUNDS = 6;
const SAMPLE_MS = 900;
// core/island.ts: ISLAND_WIDTH and ISLAND_MARGIN (copied: a .cjs script cannot import TypeScript).
const WIDTH = 640;
const MARGIN = 8;
const HEIGHT = 300;
// The target, in DIP from the work area's top-left: where Notepad's View menu sat under the
// island in Sejal's photo (her work area is 1280 wide, the island 320-960).
const TARGET = { dx: 410, dy: 120, w: 50, h: 32 };

// Reads "x1 y1 x2 y2 x3 y3" (physical pixels) once, then for each "go" line samples the three
// points for SAMPLE_MS and prints "t:ABC" per sample: g green, b blue, k near black, w near
// white, . anything else.
const SAMPLER = String.raw`
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Diagnostics; using System.Text;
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
  static char Read(int x, int y) {
    BitBlt(memDc, 0, 0, 1, 1, screenDc, x, y, 0x00CC0020 | 0x40000000);
    uint c = GetPixel(memDc, 0, 0);
    int r = (int)(c & 0xff), g = (int)((c >> 8) & 0xff), b = (int)((c >> 16) & 0xff);
    if (g > 200 && r < 60 && b < 60) return 'g';
    if (b > 200 && r < 60 && g < 60) return 'b';
    if (r < 12 && g < 12 && b < 12) return 'k';
    if (r > 245 && g > 245 && b > 245) return 'w';
    return '.';
  }
  public static string Run(int x1, int y1, int x2, int y2, int x3, int y3, int ms) {
    var sb = new StringBuilder(); var w = Stopwatch.StartNew();
    while (w.ElapsedMilliseconds < ms) {
      sb.Append(w.ElapsedMilliseconds).Append(':').Append(Read(x1, y1)).Append(Read(x2, y2)).Append(Read(x3, y3)).Append(' ');
    }
    return sb.ToString();
  }
}
"@
[S]::Init()
$p = [Console]::In.ReadLine().Split(' ')
[Console]::Out.WriteLine("READY"); [Console]::Out.Flush()
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null -or $l -eq "quit") { break }
  [Console]::Out.WriteLine([S]::Run([int]$p[0], [int]$p[1], [int]$p[2], [int]$p[3], [int]$p[4], [int]$p[5], ${SAMPLE_MS}))
  [Console]::Out.Flush()
}
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ISLAND_PAGE =
  "data:text/html," +
  encodeURIComponent(
    `<body style="margin:0;background:transparent"><div style="position:fixed;inset:8px 40px 8px 40px;` +
      `background:rgb(0,0,255);border-radius:14px"></div></body>`,
  );

function markerPage(box) {
  const html =
    `<body style="margin:0;background:transparent"><div style="position:fixed;left:${box.x}px;` +
    `top:${box.y}px;width:${box.w}px;height:${box.h}px;background:rgb(0,255,0)"></div></body>`;
  return `data:text/html,${encodeURIComponent(html)}`;
}

function islandRect(area, anchor) {
  return {
    x: Math.round(area.x + (area.width - WIDTH) / 2),
    y: anchor === "top" ? Math.round(area.y + MARGIN) : Math.round(area.y + area.height - MARGIN - HEIGHT),
    width: WIDTH,
    height: HEIGHT,
  };
}

// The bar's options (main.ts), without content protection or a preload.
function makeIsland(bounds) {
  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  return win;
}

// PointerOverlay's options, a fresh window per answer, the display less its top DIP.
function makeMarker(display) {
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
  const b = display.bounds;
  win.setBounds({ x: b.x, y: b.y + 1, width: b.width, height: b.height - 1 });
  return win;
}

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const scale = display.scaleFactor;
  const top = islandRect(area, "top");
  const bottom = islandRect(area, "bottom");
  const target = { x: area.x + TARGET.dx, y: area.y + TARGET.dy, w: TARGET.w, h: TARGET.h };

  if (top.y + top.height > bottom.y) {
    console.log(`[recon] NOTE: the work area (${area.width}x${area.height}) is too short for two clear places; run is invalid`);
  }
  if (target.x < top.x || target.x + target.w > top.x + top.width) {
    console.log(`[recon] NOTE: the target is not under the island's top place on this display; run is invalid`);
  }

  const px = (x, y) => [Math.round(x * scale), Math.round(y * scale)];
  const T = px(target.x + target.w / 2, target.y + target.h / 2);
  // U: inside the island's top card, right of the target, where the marker paints nothing.
  const U = px(top.x + top.width - 80, top.y + 60);
  const D = px(bottom.x + bottom.width / 2, bottom.y + bottom.height / 2);

  const scratch = mkdtempSync(join(tmpdir(), "va-avoid-"));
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
  const parse = (text) =>
    text
      .split(" ")
      .filter(Boolean)
      .map((s) => s.split(":"))
      .map(([t, abc]) => ({ t: Number(t), T: abc[0], U: abc[1], D: abc[2] }));

  sampler.stdin.write(`${T[0]} ${T[1]} ${U[0]} ${U[1]} ${D[0]} ${D[1]}\n`);
  console.log(
    `[recon] sampler: ${await nextLine()}  work area ${area.width}x${area.height} at scale ${scale}; ` +
      `island top y ${top.y}, bottom y ${bottom.y}; target ${target.x},${target.y} ${target.w}x${target.h}`,
  );

  const island = makeIsland(top);
  await island.loadURL(ISLAND_PAGE);

  let avoided = 0;
  let cleanReturns = 0;
  let unmoved = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    island.setBounds(top);
    island.showInactive();
    await sleep(800);
    const before = island.getBounds();
    if (!before || before.y !== top.y) console.log(`[recon] NOTE: round ${round}: the island was not at the top before the move`);
    if (!island.isVisible()) console.log(`[recon] NOTE: round ${round}: the island was hidden at the point; run is invalid`);

    // avoid(), then point(): the move and the marker's load start in the same tick.
    sampler.stdin.write("go\n");
    const moving = nextLine();
    await sleep(15);
    const movedAt = Date.now();
    island.setBounds(bottom);
    const marker = makeMarker(display);
    const box = { x: target.x - display.bounds.x, y: target.y - display.bounds.y - 1, w: target.w, h: target.h };
    await marker.loadURL(markerPage(box));
    marker.showInactive();
    marker.setAlwaysOnTop(true, "screen-saver");
    const markerShownMs = Date.now() - movedAt;
    const after = island.getBounds();
    const samples = parse(await moving);

    const firstGreen = samples.find((s) => s.T === "g");
    const blueAtTopWhenGreen = firstGreen ? samples.filter((s) => s.t <= firstGreen.t && s.U === "b").pop() : null;
    const topClearAt = samples.find((s, i) => s.U !== "b" && samples.slice(i).every((later) => later.U !== "b"));
    const bottomBlueAt = samples.find((s) => s.D === "b");
    const blueAtGreen = firstGreen ? samples.find((s) => s.t === firstGreen.t).U === "b" : null;
    if (after.y !== bottom.y) unmoved += 1;
    if (firstGreen && !blueAtGreen) avoided += 1;
    console.log(
      `[recon] round ${round} avoid: island bounds y ${before.y} -> ${after.y}; top place clear from ` +
        `${topClearAt ? topClearAt.t + " ms" : "never"}; bottom place blue from ${bottomBlueAt ? bottomBlueAt.t + " ms" : "never"}; ` +
        `marker green from ${firstGreen ? firstGreen.t + " ms" : "never"} (shown ${markerShownMs} ms after the move); ` +
        `island still at the top when the marker appeared: ${firstGreen ? (blueAtGreen ? "YES" : "no") : "n/a"}` +
        (blueAtTopWhenGreen && !blueAtGreen ? ` (last blue at the top ${blueAtTopWhenGreen.t} ms)` : ""),
    );
    await sleep(600);

    // placeForShow(): hidden, moved back to the top while hidden, then shown.
    marker.destroy();
    island.hide();
    await sleep(500);
    island.setBounds(top);
    sampler.stdin.write("go\n");
    const returning = nextLine();
    await sleep(15);
    island.showInactive();
    const back = parse(await returning);
    const staleBottom = back.filter((s) => s.D === "b");
    const topBlueAt = back.find((s) => s.U === "b");
    if (staleBottom.length === 0) cleanReturns += 1;
    console.log(
      `[recon] round ${round} return: island at the top from ${topBlueAt ? topBlueAt.t + " ms" : "never"}; ` +
        `old bottom place blue in ${staleBottom.length} samples` +
        (staleBottom.length ? ` (${staleBottom[0].t}-${staleBottom[staleBottom.length - 1].t} ms)` : ""),
    );
    island.hide();
    await sleep(500);
  }
  console.log(
    `[recon] the island had left the top when the marker appeared in ${avoided} of ${ROUNDS} rounds; ` +
      `setBounds did not move it in ${unmoved}; came back to the top with no flash at the bottom in ${cleanReturns} of ${ROUNDS}`,
  );

  sampler.stdin.write("quit\n");
  island.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
