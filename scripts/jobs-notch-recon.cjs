// M39a — reconnaissance: the jobs notch and the island at the same place.
//
//   npx electron scripts/jobs-notch-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// WHY THIS EXISTS. M39d moves the status pill's window to the top centre, as a compact notch, and the
// island hides it while the island is shown (the island carries the job's state then). Both are
// always on top, at the same place. Which order of "show the island" and "hide the jobs notch" gives
// no gap (nothing drawn there for a moment) and no overlap (the jobs notch drawn over the island)?
// And the reverse, when the island hides and the jobs notch comes back? Last, COVERED: the jobs
// notch is never hidden, its content changes under the island, and the island goes. Is its new
// picture there at once? (The answer decided M39d: it stays up under the island.)
//
// Hover on a window that cannot take focus is NOT measured here: it is already proven live, since the
// M23 pill (focusable: false) reports mouseenter and mouseleave today (pill/main.ts, onHover). This
// script would need to move the pointer to measure it again, and it moves nothing.
//
// Samples read b (the island's blue), g (the jobs notch's green), r (its red, after a change), k (near black), w (near white),
// m (blue and green mixed: a fade) or . (anything else, usually the desktop).
// A "GAP" is a sample, between the old colour leaving and the new one arriving, where the desktop
// showed through (. or w). "fade, no gap" means only m or k came between, which on two near-black
// shapes does not show. For the delayed orders, an overlap (the jobs notch drawn over the island)
// shows as green after blue in the printed timeline.
//
// Both windows are shown with showInactive. IT CLICKS NOTHING AND PRESSES NOTHING. Expect a green
// (jobs) and a blue (island) shape to swap at the top centre for about fifteen seconds.

