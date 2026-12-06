// Taskbar pointing, live finding 1.1 — reconnaissance: does the pointing marker show the PREVIOUS
// answer for a moment when it is shown for the next one?
//
//   npx electron scripts/overlay-flash-recon.cjs --mode=as-is     shown the way point() did
//   npx electron scripts/overlay-flash-recon.cjs --mode=opacity   hidden at opacity 0, made visible
//                                                               once the new page ran two frames
//   npx electron scripts/overlay-flash-recon.cjs --mode=blank     the page blanked and given time
//                                                               to paint before the window hides
//   npx electron scripts/overlay-flash-recon.cjs --mode=fresh     a new window for every answer
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. Sejal, 1.1: "before pointing to volume, the pointer appeared in File menu for a
// milli sec". Every log said the right control was chosen (CLAUDE.md: a log line proves what the
// app decided, not what the user saw). What is on screen is decided by Windows, so this reads the
// SCREEN: pixels copied from the composed desktop (BitBlt with CAPTUREBLT), not the page.
//
// Each round, built like PointerOverlay.point():
//   1. load page A (a green square on the left), show it, wait, hide it (clear()),
//   2. load page B (a blue square on the right), show it,
//   3. for 600 ms from just before the show, sample the centre of A and of B on screen.
// Green at A's centre after step 2's show is the previous answer on screen.
//
// The window has PointerOverlay's options EXCEPT content protection, which would hide it from the
// very capture this reads. IT CLICKS NOTHING, PRESSES NOTHING AND TAKES NO FOCUS. Expect green and
// blue squares to flash on the primary display for about half a minute. Click-through, like the
// marker.
//
// What it measured on 2026-12-06: see spec.md §9, taskbar pointing, finding 1.1.

const { app, BrowserWindow, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const MODE = (process.argv.find((a) => a.startsWith("--mode=")) || "--mode=as-is").slice(7);
const ROUNDS = 8;
const SAMPLE_MS = 600;

// Reads "x1 y1 x2 y2" (physical pixels) once, then for each "go" line samples both points for
// SAMPLE_MS and prints "t:A:B" per sample, where A/B are g (green), b (blue), k (near black),
// w (near white) or . (anything else).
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
  public static string Run(int x1, int y1, int x2, int y2, int ms) {
    var sb = new StringBuilder(); var w = Stopwatch.StartNew();
    while (w.ElapsedMilliseconds < ms) {
      sb.Append(w.ElapsedMilliseconds).Append(':').Append(Read(x1, y1)).Append(Read(x2, y2)).Append(' ');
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
  [Console]::Out.WriteLine([S]::Run([int]$p[0], [int]$p[1], [int]$p[2], [int]$p[3], ${SAMPLE_MS}))
  [Console]::Out.Flush()
}
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function square(colour, side) {
  const html =
    `<body style="margin:0;background:transparent"><div style="position:fixed;top:30%;${side}:15%;` +
    `width:300px;height:300px;background:${colour}"></div></body>`;
  return `data:text/html,${encodeURIComponent(html)}`;
}

const TWO_FRAMES =
  "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";

function makeWindow(display) {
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
  if (MODE === "opacity") win.setOpacity(0);
  return win;
}

// point(): the page is loaded while hidden, then the window is shown.
async function show(win) {
  if (MODE === "opacity") {
    win.showInactive();
    await win.webContents.executeJavaScript(TWO_FRAMES);
    win.setOpacity(1);
  } else win.showInactive();
  win.setAlwaysOnTop(true, "screen-saver");
}

// clear(). Returns the window to use next.
async function clear(win, display) {
  if (MODE === "opacity") win.setOpacity(0);
  if (MODE === "blank") {
    await win.webContents.executeJavaScript("document.body.replaceChildren(); true");
    await win.webContents.executeJavaScript(TWO_FRAMES);
    await sleep(BLANK_SETTLE_MS);
  }
  if (MODE === "fresh") {
    win.destroy();
    return makeWindow(display);
  }
  win.hide();
  return win;
}
const BLANK_SETTLE_MS = Number((process.argv.find((a) => a.startsWith("--settle=")) || "--settle=100").slice(9));

// The app keeps other windows open; here the marker is the only one, so destroying it in "fresh"
// mode must not quit.
app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const scratch = mkdtempSync(join(tmpdir(), "va-flash-"));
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

  // Centres of the two squares, in physical pixels: top 30% + 150 DIP, 15% in from each side + 150.
  const y = Math.round((display.bounds.height * 0.3 + 150) * scale);
  const xA = Math.round((display.bounds.width * 0.15 + 150) * scale);
  const xB = Math.round((display.bounds.width * 0.85 - 150) * scale);
  sampler.stdin.write(`${xA} ${y} ${xB} ${y}\n`);
  console.log(`[recon] sampler: ${await nextLine()}  mode=${MODE}${MODE === "blank" ? ` settle=${BLANK_SETTLE_MS}` : ""}`);

  let win = makeWindow(display);

  let flashed = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    // The previous answer.
    await win.loadURL(`${square("rgb(0,255,0)", "left")}#${round}a`);
    await show(win);
    await sleep(700);
    win = await clear(win, display);
    await sleep(900);

    // The next answer, sampled from just before it is shown.
    const loadStarted = Date.now();
    await win.loadURL(`${square("rgb(0,0,255)", "right")}#${round}b`);
    const loadMs = Date.now() - loadStarted;
    sampler.stdin.write("go\n");
    const result = nextLine();
    await sleep(15);
    const shownAt = Date.now();
    await show(win);
    const showCallMs = Date.now() - shownAt;
    const samples = (await result).split(" ").filter(Boolean).map((s) => s.split(":"));
    const greenAt = samples.filter(([, ab]) => ab[0] === "g").map(([t]) => Number(t));
    const firstBlue = samples.find(([, ab]) => ab[1] === "b");
    const odd = samples.filter(([, ab]) => ab[0] === "k" || ab[0] === "w" || ab[1] === "k" || ab[1] === "w");
    if (greenAt.length > 0) flashed += 1;
    console.log(
      `[recon] round ${round}: ${samples.length} samples; previous (green) on screen in ` +
        `${greenAt.length}` +
        (greenAt.length ? ` (${greenAt[0]}-${greenAt[greenAt.length - 1]} ms)` : "") +
        `; new (blue) first at ${firstBlue ? firstBlue[0] + " ms" : "never"}; show call ${showCallMs} ms; load ${loadMs} ms` +
        (odd.length ? `; black/white samples ${odd.map(([t, ab]) => t + ab).join(",")}` : ""),
    );
    win = await clear(win, display);
    await sleep(400);
  }
  console.log(`[recon] previous answer seen on ${flashed} of ${ROUNDS} rounds (mode=${MODE})`);

  sampler.stdin.write("quit\n");
  win.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
