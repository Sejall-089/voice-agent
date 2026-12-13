// M41 live finding F1 (Sejal's video, 2026-12-13): on a press of the hotkey the notch shows for a
// moment to the LEFT, then lands in the centre. What is on the SCREEN, frame by frame, when a
// hidden island is shown again and starts listening?
//
//   npm run build            (or electron-vite build --outDir <dir>)
//   npx electron scripts/notch-show-recon.cjs [--build=out] [--rounds=4] [--png=<dir>]
//                                        [--mode=app|follows|fixed|fixed-width] [--hidden=700]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// The built command bar page and its real preload, in a window with the bar's own options, driven
// in the order WindowsShell does it: hide = "commandbar:reset" then hide(); show = setBounds at the
// last reported size, show, "commandbar:show", then "voice:start" and "voice:state recording" once
// the page says the microphone is open. The microphone is Chromium's FAKE device: nothing is heard.
//
// A plain grey window sits behind it, so the strip of screen read (as
// overlay-flash-recon.cjs does: a page's frame is not the screen's frame) holds only this script's
// own windows. For each captured frame it finds the notch's black and the teal of the microphone
// and the bars, and reports how far the middle of each is from the middle of the screen.
//
// --mode, how main answers the page's size report:
//   app          the app's own src/main/islandPlacement.ts, bundled here, in WindowsShell's order
//                (the default; needs a build made after M41 F1's fix);
//   follows      as the app did from M39b to M41 F1: the window takes the size, centred, so its left edge moves;
//   fixed        one window, as wide and tall as the notch can be, never resized or moved; only its
//                SHAPE follows (BrowserWindow.setShape: Windows neither draws nor hit-tests outside it);
//   fixed-width  the width fixed and shaped, the height still following.
// Every mode also asks Windows which window is at four points while "Listening" is up
// (WindowFromPoint, no click): on the notch, just beside it, far beside it, and below it.
//
// IT PRESSES NOTHING, CLICKS NOTHING AND TAKES NO FOCUS. Expect a grey strip and the notch at the
// top of the primary display for under a minute.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

const arg = (name, fallback) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? `--${name}=${fallback}`).slice(name.length + 3);
const buildDir = resolve(arg("build", "out"));
const ROUNDS = Number(arg("rounds", "4"));
const pngDir = arg("png", "") ? resolve(arg("png", "")) : "";
const MODE = arg("mode", "app");
const WIDEST = 560 + 2 * 14; // core/notch/shape.ts: the widest ceiling and two shoulders
const HIDDEN_MS = Number(arg("hidden", "700"));
const CAPTURE_MS = 1100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch("mute-audio");

// "INIT x y w h" (physical pixels) once, then "GO <ms> <png prefix or ->": captures the strip as
// fast as it can for that long, then prints one line per CHANGED frame:
//   F <ms> <black left> <black right> <teal left> <teal right> <light left> <light right>
// (-1 where there is none), and "DONE <frames>".
const CAPTURER = String.raw`
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Collections.Generic; using System.Diagnostics; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public class Cap {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  public static string Hit(int x, int y) { P p; p.X = x; p.Y = y; return "HIT " + GetAncestor(WindowFromPoint(p), 2).ToInt64(); }
  static int X, Y, W, H;
  public static void Init(int x, int y, int w, int h) { SetProcessDPIAware(); X = x; Y = y; W = w; H = h; }
  public static void Go(int ms, string png) {
    var frames = new List<Bitmap>(); var times = new List<long>(); var sw = Stopwatch.StartNew();
    Console.WriteLine("GOING"); Console.Out.Flush();
    while (sw.ElapsedMilliseconds < ms) {
      var b = new Bitmap(W, H, PixelFormat.Format32bppRgb); long t = sw.ElapsedMilliseconds;
      using (var g = Graphics.FromImage(b)) g.CopyFromScreen(X, Y, 0, 0, new Size(W, H), CopyPixelOperation.SourceCopy);
      frames.Add(b); times.Add(t); System.Threading.Thread.Sleep(4);
    }
    string last = "";
    for (int i = 0; i < frames.Count; i++) {
      var d = frames[i].LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      var p = new byte[d.Stride * H]; Marshal.Copy(d.Scan0, p, 0, p.Length); frames[i].UnlockBits(d);
      int bl = -1, br = -1, tl = -1, tr = -1, ll = -1, lr = -1;
      for (int x = 0; x < W; x++) {
        int black = 0, teal = 0, light = 0;
        for (int y = 2; y < H; y += 1) { int o = y * d.Stride + x * 4; int B = p[o], G = p[o + 1], R = p[o + 2];
          if (R < 30 && G < 30 && B < 30) black++;
          else if (G > 120 && G > R + 50) teal++;
          else if (Math.Abs(R - 128) > 25 && R > 90 && Math.Abs(R - G) < 30) light++; }
        if (black > H / 3) { if (bl < 0) bl = x; br = x; }
        if (teal > 0) { if (tl < 0) tl = x; tr = x; }
        if (light > 0) { if (ll < 0) ll = x; lr = x; }
      }
      string line = bl + " " + br + " " + tl + " " + tr + " " + ll + " " + lr;
      if (line != last) { Console.WriteLine("F " + times[i] + " " + line); last = line;
        if (png != "-") frames[i].Save(png + "-" + times[i].ToString("0000") + ".png", ImageFormat.Png); }
    }
    foreach (var b in frames) b.Dispose();
    Console.WriteLine("DONE " + frames.Count); Console.Out.Flush();
  }
}
"@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Split(" ")
  if ($p[0] -eq "INIT") { [Cap]::Init([int]$p[1], [int]$p[2], [int]$p[3], [int]$p[4]); Write-Output "READY" }
  elseif ($p[0] -eq "HIT") { Write-Output ([Cap]::Hit([int]$p[1], [int]$p[2])) }
  elseif ($p[0] -eq "GO") { [Cap]::Go([int]$p[1], $line.Substring($p[0].Length + $p[1].Length + 2)) }
  elseif ($p[0] -eq "QUIT") { break }
}
`;

