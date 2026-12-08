// M39a — reconnaissance: can the notch window change its WIDTH while shown, without the notch jumping?
//
//   npx electron scripts/notch-width-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. notch-recon.cjs kept the window 588 DIP wide and changed only its height, and found
// that a transparent pixel beside the notch still takes the click: a strip about 90 DIP wide each side
// of a narrow notch catches clicks meant for the app beneath. If the window could be exactly as wide as
// the notch, the strip would go. The worry, never measured, was that a width change moves the window's
// left edge AND its size, and that Windows could show the old picture at the new place for a frame, so
// the notch would jump sideways. This measures exactly that, as the app would do it:
//   GROW:   the window widened (and made taller) to the bigger shape FIRST, the shape still small;
//   SHRINK: the shape already small, the window narrowed (and made shorter) to it AFTER.
// The shape is drawn centred by CSS, so a new layout needs no script. The animation between shapes, in
// a window that does not change, is already measured clean by notch-recon.cjs; only the window change
// is measured here, and during it the notch must not move at all. Five points are read on the composed
// desktop (BitBlt with CAPTUREBLT), every millisecond or so, for 500 ms after the change:
//   L, R  just inside the small notch's left and right edges: must stay the notch (b);
//   O1, O2  just outside its shoulders, inside the big window: must stay the backdrop (n);
//   D  under the small notch, inside the big window: must stay the backdrop (n).
// A jump shows as L or R turning n, or O1 or O2 turning b; an unpainted new area as k (black) or w.
// HIT then asks Windows which process owns a point just beside the narrow window's shoulders.
//
// Every window is shown with showInactive. IT CLICKS NOTHING AND PRESSES NOTHING. Expect a grey
// backdrop and a blue notch at the top centre for about fifteen seconds.

