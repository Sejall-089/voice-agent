// How the app LOOKS (M35, B7b): every window the app draws, in each state that matters, in Windows'
// light and dark mode, saved as screenshots for a person to look at.
//
//   npm run build
//   npx electron scripts/look-recon.cjs [build dir, default "out"] <png dir>
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS WINDOWS for about twenty-five seconds: the island at the top centre, the jobs notch there
// too (M39d; until then the status pill at the bottom right), the confirm window (M39e, centred),
// the settings window and a pointer marker. They never take focus (the confirm window is made
// unfocusable here, which the app's is not: its keys are the page tests' and the checklist's). No key is pressed, the mouse is not touched, no microphone is opened, and nothing is
// submitted, sent or saved: main is a fake here that only answers what the pages ask for.
//
// WHY THIS EXISTS. B7b changed what every window looks like, and nothing a test runs can see a
// colour, a font or a shadow: jsdom draws nothing. CLAUDE.md: a log proves what the app decided,
// not what the user saw. So this draws the BUILT pages, with their real preloads and CSP, and
// keeps the pictures. It also checks four things a picture would only suggest:
//   - the bundled font is the one in use (not the Segoe UI fallback);
//   - light mode draws light surfaces and dark mode dark ones, in each window;
//   - no page reports a Content-Security-Policy violation (the font and theme.css are new files);
//   - the result's bullets are drawn as a list and its link as a link.
//
// The bars here are flat while listening: they move only with a real voice, which is H-B7b's to check.
// M39b: the command bar is the notch, sized to the drawing it reports, as IslandPlacement does.

