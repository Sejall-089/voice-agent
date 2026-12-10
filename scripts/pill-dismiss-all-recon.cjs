// M27: "Dismiss all" on the REAL pill page, in a real window — is it drawn in the same row as
// the chime toggle, can it be SEEN and CLICKED with the list at its top and scrolled to its
// bottom (four rows pass the panel's height ceiling, so the list scrolls), and does pressing it
// reach main as `pill:dismiss-all` with no arguments? Ends with one PASS or FAIL line.
//
// History: first written for a foot under the last row, where it found the button scrolled out
// of reach; the foot was made sticky. Then the button moved beside the chime toggle, whose row
// it found scrolled out of reach after 21 px; that row is now sticky instead.
//
// M39 live pass 2 (P11, Sejal, 2026-12-10): the scroll bar's ends stuck out past the panel's
// rounded corners. A CORNERS line now reads the picture itself: in the strip where the bar runs,
// inside each rounded corner's height, it finds the longest run of the thumb's colour down the
// bar. With the list at its top the thumb is at the top corner, scrolled to the bottom at the
// bottom one. Under 4 px is a pass (the panel's border, the same colour, crosses in 1-2 px).
// Measured 2026-12-10: the CSS as it was ran the thumb into both corners; the fix leaves neither.
//
//   npm run build            (or: npx electron-vite build --outDir <dir>, and pass <dir>)
//   npx electron scripts/pill-dismiss-all-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS A SMALL WINDOW AT THE TOP CENTRE for a few seconds (the jobs notch's list, M39d;
// until then the pill at the bottom right). It does NOT move the pointer or
// type: the button is pressed with a DOM click(), which proves the page -> preload -> main wiring
// and nothing about a physical click on a window that cannot take focus. That part was measured
// for row buttons by scripts/pill-render-recon.cjs (M23) and is left to the live checklist.
//
// It plays main's part of the height round trip (pill:height -> resize), as main.ts does.