const { app, BrowserWindow, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

// --no-occlusion: turn off Chromium's native occlusion tracking, which stops painting a window that
// another window covers. The jobs notch is wholly under the island, so this tests whether that is
// why it comes back blank for a moment.
if (process.argv.includes("--no-occlusion")) {
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
}

const ROUNDS = 6;
const SAMPLE_MS = 650;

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
    if (g > 200 && r < 60 && b < 60) return 'g';
    if (r > 200 && g < 60 && b < 60) return 'r';
    if (r < 40 && g < 40 && b < 40) return 'k';
    if (r > 200 && g > 200 && b > 200) return 'w';
    if (r < 60 && g > 60 && b > 60) return 'm';
    return '.';
  }
  public static string Run(int x, int y, int ms) {
    var sb = new StringBuilder(); var w = Stopwatch.StartNew();
    while (w.ElapsedMilliseconds < ms) { sb.Append(w.ElapsedMilliseconds).Append(':').Append(Read(x, y)).Append(' '); }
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
  [Console]::Out.WriteLine([S]::Run([int]$p[0], [int]$p[1], ${SAMPLE_MS})); [Console]::Out.Flush()
}
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor;
  const work = display.workArea;
  const scratch = mkdtempSync(join(tmpdir(), "va-jobs-notch-"));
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

  // A point inside both: the centre of the compact notch.
  const cx = Math.round((work.x + work.width / 2) * scale);
  const cy = Math.round((work.y + 12) * scale);
  sampler.stdin.write(`${cx} ${cy}\n`);
  console.log(`[recon] sampler: ${await nextLine()}; sampling ${cx},${cy} px (scale ${scale})`);

  const base = {
    show: false,
    frame: false,
    // As the app's island and pill are (main.ts, PillWindow.ts). An opaque window gets Windows' fade on
    // show and hide, which reads as a gap here and is not what the app does; --opaque measures that.
    transparent: !process.argv.includes("--opaque"),
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: { backgroundThrottling: false },
  };
  // The jobs notch, the pill's options (cannot take focus); the island, the bar's.
  const jobs = new BrowserWindow({
    ...base,
    focusable: false,
    backgroundColor: process.argv.includes("--opaque") ? "#00ff00" : "#00000000",
    width: 228,
    height: 28,
    x: Math.round(work.x + (work.width - 228) / 2),
    y: work.y,
  });
  await jobs.loadURL("data:text/html,<body style='margin:0;background:rgb(0,255,0)'></body>");
  const island = new BrowserWindow({
    ...base,
    backgroundColor: process.argv.includes("--opaque") ? "#0000ff" : "#00000000",
    width: 588,
    height: 48,
    x: Math.round(work.x + (work.width - 588) / 2),
    y: work.y,
  });
  await island.loadURL("data:text/html,<body style='margin:0;background:rgb(0,0,255)'></body>");

  const sample = async (act) => {
    sampler.stdin.write("go\n");
    const result = nextLine();
    await sleep(40);
    act();
    return (await result).split(" ").filter(Boolean).map((s) => s.split(":"));
  };
  const describe = (samples) => {
    let out = "";
    let last = null;
    for (const [t, c] of samples) {
      if (c !== last) {
        out += `${c}@${t} `;
        last = c;
      }
    }
    return out.trim();
  };
  const gap = (samples, from, to) => {
    const i = samples.findIndex(([, c]) => c !== from);
    if (i < 0 || samples[samples.length - 1][1] !== to) return "did not end on the new shape";
    // From the first change to the end of the sample: a shape can arrive, vanish and arrive again.
    const between = samples.slice(i).map(([, c]) => c);
    // In the app both shapes are near-black, so a fade between them (m) or a dark frame (k) does not
    // show; the desktop showing through (. or w) does.
    if (between.some((c) => c === "." || c === "w")) return "GAP";
    return between.some((c) => c !== from && c !== to) ? "fade, no gap" : "no gap";
  };

  const orders = {
    "island shown, THEN jobs hidden": () => {
      island.showInactive();
      jobs.hide();
    },
    "jobs hidden, THEN island shown": () => {
      jobs.hide();
      island.showInactive();
    },
    // A shown window takes a few frames to reach the screen, so the one going away waits for it.
    "island shown, jobs hidden 400 ms later": () => {
      island.showInactive();
      setTimeout(() => jobs.hide(), 400);
    },
  };
  const back = {
    "jobs shown, THEN island hidden": () => {
      jobs.showInactive();
      island.hide();
    },
    "island hidden, THEN jobs shown": () => {
      island.hide();
      jobs.showInactive();
    },
    // The jobs notch comes up under the shown island (the island was raised last), then the island goes.
    "jobs shown, island hidden 250 ms later": () => {
      jobs.showInactive();
      setTimeout(() => island.hide(), 250);
    },
  };
  for (const [name, act] of Object.entries(orders)) {
    let gaps = 0;
    for (let round = 1; round <= ROUNDS; round += 1) {
      island.hide();
      jobs.showInactive();
      await sleep(400);
      const samples = await sample(act);
      const g = gap(samples, "g", "b");
      if (g === "GAP") gaps += 1;
      if (round <= 2) console.log(`[recon]   ${name} ${round}: ${describe(samples)} (${g})`);
    }
    console.log(`[recon] TO ISLAND, ${name}: a gap in ${gaps} of ${ROUNDS}`);
  }
  for (const [name, act] of Object.entries(back)) {
    let gaps = 0;
    for (let round = 1; round <= ROUNDS; round += 1) {
      jobs.hide();
      island.showInactive();
      await sleep(400);
      const samples = await sample(act);
      const g = gap(samples, "b", "g");
      if (g === "GAP") gaps += 1;
      if (round <= 2) console.log(`[recon]   ${name} ${round}: ${describe(samples)} (${g})`);
    }
    console.log(`[recon] BACK TO JOBS, ${name}: a gap in ${gaps} of ${ROUNDS}`);
  }

  // COVERED: the jobs notch is never hidden. It stays up, wholly under the island, and its content
  // changes while it is covered (a job finished: green becomes red). Chromium may stop painting a
  // window another one covers, so when the island goes, is the NEW picture there at once, or the old
  // one (g), or nothing (the desktop)? Covered for 3 s, the change made 1 s in, or 30 ms before the
  // island goes.
  const paint = (colour) =>
    jobs.webContents.executeJavaScript(`document.body.style.background='${colour}';true`);
  for (const [name, changeAt] of [
    ["changed 1 s into a 3 s cover", 1000],
    ["changed 30 ms before the island goes", 2970],
  ]) {
    let bad = 0;
    for (let round = 1; round <= ROUNDS; round += 1) {
      island.hide();
      await paint("rgb(0,255,0)");
      jobs.showInactive();
      await sleep(400);
      island.showInactive();
      await sleep(changeAt);
      await paint("rgb(255,0,0)");
      await sleep(3000 - changeAt);
      const samples = await sample(() => island.hide());
      const after = samples.slice(samples.findIndex(([, c]) => c !== "b"));
      const stale = after.some(([, c]) => c === "g");
      const hole = after.some(([, c]) => c === "." || c === "w");
      const ended = samples[samples.length - 1][1] === "r";
      if (stale || hole || !ended) bad += 1;
      if (round <= 2) {
        console.log(
          `[recon]   ${name} ${round}: ${describe(samples)} ` +
            `(${[stale && "OLD PICTURE", hole && "GAP", !ended && "did not end red"].filter(Boolean).join(", ") || "clean"})`,
        );
      }
    }
    console.log(`[recon] COVERED, ${name}: the old picture, a gap or no new picture in ${bad} of ${ROUNDS}`);
  }

  sampler.stdin.write("quit\n");
  jobs.destroy();
  island.destroy();
  rmSync(scratch, { recursive: true, force: true });
  app.exit(0);
});
