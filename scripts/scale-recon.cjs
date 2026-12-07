// M38 live box 1.7 (finding F6): DOES A BAR-LIKE WINDOW FOLLOW A CHANGE OF WINDOWS' DISPLAY SCALE?
//
//   npx electron scripts/scale-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// Sejal, 2026-12-07: with the app running, she raised the scale and "the bar and contents didn't
// grow". Every size in core/island.ts is in DIP, so the island SHOULD grow with the scale.
//
// FIRST RUN (Sejal, 2026-12-07, 125% to 150%), two plain windows and no handler:
//   - VISIBLE kept its PHYSICAL size: 640x92 DIP at 1.25 became 534x78 DIP at 1.5 (800 px wide
//     either way), so its page shrank to 534 CSS px, narrower than the bar's 560 px card;
//   - HIDDEN kept its DIP size: 640 DIP at 1.5, 960 px wide. It grew.
// The app differs from those two in what this run adds: the bar is focusable, not movable,
// content-protected, and re-placed on `display-metrics-changed` (main.ts, IslandPlacement).
//
// IT SHOWS WINDOWS for as long as it runs, without focus (showInactive), each a card with its name:
//   - RAW-VISIBLE, RAW-HIDDEN: the first run's two, as a baseline;
//   - APP-VISIBLE, APP-HIDDEN: made with the bar's own options, and re-placed on
//     `display-metrics-changed` exactly as IslandPlacement does (640 DIP wide, top centre of the
//     primary work area, 8 DIP down, the height it had);
//   - FIXED-HIDDEN (added with the F6 fix): like APP-HIDDEN, and ALSO placed before every show, as
//     WindowsShell.showWindow now places the bar. After the scale change it should open centred
//     (x 320 at 150% on a 1280-wide work area), where APP-HIDDEN opened at x 373;
//   - the HIDDEN ones are shown once at the start (the bar has been shown before), then stay
//     HIDDEN until the scale changes, and are shown 2 s after it, as the bar is when the hotkey is
//     next pressed. (Until 2026-12-07 they were shown for one second every 6 s, and R.4's first
//     run changed the scale during one of those seconds, so it tested the visible case instead:
//     now no run can.)
// No keys, no clicks, nothing read or written outside this script. It changes NO setting: YOU
// change the scale (Settings → System → Display → Scale) while it runs, then stop it with Ctrl+C
// after about 20 s more. It runs for 3 minutes at most.
//
// Printed: every change in a window's bounds (DIP), the scale its page sees (devicePixelRatio) and
// its page width (innerWidth), sampled every 2 s, and at 0, 100, 500 and 1500 ms after the display
// event, so a re-placement that a later resize undoes shows up. A window that FOLLOWED the change
// to 150% reads 640 wide at devicePixelRatio 1.5; one that did not reads about 534.

const { app, BrowserWindow, screen } = require("electron");

const WIDTH = 640;
const MARGIN = 8;

const page = (name) =>
  "data:text/html;charset=utf-8," +
  encodeURIComponent(
    `<!doctype html><body style="margin:0;background:transparent;font:16px system-ui">` +
      `<div style="margin:8px;width:560px;padding:16px;box-sizing:border-box;background:#fff;border-radius:14px;box-shadow:0 4px 20px #0004">` +
      `${name}: a 560 px card</div></body>`,
  );

// The island's rectangle, as core/island.ts islandBounds computes it (copied: this is a .cjs
// script and cannot import the TypeScript).
function islandRect(height, offset) {
  const area = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(area.x + (area.width - WIDTH) / 2),
    y: Math.round(area.y + MARGIN + offset),
    width: WIDTH,
    height,
  };
}