const { app, BrowserWindow, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

// --pinned-left: a deliberately wrong page, the shape pinned to the window's LEFT edge instead of
// centred, so a width change MUST move it. A run with it shows the check can see a jump at all.
const PINNED = process.argv.includes("--pinned-left");
const ROUNDS = 6;
const SAMPLE_MS = 500;
const SHOULDER = 14;
const SMALL = { w: 380, h: 38 };
const BIG = { w: 520, h: 140 };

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
    if (b > 200 && r < 60 && g < 60) return 'b';
    if (r > 150 && r < 230 && Math.Abs(r - g) < 8 && Math.Abs(r - b) < 8) return 'n';
    if (r < 12 && g < 12 && b < 12) return 'k';
    if (r > 245 && g > 245 && b > 245) return 'w';
    return '.';
  }
  public static string Run(int[] xy, int ms) {
    var sb = new StringBuilder(); var w = Stopwatch.StartNew();
    while (w.ElapsedMilliseconds < ms) {
      sb.Append(w.ElapsedMilliseconds).Append(':');
      for (int i = 0; i < xy.Length; i += 2) sb.Append(Read(xy[i], xy[i + 1]));
      sb.Append(' ');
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
$xy = [int[]]([Console]::In.ReadLine().Split(' '))
[Console]::Out.WriteLine("READY"); [Console]::Out.Flush()
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null -or $l -eq "quit") { break }
  if ($l.StartsWith("hit ")) {
    $q = $l.Split(' ')
    [Console]::Out.WriteLine([S]::Hit([int]$q[1], [int]$q[2]))
  } else {
    [Console]::Out.WriteLine([S]::Run($xy, ${SAMPLE_MS}))
  }
  [Console]::Out.Flush()
}
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The notch page: ONE path, the agreed path function, in an SVG centred by CSS in whatever width the
// window has, so a resized window lays the shape out again without any script running.
const PAGE =
  "data:text/html," +
  encodeURIComponent(
    `<body style="margin:0;background:transparent;overflow:hidden">` +
      `<svg id="s" style="position:absolute;left:${PINNED ? "0" : "50%"};top:0;transform:translateX(${PINNED ? "0" : "-50%"});display:block"><path id="p" fill="rgb(0,0,255)"/></svg>` +
      `<script>
const S=${SHOULDER};
function nt(x0,x1,h,r,s){return 'M'+(x0-s)+' 0 A'+s+' '+s+' 0 0 1 '+x0+' '+s+' L'+x0+' '+(h-r)+' A'+r+' '+r+' 0 0 0 '+(x0+r)+' '+h+' L'+(x1-r)+' '+h+' A'+r+' '+r+' 0 0 0 '+x1+' '+(h-r)+' L'+x1+' '+s+' A'+s+' '+s+' 0 0 1 '+(x1+s)+' 0 Z'}
window.draw=(w,h)=>{const s=document.getElementById('s');s.setAttribute('width',w+2*S);s.setAttribute('height',h);document.getElementById('p').setAttribute('d',nt(S,S+w,h,Math.min(18,h/2),Math.min(S,h/2)));return true};
</script></body>`,
  );

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const work = display.workArea;
  const cx = work.x + work.width / 2;
  const y = work.y;
  // The window exactly as wide as the shape and its shoulders, centred.
  const bounds = (shape) => {
    const width = shape.w + 2 * SHOULDER;
    return { x: Math.round(cx - width / 2), y, width, height: shape.h };
  };
  const px = (dip) => Math.round(dip * scale);

  const scratch = mkdtempSync(join(tmpdir(), "va-notch-width-"));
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
  sampler.stderr.on("data", (chunk) => process.stderr.write(`[sampler] ${chunk}`));
  const nextLine = () =>
    lines.length > 0 ? Promise.resolve(lines.shift()) : new Promise((resolve) => (waiting = resolve));

  const half = SMALL.w / 2;
  const points = {
    L: [cx - half + 4, y + 12],
    R: [cx + half - 4, y + 12],
    O1: [cx - half - SHOULDER - 8, y + 6],
    O2: [cx + half + SHOULDER + 8, y + 6],
    D: [cx, y + SMALL.h + 30],
  };
  const expect = { L: "b", R: "b", O1: "n", O2: "n", D: "n" };
  const names = Object.keys(points);
  sampler.stdin.write(names.map((n) => `${px(points[n][0])} ${px(points[n][1])}`).join(" ") + "\n");
  console.log(`[recon] sampler: ${await nextLine()}; scale ${scale}; points (DIP) ${names.map((n) => `${n} ${points[n].map(Math.round)}`).join(", ")}`);

  const sample = async (act) => {
    sampler.stdin.write("go\n");
    const result = nextLine();
    await sleep(40);
    act();
    return (await result).split(" ").filter(Boolean).map((s) => s.split(":"));
  };
  // Per point: every sample that is not what it should be, as "<colour>@<first ms>-<last ms> xN".
  const wrong = (samples) => {
    const out = [];
    names.forEach((name, i) => {
      const bad = samples.filter(([, cs]) => cs[i] !== expect[name]);
      if (bad.length) {
        const colours = [...new Set(bad.map(([, cs]) => cs[i]))].join("");
        out.push(`${name} ${colours}@${bad[0][0]}-${bad[bad.length - 1][0]} ms x${bad.length}`);
      }
    });
    return out;
  };

  const common = {
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  };
  const backdropW = BIG.w + 2 * SHOULDER + 80;
  const backdrop = new BrowserWindow({
    ...common,
    backgroundColor: "#c8c8c8",
    x: Math.round(cx - backdropW / 2),
    y,
    width: backdropW,
    height: BIG.h + 80,
  });
  await backdrop.loadURL("data:text/html,<body style='margin:0;background:%23c8c8c8'></body>");
  // As the command bar: frameless, transparent, always on top, not in the taskbar.
  const win = new BrowserWindow({ ...common, transparent: true, backgroundColor: "#00000000", ...bounds(SMALL) });
  await win.loadURL(PAGE);
  const js = (code) => win.webContents.executeJavaScript(code);

  backdrop.showInactive();
  await sleep(400);
  await js(`draw(${SMALL.w},${SMALL.h})`);
  win.showInactive();
  await sleep(700);
  const rest = await sample(() => {});
  const restWrong = wrong(rest);
  console.log(`[recon] at rest, small: ${restWrong.length ? "UNEXPECTED " + restWrong.join("; ") : "every point as expected"}`);

  let badGrow = 0;
  let badShrink = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    // GROW: the window to the big shape's bounds; the shape stays small (the morph would follow).
    let samples = await sample(() => win.setBounds(bounds(BIG)));
    if (round === 1) console.log(`[recon]   window after the grow: ${JSON.stringify(win.getBounds())}`);
    let w = wrong(samples);
    if (w.length) badGrow += 1;
    console.log(`[recon] grow ${round}: ${w.length ? w.join("; ") : "no point changed"}`);
    await sleep(200);
    // SHRINK: the shape is small already; the window back to its bounds.
    samples = await sample(() => win.setBounds(bounds(SMALL)));
    w = wrong(samples);
    if (w.length) badShrink += 1;
    console.log(`[recon] shrink ${round}: ${w.length ? w.join("; ") : "no point changed"}`);
    await sleep(200);
  }
  console.log(`[recon] WIDTH: the notch moved or a new area was unpainted in ${badGrow} of ${ROUNDS} grows, ${badShrink} of ${ROUNDS} shrinks`);

  // HIT, the backdrop hidden: beside the narrow window's shoulders, and inside the shape.
  backdrop.hide();
  await sleep(400);
  const hit = async (name, hx, hy) => {
    sampler.stdin.write(`hit ${px(hx)} ${px(hy)}\n`);
    const pid = await nextLine();
    return `${name} ${pid === String(process.pid) ? "OURS" : "not ours"}`;
  };
  const b = bounds(SMALL);
  console.log(
    `[recon] HIT: ${await hit("inside the shape", cx, y + SMALL.h / 2)}; ` +
      `${await hit("4 DIP left of the window", b.x - 4, y + 10)}; ` +
      `${await hit("4 DIP right of the window", b.x + b.width + 4, y + 10)}; ` +
      `${await hit("in the window, beside the shoulder curve", b.x + 2, y + SHOULDER - 2)}`,
  );

  sampler.stdin.write("quit\n");
  win.destroy();
  backdrop.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
