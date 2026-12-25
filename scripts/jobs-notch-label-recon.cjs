// M39d: the REAL jobs-notch page, in a real window, drawing every word the compact notch can say:
// does each one fit, whole, in the notch's fixed width, with its icon, its spinner and a "+N"?
// (It replaces scripts/pill-label-recon.cjs, which measured M27's status-pill label. M39d removed
// that label and its measuring round trip; the M27 records that name the old script stay as
// written.)
//
//   npm run build            (or: npx electron-vite build --outDir <dir> while `npm run dev` runs)
//   npx electron scripts/jobs-notch-label-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS A SMALL WINDOW AT THE TOP CENTRE for a few seconds. It does NOT move the pointer, click
// or type. Nothing is sent anywhere: main is a recorder here.
//
// WHY THIS EXISTS. render.test.ts proves the page puts the word, the icon and the "+N" in the
// notch, under jsdom, which does no layout: it cannot say whether "Stopped partway" plus a logo
// plus "+12" fits in 280 px in the real font, or is cut with an ellipsis. Only Chromium can.
//
// The sizes are core/jobs/pill.ts's, copied (keep in step): JOBS_NOTCH_FULL_WIDTH 280 and
// JOBS_NOTCH_DOT_WIDTH 96, JOBS_NOTCH_HEIGHT 34; the window is the shape plus a 14 px shoulder
// each side (core/notch/shape.ts windowSizeFor). The words are wordOf's and VERB_OF's.

const { app, BrowserWindow, screen } = require("electron");
const { existsSync, mkdirSync, writeFileSync } = require("node:fs");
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

const SHOULDER = 14;
const HEIGHT = 34;
const FULL = 280 + 2 * SHOULDER;
const DOT = 96 + 2 * SHOULDER;

// Every word the compact notch can say (core/jobs/pill.ts wordOf and VERB_OF), with its tone.
const WORDS = [
  { word: "Needs your OK", tone: "amber", spinner: false, mode: "needs-you" },
  { word: "Needs you", tone: "amber", spinner: false, mode: "needs-you" },
  { word: "Summarizing", tone: "working", spinner: true, mode: "running" },
  { word: "Cancelling", tone: "working", spinner: true, mode: "running" },
  { word: "Drafting", tone: "working", spinner: true, mode: "running" },
  { word: "Creating", tone: "working", spinner: true, mode: "running" },
  { word: "Queued", tone: "working", spinner: false, mode: "running" },
  { word: "Answer ready", tone: "blue", spinner: false, mode: "done" },
  // M47: her own words, so the longest is cut with "…" by the page. Everything else must still fit beside it.
  { word: "Routine: tell me the news", tone: "blue", spinner: false, mode: "done" },
  { word: "Routine: find the top AI news and post it to the social channel for everyone", tone: "blue", spinner: false, mode: "done", mayCut: true },
  { word: "Didn't work", tone: "red", spinner: false, mode: "failed" },
  { word: "Stopped partway", tone: "red", spinner: false, mode: "failed" },
  { word: "Interrupted", tone: "red", spinner: false, mode: "failed" },
  { word: "Expired", tone: "red", spinner: false, mode: "failed" },
];
// The widest logo (a bundled SVG) and the drawn ones (pointing, app); "+N" none, one digit, two.
const SERVICES = ["gmail", "pointing", "app"];
const MORE = [0, 3, 12];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const preload = join(buildDir, "preload", "pill.js");
  const page = join(buildDir, "renderer", "pill.html");
  if (!existsSync(preload) || !existsSync(page)) {
    console.log(`[recon] no build at ${buildDir} (need preload/pill.js and renderer/pill.html) - run npm run build`);
    app.exit(1);
    return;
  }
  if (pngDir !== null) mkdirSync(pngDir, { recursive: true });

  const { workArea } = screen.getPrimaryDisplay();
  const place = (win, width) =>
    win.setBounds({ x: Math.round(workArea.x + (workArea.width - width) / 2), y: workArea.y, width, height: HEIGHT });

  const win = new BrowserWindow({
    ...PILL_WINDOW_OPTIONS,
    width: FULL,
    height: HEIGHT,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  win.setContentProtection(true);
  await win.loadFile(page);
  const dom = (js) => win.webContents.executeJavaScript(js);

  let cut = 0;
  let cases = 0;
  for (const full of [true, false]) {
    place(win, full ? FULL : DOT);
    win.showInactive();
    for (const w of WORDS) {
      for (const service of SERVICES) {
        for (const more of full ? MORE : [0]) {
          const view = {
            mode: w.mode,
            compact: { service, word: w.word, tone: w.tone, spinner: w.spinner, more, full },
            pulse: false,
            expanded: false,
            muted: false,
            items: [],
          };
          win.webContents.send("pill:view", view);
          await sleep(120);
          const read = await dom(`(() => {
            const notch = document.querySelector('.notch'), content = document.querySelector('.notch-content');
            const word = document.querySelector('.notch-content .word');
            const nb = notch.getBoundingClientRect(), cb = content.getBoundingClientRect();
            const kids = [...content.children].map((k) => k.getBoundingClientRect());
            const right = kids.length ? Math.max(...kids.map((k) => k.right)) : cb.left;
            const left = kids.length ? Math.min(...kids.map((k) => k.left)) : cb.right;
            return {
              text: word ? word.textContent : null,
              wordCut: word ? word.scrollWidth > word.clientWidth : false,
              contentOverflow: content.scrollWidth > content.clientWidth + 1,
              outsideBody: left < nb.left + ${SHOULDER} - 0.5 || right > nb.right - ${SHOULDER} + 0.5,
              notch: Math.round(nb.width), page: document.documentElement.clientWidth,
              dot: document.querySelector('.notch-content .dot') !== null,
            };
          })()`);
          cases += 1;
          const bad = (read.wordCut && w.mayCut !== true) || read.contentOverflow || read.outsideBody;
          if (bad) cut += 1;
          console.log(
            `[recon] ${bad ? "BAD " : "ok  "} ${full ? "full  " : "folded"} ${JSON.stringify(w.word).padEnd(18)} ${service.padEnd(8)} +${more}: ` +
              `word=${JSON.stringify(read.text)} cut=${read.wordCut} overflow=${read.contentOverflow} outsideBody=${read.outsideBody} ` +
              `notch=${read.notch} page=${read.page}${full ? "" : ` dot=${read.dot}`}`,
          );
          if (pngDir !== null && service === "gmail" && (more === 12 || !full)) {
            const image = await win.webContents.capturePage();
            writeFileSync(join(pngDir, `jobs-notch-${full ? "full" : "folded"}-${w.word.replace(/\W+/g, "-")}.png`), image.toPNG());
          }
        }
      }
    }
  }
  console.log(`[recon] ${cut === 0 ? "PASS" : "FAIL"}: ${cases - cut} of ${cases} drawn whole`);
  app.exit(cut === 0 ? 0 : 1);
});
