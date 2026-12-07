// M39a — reconnaissance for the notch window, before any app code changes.
//
//   npx electron scripts/notch-recon.cjs [--out=<folder for the corner pictures>]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. M39 draws the island as a MacBook-style notch: one black SVG shape against the top
// edge, morphing between states (a one-line row, a taller answer). The plan keeps the window's WIDTH
// fixed and changes its HEIGHT around a morph: grown to the taller of the two shapes before the shape
// animates, shrunk to the final shape after it. M38's island recon measured plain resizes while shown
// as clean; this measures them around an animated shape, on the composed desktop (BitBlt with
// CAPTUREBLT), not in the page. It asks four things:
//   1. MORPH. Growing (window first, then the shape) and shrinking (the shape first, then the window):
//      is there ever a black or white unpainted area at a point the bigger shape covers and the
//      smaller does not, and how long until the final picture is drawn?
//   2. HIT. Which process owns the window at (a) a point inside the shape, (b) a TRANSPARENT point
//      inside the window's rectangle beside a narrow shape, (c) a point below the window? (b) decides
//      whether the strip beside a narrow notch blocks clicks.
//   3. SEAM. Pictures of the shape's top-left and top-right shoulders, zoomed 6x, in real colours
//      (black #0b0b0b on a light backdrop), saved to --out for a person to look at. Her screenshot of
//      the earlier mockup showed a grey line where separate corner pieces met; the shape here is ONE
//      SVG path, so there should be none.
//   4. TRAY. Does showing the notch at its tallest change the taskbar's tray (the Do Not Disturb bell
//      of taskbar finding R.1)?
//
// The windows have the command bar's options (frameless, transparent, always on top, not in the
// taskbar) EXCEPT content protection, which would hide them from the very capture this reads, and
// are shown with showInactive so THEY TAKE NO FOCUS from the app you are in. A light grey backdrop
// window sits behind the notch for parts 1 and 3, so "beneath" is a known colour. IT CLICKS NOTHING
// AND PRESSES NOTHING. Expect grey and blue (then black) shapes at the top centre of the primary
// display for about half a minute.

