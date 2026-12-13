// M39b: THE NOTCH AS DRAWN — the built command bar page, its real preload, in a real window at the
// top centre of the primary work area, with a stand-in main that answers the page's size reports
// the way IslandPlacement does (M41 F1: a fixed window whose outline takes the size, centred).
//
//   npm run build            (or electron-vite build --outDir <dir>)
//   npx electron scripts/notch-page-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS A WINDOW FOR ABOUT FORTY SECONDS (every state, in light and then dark mode), without
// focus (showInactive). No mouse, no keys, no microphone: main sends each state over the app's own
// channels. Nothing is read from or written to memory.db; nothing is sent anywhere.
//
// WHY THIS EXISTS (CLAUDE.md M16.11, and "a page's frame is not the screen's frame"): jsdom does
// no layout, so CommandBar.test.tsx cannot say that each state's notch is the size it should be,
// that the WINDOW ends up exactly the size of what is drawn (M39a: a transparent pixel inside the
// window takes the click), that it grows before a shape grows and shrinks only after a shape has
// shrunk, that a long answer rolls in three lines and opens on a click, or what any of it looks
// like. With a png dir it saves a picture of every state for a person.
//
// M39i (updated, not yet run): the width follows the content (F1), the light sheet is gone (F7),
// the bottom anchor is gone and the island folds over a marker instead (F5), and reading the
// window for pointing is the pointer icon (F4). Each is checked below.
//
// Checked per state, after the morph has settled:
//   SIZE   the window's size equals the drawing's (to the pixel), and the shape's width is inside
//          the state's range (core/notch/shape.ts NOTCH_WIDTH_RANGE, plus the shoulders); every
//          width is printed, so a person can see the listening notch is narrow;
//   FIT    nothing drawn is cut off: the content fits the body (or the body scrolls at its ceiling);
//   COLOUR the notch is #0b0b0b in light and dark mode alike.
// M39c adds dictation's states (Ctrl+M into another app), each also checked for a line that is
// not cut off (DICTATION LINE).
// And across changes: GROW the first report after a change to a bigger state is already the
// final (or a bigger) size; SHRINK the window is not made smaller until the morph has had its time.
const { app, BrowserWindow, ipcMain, nativeTheme, screen } = require("electron");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
app.commandLine.appendSwitch("mute-audio");
const buildDir = resolve(process.argv[2] ?? "out");
const pngDir = process.argv[3] ? resolve(process.argv[3]) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MORPH_MS = 380;
const SHOULDER = 14;
// core/notch/shape.ts NOTCH_WIDTH_RANGE (copied: a .cjs script cannot import TypeScript).
const RANGE = {
  typing: [360, 560], listening: [160, 560], thinking: [160, 560], answer: [200, 560], ask: [360, 560],
  steps: [300, 520], status: [200, 560], error: [240, 520], cantDo: [240, 520], notSetUp: [300, 560],
  firstRun: [300, 560], stopped: [360, 560], dictation: [240, 520], waiting: [200, 520],
};
const LINE = 22; // core/notch/view.ts ANSWER_LINE_HEIGHT