const { app, BrowserWindow, ipcMain, screen } = require("electron");
const { existsSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const buildDir = resolve(process.argv[2] ?? "out");
const pngDir = process.argv[3] ? resolve(process.argv[3]) : null;

// src/main/pill/PillWindow.ts — PILL_WINDOW_OPTIONS, verbatim.
const PILL_WINDOW_OPTIONS = {
  show: false,
  frame: false,
  transparent: true,
  resizable: false,
  movable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  focusable: false,
  skipTaskbar: true,
  hasShadow: false,
  alwaysOnTop: true,
};

// M39d: core/jobs/pillView.ts's shape (compact, each row's service, ended rows [open, dismiss]).
const VIEW = {
  mode: "failed",
  compact: { service: "linear", word: "Didn't work", tone: "red", spinner: false, more: 5, full: true },
  pulse: false,
  expanded: true,
  muted: false,
  dismissAll: true,
  items: [
    { id: "job-failed", title: "file this bug in Linear", state: "failed", detail: "Linear said no.", actions: ["open", "dismiss"], service: "linear" },
    { id: "job-running", title: "summarize these notes", state: "running", detail: "Summarizing", actions: ["cancel"], service: "app" },
    { id: "job-done-1", title: "summarize the thread", state: "done", detail: "A short summary of the thread.", actions: ["open", "dismiss"], service: "app" },
    { id: "job-done-2", title: "what's on today", state: "done", detail: "Two meetings: 10:00 and 15:30.", actions: ["open", "dismiss"], service: "calendar" },
    // Eight rows, so the list is sure to pass the 440 px ceiling and scroll: a list that does not
    // scroll proves nothing here (six came to 426 px with M39d's rows).
    { id: "job-done-3", title: "recall the wifi password", state: "done", detail: "It's on the fridge.", actions: ["open", "dismiss"], service: "app" },
    { id: "job-expired", title: "post the notes to #fun", state: "expired", detail: "Expired — nobody answered, so it was not run.", actions: ["open", "dismiss"], service: "slack" },
    { id: "job-done-4", title: "draft a reply to Sam", state: "done", detail: "Drafted.", actions: ["open", "dismiss"], service: "gmail" },
    { id: "job-done-5", title: "add this to my notes page", state: "done", detail: "Added.", actions: ["open", "dismiss"], service: "notion" },
  ],
};
// core/jobs/pill.ts, copied (keep in step): JOBS_LIST_WIDTH and JOBS_MAX_HEIGHT.
const WIDTH = 360;
const MAX_HEIGHT = 440;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Pixels the thumb's colour inside the rounded corner at the list's top or bottom edge, in the
// bar's strip at its right. The thumb's colour is read from the picture, not from CSS (a first
// version compared against --line and was blind: the colour on screen is not the variable's).
// It is the commonest opaque colour, other than the panel's own, down the middle of the strip,
// between the corners. `box` is in page pixels; the picture may be scaled.
function thumbInCorner(image, box, where) {
  const size = image.getSize();
  const scale = size.width / box.viewport;
  const bitmap = image.toBitmap(); // BGRA
  const at = (x, y) => {
    const i = (Math.round(y) * size.width + Math.round(x)) * 4;
    return [bitmap[i + 2], bitmap[i + 1], bitmap[i], bitmap[i + 3]];
  };
  const near = (a, b) => Math.abs(a[0] - b[0]) <= 8 && Math.abs(a[1] - b[1]) <= 8 && Math.abs(a[2] - b[2]) <= 8;
  const panel = at((box.right - 40) * scale, ((box.top + box.bottom) / 2) * scale);
  const counts = new Map();
  for (let y = (box.top + box.radius) * scale; y < (box.bottom - box.radius) * scale; y += 1) {
    const p = at((box.right - 5) * scale, y);
    if (p[3] < 250 || near(p, panel)) continue;
    const key = p.slice(0, 3).join(",");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (counts.size === 0) return { count: -1, thumb: null };
  const thumb = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
  // The longest unbroken run of thumb colour down the middle of the bar's strip, inside the corner.
  // The panel's own 1px border is the same colour and curves through the corner, but crosses that
  // column in a pixel or two; the thumb runs down it.
  const y0 = Math.round((where === "top" ? box.top : box.bottom - box.radius) * scale);
  const y1 = Math.round((where === "top" ? box.top + box.radius : box.bottom) * scale);
  let count = 0, run = 0;
  for (let y = Math.max(0, y0); y < Math.min(size.height, y1); y += 1) {
    const p = at((box.right - 5) * scale, y);
    run = p[3] >= 250 && near(p, thumb) ? run + 1 : 0;
    count = Math.max(count, run);
  }
  return { count, thumb };
}

app.whenReady().then(async () => {
  const preload = join(buildDir, "preload", "pill.js");
  const page = join(buildDir, "renderer", "pill.html");
  if (!existsSync(preload) || !existsSync(page)) {
    console.log(`[recon] no build at ${buildDir} (need preload/pill.js and renderer/pill.html) - run npm run build`);
    app.exit(1);
    return;
  }

  const received = [];
  let height = null;
  ipcMain.on("pill:dismiss-all", (_e, ...args) => received.push(`dismiss-all(${args.length} args)`));
  ipcMain.on("pill:action", (_e, id, action) => received.push(`action(${id}, ${action})`));
  ipcMain.on("pill:height", (_e, h) => (height = h));

  const { workArea } = screen.getPrimaryDisplay();
  // M39d: against the work area's top edge, centred (core/jobs/pill.ts jobsNotchBounds).
  const place = (win, width, h) =>
    win.setBounds({ x: Math.round(workArea.x + (workArea.width - width) / 2), y: workArea.y, width, height: h });

  const win = new BrowserWindow({
    ...PILL_WINDOW_OPTIONS,
    width: WIDTH,
    height: MAX_HEIGHT,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  win.setContentProtection(true);
  await win.loadFile(page);
  const dom = (js) => win.webContents.executeJavaScript(js);

  place(win, WIDTH, MAX_HEIGHT);
  win.webContents.send("pill:view", VIEW);
  win.showInactive();
  for (let waited = 0; height === null && waited < 2_000; waited += 50) await sleep(50);
  console.log(`[recon] page measured the open list at ${height} px`);
  if (height !== null) {
    place(win, WIDTH, Math.min(MAX_HEIGHT, height));
    win.webContents.send("pill:view", { ...VIEW, contentHeight: height });
    await sleep(400);
  }

  // Can each button be SEEN and CLICKED where it is? Visible means inside the list's own box,
  // which clips what it scrolls, not merely inside the window: a button scrolled out of the list
  // is still "in" the window. Clickable means a click at its centre is delivered to it, not to
  // a row scrolled over it. Asked at the top of the list and again scrolled to the bottom.
  const reach = (selector) =>
    dom(`(() => {
      const list = document.querySelector('.list'), button = document.querySelector(${JSON.stringify(selector)});
      if (button === null) return { present: false, visible: false, hit: false };
      const b = button.getBoundingClientRect(), l = list.getBoundingClientRect();
      const visible = b.top >= l.top && b.bottom <= l.bottom && b.left >= l.left && b.right <= l.right;
      const hit = button.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      return { present: true, visible, hit };
    })()`);
  const scrollTo = (where) =>
    dom(`(() => { const l = document.querySelector('.list'); l.scrollTop = ${where === "bottom" ? "l.scrollHeight" : "0"}; return l.scrollTop; })()`);

  const layout = await dom(`(() => {
    const list = document.querySelector('.list'), button = document.querySelector('.dismiss-all'), mute = document.querySelector('.mute');
    return {
      sameRowAsChime: button !== null && mute !== null && button.closest('.header') !== null && button.closest('.header') === mute.closest('.header'),
      listScrolls: list.scrollHeight > list.clientHeight,
      buttons: [...document.querySelectorAll('button')].map((n) => n.textContent),
    };
  })()`);
  console.log(`[recon] window ${JSON.stringify(win.getBounds())}  list scrolls: ${layout.listScrolls}`);
  console.log(`[recon] "Clear all" in the same row as the chime bell: ${layout.sameRowAsChime}`);
  console.log(`[recon] every button drawn: ${JSON.stringify(layout.buttons)}`);
  let reachable = layout.listScrolls;
  const corners = [];
  for (const where of ["top", "bottom"]) {
    const scrolled = await scrollTo(where);
    await sleep(150);
    for (const selector of [".mute", ".dismiss-all"]) {
      const r = await reach(selector);
      if (selector === ".dismiss-all") reachable = reachable && r.present && r.visible && r.hit;
      console.log(`[recon] scrolled to the ${where} (scrollTop ${scrolled}): ${selector} visible=${r.visible} click-at-centre-hits-it=${r.hit}`);
    }
    const shot = await win.webContents.capturePage();
    if (pngDir !== null) writeFileSync(join(pngDir, `pill-dismiss-all-${where}.png`), shot.toPNG());
    const box = await dom(`(() => {
      const list = document.querySelector('.list'), r = list.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, right: r.right, radius: parseFloat(getComputedStyle(list).borderTopRightRadius), viewport: innerWidth };
    })()`);
    const { count: inCorner, thumb } = thumbInCorner(shot, box, where);
    corners.push(inCorner);
    console.log(`[recon] CORNERS scrolled to the ${where}: ${inCorner} px, the longest run of thumb colour (rgb ${thumb}) down the bar inside the rounded ${where} corner (under 4 = only the border crosses it; -1 = no thumb found, which proves nothing)`);
  }
  console.log(`[recon] CORNERS ${corners.every((n) => n >= 0 && n < 4) ? "PASS" : "FAIL"}: the scroll bar stays inside the panel's rounded corners${layout.listScrolls ? "" : " (the list did not scroll, so this proves nothing)"}`);
  console.log(`[recon] ${reachable ? "PASS" : "FAIL"}: "Clear all" visible and clickable with the list at its top AND scrolled to its bottom${layout.listScrolls ? "" : " (the list did not scroll, so this proves nothing)"}`);

  await dom(`document.querySelector('.dismiss-all').click()`);
  await sleep(300);
  console.log(`[recon] after pressing it, main received: ${JSON.stringify(received)}`);

  // M39d: the window FITS two rows, from main's first estimate (core/jobs/pill.ts jobsNotchSize:
  // 34 + 6 + 48 + 72 a row). A list that stretched to the window measured the window, so it could
  // never shrink: the window must end at the list's last row, with nothing empty under it.
  const TWO = { ...VIEW, items: VIEW.items.slice(0, 2) };
  const estimate = 34 + 6 + 48 + 2 * 72;
  height = null;
  place(win, WIDTH, estimate);
  win.webContents.send("pill:view", TWO);
  for (let waited = 0; height === null && waited < 2_000; waited += 50) await sleep(50);
  if (height !== null) {
    place(win, WIDTH, Math.min(MAX_HEIGHT, height));
    win.webContents.send("pill:view", { ...TWO, contentHeight: height });
    await sleep(400);
  }
  const fit = await dom(`(() => {
    const list = document.querySelector('.list'), rows = [...document.querySelectorAll('.row')];
    const last = rows[rows.length - 1].getBoundingClientRect(), l = list.getBoundingClientRect();
    return { emptyUnderLastRow: Math.round(l.bottom - last.bottom), listBottom: Math.round(l.bottom), page: innerHeight };
  })()`);
  const fits = height !== null && height < estimate && fit.emptyUnderLastRow <= 12 && fit.page - fit.listBottom <= 1;
  console.log(
    `[recon] ${fits ? "PASS" : "FAIL"}: two rows from the ${estimate} px estimate measured ${height} px; ` +
      `${fit.emptyUnderLastRow} px under the last row (the list's padding), list ends ${fit.page - fit.listBottom} px above the window's bottom`,
  );
  if (pngDir !== null) writeFileSync(join(pngDir, "pill-dismiss-all-two-rows.png"), (await win.webContents.capturePage()).toPNG());

  // Not offered: no button.
  win.webContents.send("pill:view", { ...VIEW, dismissAll: undefined });
  await sleep(300);
  console.log(`[recon] view without dismissAll: button present = ${await dom("document.querySelector('.dismiss-all') !== null")}`);
  app.exit(0);
});
