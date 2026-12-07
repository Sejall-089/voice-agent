// M39a — reconnaissance for the pointer's flight from the notch, before any app code changes.
//
//   npx electron scripts/flight-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. M39f animates the marker: a cursor flies from the notch on a curve (~0.9 s), then
// traces a box around the target (~0.7 s). Until now the overlay drew a still frame. Two things only
// the real desktop can say:
//   1. STALE. Taskbar finding 1.1: a hidden window keeps its last picture, which is why the overlay is
//      a NEW window for every marker (markerLifecycle). M39f also makes the window wait, shown but
//      empty, for the spoken sentence before it draws (release). Does the new window ever show the
//      PREVIOUS marker's box at show, or anything before release?
//   2. SMOOTH. Does a display-sized transparent always-on-top window animate at a steady frame rate
//      on this PC? The page records its own animation frame intervals (requestAnimationFrame), and
//      the composed desktop is sampled at the box's right edge to time when the trace actually
//      reaches the screen after release.
//
// The window has PointerOverlay's options (frameless, transparent, not focusable, click-through,
// always on top at "screen-saver" level, the display less one DIP at the top) EXCEPT content
// protection, which would hide it from the capture this reads. A NEW window each round, as the app
// does. IT CLICKS NOTHING AND PRESSES NOTHING. Expect a blue cursor to fly from the top centre and
// draw boxes, alternating left and right, for about twenty seconds.

