// M36 — the REAL screenshot path, end to end, under Electron.
//
//     npm run build   (not needed: this bundles what it tests itself)
//     env -u ELECTRON_RUN_AS_NODE npx electron scripts/screen-talk-recon.cjs
//
// WHAT IT TESTS IS THE SHIPPED CODE, NOT A COPY. src/main/screen/ScreenGrabber.ts and
// src/core/llm/userContent.ts are bundled with esbuild into a scratch file and required from
// there, so the capture below is the exact function main.ts calls at the hotkey.
//
// It puts two windows on the pointer's display, both always-on-top, then captures:
//   MAGENTA — content-protected, as the command bar, pill and overlay are. Must be ABSENT from
//             the frame: this is what lets the capture run while the bar is opening.
//   GREEN   — not protected. Must be PRESENT: the control that proves the frame shows what is on
//             screen, so "no magenta" cannot pass by capturing nothing.
// Then it reports the frame's size, bytes and time, and builds the OpenAI request content from it
// to check exactly one image goes. No model is called.
//
// It FLASHES TWO COLOURED WINDOWS for about two seconds. Exit code 0 means every check passed.
"use strict";

const { app, BrowserWindow, nativeImage, screen } = require("electron");
const { buildSync } = require("esbuild");
const { join } = require("node:path");
const { mkdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");

if (process.env.ELECTRON_RUN_AS_NODE) {
  console.error("ELECTRON_RUN_AS_NODE is set: run with `env -u ELECTRON_RUN_AS_NODE npx electron …`.");
  process.exit(2);
}

const root = join(__dirname, "..");
const scratch = join(tmpdir(), "screen-talk-recon");
mkdirSync(scratch, { recursive: true });

function bundle(entry, name) {
  const outfile = join(scratch, `${name}.cjs`);
  buildSync({
    entryPoints: [join(root, entry)],
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
    outfile,
    logLevel: "error",
  });
  return require(outfile);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// `protect`: "before" sets content protection at creation, before the window is first shown (as
// main.ts, PillWindow and PointerOverlay do); "after" sets it once the window is on screen;
// "never" leaves it off; "shipped" uses the app's own helper (src/main/contentProtection.ts).
let keepOutOfCaptures = null;
function probe(rect, colour, protect) {
  const win = new BrowserWindow({
    ...rect,
    show: false,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: true,
    backgroundColor: colour,
  });
  win.setAlwaysOnTop(true, "screen-saver");
  if (protect === "before") win.setContentProtection(true);
  if (protect === "shipped") keepOutOfCaptures(win);
  return win
    .loadURL(`data:text/html,<body style='margin:0;height:100vh;background:${encodeURIComponent(colour)}'></body>`)
    .then(() => {
      win.showInactive();
      if (protect === "after") win.setContentProtection(true);
      return win;
    });
}

// Pixels of a colour inside a DIP rect, in an image of the whole display.
function count(image, display, rect, test) {
  const size = image.getSize();
  const bitmap = image.toBitmap();
  const sx = size.width / display.bounds.width;
  const sy = size.height / display.bounds.height;
  const left = Math.round((rect.x - display.bounds.x) * sx);
  const top = Math.round((rect.y - display.bounds.y) * sy);
  const right = Math.round((rect.x - display.bounds.x + rect.width) * sx);
  const bottom = Math.round((rect.y - display.bounds.y + rect.height) * sy);
  let hits = 0;
  let area = 0;
  for (let y = Math.max(0, top); y < Math.min(size.height, bottom); y += 1) {
    for (let x = Math.max(0, left); x < Math.min(size.width, right); x += 1) {
      const i = (y * size.width + x) * 4;
      area += 1;
      if (test(bitmap[i + 2], bitmap[i + 1], bitmap[i])) hits += 1;
    }
  }
  return { hits, area, pct: area === 0 ? 0 : (100 * hits) / area };
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const { grabScreen } = bundle("src/main/screen/ScreenGrabber.ts", "grabber");
  const { openAiUserContent } = bundle("src/core/llm/userContent.ts", "userContent");
  ({ keepOutOfCaptures } = bundle("src/main/contentProtection.ts", "contentProtection"));

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const b = display.workArea;
  // Four probes in a row. Magenta is what the app did before M36 (protected at creation, before
  // the first show). Blue is what it does now (the shipped helper), and is hidden and shown AGAIN
  // before the capture, as the bar is on every press.
  const w = Math.max(160, Math.floor((b.width - 200) / 4) - 20);
  const rectAt = (i) => ({ x: b.x + 60 + i * (w + 20), y: b.y + 120, width: w, height: 200 });
  const [magentaRect, yellowRect, blueRect, greenRect] = [0, 1, 2, 3].map(rectAt);
  const magenta = await probe(magentaRect, "#FF00FF", "before");
  const yellow = await probe(yellowRect, "#FFFF00", "after");
  const blue = await probe(blueRect, "#0000FF", "shipped");
  const green = await probe(greenRect, "#00FF00", "never");
  await sleep(500);
  blue.hide();
  await sleep(300);
  blue.showInactive();
  await sleep(900);

  const started = Date.now();
  const shot = await grabScreen();
  const ms = Date.now() - started;
  magenta.destroy();
  yellow.destroy();
  blue.destroy();
  green.destroy();

  check("a screenshot came back", shot !== null);
  if (shot === null) return finish();

  const bytes = Buffer.from(shot.base64, "base64");
  const image = nativeImage.createFromBuffer(bytes);
  writeFileSync(join(scratch, "frame.jpg"), bytes);
  console.log(`      ${shot.width}x${shot.height} ${shot.mime}, ${(bytes.length / 1024).toFixed(0)} KB, ${ms} ms`);
  console.log(`      display ${display.id}: ${display.size.width}x${display.size.height} DIP at ${display.scaleFactor}x`);
  console.log(`      frame written to ${join(scratch, "frame.jpg")}`);

  check("long edge is at most 1280 px", Math.max(shot.width, shot.height) <= 1280, `${Math.max(shot.width, shot.height)}`);
  check("aspect ratio kept", Math.abs(shot.width / shot.height - display.size.width / display.size.height) < 0.02);
  check("captured in under 1.5 s", ms < 1500, `${ms} ms`);
  check("under 400 KB", bytes.length < 400 * 1024, `${(bytes.length / 1024).toFixed(0)} KB`);

  // JPEG at q70 shifts colours a little; these bands are wide on purpose.
  const isMagenta = (r, g, bl) => r > 190 && bl > 190 && g < 80;
  const isYellow = (r, g, bl) => r > 190 && g > 190 && bl < 80;
  const isBlue = (r, g, bl) => bl > 190 && r < 80 && g < 80;
  const isGreen = (r, g, bl) => g > 190 && r < 80 && bl < 80;
  const m = count(image, display, magentaRect, isMagenta);
  const y = count(image, display, yellowRect, isYellow);
  const bl = count(image, display, blueRect, isBlue);
  const g = count(image, display, greenRect, isGreen);
  check("the unprotected (green) window IS in the frame", g.pct > 80, `${g.pct.toFixed(1)}% green`);
  check("protected after showing (yellow) is NOT", y.pct < 1, `${y.pct.toFixed(1)}% yellow`);
  check("the SHIPPED helper, after a hide and re-show (blue), is NOT", bl.pct < 1, `${bl.pct.toFixed(1)}% blue`);
  // Recorded, not required: the Electron behaviour the helper exists for. If this ever reads
  // ~0%, Electron has fixed it and the helper is merely belt and braces.
  console.log(`INFO  protected only BEFORE first show (magenta, the pre-M36 way): ${m.pct.toFixed(1)}% magenta captured`);

  const content = openAiUserContent("what's this?", shot);
  const images = Array.isArray(content) ? content.filter((part) => part.type === "image_url") : [];
  check("the request carries exactly one image", images.length === 1);
  check("and it is this frame", images[0]?.image_url.url === `data:image/jpeg;base64,${shot.base64}`);

  finish();
});

function finish() {
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  app.exit(failed === 0 ? 0 : 1);
}