const { app, BrowserWindow, ipcMain, nativeTheme, screen } = require("electron");
const { existsSync, mkdirSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const buildDir = resolve(process.argv[2] ?? "out");
const pngDir = process.argv[3] ? resolve(process.argv[3]) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GITHUB = "https://github.com/example-user/example-repo/issues/3";
const RESULT = [
  "Here's the short version:",
  "- the **login button** does nothing on Safari",
  "- search is slow for teams over 50 people",
  "- the export is fixed",
  `Filed as ${GITHUB}`,
].join("\n");

// src/main/pill/PillWindow.ts, PILL_WINDOW_OPTIONS (as in scripts/pill-render-recon.cjs).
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

// M39d: the jobs notch's views, in core/jobs/pillView.ts's shape (compact, not M27's label).
const COMPACT = { service: "slack", word: "Sending", tone: "working", spinner: true, more: 0, full: true };
const PILL_RUNNING = { mode: "running", compact: COMPACT, pulse: false, expanded: false, muted: false, items: [] };
const PILL_NEEDS_YOU = {
  ...PILL_RUNNING,
  mode: "needs-you",
  compact: { service: "slack", word: "Needs your OK", tone: "amber", spinner: false, more: 2, full: true },
};
const PILL_FOLDED = { ...PILL_NEEDS_YOU, compact: { ...PILL_NEEDS_YOU.compact, full: false } };
const PILL_EXPANDED = {
  ...PILL_NEEDS_YOU,
  expanded: true,
  dismissAll: true,
  items: [
    { id: "job-review", title: "post the summary to #bugs", state: "needs-you", detail: "Needs your OK", actions: ["review", "cancel"], service: "slack" },
    { id: "job-failed", title: "file this bug in Linear", state: "failed", detail: "Linear said no.", actions: ["open", "dismiss"], service: "linear" },
    { id: "job-running", title: "summarize these notes", state: "running", detail: "Summarizing", actions: ["cancel"], service: "app" },
    { id: "job-github", title: "open an issue for the login bug", state: "done", detail: "Created issue #42.", actions: ["open", "dismiss"], service: "github" },
  ],
};
// core/jobs/pill.ts, copied (keep in step): the notch's window is its shape plus a 14 px shoulder
// each side; the open list is JOBS_LIST_WIDTH wide.
const JOBS_FULL = { width: 280 + 28, height: 34 };
const JOBS_DOT = { width: 96 + 28, height: 34 };
const JOBS_OPEN = { width: 360, height: 360 };

// The shape of src/core/settingsForm.ts's SettingsPayload, as src/renderer/settings/Settings.test.tsx
// builds it.
const secret = (set = false) => ({ secret: true, set, source: set ? "settings" : null });
const plain = (value = "", source = null) => ({ secret: false, value, source });
const SETTINGS = {
  view: {
    OPENAI_API_KEY: secret(true),
    ANTHROPIC_API_KEY: secret(),
    SLACK_BOT_TOKEN: secret(),
    SLACK_WEBHOOK_URL: secret(true),
    LINEAR_API_KEY: secret(),
    GITHUB_TOKEN: secret(),
    GOOGLE_CLIENT_ID: secret(),
    GOOGLE_CLIENT_SECRET: secret(),
    GOOGLE_REFRESH_TOKEN: secret(),
    SLACK_WEBHOOK_CHANNEL: plain("#social", "settings"),
    POINTING_ENABLED: plain(),
    LLM_PLANNING_MODEL: plain("gpt-5-mini", "default"),
    LLM_PLANNING_REASONING_EFFORT: plain("low", "default"),
    LLM_TASK_MODEL: plain("gpt-5-mini", "default"),
    LLM_TASK_REASONING_EFFORT: plain("low", "default"),
    LINEAR_TEAM: plain(),
    GITHUB_OWNER: plain(),
    GITHUB_REPO: plain(),
  },
  status: [
    { label: "Language model", state: "set", detail: "OpenAI" },
    { label: "Slack", state: "set", detail: "webhook" },
    { label: "Linear", state: "not-set", detail: "no key" },
    { label: "Google Calendar", state: "source-only", detail: "run from source" },
  ],
  firstRun: true,
  packaged: true,
  canRestart: true,
  includeClipboard: true,
  seeScreen: false,
  voiceMode: { mode: "realtime", unavailable: null },
  chrome: { active: false, fromEnv: false, verified: false },
  data: { folder: "C:\\Users\\me\\AppData\\Roaming\\voice-agent", wiped: null },
  voice: { state: { state: "not-installed" }, sizeLabel: "about 240 MB" },
};

const checks = [];
const check = (label, ok, detail = "") => checks.push([label, ok, detail]);
const cspViolations = [];

function watchConsole(win, name) {
  win.webContents.on("console-message", (_event, _level, message) => {
    if (/Content Security Policy/i.test(message)) cspViolations.push(`${name}: ${message}`);
  });
}

async function shot(win, name) {
  if (pngDir === null) return;
  const image = await win.webContents.capturePage();
  writeFileSync(join(pngDir, `${name}.png`), image.toPNG());
}

// The luminance (0..1) of an element's computed background colour.
const LUMINANCE = `(selector) => {
  const value = getComputedStyle(document.querySelector(selector)).backgroundColor;
  const [r, g, b] = value.match(/[\\d.]+/g).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}`;

async function surface(win, selector) {
  return win.webContents.executeJavaScript(`(${LUMINANCE})(${JSON.stringify(selector)})`);
}

async function usesNunito(win, selector) {
  return win.webContents.executeJavaScript(`(async () => {
    await document.fonts.ready;
    const family = getComputedStyle(document.querySelector(${JSON.stringify(selector)})).fontFamily;
    return family.startsWith('"Nunito Variable"') && document.fonts.check('16px "Nunito Variable"');
  })()`);
}

function lightOrDark(theme, value) {
  return theme === "light" ? value > 0.6 : value < 0.35;
}

// M39b: the island is the notch. It is black in both themes (only the long-answer sheet follows
// Windows' theme), and the window is sized to the drawing the page reports, as IslandPlacement does.
async function commandBar(theme) {
  const preload = join(buildDir, "preload", "preload.js");
  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    width: 572,
    height: 44,
    x: Math.round(workArea.x + (workArea.width - 572) / 2),
    y: workArea.y,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  ipcMain.removeHandler("commandbar:size");
  ipcMain.handle("commandbar:size", (_event, size) => {
    const width = Math.min(workArea.width, Math.ceil(size.width));
    const height = Math.min(Math.floor(workArea.height * 0.7), Math.ceil(size.height));
    if (!win.isDestroyed()) win.setBounds({ x: Math.round(workArea.x + (workArea.width - width) / 2), y: workArea.y, width, height });
  });
  watchConsole(win, `bar-${theme}`);
  await win.loadFile(join(buildDir, "renderer", "index.html"));
  win.showInactive();
  const send = (...args) => win.webContents.send(...args);
  const echo = (text, look = { kind: "answer" }) => ({ text, look, willSpeak: false, button: null });

  send("commandbar:show");
  await sleep(700);
  await shot(win, `${theme}-bar-1-idle`);
  check(`${theme}: the notch draws in Nunito`, await usesNunito(win, ".command-input"));
  const fill = await win.webContents.executeJavaScript(`(() => {
    const [r, g, b] = getComputedStyle(document.querySelector(".notch-shape path")).fill.match(/[\\d.]+/g).map(Number);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  })()`);
  check(`${theme}: the notch is black in ${theme} mode too`, fill < 0.08, fill.toFixed(3));

  send("voice:state", "recording");
  await sleep(700);
  await shot(win, `${theme}-bar-2-listening`);
  check(`${theme}: listening shows five bars`, await win.webContents.executeJavaScript("document.querySelectorAll('.notch-bars.bars-listening > i').length === 5"));

  send("voice:state", "idle", "summarize these notes and file the login one");
  send("commandbar:thinking", true);
  await sleep(700);
  await shot(win, `${theme}-bar-3-thinking`);
  check(`${theme}: thinking turns the same bars violet`, await win.webContents.executeJavaScript("document.querySelectorAll('.notch-bars.bars-thinking > i').length === 5"));

  send("commandbar:thinking", false);
  send("commandbar:status", "Reading the open email and drafting a reply…");
  send("commandbar:echo", echo(RESULT));
  await sleep(1200);
  await shot(win, `${theme}-bar-4-result`);
  const drawn = await win.webContents.executeJavaScript(
    "({ items: document.querySelectorAll('.notch-sheet ul.result-list > li').length, bold: document.querySelectorAll('.notch-sheet strong').length, links: [...document.querySelectorAll('.notch-sheet a')].map((a) => a.getAttribute('href')) })",
  );
  check(`${theme}: the long result's bullets are a list of 3 in the sheet, with 1 bold run`, drawn.items === 3 && drawn.bold === 1, JSON.stringify(drawn));
  check(`${theme}: the result's link is drawn as a link`, JSON.stringify(drawn.links) === JSON.stringify([GITHUB]));
  const sheet = await surface(win, ".notch-sheet");
  check(`${theme}: the sheet's surface is ${theme}`, lightOrDark(theme, sheet), sheet.toFixed(2));

  // M39e: its own job at the confirm window. The question line stays; one amber line under it.
  send("commandbar:reset");
  send("voice:state", "idle", "send the release notes to #social");
  send("commandbar:thinking", true);
  send("commandbar:confirm-waiting", true);
  await sleep(900);
  await shot(win, `${theme}-bar-4b-waiting`);
  const waiting = await win.webContents.executeJavaScript(
    "({ kind: document.querySelector('.notch-content')?.dataset.kind ?? null, text: document.querySelector('.waiting-row')?.textContent ?? null })",
  );
  check(`${theme}: the island says "Waiting for your OK" under the question line`, waiting.kind === "waiting" && waiting.text === "Waiting for your OK", JSON.stringify(waiting));
  send("commandbar:confirm-waiting", false);
  send("commandbar:thinking", false);

  send("commandbar:echo", echo("I couldn't finish that: something went wrong before anything was done.", { kind: "error" }));
  await sleep(900);
  await shot(win, `${theme}-bar-5-error`);

  // M39b: each "not set up" reply's logo, loaded as the built page loads it (under the CSP), and
  // drawn: an image the CSP blocked or a file that failed is complete with no width.
  for (const feature of ["gmail", "calendar", "slack", "notion", "linear", "github", "pointing"]) {
    send("commandbar:echo", echo(`${feature} isn't set up yet. Add its key.`, { kind: "notSetUp", features: [feature] }));
    await sleep(500);
    await shot(win, `${theme}-bar-logo-${feature}`);
    const logo = await win.webContents.executeJavaScript(`(() => {
      const img = document.querySelector(".look-notSetUp img.service-logo");
      if (img === null) return { img: false, pointer: document.querySelector(".look-notSetUp .pointer-icon") !== null };
      const box = img.getBoundingClientRect();
      return { img: true, feature: img.dataset.feature, loaded: img.complete && img.naturalWidth > 0, w: box.width, h: box.height };
    })()`);
    const ok = feature === "pointing" ? !logo.img && logo.pointer : logo.feature === feature && logo.loaded && logo.w === 18 && logo.h === 18;
    check(`${theme}: ${feature}'s "not set up" mark is drawn${feature === "pointing" ? " (the pointer's, not a logo)" : ", 18 px, its file loaded"}`, ok, JSON.stringify(logo));
  }

  send("commandbar:reset");
  send("commandbar:ask", "Which channel is the bugs channel?");
  await sleep(900);
  await shot(win, `${theme}-bar-6-question`);

  win.destroy();
}

async function pill(theme) {
  const preload = join(buildDir, "preload", "pill.js");
  const { workArea } = screen.getPrimaryDisplay();
  // M39d: against the work area's top edge, centred, as core/jobs/pill.ts jobsNotchBounds places it.
  const place = (win, { width, height }) =>
    win.setBounds({ x: Math.round(workArea.x + (workArea.width - width) / 2), y: workArea.y, width, height });
  const win = new BrowserWindow({
    ...PILL_WINDOW_OPTIONS,
    ...JOBS_FULL,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  watchConsole(win, `pill-${theme}`);
  await win.loadFile(join(buildDir, "renderer", "pill.html"));
  win.showInactive();

  place(win, JOBS_FULL);
  win.webContents.send("pill:view", PILL_RUNNING);
  await sleep(400);
  await shot(win, `${theme}-jobs-1-running`);
  check(`${theme}: the jobs notch draws in Nunito`, await usesNunito(win, ".notch-content .word"));
  // The notch is black in both themes, like the island; only the list follows Windows' theme.
  // The button itself is transparent: the black is the SVG path's fill (core/notch/shape.ts).
  const fill = await win.webContents.executeJavaScript("getComputedStyle(document.querySelector('.notch-shape path')).fill");
  check(`${theme}: the jobs notch is black`, fill === "rgb(11, 11, 11)", fill);

  win.webContents.send("pill:view", PILL_NEEDS_YOU);
  await sleep(400);
  await shot(win, `${theme}-jobs-2-needs-you`);

  place(win, JOBS_DOT);
  win.webContents.send("pill:view", PILL_FOLDED);
  await sleep(400);
  await shot(win, `${theme}-jobs-3-folded`);

  place(win, JOBS_OPEN);
  win.webContents.send("pill:view", PILL_EXPANDED);
  await sleep(400);
  await shot(win, `${theme}-jobs-4-list`);
  const list = await surface(win, ".list");
  check(`${theme}: the job list's surface is ${theme}`, lightOrDark(theme, list), list.toFixed(2));
  // M39d finding: Linear's and GitHub's marks are white, and vanished on the light list. Each
  // must be drawn, its file loaded, and dark on a light list (the page inverts them there).
  for (const service of ["linear", "github"]) {
    const mark = await win.webContents.executeJavaScript(`(() => {
      const img = document.querySelector('.row > .service-logo[data-service="${service}"]');
      return img === null ? null : { loaded: img.complete && img.naturalWidth > 0, filter: getComputedStyle(img).filter };
    })()`);
    const ok = mark !== null && mark.loaded && (theme === "light" ? mark.filter === "invert(1)" : mark.filter === "none");
    check(`${theme}: ${service}'s mark in a row is loaded and ${theme === "light" ? "inverted to dark" : "left white"}`, ok, JSON.stringify(mark));
  }
  win.destroy();
}

// M39e. The app's own confirm window, as main.ts builds it (sandboxed, its own preload), except that
// it is shown inactive and cannot take focus here. The page draws the question, says how tall it
// is, and main sizes and centres the window (core/notch/confirm.ts confirmBounds).
const CONFIRM_VIEWS = [
  ["slack", { question: "Send to #social via your Slack webhook?", text: "Ship it! The login fix is out, and search is faster for big teams.", approveLabel: "Send", service: "slack" }],
  ["github", { question: "Step 2 of 3: Create this GitHub issue in example-user/example-repo?", text: "Title: Login button does nothing on Safari\n\nSteps:\n1. Open the site in Safari\n2. Press Log in\n3. Nothing happens", approveLabel: "Create issue", service: "github" }],
  ["long", { question: "Send this reply to alex@example.com?", text: Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a long reply that has to scroll inside the window.`).join("\n"), approveLabel: "Send reply", service: "gmail" }],
  ["app", { question: "Change what I remember about #bugs?", text: "", approveLabel: "Change it", service: "app" }],
];

async function confirmWindow(theme) {
  const preload = join(buildDir, "preload", "confirm.js");
  const { workArea } = screen.getPrimaryDisplay();
  for (const [name, view] of CONFIRM_VIEWS) {
    const win = new BrowserWindow({
      show: false,
      frame: false,
      transparent: false,
      hasShadow: true,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      width: 460,
      height: 150,
      backgroundColor: theme === "dark" ? "#1e2028" : "#ffffff",
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    watchConsole(win, `confirm-${name}-${theme}`);
    const ready = new Promise((resolveReady) => {
      const onReady = (event, nonce, height) => {
        if (event.sender !== win.webContents || nonce !== `look-${name}`) return;
        ipcMain.removeListener("confirm:ready", onReady);
        resolveReady(height);
      };
      ipcMain.on("confirm:ready", onReady);
    });
    await win.loadFile(join(buildDir, "renderer", "confirm.html"));
    win.webContents.send("confirm:request", { nonce: `look-${name}`, view });
    const height = await Promise.race([ready, sleep(5000).then(() => null)]);
    check(`${theme}: the confirm page (${name}) said it was ready, with a height`, typeof height === "number" && height > 0, String(height));
    const h = Math.max(150, Math.min(Math.floor(workArea.height * 0.8), Math.ceil(height ?? 150)));
    win.setBounds({ x: Math.round(workArea.x + (workArea.width - 460) / 2), y: Math.round(workArea.y + (workArea.height - h) / 2), width: 460, height: h });
    win.showInactive();
    await sleep(600);
    await shot(win, `${theme}-confirm-${name}`);
    const drawn = await win.webContents.executeJavaScript(`(() => ({
      question: document.querySelector('.confirm-question')?.textContent ?? null,
      text: document.querySelector('.confirm-text')?.textContent ?? "",
      buttons: [...document.querySelectorAll('button')].map((b) => b.textContent),
      scrolls: (() => { const t = document.querySelector('.confirm-text'); return t === null ? false : t.scrollHeight > t.clientHeight; })(),
      logo: (() => { const img = document.querySelector('.confirm-head > img.service-logo'); return img === null ? null : { loaded: img.complete && img.naturalWidth > 0, filter: getComputedStyle(img).filter }; })(),
    }))()`);
    check(`${theme}: the confirm (${name}) shows the whole question and text, then Cancel and "${view.approveLabel}"`,
      drawn.question === view.question && drawn.text === view.text && JSON.stringify(drawn.buttons) === JSON.stringify(["Cancel", view.approveLabel]), JSON.stringify({ ...drawn, text: drawn.text.length }));
    if (name === "long") check(`${theme}: a long text scrolls inside the window`, drawn.scrolls === true);
    if (view.service !== "app") {
      const invert = theme === "light" && (view.service === "github" || view.service === "linear");
      check(`${theme}: the confirm's ${view.service} mark is loaded${invert ? " and inverted" : ""}`, drawn.logo !== null && drawn.logo.loaded && drawn.logo.filter === (invert ? "invert(1)" : "none"), JSON.stringify(drawn.logo));
    }
    if (name === "slack") {
      check(`${theme}: the confirm draws in Nunito`, await usesNunito(win, ".confirm-question"));
      const card = await surface(win, "body");
      check(`${theme}: the confirm's surface is ${theme}`, lightOrDark(theme, card), card.toFixed(2));
    }
    win.destroy();
  }
}

async function settings(theme) {
  const preload = join(buildDir, "preload", "settings.js");
  const win = new BrowserWindow({
    width: 560,
    height: 760,
    show: false,
    focusable: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  watchConsole(win, `settings-${theme}`);
  await win.loadFile(join(buildDir, "renderer", "settings.html"));
  win.showInactive();
  await sleep(700);
  await shot(win, `${theme}-settings-1-top`);
  check(`${theme}: settings draws in Nunito`, await usesNunito(win, "h1"));
  const section = await surface(win, ".section");
  check(`${theme}: a settings card is ${theme}`, lightOrDark(theme, section), section.toFixed(2));
  await win.webContents.executeJavaScript("window.scrollTo(0, 700)");
  await sleep(300);
  await shot(win, `${theme}-settings-2-further`);
  win.destroy();
}

// M39f: the pointer, at a window's control near each corner and on a taskbar button. Measured from
// the live DOM of the BUILT page (its CSP included), not from core/screen/flight.ts:
//   - nothing is drawn before main releases it (the cursor, the line and the tag hidden);
//   - main's release works the way PointerOverlay does it (executeJavaScript of the page's own
//     function, under the page's CSP);
//   - once drawn: the line closed (dash offset 0), the cursor's tip where it rests (the box's
//     bottom-right curve, or the middle of its right edge on the taskbar), the tag in the window
//     and off the box, above the box on the taskbar.
// The window is 900x600; the flight starts at its top centre.
const MARKER_CASES = [
  ["top-left", { x: 40, y: 40, w: 90, h: 30 }, "window"],
  ["bottom-right", { x: 740, y: 500, w: 120, h: 36 }, "window"],
  ["taskbar", { x: 600, y: 552, w: 24, h: 48 }, "taskbar"],
];

async function marker(theme) {
  for (const [where, box, mode] of MARKER_CASES) {
    const win = new BrowserWindow({
      width: 900,
      height: 600,
      show: false,
      frame: false,
      transparent: true,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    watchConsole(win, `marker-${theme}-${where}`);
    await win.loadFile(join(buildDir, "renderer", "overlay.html"), {
      search: `x=${box.x}&y=${box.y}&w=${box.w}&h=${box.h}&label=The%20Font%20menu&sx=450&sy=8&mode=${mode}&n=1`,
    });
    win.showInactive();
    await sleep(400);
    const measure = `(() => {
      const visible = (id) => getComputedStyle(document.getElementById(id)).visibility !== "hidden";
      const cursor = document.getElementById("cursor").getBoundingClientRect();
      const label = document.getElementById("label").getBoundingClientRect();
      return {
        released: document.body.classList.contains("released"),
        drawn: document.body.classList.contains("drawn"),
        seen: { cursor: visible("cursor"), line: visible("trace"), tag: visible("label") },
        dash: Number(document.getElementById("box-line").style.strokeDashoffset),
        tip: { x: cursor.x + 2, y: cursor.y + 2 },
        label: { x: label.x, y: label.y, w: label.width, h: label.height, opacity: Number(getComputedStyle(document.getElementById("label")).opacity) },
        view: { w: innerWidth, h: innerHeight },
      };
    })()`;
    const before = await win.webContents.executeJavaScript(measure);
    check(
      `${theme} ${where}: nothing is drawn before it is released`,
      !before.released && !before.seen.cursor && !before.seen.line && !before.seen.tag,
      JSON.stringify(before.seen),
    );
    // Exactly what PointerOverlay sends (src/main/screen/PointerOverlay.ts, release).
    await win.webContents.executeJavaScript("typeof window.release === 'function' && window.release()", true);
    await sleep(2_000); // the flight (900 ms) and the trace (700 ms), and the fades after
    await shot(win, `${theme}-marker-${where}`);
    const m = await win.webContents.executeJavaScript(measure);
    // Where the tip must rest, from the design, worked here and not from flight.ts.
    const bx = box.x - 3, by = box.y - 3, bw = box.w + 6, bh = box.h + 6;
    const k = Math.min(12, bw / 2, bh / 2);
    const rest = mode === "taskbar"
      ? { x: bx + bw, y: by + bh / 2 }
      : { x: bx + bw - k * (1 - Math.SQRT1_2), y: by + bh - k * (1 - Math.SQRT1_2) };
    const l = m.label;
    const labelInWindow = l.x >= 0 && l.y >= 0 && l.x + l.w <= m.view.w && l.y + l.h <= m.view.h;
    const labelOverBox = l.x < bx + bw && l.x + l.w > bx && l.y < by + bh && l.y + l.h > by;
    check(`${theme} ${where}: released by main's call, under the page's CSP, and drawn`, m.released && m.drawn, JSON.stringify({ released: m.released, drawn: m.drawn }));
    check(`${theme} ${where}: the traced line is closed`, Math.abs(m.dash) < 0.5, `dash offset ${m.dash}`);
    check(
      `${theme} ${where}: the cursor's tip rests where the design says`,
      Math.abs(m.tip.x - rest.x) < 1 && Math.abs(m.tip.y - rest.y) < 1,
      `${JSON.stringify(m.tip)} vs ${JSON.stringify(rest)}`,
    );
    check(`${theme} ${where}: the tag is shown, in the window and off the box`, l.opacity > 0.9 && labelInWindow && !labelOverBox, JSON.stringify(l));
    if (mode === "taskbar") check(`${theme} ${where}: the tag sits above the box`, l.y + l.h <= by, JSON.stringify(l));
    win.destroy();
  }
}

async function overlay(theme) {
  const win = new BrowserWindow({
    width: 520,
    height: 220,
    show: false,
    frame: false,
    transparent: true,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  watchConsole(win, `overlay-${theme}`);
  await win.loadFile(join(buildDir, "renderer", "overlay.html"), {
    search: "x=180&y=110&w=120&h=36&label=The%20Send%20button&sx=260&sy=8&mode=window&n=1",
  });
  win.showInactive();
  // M39f: the page draws only once released, as PointerOverlay releases it.
  await win.webContents.executeJavaScript("typeof window.release === 'function' && window.release()", true);
  await sleep(2_000);
  await shot(win, `${theme}-overlay`);
  check(`${theme}: the pointer's label draws in Nunito`, await usesNunito(win, "#label"));
  win.destroy();
}

// Each window is closed before the next opens, and Electron quits when the last one closes.
app.on("window-all-closed", () => undefined);

// A page that fails to draw makes a check throw; say so and stop, rather than wait forever.
process.on("unhandledRejection", (error) => {
  console.log(`[look] FAIL  the recon stopped: ${error instanceof Error ? error.message : String(error)}`);
  app.exit(1);
});

app.whenReady().then(async () => {
  for (const file of ["preload/preload.js", "preload/pill.js", "preload/settings.js", "preload/confirm.js", "renderer/index.html", "renderer/confirm.html"]) {
    if (!existsSync(join(buildDir, file))) {
      console.log(`[look] no build at ${buildDir} (missing ${file}) - run npm run build`);
      app.exit(1);
      return;
    }
  }
  if (pngDir !== null) mkdirSync(pngDir, { recursive: true });

  // The settings page asks for its state; everything else it might ask gets "nothing".
  ipcMain.handle("settings:get", () => SETTINGS);
  for (const channel of ["settings:voice-status", "settings:voice-check", "settings:chrome-check"]) {
    ipcMain.handle(channel, () => null);
  }
  for (const channel of ["commandbar:submit", "commandbar:typing", "commandbar:close", "commandbar:open-settings", "commandbar:open-setup", "pill:height", "pill:hover"]) {
    ipcMain.on(channel, () => undefined);
  }

  for (const theme of ["light", "dark"]) {
    nativeTheme.themeSource = theme;
    await commandBar(theme);
    await pill(theme);
    await confirmWindow(theme);
    await settings(theme);
    await overlay(theme);
    await marker(theme);
  }

  check("no page reported a Content-Security-Policy violation", cspViolations.length === 0, cspViolations.join(" | "));

  for (const [label, ok, detail] of checks) console.log(`[look] ${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(`[look] ${checks.length - failed}/${checks.length} passed${pngDir ? `; screenshots in ${pngDir}` : ""}`);
  app.exit(failed === 0 ? 0 : 1);
});
