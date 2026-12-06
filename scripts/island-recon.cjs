// M38a — reconnaissance for the top-centre island, before any app code changes.
//
//   npx electron scripts/island-recon.cjs --mode=as-is            hide with the result's size kept;
//                                                               the page shrinks the window after
//                                                               the next show (what a naive island does)
//   npx electron scripts/island-recon.cjs --mode=collapse         shrink the window to its collapsed
//                                                               size BEFORE hiding (the plan)
//   npx electron scripts/island-recon.cjs --mode=collapse-blank   the same, after giving the page two
//                                                               frames and 100 ms to paint the reset
//   add --reset=await to wait for the page to run the reset before hiding (default nowait: hidden in
//   the same tick, as WindowsShell.hide() does)
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. M38 turns the command bar into an island at the top centre of the screen that is
// as tall as its content: the window grows when an answer comes and shrinks when it is reset. Taskbar
// finding 1.1 showed that a hidden window keeps its last picture and puts it back on screen when it is
// shown again (CLAUDE.md, "A page's frame is not the screen's frame"). So this reads the SCREEN —
// pixels from the composed desktop (BitBlt with CAPTUREBLT) — not the page. It asks four things:
//   1. FLASH. After a tall answer (green) is reset to a small empty island (blue) and hidden, does the
//      next show put the old green answer on screen, inside the small island (A) or below it, where the
//      tall one used to reach (B)?
//   2. FLICKER. While shown, when the island grows (or shrinks) with setBounds, is there a moment of
//      black or white (an unpainted area) below the old edge, and how long until the new size is drawn?
//   3. HIT. Which process owns the window at a point just below the collapsed island (WindowFromPoint)?
//      A content-sized window should leave it to whatever is beneath.
//   4. TRAY. Does showing the island change the taskbar's tray (the Do Not Disturb bell of finding R.1)?
//
// The window has the command bar's options (frameless, transparent, always on top, not in the taskbar)
// EXCEPT content protection, which would hide it from the very capture this reads, and it is shown with
// showInactive so IT TAKES NO FOCUS from the app you are in. IT CLICKS NOTHING AND PRESSES NOTHING.
// Expect green and blue boxes to flash at the top centre of the primary display for about half a minute.

const { app, BrowserWindow, screen } = require("electron");
const { spawn, execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const MODE = (process.argv.find((a) => a.startsWith("--mode=")) || "--mode=collapse").slice(7);
// await: the page has run the reset before the window hides; nowait: hidden in the same tick, as
// WindowsShell.hide() does today.
const RESET = (process.argv.find((a) => a.startsWith("--reset=")) || "--reset=nowait").slice(8);
const ROUNDS = 8;
const SAMPLE_MS = 600;
// The island, in DIP: as wide as the bar's card plus room for its shadow; collapsed about the height of
// the input row; tall with an answer.
const WIDTH = 600;
const COLLAPSED = 120;
const TALL = 420;
const MARGIN = 8;
const INSET = 20; // the card sits this far inside the window, leaving room for its shadow
// "A" is inside the collapsed island; "B" is below it, inside where the tall one reaches.
const A_DIP = 60;
const B_DIP = 300;

// Reads "x1 y1 x2 y2" (physical pixels) once. Then:
//   "go"        samples both points for SAMPLE_MS and prints "t:AB t:AB ..." (g green, b blue,
//               k near black, w near white, . anything else);
//   "hit x y"   prints the process id owning the top-level window at that point.
const SAMPLER = String.raw`
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Diagnostics; using System.Text;
public class S {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; }
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr h);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleBitmap(IntPtr h, int w, int y);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr h, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, uint op);
  [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr h, int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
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
  public static uint Hit(int x, int y) {
    var p = new P(); p.X = x; p.Y = y;
    IntPtr h = GetAncestor(WindowFromPoint(p), 2);
    uint pid; GetWindowThreadProcessId(h, out pid); return pid;
  }
}
"@
[S]::Init()
$p = [Console]::In.ReadLine().Split(' ')
[Console]::Out.WriteLine("READY"); [Console]::Out.Flush()
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null -or $l -eq "quit") { break }
  if ($l.StartsWith("hit ")) {
    $q = $l.Split(' ')
    [Console]::Out.WriteLine([S]::Hit([int]$q[1], [int]$q[2]))
  } else {
    [Console]::Out.WriteLine([S]::Run([int]$p[0], [int]$p[1], [int]$p[2], [int]$p[3], ${SAMPLE_MS}))
  }
  [Console]::Out.Flush()
}
`;

// The tray's buttons right of x 1400 and their native x, as overlay-tray-recon reads them.
const TRAY = String.raw`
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
const TWO_FRAMES =
  "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";

const PAGE =
  "data:text/html," +
  encodeURIComponent(
    `<body style="margin:0;background:transparent;overflow:hidden">` +
      `<div id="card" style="position:absolute;left:${INSET}px;top:${INSET}px;width:${WIDTH - 2 * INSET}px;` +
      `height:${COLLAPSED - 2 * INSET}px;background:rgb(0,0,255);border-radius:16px"></div></body>`,
  );