const echo = (text) => ({ text, look: { kind: "answer" }, willSpeak: false, button: null });
const PREVIOUS = {
  "listening, then Escape": (send) => send("voice:state", "recording"),
  "a short answer": (send) => send("commandbar:echo", echo("It's 2:51 PM.")),
  "a wide answer": (send) => send("commandbar:echo", echo("The new time is Monday at 10, in the same room as before, for 45 minutes.")),
};

app.whenReady().then(async () => {
  if (pngDir) mkdirSync(pngDir, { recursive: true });
  const { workArea, scaleFactor } = screen.getPrimaryDisplay();
  const strip = { width: 900, height: 44 };
  const left = Math.round(workArea.x + (workArea.width - strip.width) / 2);
  const back = new BrowserWindow({ x: left, y: workArea.y, width: strip.width, height: 60, show: false, frame: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, backgroundColor: "#808080" });
  await back.loadURL("data:text/html,<body style='background:%23808080'>");
  back.showInactive();
  const win = new BrowserWindow({
    x: left, y: workArea.y, width: 388, height: 44, show: false, frame: false, transparent: true, resizable: false, movable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false,
    webPreferences: { preload: join(buildDir, "preload/preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  let size = { width: 388, height: 44 };
  let zero = Date.now();
  const log = [];
  let placement = null;
  if (MODE === "app") {
    const { buildSync } = require("esbuild");
    const out = join(mkdtempSync(join(tmpdir(), "notch-placement-")), "placement.cjs");
    buildSync({ entryPoints: [join(__dirname, "../src/main/islandPlacement.ts")], bundle: true, platform: "node", format: "cjs", outfile: out });
    const { IslandPlacement } = require(out);
    placement = new IslandPlacement(win, () => screen.getPrimaryDisplay().workArea);
  }
  const tallest = Math.floor(workArea.height * 0.7);
  const place = () => {
    if (placement !== null) return placement.placeForShow();
    if (MODE === "follows") return follow();
    const height = MODE === "fixed" ? tallest : size.height;
    win.setBounds({ x: Math.round(workArea.x + (workArea.width - WIDEST) / 2), y: workArea.y, width: WIDEST, height });
    win.setShape([{ x: Math.round((WIDEST - size.width) / 2), y: 0, width: size.width, height: size.height }]);
  };
  const follow = () => win.setBounds({ x: Math.round(workArea.x + (workArea.width - size.width) / 2), y: workArea.y, width: size.width, height: size.height });
  ipcMain.handle("commandbar:size", (_e, s) => {
    size = { width: Math.ceil(s.width), height: Math.ceil(s.height) };
    log.push(`${Date.now() - zero}ms window ${size.width}${win.isVisible() ? "" : " WHILE HIDDEN"}`);
    if (placement === null) return place();
    placement.onSize(true, s);
  });
  let micOpen = null;
  ipcMain.on("voice:started", () => micOpen?.());
  await win.loadFile(join(buildDir, "renderer/index.html"));
  console.log(`reduced motion: ${await win.webContents.executeJavaScript(`matchMedia("(prefers-reduced-motion: reduce)").matches`)}; scale ${scaleFactor}`);
  const send = (...a) => win.webContents.send(...a);

  const dir = mkdtempSync(join(tmpdir(), "notch-show-"));
  writeFileSync(join(dir, "cap.ps1"), CAPTURER);
  const ps = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "cap.ps1")], { windowsHide: true });
  ps.stdin.on("error", () => {});
  ps.stderr.on("data", (d) => console.log("capturer:", String(d).trim()));
  let buffer = ""; let waiting = [];
  const lines = [];
  ps.stdout.on("data", (d) => {
    buffer += d;
    for (let i; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) {
      const line = buffer.slice(0, i).trim(); lines.push(line);
      waiting = waiting.filter((w) => !(line.startsWith(w.what) && (w.done(), true)));
    }
  });
  const until = (what) => new Promise((done) => waiting.push({ what, done }));
  const ready = until("READY");
  const px = (v) => Math.round(v * scaleFactor);
  ps.stdin.write(`INIT ${px(left)} ${px(workArea.y)} ${px(strip.width)} ${px(strip.height)}\n`);
  await ready;
  const mid = px(strip.width) / 2;
  const off = (a, b) => (a < 0 ? "none" : String(Math.round(((a + b) / 2 - mid) / scaleFactor)).padStart(4));

  let bad = 0; let badGrow = 0; let total = 0;
  for (const [name, previous] of Object.entries(PREVIOUS)) {
    for (let round = 1; round <= ROUNDS; round++) {
      place(); win.showInactive(); send("commandbar:show"); send("commandbar:opened"); await sleep(250);
      previous(send); await sleep(900);
      send("voice:cancel"); send("voice:state", "idle"); // hide(): endCapture, reset, hide
      log.length = 0; zero = Date.now();
      send("commandbar:reset"); win.hide(); await sleep(HIDDEN_MS);
      const hidden = log.join("; ") || "no resize";
      lines.length = 0; log.length = 0;
      const going = until("GOING"); const done = until("DONE");
      ps.stdin.write(`GO ${CAPTURE_MS} ${pngDir ? join(pngDir, `${name.replace(/\W+/g, "-")}-${round}`) : "-"}\n`);
      await going; await sleep(40); zero = Date.now() - 40;
      log.push(`${Date.now() - zero}ms show at ${size.width}`);
      // The app's order since M41 F1: the show says it is a spoken one, and "recording" is sent at
      // once (VoiceSession.begin), before the microphone is open.
      place(); win.showInactive();
      if (placement !== null) { send("commandbar:show", { listening: true }); send("voice:state", "recording"); }
      else send("commandbar:show");
      send("commandbar:opened"); // last of the moment's messages, as WindowsShell sends it
      const open = new Promise((r) => { micOpen = r; });
      send("voice:start"); await open;
      log.push(`${Date.now() - zero}ms mic open`);
      send("voice:state", "recording");
      await done;
      console.log(`\n== after ${name}, round ${round}: after the hide: ${hidden}; then ${log.join("; ")}`);
      const frames = lines.filter((l) => l.startsWith("F ")).map((l) => l.split(" ").slice(1).map(Number));
      if (round === 1) {
        const at = { "on the notch": [0, 20], "just beside it": [size.width / 2 + 6, 20], "far beside it": [WIDEST / 2 - 10, 20], "just below it": [0, 50] };
        const ours = win.getNativeWindowHandle().readBigInt64LE(0).toString();
        for (const [what, [dx, dy]] of Object.entries(at)) {
          const answered = until("HIT");
          ps.stdin.write(`HIT ${px(workArea.x + workArea.width / 2 + dx)} ${px(workArea.y + dy)}\n`);
          await answered;
          const got = lines.filter((l) => l.startsWith("HIT")).at(-1).slice(4);
          console.log(`   click ${what}: ${got === ours ? "THE NOTCH" : "what is beneath"}`);
        }
      }
      let worst = 0;
      for (const [t, bl, br, tl, tr, ll, lr] of frames) {
        console.log(`   ${String(t).padStart(5)}ms  notch ${bl < 0 ? "none" : `${Math.round((br - bl) / scaleFactor)} wide`} off ${off(bl, br)}   teal off ${off(tl, tr)}   words off ${off(ll, lr)}`);
        if (bl >= 0) worst = Math.max(worst, Math.abs((bl + br) / 2 - mid) / scaleFactor);
      }
      // Then it GROWS: a wide, three-line answer straight after listening.
      lines.length = 0; log.length = 0;
      const growing = until("GOING"); const grown = until("DONE");
      ps.stdin.write(`GO 900 ${pngDir ? join(pngDir, `grow-${name.replace(/\W+/g, "-")}-${round}`) : "-"}\n`);
      await growing; await sleep(40); zero = Date.now() - 40;
      send("voice:cancel"); send("voice:state", "idle"); PREVIOUS["a wide answer"](send);
      await grown;
      let worstGrow = 0; const widths = [];
      for (const l of lines.filter((x) => x.startsWith("F "))) {
        const [, bl, br] = l.split(" ").slice(1).map(Number);
        if (bl < 0) { widths.push("none"); continue; }
        widths.push(Math.round((br - bl) / scaleFactor));
        worstGrow = Math.max(worstGrow, Math.abs((bl + br) / 2 - mid) / scaleFactor);
      }
      console.log(`   growing to an answer: ${log.join("; ")}; widths ${widths.join(" ")}; furthest from the centre: ${Math.round(worstGrow)}`);
      if (worstGrow > 6) badGrow++;
      total++; if (worst > 6) bad++;
      console.log(`   furthest the notch was from the centre: ${Math.round(worst)}`);
      send("voice:cancel"); send("voice:state", "idle"); send("commandbar:reset"); win.hide(); await sleep(300);
    }
  }
  console.log(`\n${bad} of ${total} shows put the notch off centre; ${badGrow} of ${total} grows did`);
  ps.stdin.write("QUIT\n"); await sleep(200); ps.kill();
  rmSync(dir, { recursive: true, force: true });
  app.exit(0);
}).catch((e) => { console.log("ERR", e); app.exit(1); });