function make(name, offset, kind) {
  const app = kind === "app" || kind === "fixed";
  const win = new BrowserWindow({
    ...islandRect(90, offset),
    frame: false,
    transparent: true,
    resizable: false,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // The bar's own options (main.ts createCommandBar): movable false, focusable by default.
    ...(app ? { movable: false } : { focusable: false }),
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  if (app) win.setContentProtection(true);
  void win.loadURL(page(name));
  return { name, win, offset, app, fixed: kind === "fixed" };
}

app.whenReady().then(async () => {
  const windows = [
    make("RAW-VISIBLE", 0, "raw"),
    make("RAW-HIDDEN", 100, "raw"),
    make("APP-VISIBLE", 200, "app"),
    make("APP-HIDDEN", 300, "app"),
    make("FIXED-HIDDEN", 400, "fixed"),
  ];
  const visible = (w) => w.name.endsWith("VISIBLE");
  const hiddenOnes = windows.filter((w) => !visible(w));
  await new Promise((r) => setTimeout(r, 800));
  for (const w of windows) w.win.showInactive();
  // The hidden ones have been shown once, as the bar has; from now until the scale changes, hidden.
  await new Promise((r) => setTimeout(r, 1000));
  for (const w of hiddenOnes) w.win.hide();

  const last = new Map();
  const report = (key, value, note = "") => {
    const before = last.get(key);
    const text = JSON.stringify(value);
    if (before !== text) console.log(`${note}${key}: ${text}${before === undefined ? "" : `   (was ${before})`}`);
    last.set(key, text);
  };
  const sample = async (note = "") => {
    const display = screen.getPrimaryDisplay();
    report("display", { scaleFactor: display.scaleFactor, workArea: display.workArea }, note);
    for (const w of windows) {
      if (w.win.isDestroyed()) continue;
      const seen = await w.win.webContents.executeJavaScript(
        "({ devicePixelRatio: window.devicePixelRatio, innerWidth: window.innerWidth })",
      );
      const b = w.win.getBounds();
      report(w.name, { shown: w.win.isVisible(), x: b.x, y: b.y, width: b.width, height: b.height, ...seen }, note);
    }
  };

  screen.on("display-metrics-changed", (_event, display, changed) => {
    const at = Date.now();
    console.log(`EVENT display-metrics-changed: ${changed.join(", ")}, scaleFactor ${display.scaleFactor}`);
    // Which windows were ON SCREEN when the change landed. A run where the HIDDEN ones were mid-show
    // measures the visible case for them, and cannot tell FIXED-HIDDEN from APP-HIDDEN (R.4's first
    // try, 2026-12-07): say so, so the run names its own validity.
    const onScreen = windows.filter((w) => w.win.isVisible()).map((w) => w.name);
    console.log(`  on screen at the change: ${onScreen.join(", ")}`);
    if (onScreen.some((name) => name.endsWith("HIDDEN"))) {
      console.log("  NOTE: the HIDDEN windows were being shown when the scale changed: this run does not test the hidden case. Run it again.");
    }
    // What IslandPlacement.reposition does: the same height, placed on the work area as it is now.
    for (const w of windows) {
      if (!w.app) continue;
      const rect = islandRect(w.win.getBounds().height, w.offset);
      w.win.setBounds(rect);
      console.log(`  re-placed ${w.name} to ${JSON.stringify(rect)}`);
    }
    for (const ms of [0, 100, 500, 1500]) {
      setTimeout(() => void sample(`[+${Date.now() - at} ms] `), ms);
    }
    // 2 s later, the hidden ones are shown, as the hotkey shows the bar: FIXED-HIDDEN placed first,
    // as WindowsShell.showWindow places the bar. Once, however many events one change sends.
    if (showScheduled) return;
    showScheduled = true;
    setTimeout(() => {
      for (const w of hiddenOnes) {
        if (w.fixed) w.win.setBounds(islandRect(w.win.getBounds().height, w.offset));
        w.win.showInactive();
      }
      void sample("[shown after the change] ").then(() => {
        console.log("Done: the line to read is FIXED-HIDDEN against APP-HIDDEN just above. Ctrl+C to stop.");
      });
    }, 2000);
  });
  let showScheduled = false;

  const timer = setInterval(() => void sample(), 2000);
  console.log("Ready. Change Windows' display scale now; Ctrl+C to stop (3 minutes at most).");
  setTimeout(() => {
    clearInterval(timer);
    app.exit(0);
  }, 180_000);
});