// The card's colour and height, as a React state change would set them: no reload.
const setCard = (win, colour, height) =>
  win.webContents.executeJavaScript(
    `(() => { const c = document.getElementById("card"); c.style.background = "${colour}"; ` +
      `c.style.height = "${height - 2 * INSET}px"; return true; })()`,
  );
const GREEN = "rgb(0,255,0)";
const BLUE = "rgb(0,0,255)";

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const work = display.workArea;
  const x = Math.round(work.x + (work.width - WIDTH) / 2);
  const y = Math.round(work.y + MARGIN);
  const bounds = (height) => ({ x, y, width: WIDTH, height });

  const scratch = mkdtempSync(join(tmpdir(), "va-island-"));
  const samplerPath = join(scratch, "sampler.ps1");
  const trayPath = join(scratch, "tray.ps1");
  writeFileSync(samplerPath, SAMPLER);
  writeFileSync(trayPath, TRAY);
  const readTray = () => {
    try {
      return execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", trayPath], {
        encoding: "utf8",
      }).trim();
    } catch (error) {
      return `read failed: ${String(error.stderr || error.message).slice(0, 200)}`;
    }
  };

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
  const px = (dip) => Math.round(dip * scale);
  const cx = px(x + WIDTH / 2);
  const ay = px(y + A_DIP);
  const by = px(y + B_DIP);
  sampler.stdin.write(`${cx} ${ay} ${cx} ${by}\n`);
  console.log(
    `[recon] sampler: ${await nextLine()}  mode=${MODE} reset=${RESET}; island ${WIDTH} wide at ${x},${y} DIP (scale ${scale}); ` +
      `A ${cx},${ay} px, B ${cx},${by} px`,
  );
  const sample = async () => {
    sampler.stdin.write("go\n");
    return (await nextLine()).split(" ").filter(Boolean).map((s) => s.split(":"));
  };
  const summary = (samples, i) => {
    const counts = {};
    for (const [, ab] of samples) counts[ab[i]] = (counts[ab[i]] || 0) + 1;
    return Object.entries(counts)
      .map(([k, n]) => `${k}${n}`)
      .join(" ");
  };

  const win = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    ...bounds(COLLAPSED),
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  await win.loadURL(PAGE);

  // What is beneath A and B with the island hidden, so a '.' or a 'w' can be read against it.
  const baseline = await sample();
  console.log(`[recon] beneath, island hidden: A ${summary(baseline, 0)}; B ${summary(baseline, 1)}`);

  // 1. FLASH.
  let flashedA = 0;
  let flashedB = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    win.setBounds(bounds(TALL));
    await setCard(win, GREEN, TALL); // the previous answer
    win.showInactive();
    await sleep(700);

    // The reset. WindowsShell.hide() sends commandbar:reset and hides in the same tick, so with
    // --reset=nowait the page may not have run it before the window is hidden.
    if (RESET === "nowait") void setCard(win, BLUE, COLLAPSED);
    else await setCard(win, BLUE, COLLAPSED);
    if (MODE === "collapse-blank") {
      await win.webContents.executeJavaScript(TWO_FRAMES);
      await sleep(100);
    }
    if (MODE !== "as-is") win.setBounds(bounds(COLLAPSED));
    win.hide();
    await sleep(900);

    const result = sample();
    await sleep(15);
    win.showInactive();
    if (MODE === "as-is") setTimeout(() => win.setBounds(bounds(COLLAPSED)), 50); // the page's height, after the show
    const samples = await result;
    const greenA = samples.filter(([, ab]) => ab[0] === "g").map(([t]) => Number(t));
    const greenB = samples.filter(([, ab]) => ab[1] === "g").map(([t]) => Number(t));
    const firstBlue = samples.find(([, ab]) => ab[0] === "b");
    if (greenA.length) flashedA += 1;
    if (greenB.length) flashedB += 1;
    const span = (ts) => (ts.length ? `${ts.length} (${ts[0]}-${ts[ts.length - 1]} ms)` : "0");
    console.log(
      `[recon] flash round ${round}: ${samples.length} samples; old answer inside (A) ${span(greenA)}; ` +
        `below (B) ${span(greenB)}; new island first at ${firstBlue ? firstBlue[0] + " ms" : "never"}; ` +
        `B otherwise ${summary(samples, 1)}`,
    );
    win.hide();
    await sleep(300);
  }
  console.log(`[recon] FLASH (${MODE}): old answer inside on ${flashedA} of ${ROUNDS}, below on ${flashedB} of ${ROUNDS}`);

  // 2. FLICKER, shown: grow, then shrink, the way the app would (content first, then the window).
  win.setBounds(bounds(COLLAPSED));
  await setCard(win, BLUE, COLLAPSED);
  win.showInactive();
  await sleep(600);
  for (let round = 1; round <= 4; round += 1) {
    let result = sample();
    await sleep(15);
    await setCard(win, BLUE, TALL);
    win.setBounds(bounds(TALL));
    let samples = await result;
    const firstBlueB = samples.find(([, ab]) => ab[1] === "b");
    const oddGrow = samples.filter(([, ab]) => (ab[1] === "k" || ab[1] === "w") && !baseline.some(([, b]) => b[1] === ab[1]));
    console.log(
      `[recon] grow ${round}: B drawn blue at ${firstBlueB ? firstBlueB[0] + " ms" : "never"}; ` +
        `black/white not seen beneath: ${oddGrow.length}; B ${summary(samples, 1)}`,
    );
    await sleep(300);
    result = sample();
    await sleep(15);
    await setCard(win, BLUE, COLLAPSED);
    win.setBounds(bounds(COLLAPSED));
    samples = await result;
    const blueB = samples.filter(([, ab]) => ab[1] === "b").map(([t]) => Number(t));
    const oddShrink = samples.filter(([, ab]) => (ab[1] === "k" || ab[1] === "w") && !baseline.some(([, b]) => b[1] === ab[1]));
    console.log(
      `[recon] shrink ${round}: B still blue until ${blueB.length ? blueB[blueB.length - 1] + " ms" : "never"}; ` +
        `black/white not seen beneath: ${oddShrink.length}; B ${summary(samples, 1)}`,
    );
    await sleep(300);
  }

  // 3. HIT, with the collapsed island shown.
  sampler.stdin.write(`hit ${cx} ${ay}\n`);
  const hitA = await nextLine();
  sampler.stdin.write(`hit ${cx} ${by}\n`);
  const hitB = await nextLine();
  console.log(
    `[recon] HIT: this process ${process.pid}; at A (inside) pid ${hitA}${hitA === String(process.pid) ? " (ours)" : ""}; ` +
      `at B (below) pid ${hitB}${hitB === String(process.pid) ? " (OURS)" : " (not ours)"}`,
  );
  win.hide();

  // 4. TRAY, with the island at its tallest.
  console.log(`[recon] TRAY before: ${readTray()}`);
  win.setBounds(bounds(Math.round(work.height * 0.7)));
  await setCard(win, BLUE, Math.round(work.height * 0.7));
  win.showInactive();
  await sleep(1500);
  console.log(`[recon] TRAY shown (${WIDTH}x${Math.round(work.height * 0.7)}): ${readTray()}`);
  win.hide();
  await sleep(1500);
  console.log(`[recon] TRAY after:  ${readTray()}`);

  sampler.stdin.write("quit\n");
  win.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