const LONG = [
  "Priya wants to move Friday's design review, and needs an answer by tomorrow.",
  "The new time is Monday at 10, same room, for 45 minutes.",
  "She asks for the revised mockups by Sunday evening, so the team can read them first.",
  "Two people can't make Monday and will send notes instead.",
  "- **Arjun** says the API work is done but the docs are not.",
  "- Meera wants a decision by tomorrow noon.",
  "- Nobody has replied about the budget line yet.",
  "https://github.com/example-user/example-repo/issues/3",
].join("\n");
const VERY_LONG = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a very long answer, which the notch must scroll once opened.`).join("\n");

const echo = (text, look = { kind: "answer" }, extra = {}) => ({ text, look, willSpeak: false, button: null, ...extra });

const STATES = [
  ["typing", (send) => send("commandbar:show")],
  ["listening", (send) => send("voice:state", "recording")],
  ["stopped", (send) => send("voice:state", "stopped")],
  ["thinking", (send) => { send("voice:state", "idle", "where do I change the font in Notepad?"); send("commandbar:thinking", true); }],
  ["status", (send) => send("commandbar:status", "Reading the open email and drafting a reply…")],
  // M39i (F4): reading the window for pointing is the pointer icon, as thinking.
  ["reading", (send) => send("commandbar:status", "Checking the controls on screen…", "pointing"), "thinking"],
  ["steps", (send) => send("commandbar:steps", { labels: ["Read the open email", "Summarize text", "Send a message"], asksOk: [false, false, true], running: 1, done: 1 })],
  ["answer", (send) => { send("commandbar:steps", null); send("commandbar:thinking", false); send("commandbar:echo", echo("It runs for 45 minutes. It starts Monday at 10, in the same room as before.")); }],
  ["long", (send) => send("commandbar:echo", echo(LONG)), "answer"],
  ["error", (send) => send("commandbar:echo", echo("I couldn't finish that: something went wrong before anything was done. Check your connection and try again.", { kind: "error" }))],
  ["cantDo", (send) => send("commandbar:echo", echo("I can't do that yet. It's noted, so it can be added later.", { kind: "cantDo" }))],
  ["notSetUp", (send) => send("commandbar:echo", echo("Slack isn't set up yet. Add a Slack bot token or a webhook.", { kind: "notSetUp", features: ["slack"] }, { button: { label: "Set up", target: { page: "accounts", card: "slack" } } }))],
  ["firstRun", (send) => send("commandbar:echo", echo("Add your OpenAI key to start", { kind: "firstRun" }, { button: { label: "Open settings", target: { page: "accounts", card: "openai" } } }))],
  ["ask", (send) => send("commandbar:ask", "Which channel should I send it to?")],
  // M39c: dictation, as DictationSession sends it. The app name is the longest the notch allows
  // (core/notch/dictation.ts APP_NAME_MAX, 32), so the lines are measured at their widest.
  ["dictating", (send) => { send("commandbar:ask", null); send("voice:state", "recording"); send("commandbar:dictation", { kind: "dictating", app: "Visual Studio Code Insiders App" }); }, "dictation"],
  ["dictation-warning", (send) => send("commandbar:dictation", { kind: "warning", app: "Notepad" }), "dictation"],
  ["dictation-paused", (send) => { send("voice:state", "stopped"); send("commandbar:dictation", { kind: "paused", seconds: 90 }); }, "dictation"],
  ["dictation-transcribing", (send) => { send("voice:state", "transcribing"); send("commandbar:dictation", { kind: "transcribing" }); }, "dictation"],
  ["dictation-inserting", (send) => send("commandbar:dictation", { kind: "inserting", app: "Visual Studio Code Insiders App" }), "dictation"],
  ["dictation-typed", (send) => { send("voice:state", "idle"); send("commandbar:dictation", { kind: "typed", words: 128, app: "Visual Studio Code Insiders App" }); }, "dictation"],
  ["dictation-nothing", (send) => send("commandbar:dictation", { kind: "nothing" }), "dictation"],
  ["dictation-refused", (send) => send("commandbar:dictation", { kind: "refused", reason: "typingFailed", detail: "Typing was blocked partway through (4/38 keystrokes delivered, Win32 error 5) — most likely the focused window has higher privileges than this app." }), "dictation"],
  ["dictation-focus", (send) => send("commandbar:dictation", { kind: "refused", reason: "focusMoved", detail: null }), "dictation"],
  ["dictation-failed", (send) => send("commandbar:dictation", { kind: "failed", sentence: "Couldn't transcribe that: whisper exited with code 3221225477 while it was reading its model file, which may be damaged or only partly downloaded." }), "dictation"],
];

const MEASURE = `(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
  const body = document.querySelector(".notch-body");
  const content = document.querySelector(".notch-content");
  const rolling = document.querySelector(".rolling");
  const path = document.querySelector(".notch-shape path");
  const lum = (el) => { if (!el) return null; const [r, g, b] = getComputedStyle(el).backgroundColor.match(/[\\d.]+/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  return {
    kind: content?.getAttribute("data-kind") ?? null,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    drawing: r(document.querySelector(".notch-drawing")),
    shapeWidth: Number(document.querySelector(".notch-shape")?.getAttribute("width")),
    body: r(body),
    bodyScroll: body ? { scroll: body.scrollHeight, client: body.clientHeight } : null,
    content: r(content),
    sheet: r(document.querySelector(".notch-sheet")),
    rolling: r(rolling),
    rollingMore: rolling ? rolling.classList.contains("more") : null,
    rollingOpen: rolling ? rolling.classList.contains("open") : null,
    pointerLead: document.querySelector(".pointer-lead") !== null,
    statusWords: document.querySelector(".command-status")?.textContent ?? null,
    folded: document.querySelector(".notch-stage")?.classList.contains("folded") ?? null,
    fill: path ? getComputedStyle(path).fill : null,
    lineCut: (() => { const t = document.querySelector(".dictation-text"); return t ? t.scrollWidth > t.clientWidth + 1 : null; })(),
  };
})()`;

const checks = [];
const check = (name, ok, saw) => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${JSON.stringify(saw)}`}`);
};

async function run(theme) {
  nativeTheme.themeSource = theme;
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    x: Math.round(workArea.x + (workArea.width - 588) / 2),
    y: workArea.y,
    width: 588,
    height: 44,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    webPreferences: { preload: join(buildDir, "preload/preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const reports = [];
  // M41 F1: the window is always 588 wide and as tall as the size; its outline takes both
  // (src/main/islandPlacement.ts).
  const WINDOW = { x: Math.round(workArea.x + (workArea.width - 588) / 2), y: workArea.y, width: 588 };
  let outline = { x: 100, y: 0, width: 388, height: 44 };
  const getOutline = () => ({ x: outline.x, y: workArea.y, width: outline.width, height: outline.height });
  ipcMain.removeHandler("commandbar:size");
  ipcMain.handle("commandbar:size", (_event, size) => {
    const width = Math.min(workArea.width, Math.ceil(size.width));
    const height = Math.min(Math.floor(workArea.height * 0.7), Math.ceil(size.height));
    outline = { x: Math.floor((WINDOW.width - width) / 2), y: 0, width, height };
    win.setBounds({ ...WINDOW, height });
    win.setShape([outline]);
    reports.push({ at: Date.now(), width, height });
  });
  await win.loadFile(join(buildDir, "renderer/index.html"));
  win.showInactive();
  win.webContents.send("commandbar:opened"); // M41 F1: it draws nothing until it hears this
  await sleep(600);
  const send = (...args) => win.webContents.send(...args);

  let last = null;
  for (const [name, act, expectKind = name] of STATES) {
    const sentAt = Date.now();
    const before = reports.length;
    act(send);
    await sleep(MORPH_MS + 450);
    const m = await win.webContents.executeJavaScript(MEASURE);
    const bounds = getOutline();
    const tag = `${theme} ${name}`;
    check(`${tag}: the page is in this state`, m.kind === expectKind, m.kind);
    const [floor, ceiling] = RANGE[expectKind];
    console.log(`      ${tag}: notch ${m.shapeWidth - 2 * SHOULDER} wide, ${Math.round(m.drawing.h)} tall`);
    check(`${tag}: the shape's width is inside the state's range`, m.shapeWidth >= floor + 2 * SHOULDER && m.shapeWidth <= ceiling + 2 * SHOULDER, m.shapeWidth);
    if (expectKind === "dictation") check(`${tag}: DICTATION LINE - not cut off`, m.lineCut === false, m.lineCut);
    check(
      `${tag}: the outline is exactly the size of the drawing`,
      Math.abs(bounds.width - Math.round(m.drawing.w)) <= 1 && Math.abs(bounds.height - Math.round(m.drawing.h)) <= 1,
      { bounds, drawing: m.drawing },
    );
    check(`${tag}: the drawing fills the outline, centred (no transparent margin)`, Math.abs(m.drawing.x - bounds.x) <= 1 && Math.abs(m.drawing.y) <= 1, { drawing: m.drawing, outline: bounds });
    const scrolls = m.bodyScroll.scroll > m.bodyScroll.client + 1;
    check(`${tag}: the content fits the body`, !scrolls && m.content.h <= m.body.h + 1, { content: m.content, body: m.body });
    check(`${tag}: the notch is #0b0b0b`, m.fill === "rgb(11, 11, 11)", m.fill);
    check(`${tag}: no sheet (M39i)`, m.sheet === null, m.sheet);
    if (name === "long") {
      check(`${tag}: the long answer rolls in the notch, three lines tall`, m.rolling !== null && Math.abs(m.rolling.h - 3 * LINE) <= 1, m.rolling);
      check(`${tag}: more below, so its last line fades`, m.rollingMore === true, m.rollingMore);
    }
    if (name === "reading") {
      check(`${tag}: the pointer icon, and no words`, m.pointerLead === true && m.statusWords === null, { pointerLead: m.pointerLead, words: m.statusWords });
    }
    // GROW / SHRINK, measured from the reports this change made.
    const mine = reports.slice(before);
    if (last !== null && mine.length > 0) {
      const finalSize = mine.at(-1);
      const grows = finalSize.width > last.width || finalSize.height > last.height;
      if (grows) {
        const first = mine[0];
        check(`${tag}: GROW - the first report already holds the new size`, first.width >= finalSize.width && first.height >= finalSize.height, mine);
      }
      const shrinks = mine.filter((r, i) => (i === 0 ? r.width < last.width || r.height < last.height : r.width < mine[i - 1].width || r.height < mine[i - 1].height));
      for (const r of shrinks) {
        check(`${tag}: SHRINK - not before the morph has had its time`, r.at - sentAt >= MORPH_MS - 40, { after: r.at - sentAt });
      }
    }
    if (mine.length > 0) last = mine.at(-1);
    if (pngDir !== null) writeFileSync(join(pngDir, `${theme}-notch-${String(STATES.findIndex(([n]) => n === name) + 1).padStart(2, "0")}-${name}.png`), (await win.webContents.capturePage()).toPNG());
  }

  // A very long answer: three lines until it is clicked; opened, it grows down and stops at 70 % of
  // the work area, where the notch scrolls.
  send("commandbar:reset"); send("commandbar:opened"); // the dictation look lasts until a show or a reset
  send("commandbar:ask", null);
  send("commandbar:echo", echo(VERY_LONG));
  await sleep(MORPH_MS + 450);
  const shut = await win.webContents.executeJavaScript(MEASURE);
  check(`${theme} very long answer: three lines until it is opened`, shut.rolling !== null && Math.abs(shut.rolling.h - 3 * LINE) <= 1 && shut.rollingOpen === false, shut.rolling);
  await win.webContents.executeJavaScript(`document.querySelector(".rolling")?.click()`);
  await sleep(MORPH_MS + 450);
  const tall = await win.webContents.executeJavaScript(MEASURE);
  const tallBounds = getOutline();
  check(`${theme} very long answer: a click opens it in place`, tall.rollingOpen === true, tall.rollingOpen);
  check(`${theme} very long answer: opened, the notch scrolls at its ceiling`, tall.bodyScroll !== null && tall.bodyScroll.scroll > tall.bodyScroll.client + 10, tall.bodyScroll);
  check(`${theme} very long answer: the window stays within 70% of the work area`, tallBounds.height <= Math.floor(workArea.height * 0.7), { tallBounds, workArea });
  check(`${theme} very long answer: the window is the drawing`, Math.abs(tallBounds.height - Math.round(tall.drawing.h)) <= 1, { tallBounds, drawing: tall.drawing });
  if (pngDir !== null) writeFileSync(join(pngDir, `${theme}-notch-${STATES.length + 1}-very-long.png`), (await win.webContents.capturePage()).toPNG());

  // M39i (F5): no bottom edge. A marker the answer would cover folds it to one row; the marker
  // going unfolds it. The marker is relative to the work area's top centre (core/island.ts).
  send("commandbar:reset"); send("commandbar:opened");
  send("commandbar:echo", echo(LONG));
  await sleep(MORPH_MS + 450);
  send("commandbar:marker", { x: -40, y: 30, width: 80, height: 32 });
  await sleep(MORPH_MS + 450);
  const folded = await win.webContents.executeJavaScript(MEASURE);
  const foldedBounds = getOutline();
  check(`${theme} fold: over a marker the answer folds to one row`, folded.folded === true && foldedBounds.height === 44, { folded: folded.folded, foldedBounds });
  check(`${theme} fold: still a notch at the top`, foldedBounds.y === workArea.y, foldedBounds);
  if (pngDir !== null) writeFileSync(join(pngDir, `${theme}-notch-${STATES.length + 2}-folded.png`), (await win.webContents.capturePage()).toPNG());
  send("commandbar:marker", null);
  await sleep(MORPH_MS + 450);
  const unfolded = await win.webContents.executeJavaScript(MEASURE);
  check(`${theme} fold: the marker gone, it unfolds`, unfolded.folded === false && getOutline().height > 44, { folded: unfolded.folded, bounds: getOutline() });

  win.destroy();
}

// The light pass's window is destroyed before the dark pass opens one: stay alive in between.
app.on("window-all-closed", () => undefined);

app.whenReady().then(async () => {
  if (pngDir !== null) mkdirSync(pngDir, { recursive: true });
  for (const channel of ["commandbar:submit", "commandbar:typing", "commandbar:close", "commandbar:open-settings", "commandbar:open-setup"]) {
    ipcMain.on(channel, () => undefined);
  }
  for (const theme of ["light", "dark"]) await run(theme);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`${checks.length - failed} of ${checks.length} passed${pngDir ? `; pictures in ${pngDir}` : ""}`);
  app.exit(failed === 0 ? 0 : 1);
});
