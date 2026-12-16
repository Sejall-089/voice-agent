// M44a recon (docs/M44-plan.md, "Recon before fixtures"): in "Show me", the run waits for YOUR press inside the
// marker's box and only then goes on. This checks, with the SHIPPED WindowsPointerWatcher (the PowerShell host polling
// GetAsyncKeyState, src/main/shell/WindowsPointerWatcher.ts) and a window made the way the marker's is
// (src/main/screen/PointerOverlay.ts: transparent, click-through, never focused, topmost at "screen-saver"):
//   1. Is each of your presses seen with the overlay up?
//   2. In which frame does the watcher report the point: DIP (what Electron's windows use) or native pixels (what
//      UI Automation's rects use)? The answer decides how M44c compares a press with a control's rect. The ground truth
//      is the click itself, as the window beneath receives it (its screenX/screenY, in DIP).
//   3. Does a press inside the box pass THROUGH the overlay to the window beneath, as it must (the person is clicking
//      the real control)?
//   4. Inside or outside: does "inside the box" decided from the watcher's point agree with where you clicked?
//
//   node scripts/ask-recon/run.mjs task-press
//
// IT SENDS NO KEYS AND MOVES NO MOUSE. It opens two windows of its own in the middle of the primary display: a grey
// "beneath" window (an ordinary window, which takes focus when you click it) and the click-through overlay drawing one
// box over it. YOU click: 5 times inside the box, then 5 times in the grey window outside the box. It closes after 10
// presses or 90 s. Nothing else is read: the watcher reports mouse buttons and the pointer only, never a key.
//
// A RUN AT 100% DISPLAY SCALE CANNOT TELL DIP FROM NATIVE (they are the same numbers), and says so at the end: run it
// again at 125% or 150% (Settings > System > Display > Scale) for question 2.
import { app, BrowserWindow, screen } from "electron";
import { WindowsPointerWatcher } from "../../src/main/shell/WindowsPointerWatcher.ts";
import type { PointerPoint } from "../../src/main/shell/PointerPressSource.ts";

const log = (line: string): void => console.log(`[recon] ${line}`);
const PRESSES = 10;
const LIMIT_MS = 90_000;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const inside = (p: PointerPoint, r: Rect): boolean => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;

// The grey window beneath. Each click is reported on the console with the browser's own screen point (DIP).
const BENEATH_PAGE = `<!doctype html><html><body style="margin:0;background:#9aa0a6;font:16px Segoe UI;color:#111;height:100vh">
<div style="padding:12px">The window beneath. Click inside the red box 5 times, then here (outside it) 5 times.</div>
<script>document.addEventListener("mousedown", e => console.log("CLICK " + e.screenX + " " + e.screenY));</script>
</body></html>`;

function overlayPage(box: Rect, origin: Rect): string {
  const left = box.x - origin.x;
  const top = box.y - origin.y;
  return `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">
<div style="position:absolute;left:${left}px;top:${top}px;width:${box.width}px;height:${box.height}px;border:3px solid #e8453c;box-sizing:border-box;border-radius:6px"></div>
</body></html>`;
}

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const scale = display.scaleFactor;
  const beneathRect: Rect = {
    x: Math.round(area.x + area.width / 2 - 320),
    y: Math.round(area.y + area.height / 2 - 200),
    width: 640,
    height: 400,
  };
  // The box, in DIP, in the middle of the window beneath.
  const box: Rect = { x: beneathRect.x + 200, y: beneathRect.y + 150, width: 240, height: 100 };
  const boxNative = screen.dipToScreenRect(null, box);
  log(`display scale ${scale}; box in DIP ${JSON.stringify(box)}, in native px ${JSON.stringify(boxNative)}`);

  const beneath = new BrowserWindow({ ...beneathRect, frame: false, resizable: false, show: false, skipTaskbar: true });
  const clicks: PointerPoint[] = [];
  beneath.webContents.on("console-message", (_event, _level, message) => {
    const match = /^CLICK (-?\d+) (-?\d+)$/.exec(message);
    if (match) clicks.push({ x: Number(match[1]), y: Number(match[2]) });
  });
  await beneath.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(BENEATH_PAGE)}`);
  beneath.show();

  // The overlay, as PointerOverlay makes the marker's window.
  const overlay = new BrowserWindow({
    ...area,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setIgnoreMouseEvents(true, { forward: true });
  await overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(overlayPage(box, area))}`);
  overlay.showInactive();

  const watcher = new WindowsPointerWatcher();
  const started = Date.now();
  await watcher.prepare();
  log(`watcher ready in ${Date.now() - started} ms. Click inside the red box 5 times, then outside it (in the grey window) 5 times.`);

  const presses: { point: PointerPoint; at: number }[] = [];
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, LIMIT_MS);
    watcher.watch((point) => {
      presses.push({ point, at: Date.now() });
      const n = presses.length;
      log(`press ${n}: watcher point (${point.x}, ${point.y}); inside the box as DIP: ${inside(point, box)}, as native: ${inside(point, boxNative)}`);
      if (n >= PRESSES) {
        clearTimeout(timer);
        setTimeout(resolve, 500); // let the last click's console line arrive
      }
    });
  });
  watcher.stop();
  watcher.dispose();

  log("");
  log(`--- ${presses.length} presses seen by the watcher; ${clicks.length} clicks reached the window beneath`);
  const pairs = Math.min(presses.length, clicks.length);
  let asDip = 0;
  let asNative = 0;
  for (let i = 0; i < pairs; i++) {
    const p = presses[i]!.point;
    const c = clicks[i]!;
    const cNative = screen.dipToScreenPoint(c);
    const dDip = Math.max(Math.abs(p.x - c.x), Math.abs(p.y - c.y));
    const dNative = Math.max(Math.abs(p.x - cNative.x), Math.abs(p.y - cNative.y));
    if (dDip <= 2) asDip++;
    if (dNative <= 2) asNative++;
    log(
      `  ${i + 1}: watcher (${p.x}, ${p.y}); the click as DIP (${c.x}, ${c.y}), as native (${cNative.x}, ${cNative.y}); ` +
        `off by ${dDip} (DIP) / ${dNative} (native); in the box (from the click): ${inside(c, box)}`,
    );
  }
  log(`  the watcher's point matched the click within 2 px: as DIP ${asDip} of ${pairs}, as native ${asNative} of ${pairs}`);
  log(`  passed through the overlay to the window beneath: ${clicks.length} of ${presses.length}`);
  const insideCount = presses.filter((p) => inside(p.point, scale === 1 ? box : asNative > asDip ? boxNative : box)).length;
  log(`  presses inside the box (in the frame that matched): ${insideCount} (you were asked for 5)`);
  if (scale === 1) {
    log("  NOTE: the display scale is 100%, so DIP and native are the same numbers and question 2 is NOT answered.");
    log("        Run again at 125% or 150% (Settings > System > Display > Scale).");
  }
  if (clicks.length !== presses.length) {
    log("  NOTE: presses and clicks differ in number, so the pairs above may be misaligned: read the press lines.");
  }
  overlay.destroy();
  beneath.destroy();
  app.quit();
});
