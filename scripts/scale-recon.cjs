// M38 live box 1.7: DOES A BAR-LIKE WINDOW FOLLOW A CHANGE OF WINDOWS' DISPLAY SCALE?
//
//   npx electron scripts/scale-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// Sejal, 2026-12-07: with the app running, she raised the scale and "the bar and contents didn't
// grow". Every size in core/island.ts is in DIP, so the island SHOULD grow with the scale: either
// electron did not pick up the new scale for the bar's window, or something re-sized it with the
// old one. Which, nobody has measured. This measures it.
//
// IT SHOWS TWO SMALL WINDOWS for as long as it runs, without focus, made like the bar
// (transparent, frameless, 640 DIP wide), each drawing a card with its own name:
//   - VISIBLE stays on screen the whole time;
//   - HIDDEN is hidden, and shown for one second every 6 s (as the bar is hidden between
//     presses, and was hidden when the scale changed).
// No keys, no clicks, nothing read or written outside this script. It changes NO setting: YOU
// change the scale (Settings → System → Display → Scale) while it runs, then close it with Ctrl+C
// in its terminal after about 20 s more. It runs for 3 minutes at most.
//
// Every 2 s it prints, for the display and for each window: the scale factor electron reports,
// the window's bounds in DIP, and what its page sees (devicePixelRatio, innerWidth). After a scale
// change from 125% to 150%, a window that FOLLOWED shows devicePixelRatio 1.5 and still 640 wide;
// one that did not keeps 1.25. Any line that changes is printed with what it changed from.

const { app, BrowserWindow, screen } = require("electron");

const page = (name) =>
  "data:text/html;charset=utf-8," +
  encodeURIComponent(
    `<!doctype html><body style="margin:0;background:transparent;font:16px system-ui">` +
      `<div style="margin:8px;padding:16px;background:#fff;border-radius:14px;box-shadow:0 4px 20px #0004">` +
      `${name}: this card is 560 px wide in CSS px</div></body>`,
  );

function make(name, y) {
  const work = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    x: work.x + Math.round((work.width - 640) / 2),
    y: work.y + y,
    width: 640,
    height: 90,
    frame: false,
    transparent: true,
    resizable: false,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  void win.loadURL(page(name));
  return win;
}

app.whenReady().then(async () => {
  const visible = make("VISIBLE", 8);
  const hidden = make("HIDDEN", 110);
  await new Promise((r) => setTimeout(r, 800));
  visible.showInactive();

  screen.on("display-metrics-changed", (_event, display, changed) => {
    console.log(`EVENT display-metrics-changed: ${changed.join(", ")} → scaleFactor ${display.scaleFactor}`);
  });

  const last = new Map();
  const report = (key, value) => {
    const before = last.get(key);
    const text = JSON.stringify(value);
    if (before !== text) console.log(`${key}: ${text}${before === undefined ? "" : `   (was ${before})`}`);
    last.set(key, text);
  };
  const sample = async () => {
    const display = screen.getPrimaryDisplay();
    report("display", { scaleFactor: display.scaleFactor, workArea: display.workArea });
    for (const [name, win] of [["VISIBLE", visible], ["HIDDEN", hidden]]) {
      if (win.isDestroyed()) continue;
      const seen = await win.webContents.executeJavaScript(
        "({ devicePixelRatio: window.devicePixelRatio, innerWidth: window.innerWidth })",
      );
      report(name, { shown: win.isVisible(), bounds: win.getBounds(), ...seen });
    }
  };

  let tick = 0;
  const timer = setInterval(() => {
    tick += 1;
    // The hidden one: shown for a second every 6 s, sampled while shown.
    if (tick % 3 === 0) {
      hidden.showInactive();
      setTimeout(() => void sample().then(() => hidden.hide()), 1000);
    } else {
      void sample();
    }
  }, 2000);
  console.log("Running. Change Windows' display scale now; Ctrl+C to stop (3 minutes at most).");
  setTimeout(() => {
    clearInterval(timer);
    app.exit(0);
  }, 180_000);
});