const { app, BrowserWindow, screen } = require("electron");
const { spawn, execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync, mkdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const OUT = (process.argv.find((a) => a.startsWith("--out=")) || "").slice(6) || null;
const ROUNDS = 6;
const SAMPLE_MS = 900;
const MORPH_MS = 380;
const SHOULDER = 14;
const MARGIN = 0; // the notch touches the top edge of the work area
// The window is as wide as the widest notch plus its shoulders, always.
const WIN_W = 560 + 2 * SHOULDER;
// Two states: a one-line row and a taller answer.
const SMALL = { w: 380, h: 38 };
const BIG = { w: 520, h: 140 };
const TALLEST_FRACTION = 0.7;

const SAMPLER = String.raw`
Add-Type -AssemblyName System.Drawing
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
    if (b > 200 && r < 60 && g < 60) return 'b';
    if (r > 150 && r < 230 && Math.Abs(r - g) < 8 && Math.Abs(r - b) < 8) return 'n';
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
  } elseif ($l.StartsWith("shot ")) {
    $q = $l.Split(' ', 7)
    $x = [int]$q[1]; $y = [int]$q[2]; $w = [int]$q[3]; $h = [int]$q[4]; $z = [int]$q[5]; $path = $q[6]
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size $w, $h))
    $big = New-Object System.Drawing.Bitmap ($w * $z), ($h * $z)
    $g2 = [System.Drawing.Graphics]::FromImage($big)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $g2.DrawImage($bmp, 0, 0, ($w * $z), ($h * $z))
    $big.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    # The top row of the shot: a seam would be a lighter pixel inside the black between the shoulder
    # and the body. Print the colours of rows 0-2 as a check a person does not have to zoom for.
    $rows = @()
    for ($ry = 0; $ry -lt 3; $ry++) {
      $line = ""
      for ($rx = 0; $rx -lt $w; $rx++) { $c = $bmp.GetPixel($rx, $ry); $line += [string]([int](($c.R + $c.G + $c.B) / 3)) + "," }
      $rows += $line.TrimEnd(',')
    }
    [Console]::Out.WriteLine("SAVED " + ($rows -join " | "))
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

// The notch page: ONE path, as the app will draw it (the agreed mockup's own path function).
const PAGE =
  "data:text/html," +
  encodeURIComponent(
    `<body style="margin:0;background:transparent;overflow:hidden">` +
      `<svg id="s" style="position:absolute;left:0;top:0;display:block" width="${WIN_W}" height="40"><path id="p" fill="rgb(0,0,255)"/></svg>` +
      `<script>
const S=${SHOULDER},W=${WIN_W};
function nt(x0,x1,h,r,s){return 'M'+(x0-s)+' 0 A'+s+' '+s+' 0 0 1 '+x0+' '+s+' L'+x0+' '+(h-r)+' A'+r+' '+r+' 0 0 0 '+(x0+r)+' '+h+' L'+(x1-r)+' '+h+' A'+r+' '+r+' 0 0 0 '+x1+' '+(h-r)+' L'+x1+' '+s+' A'+s+' '+s+' 0 0 1 '+(x1+s)+' 0 Z'}
window.draw=(w,h)=>{const x0=(W-w)/2,s=Math.min(S,h/2);document.getElementById('p').setAttribute('d',nt(x0,x0+w,h,Math.min(18,h/2),s));document.getElementById('s').setAttribute('height',Math.ceil(h));return true};
window.colour=(c)=>{document.getElementById('p').setAttribute('fill',c);return true};
window.morph=(a,b,ms)=>new Promise(res=>{const t0=performance.now();function f(t){let k=Math.min(1,(t-t0)/ms);k=k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;draw(a.w+(b.w-a.w)*k,a.h+(b.h-a.h)*k);if(k<1)requestAnimationFrame(f);else res(true)}requestAnimationFrame(f)});
</script></body>`,
  );

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const work = display.workArea;
  const x = Math.round(work.x + (work.width - WIN_W) / 2);
  const y = Math.round(work.y + MARGIN);
  const bounds = (height) => ({ x, y, width: WIN_W, height: Math.ceil(height) });

  const scratch = mkdtempSync(join(tmpdir(), "va-notch-"));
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
  sampler.stderr.on("data", (chunk) => process.stderr.write(`[sampler] ${chunk}`));
  const nextLine = () =>
    lines.length > 0 ? Promise.resolve(lines.shift()) : new Promise((resolve) => (waiting = resolve));
  const px = (dip) => Math.round(dip * scale);

  // A: inside BIG, below SMALL (centre, 30 DIP under the small notch's bottom).
  // B: inside BIG, beside SMALL (between the two widths), near the top.
  const ax = px(x + WIN_W / 2);
  const ay = px(y + SMALL.h + 30);
  const bx = px(x + WIN_W / 2 + (SMALL.w / 2 + BIG.w / 2) / 2);
  const by = px(y + 12);
  sampler.stdin.write(`${ax} ${ay} ${bx} ${by}\n`);
  console.log(
    `[recon] sampler: ${await nextLine()}; window ${WIN_W} DIP wide at ${x},${y} DIP (scale ${scale}); ` +
      `A ${ax},${ay} px (below the small notch), B ${bx},${by} px (beside it)`,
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

  const common = {
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  };
  // A light grey backdrop (classified 'n'), behind the notch, so "beneath" is a known colour.
  const backdrop = new BrowserWindow({
    ...common,
    transparent: false,
    backgroundColor: "#c8c8c8",
    x: x - 40,
    y,
    width: WIN_W + 80,
    height: BIG.h + 80,
  });
  await backdrop.loadURL("data:text/html,<body style='margin:0;background:%23c8c8c8'></body>");
  const win = new BrowserWindow({ ...common, ...bounds(SMALL.h) });
  await win.loadURL(PAGE);
  const js = (code) => win.webContents.executeJavaScript(code);

  backdrop.showInactive();
  await sleep(400);
  await js(`draw(${SMALL.w},${SMALL.h})`);
  win.showInactive();
  await sleep(700);
  const baseline = await sample();
  console.log(`[recon] small notch shown: A ${summary(baseline, 0)}; B ${summary(baseline, 1)} (expect n: the backdrop)`);

  // 1. MORPH.
  const odd = (samples, i) => samples.filter(([, ab]) => ab[i] === "k" || ab[i] === "w").map(([t]) => Number(t));
  const span = (ts) => (ts.length ? `${ts.length} (${ts[0]}-${ts[ts.length - 1]} ms)` : "0");
  let badGrow = 0;
  let badShrink = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    // GROW: the window to the bigger shape first, then the shape.
    let result = sample();
    await sleep(15);
    win.setBounds(bounds(BIG.h));
    await js(`morph({w:${SMALL.w},h:${SMALL.h}},{w:${BIG.w},h:${BIG.h}},${MORPH_MS})`);
    let samples = await result;
    const blueA = samples.find(([, ab]) => ab[0] === "b");
    const blueB = samples.find(([, ab]) => ab[1] === "b");
    const growOdd = [...odd(samples, 0), ...odd(samples, 1)];
    if (growOdd.length) badGrow += 1;
    console.log(
      `[recon] grow ${round}: A blue at ${blueA ? blueA[0] + " ms" : "never"}, B blue at ${blueB ? blueB[0] + " ms" : "never"}; ` +
        `black/white A ${span(odd(samples, 0))} B ${span(odd(samples, 1))}; A ${summary(samples, 0)}; B ${summary(samples, 1)}`,
    );
    await sleep(300);
    // SHRINK: the shape first, then the window.
    result = sample();
    await sleep(15);
    await js(`morph({w:${BIG.w},h:${BIG.h}},{w:${SMALL.w},h:${SMALL.h}},${MORPH_MS})`);
    win.setBounds(bounds(SMALL.h));
    samples = await result;
    const lastBlueA = samples.filter(([, ab]) => ab[0] === "b").map(([t]) => Number(t));
    const shrinkOdd = [...odd(samples, 0), ...odd(samples, 1)];
    if (shrinkOdd.length) badShrink += 1;
    console.log(
      `[recon] shrink ${round}: A blue until ${lastBlueA.length ? lastBlueA[lastBlueA.length - 1] + " ms" : "never"}; ` +
        `black/white A ${span(odd(samples, 0))} B ${span(odd(samples, 1))}; A ${summary(samples, 0)}; B ${summary(samples, 1)}`,
    );
    await sleep(300);
  }
  console.log(`[recon] MORPH: black or white seen in ${badGrow} of ${ROUNDS} grows, ${badShrink} of ${ROUNDS} shrinks`);

  // 3. SEAM, in real colours on the backdrop, the small notch at rest.
  await js(`colour('#0b0b0b')`);
  await js(`draw(${SMALL.w},${SMALL.h})`);
  await sleep(500);
  const shotW = px(SHOULDER + 30);
  const shotH = px(SMALL.h + 6);
  const leftX = px(x + (WIN_W - SMALL.w) / 2 - SHOULDER - 6);
  const rightX = px(x + (WIN_W + SMALL.w) / 2 - 24);
  const topY = px(y);
  const folder = OUT || scratch;
  if (OUT) mkdirSync(OUT, { recursive: true });
  for (const [name, sx] of [
    ["left", leftX],
    ["right", rightX],
  ]) {
    const file = join(folder, `notch-shoulder-${name}.png`);
    sampler.stdin.write(`shot ${sx} ${topY} ${shotW} ${shotH} 6 ${file}\n`);
    const line = await nextLine();
    console.log(`[recon] SEAM ${name}: ${OUT ? file : "(not kept: no --out)"}`);
    console.log(`[recon]   top rows, mean grey per pixel: ${line.replace(/^SAVED /, "")}`);
  }

  // 2. HIT, with the backdrop hidden and the small notch shown.
  backdrop.hide();
  await sleep(400);
  const hit = async (hx, hy) => {
    sampler.stdin.write(`hit ${hx} ${hy}\n`);
    const pid = await nextLine();
    return `${pid}${pid === String(process.pid) ? " (OURS)" : " (not ours)"}`;
  };
  const insideShape = await hit(px(x + WIN_W / 2), px(y + SMALL.h / 2));
  const besideShape = await hit(px(x + 20), px(y + SMALL.h / 2));
  const belowWindow = await hit(px(x + WIN_W / 2), px(y + SMALL.h + 20));
  console.log(
    `[recon] HIT: this process ${process.pid}; inside the shape ${insideShape}; ` +
      `transparent, beside the shape inside the window ${besideShape}; below the window ${belowWindow}`,
  );
  win.hide();

  // 4. TRAY, with the notch at its tallest.
  const tallest = Math.round(work.height * TALLEST_FRACTION);
  console.log(`[recon] TRAY before: ${readTray()}`);
  win.setBounds(bounds(tallest));
  await js(`draw(560,${tallest})`);
  win.showInactive();
  await sleep(1500);
  console.log(`[recon] TRAY shown (${WIN_W}x${tallest}): ${readTray()}`);
  win.hide();
  await sleep(1500);
  console.log(`[recon] TRAY after:  ${readTray()}`);

  sampler.stdin.write("quit\n");
  win.destroy();
  backdrop.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
