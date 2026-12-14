// M41 F1's follow-up: does the JOBS notch (background tasks) flash off centre when its width changes,
// as the main notch did? Its window is centred too, and goes between the full label (308 DIP), the
// icon and a dot (124) and the open list (360).
//
//   npm run build            (or electron-vite build --outDir <dir>)
//   npx electron scripts/jobs-notch-show-recon.cjs [--build=out] [--rounds=6] [--hidden=3000] [--png=<dir>]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// The app's own src/main/pill/PillWindow.ts (bundled here) and the built page, over a plain grey
// window, read from the SCREEN frame by frame (strip-capture.cjs). Content protection is turned off
// on the window, or the capture could not see it. The jobs are made up here: nothing is read from
// memory.db.
//
// For each change it reports every frame whose notch is off centre, and every frame whose width is
// neither the old shape's nor the new one's (a picture clipped by a window of the wrong size).
//
// "top gap": rows of the backdrop between the top edge and the notch while Windows fades it in (its
// opening animation scales the window, so a tall window starts lower). Last, it asks Windows which
// window is on, beside and just below the dot.
//
// IT PRESSES NOTHING, CLICKS NOTHING AND TAKES NO FOCUS. Expect a grey strip and a small notch at
// the top of the primary display for about a minute and a half. Keep the pointer away from it.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const { spawn } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { buildSync } = require("esbuild");
const { CAPTURER } = require("./strip-capture.cjs");