const { app, BrowserWindow, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const ROUNDS = 6;
const WAIT_MS = 700; // shown and waiting for the sentence, before release
const SAMPLE_MS = 2600;
const STROKE = 6; // thicker than the app's 3 DIP, so one sample point is sure to land on it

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
    if (b > 200 && r < 60 && g < 60) return 'b';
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
[Console]::Out.WriteLine("READY"); [Console]::Out.Flush()
while ($true) {
  $l = [Console]::In.ReadLine()
  if ($l -eq $null -or $l -eq "quit") { break }
  $q = $l.Split(' ')
  [Console]::Out.WriteLine([S]::Run([int]$q[0], [int]$q[1], [int]$q[2], [int]$q[3], [int]$q[4])); [Console]::Out.Flush()
}
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The flight and trace, as M39f will draw them (pure blue for the sampler; the app uses #2B60E4).
const PAGE = (p) =>
  "data:text/html," +
  encodeURIComponent(`<body style="margin:0;background:transparent;overflow:hidden">
<svg style="position:absolute;inset:0;width:100%;height:100%"><path id="bx" fill="none" stroke="rgb(0,0,255)" stroke-width="${STROKE}"/></svg>
<svg id="cur" viewBox="0 0 22 28" width="22" height="28" style="position:absolute;opacity:0"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="rgb(0,0,255)" stroke="#fff" stroke-width="1.6"/></svg>
<script>
const p=${JSON.stringify(p)},bx=document.getElementById('bx'),cur=document.getElementById('cur');
const x=p.x-3,y=p.y-3,w=p.w+6,h=p.h+6,k=Math.min(12,h/2,w/2);
bx.setAttribute('d','M'+(x+w)+' '+(y+h-k)+' L'+(x+w)+' '+(y+k)+' A'+k+' '+k+' 0 0 0 '+(x+w-k)+' '+y+' L'+(x+k)+' '+y+' A'+k+' '+k+' 0 0 0 '+x+' '+(y+k)+' L'+x+' '+(y+h-k)+' A'+k+' '+k+' 0 0 0 '+(x+k)+' '+(y+h)+' L'+(x+w-k)+' '+(y+h)+' A'+k+' '+k+' 0 0 0 '+(x+w)+' '+(y+h-k));
const L=bx.getTotalLength();bx.style.strokeDasharray=L;bx.style.strokeDashoffset=L;
const place=(a,b)=>{cur.style.left=(a-2)+'px';cur.style.top=(b-2)+'px'};
window.frames_=[];
const tween=(ms,f)=>new Promise(res=>{const t0=performance.now();let last=t0;function s(t){window.frames_.push(t-last);last=t;const q=Math.min(1,(t-t0)/ms);f(q);if(q<1)requestAnimationFrame(s);else res()}requestAnimationFrame(s)});
window.go=async()=>{const s={x:p.sx,y:p.sy},e={x:x+w,y:y+h-k},c={x:e.x,y:s.y+10};cur.style.opacity=1;place(s.x,s.y);
await tween(900,q=>{q=1-Math.pow(1-q,3);const u=1-q;place(u*u*s.x+2*u*q*c.x+q*q*e.x,u*u*s.y+2*u*q*c.y+q*q*e.y)});
await tween(700,q=>{const pt=bx.getPointAtLength(L*q);place(pt.x,pt.y);bx.style.strokeDashoffset=L*(1-q)});return true};
</script></body>`);

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const d = display.bounds;
  const win0 = { x: d.x, y: d.y + 1, width: d.width, height: d.height - 1 };
  const scratch = mkdtempSync(join(tmpdir(), "va-flight-"));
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
  console.log(`[recon] sampler: ${await nextLine()}; display ${d.width}x${d.height} DIP at scale ${scale}`);

  // Two targets, toolbar-button sized, left and right of the middle. Window-relative DIP.
  const targets = [
    { x: Math.round(d.width * 0.22), y: Math.round(d.height * 0.35), w: 32, h: 32 },
    { x: Math.round(d.width * 0.72), y: Math.round(d.height * 0.55), w: 32, h: 32 },
  ];
  // Where to sample: the middle of each box's right edge, on the stroke (screen px).
  const edge = (t) => [Math.round((win0.x + t.x + t.w + 3) * scale), Math.round((win0.y + t.y + t.h / 2) * scale)];
  const notch = { sx: Math.round(d.width / 2), sy: 30 };

  let stale = 0;
  let early = 0;
  const allFrames = [];
  const arrivals = [];
  for (let round = 1; round <= ROUNDS; round += 1) {
    const now = targets[round % 2];
    const prev = targets[(round + 1) % 2];
    const win = new BrowserWindow({
      ...win0,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setIgnoreMouseEvents(true, { forward: true });
    await win.loadURL(PAGE({ ...now, ...notch }));
    const [px1, py1] = edge(prev);
    const [px2, py2] = edge(now);
    sampler.stdin.write(`${px1} ${py1} ${px2} ${py2} ${SAMPLE_MS}\n`);
    const sampled = nextLine();
    await sleep(15);
    win.showInactive();
    win.setAlwaysOnTop(true, "screen-saver");
    await sleep(WAIT_MS);
    const released = Date.now();
    await win.webContents.executeJavaScript("go()");
    const frames = await win.webContents.executeJavaScript("window.frames_.slice(1)");
    const samples = (await sampled).split(" ").filter(Boolean).map((s) => s.split(":"));
    const prevBlue = samples.filter(([, ab]) => ab[0] === "b").length;
    const beforeRelease = samples.filter(([t, ab]) => Number(t) < WAIT_MS - 50 && ab[1] === "b").length;
    const firstNow = samples.find(([, ab]) => ab[1] === "b");
    if (prevBlue) stale += 1;
    if (beforeRelease) early += 1;
    allFrames.push(...frames);
    const sorted = [...frames].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    const max = sorted[sorted.length - 1];
    const arrive = firstNow ? Number(firstNow[0]) - 15 - WAIT_MS : null;
    if (arrive !== null) arrivals.push(arrive);
    console.log(
      `[recon] round ${round}: previous box on screen ${prevBlue} samples; this box before release ${beforeRelease}; ` +
        `this box's right edge drawn ${arrive === null ? "never" : arrive + " ms after release"} (trace starts there at 900 ms); ` +
        `frames ${frames.length}, median ${med.toFixed(1)} ms, max ${max.toFixed(1)} ms (release took ${Date.now() - released} ms)`,
    );
    win.destroy();
    await sleep(400);
  }
  const s = [...allFrames].sort((a, b) => a - b);
  const pct = (q) => s[Math.min(s.length - 1, Math.floor(s.length * q))].toFixed(1);
  console.log(
    `[recon] STALE: previous box seen in ${stale} of ${ROUNDS} rounds; drawn before release in ${early} of ${ROUNDS}`,
  );
  console.log(
    `[recon] SMOOTH: ${s.length} frames, median ${pct(0.5)} ms, 95th ${pct(0.95)} ms, max ${pct(0.999)} ms; ` +
      `box edge on screen at ${arrivals.join(", ")} ms after release`,
  );
  sampler.stdin.write("quit\n");
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