const arg = (name, fallback) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? `--${name}=${fallback}`).slice(name.length + 3);
const buildDir = resolve(arg("build", "out"));
const ROUNDS = Number(arg("rounds", "6"));
const HIDDEN_MS = Number(arg("hidden", "3000"));
const pngDir = arg("png", "") ? resolve(arg("png", "")) : "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const item = (id, title) => ({ id, title, state: "running", detail: "Reading the open email", actions: ["cancel"], service: "gmail" });
const view = (full, expanded = false) => ({
  mode: "running",
  compact: { service: "gmail", word: "Working", tone: "working", spinner: false, more: 1, full },
  pulse: false, expanded, muted: false,
  items: expanded ? [item("a", "Summarize the open email"), item("b", "Draft a reply to Priya")] : [],
  notice: null,
});
const HIDDEN = { ...view(false), mode: "hidden", compact: null };
const FULL = view(true); const DOT = view(false); const LIST = view(true, true);
// What the body (no shoulders) measures in each: the list hangs below the full label.
const BODY = new Map([[FULL, 280], [DOT, 96], [LIST, 280], [HIDDEN, 0]]);
const CHANGES = [
  ["full label to dot", FULL, DOT],
  ["dot to full label", DOT, FULL],
  ["dot to open list", DOT, LIST],
  ["full label to open list", FULL, LIST],
  ["open list to dot", LIST, DOT],
  ["dot, hidden, then full label", DOT, FULL, true],
  ["open list, hidden, then full label", LIST, FULL, true],
];

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  if (pngDir) mkdirSync(pngDir, { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), "jobs-notch-show-"));
  const out = join(dir, "pill.cjs");
  buildSync({ stdin: { contents: 'export { PillWindow } from "./src/main/pill/PillWindow.ts"; export { JOBS_NOTCH_START } from "./src/core/jobs/pill.ts";', resolveDir: join(__dirname, ".."), loader: "ts" }, bundle: true, platform: "node", format: "cjs", outfile: out });
  const { PillWindow, JOBS_NOTCH_START } = require(out);
  const { workArea, scaleFactor } = screen.getPrimaryDisplay();
  const strip = { width: 700, height: 34 };
  const left = Math.round(workArea.x + (workArea.width - strip.width) / 2);
  const back = new BrowserWindow({ x: left, y: workArea.y, width: strip.width, height: 260, show: false, frame: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, backgroundColor: "#808080" });
  await back.loadURL("data:text/html,<body style='background:%23808080'>");
  back.showInactive();

  let made = null;
  let loaded;
  const ready = new Promise((r) => (loaded = r));
  const pill = new PillWindow({
    create: (options) => {
      const win = new BrowserWindow({ ...options, ...JOBS_NOTCH_START, webPreferences: { preload: join(buildDir, "preload/pill.js"), contextIsolation: true, nodeIntegration: false } });
      win.setContentProtection = () => undefined;
      made = win;
      return win;
    },
    load: (win) => win.loadFile(join(buildDir, "renderer/pill.html")).then(() => setTimeout(loaded, 300)),
    workArea: () => screen.getPrimaryDisplay().workArea,
  });
  // As PillController does: the list's measured height comes back as a new view.
  let shown = FULL;
  const show = (next) => { shown = next; pill.render(next); };
  ipcMain.on("pill:height", (_e, height) => { if (shown.expanded) pill.render({ ...shown, contentHeight: height }); });
  show(FULL);
  await ready;

  writeFileSync(join(dir, "cap.ps1"), CAPTURER);
  const ps = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(dir, "cap.ps1")], { windowsHide: true });
  ps.stdin.on("error", () => {});
  ps.stderr.on("data", (d) => console.log("capturer:", String(d).trim()));
  let buffer = ""; let waiting = []; const lines = [];
  ps.stdout.on("data", (d) => {
    buffer += d;
    for (let i; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) {
      const line = buffer.slice(0, i).trim(); lines.push(line);
      waiting = waiting.filter((w) => !(line.startsWith(w.what) && (w.done(), true)));
    }
  });
  const until = (what) => new Promise((done) => waiting.push({ what, done }));
  const px = (v) => Math.round(v * scaleFactor);
  const up = until("READY");
  ps.stdin.write(`INIT ${px(left)} ${px(workArea.y)} ${px(strip.width)} ${px(strip.height)}\n`);
  await up;
  const mid = px(strip.width) / 2;

  let total = 0; let offTotal = 0;
  for (const [name, from, to, viaHidden] of CHANGES) {
    let off = 0; let clipped = 0; let furthest = 0; let gap = 0; let old = 0; let first = [];
    for (let round = 1; round <= ROUNDS; round++) {
      show(from); await sleep(700);
      if (viaHidden) { show(HIDDEN); await sleep(HIDDEN_MS); }
      lines.length = 0;
      const going = until("GOING"); const done = until("DONE");
      ps.stdin.write(`GO 600 ${pngDir ? join(pngDir, `${name.replace(/\W+/g, "-")}-${round}`) : "-"}\n`);
      await going; await sleep(60);
      show(to);
      await done;
      const every = lines.filter((l) => l.startsWith("F ")).map((l) => l.split(" ").slice(1).map(Number));
      gap = Math.max(gap, ...every.map((f) => f[7]));
      const frames = every.filter(([, bl]) => bl >= 0)
        .map(([t, bl, br]) => ({ t, width: Math.round((br - bl + 1) / scaleFactor), off: Math.round(((bl + br) / 2 - mid) / scaleFactor) }));
      const bad = frames.filter((f) => Math.abs(f.off) > 4);
      const odd = frames.filter((f) => Math.abs(f.off) <= 4 && ![BODY.get(from), BODY.get(to)].some((w) => Math.abs(f.width - w) <= 32));
      if (frames.length === 0) console.log(`   NOTE: no notch seen in "${name}" round ${round}; the run must be repeated`);
      if (bad.length) { off++; furthest = Math.max(furthest, ...bad.map((f) => Math.abs(f.off))); if (first.length < 3) first.push(`round ${round}: ${bad.map((f) => `${f.t}ms ${f.width} wide ${f.off > 0 ? "+" : ""}${f.off}`).join(", ")}`); }
      if (odd.length) clipped++;
      if (viaHidden && BODY.get(from) !== BODY.get(to) && frames.some((f) => Math.abs(f.width - BODY.get(from)) <= 32)) old++;
    }
    total += ROUNDS; offTotal += off;
    console.log(`${name}: off centre in ${off} of ${ROUNDS}${off ? `, furthest ${furthest}` : ""}; wrong width but centred in ${clipped}; top gap up to ${gap} px${viaHidden && BODY.get(from) !== BODY.get(to) ? `; old picture first in ${old}` : ""}`);
    for (const line of first) console.log(`   ${line}`);
  }
  console.log(`\n${offTotal} of ${total} changes put the jobs notch off centre`);
  show(DOT); await sleep(700);
  // "just below it" (M42a): Electron 45 makes no window shorter than 38 DIP, and the notch is 34 tall.
  for (const [what, dx, dy] of [["on the dot", 0, 16], ["just beside it", 124 / 2 + 6, 16], ["far beside it", 170, 16], ["just below it", 0, 36.5]]) {
    const answered = until("HIT");
    ps.stdin.write(`HIT ${px(workArea.x + workArea.width / 2 + dx)} ${px(workArea.y + dy)}\n`);
    await answered;
    const got = lines.filter((l) => l.startsWith("HIT")).at(-1).slice(4);
    console.log(`click ${what}: ${got === made.getNativeWindowHandle().readBigInt64LE(0).toString() ? "THE JOBS NOTCH" : "what is beneath"}`);
  }
  ps.stdin.write("QUIT\n"); await sleep(200); ps.kill();
  pill.dispose(); rmSync(dir, { recursive: true, force: true });
  app.exit(0);
}).catch((e) => { console.log("ERR", e); app.exit(1); });
