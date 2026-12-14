// How the app LOOKS (M35, B7b): every window the app draws, in each state that matters, in Windows'
// light and dark mode, saved as screenshots for a person to look at.
//
//   npm run build
//   npx electron scripts/look-recon.cjs [build dir, default "out"] <png dir> [--mica]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS WINDOWS for about twenty-five seconds: the island at the top centre, the jobs notch there
// too (M39d; until then the status pill at the bottom right), the confirm window (M39e, centred),
// the Voice Agent window (M39g: every page, the first run, a deep link and the restart banner) and a
// pointer marker. They never take focus (except the Voice Agent window with --mica, see below) (the confirm window is made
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
const { existsSync, mkdirSync, rmSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const positional = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const buildDir = resolve(positional[0] ?? "out");
const pngDir = positional[1] ? resolve(positional[1]) : null;
// M39g: --mica also saves a composed-desktop picture of the Voice Agent window, which must be ACTIVE
// for Mica to draw: that window takes focus for about two seconds per theme. Off by default.
const micaShots = process.argv.includes("--mica");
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

// The settings payload and the Voice Agent window's options: scripts/voice-agent-fixture.cjs.
const { SETTINGS, VOICE_AGENT_OPTIONS } = require("./voice-agent-fixture.cjs");

const checks = [];
const check = (label, ok, detail = "") => checks.push([label, ok, detail]);
const cspViolations = [];

function watchConsole(win, name) {
  win.webContents.on("console-message", ({ message }) => {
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

// M39b: the island is the notch. It is black in both themes (the long-answer sheet that
// followed Windows' theme went in M39i), and the window is sized to the drawing the page reports, as IslandPlacement does.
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
  win.webContents.send("commandbar:opened"); // M41 F1: it draws nothing until it hears this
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
    "({ items: document.querySelectorAll('.look-answer ul.result-list > li').length, bold: document.querySelectorAll('.look-answer strong').length, links: [...document.querySelectorAll('.look-answer a')].map((a) => a.getAttribute('href')) })",
  );
  check(`${theme}: the long result's bullets are a list of 3, with 1 bold run`, drawn.items === 3 && drawn.bold === 1, JSON.stringify(drawn));
  check(`${theme}: the result's link is drawn as a link`, JSON.stringify(drawn.links) === JSON.stringify([GITHUB]));

  // M39e: its own job at the confirm window. The question line stays; one amber line under it.
  send("commandbar:reset"); send("commandbar:opened");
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

  send("commandbar:reset"); send("commandbar:opened");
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



// History entries in core/history.ts HistoryItem's shape: a long answer (clamped), a link, one that
// did not work, one spoken, one a follow-up can use, across two days.
const NOW = Date.now();
const HOUR = 3_600_000;
const HISTORY = [
  { id: "h1", instruction: "Summarise the latest email from the design team", state: "done", input: "spoken", createdAt: NOW - 0.2 * HOUR, followUp: true, recent: true,
    result: "They want the new onboarding flow reviewed by Friday. Three screens changed: the welcome page now asks for a team name first, the invite step can be skipped, and the empty dashboard shows a short tour. Maya asks whether the tour should be on by default, and Leo wants the copy checked before it goes to translation. Nothing needs a reply today." },
  { id: "h2", instruction: "File a bug that search is slow for big teams", state: "done", input: "typed", createdAt: NOW - 1.5 * HOUR, followUp: false, recent: false,
    result: `Filed as ${GITHUB}` },
  { id: "h3", instruction: "Send the standup notes to #standup", state: "failed", input: "typed", createdAt: NOW - 3 * HOUR, followUp: false, recent: false,
    result: "Slack said the webhook was not found, so nothing was sent." },
  { id: "h4", instruction: "Where do I change the font?", state: "done", input: "spoken", createdAt: NOW - 26 * HOUR, followUp: false, recent: false,
    result: "In Notepad, open the View menu… the font is under Settings, the gear at the top right." },
];

let PAYLOAD = SETTINGS;
let TARGET = null;

const pageShown = (win) =>
  win.webContents.executeJavaScript(`({
    page: document.querySelector(".pane")?.dataset.page ?? null,
    h1: document.querySelector("h1")?.textContent ?? null,
    nav: [...document.querySelectorAll(".sidebar .nav")].map((b) => b.textContent),
  })`);

async function voiceAgent(theme) {
  const preload = join(buildDir, "preload", "settings.js");
  const dark = theme === "dark";
  const win = new BrowserWindow({
    ...VOICE_AGENT_OPTIONS(dark),
    focusable: micaShots,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  });
  watchConsole(win, `voice-agent-${theme}`);

  // The guided setup (M42c), step by step. The microphone here is a tone made in the page, so the real one
  // is never opened; the wave it draws is the real meter's.
  PAYLOAD = { ...SETTINGS, firstRun: true, setup: "key" };
  await win.loadFile(join(buildDir, "renderer", "settings.html"));
  win.showInactive();
  await sleep(800);
  const inSetup = () =>
    win.webContents.executeJavaScript(`({ step: document.querySelector(".pane")?.dataset.step ?? null, h1: document.querySelector("h1")?.textContent,
      fits: document.querySelector(".pane").scrollHeight <= document.querySelector(".pane").clientHeight, text: document.querySelector(".pane").textContent })`);
  const pressIn = (label) =>
    win.webContents.executeJavaScript(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
  const keyStep = await inSetup();
  check(`${theme}: the first run opens on the setup's key step, all of it in view`, keyStep.step === "key" && keyStep.fits, JSON.stringify(keyStep.h1));
  await shot(win, `${theme}-setup-1-key`);
  await win.webContents.executeJavaScript(`(() => { const box = document.querySelector("#setup-key");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, "sk-not-a-real-key"); box.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await pressIn("Check and continue");
  await sleep(300);
  await shot(win, `${theme}-setup-1-key-refused`);
  PAYLOAD = { ...SETTINGS, firstRun: false, setup: "try" };
  await win.webContents.reload();
  await sleep(700);
  await shot(win, `${theme}-setup-3-try`);
  check(`${theme}: the setup names the hotkey this PC granted`, (await inSetup()).text.includes("Hold Ctrl+Shift+Space"));
  await win.webContents.executeJavaScript(`navigator.mediaDevices.getUserMedia = async () => {
    const context = new AudioContext(); const tone = context.createOscillator(); const gain = context.createGain(); const swell = context.createOscillator();
    const depth = context.createGain(); swell.frequency.value = 3; depth.gain.value = 0.08; gain.gain.value = 0.09; swell.connect(depth); depth.connect(gain.gain);
    const out = context.createMediaStreamDestination(); tone.connect(gain); gain.connect(out); tone.start(); swell.start(); return out.stream; }; undefined`);
  await pressIn("Back");
  await sleep(2500);
  check(`${theme}: the microphone step hears a sound`, (await inSetup()).text.includes("It hears you."));
  await shot(win, `${theme}-setup-2-microphone`);
  await win.webContents.executeJavaScript(`navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); }; undefined`);
  await pressIn("Continue");
  await pressIn("Back");
  await sleep(300);
  await shot(win, `${theme}-setup-2-microphone-blocked`);
  await pressIn("Continue");
  await sleep(100);
  await pressIn("Continue");
  await sleep(300);
  await shot(win, `${theme}-setup-4-privacy`);

  // Setup skipped with no key: Accounts, with its own heading and the disclosure.
  PAYLOAD = { ...SETTINGS, firstRun: true };
  await win.webContents.reload();
  await sleep(800);
  await shot(win, `${theme}-voice-agent-0-first-run`);
  const first = await pageShown(win);
  check(`${theme}: with the setup skipped and no key it opens on Accounts, headed "Add your OpenAI key to start."`,
    first.page === "accounts" && first.h1 === "Add your OpenAI key to start.", JSON.stringify(first));

  // Every later open: History first.
  PAYLOAD = { ...SETTINGS, firstRun: false };
  await win.webContents.reload();
  await sleep(900);
  const opened = await pageShown(win);
  check(`${theme}: the window opens on History, with the five pages in the sidebar`,
    opened.page === "history" && JSON.stringify(opened.nav) === JSON.stringify(["History", "Accounts", "Voice and privacy", "Your data", "Status"]),
    JSON.stringify(opened));
  check(`${theme}: the Voice Agent window draws in Nunito`, await usesNunito(win, "h1"));
  const see = await win.webContents.executeJavaScript(`[getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]`);
  check(`${theme}: the page is see-through, so Mica shows`, see.every((value) => value === "rgba(0, 0, 0, 0)"), JSON.stringify(see));
  const pane = await surface(win, ".pane");
  check(`${theme}: the page History sits on is ${theme}`, lightOrDark(theme, pane), pane.toFixed(2));
  const clamp = await win.webContents.executeJavaScript(`(() => {
    const answer = document.querySelector('.entry[data-id="h1"] .entry-answer');
    const style = getComputedStyle(answer);
    const short = document.querySelector('.entry[data-id="h3"] .entry-answer');
    const shortStyle = getComputedStyle(short);
    return { clamped: answer.classList.contains("clamped"), overflows: answer.scrollHeight > answer.clientHeight + 2,
      mask: style.maskImage || style.webkitMaskImage, shortMask: shortStyle.maskImage || shortStyle.webkitMaskImage,
      search: document.querySelector(".history-search") !== null };
  })()`);
  check(`${theme}: a long answer is clamped and fades out, with the search beside the title`,
    clamp.clamped && clamp.overflows && clamp.mask !== "none" && clamp.search, JSON.stringify(clamp));
  check(`${theme}: a one-line answer is not faded`, clamp.shortMask === "none", JSON.stringify(clamp));
  const link = await win.webContents.executeJavaScript(`document.querySelector('.entry[data-id="h2"] a')?.textContent ?? null`);
  check(`${theme}: a link in an answer is drawn as a link`, link === GITHUB, String(link));
  await shot(win, `${theme}-voice-agent-1-history`);

  // A composed-desktop picture of History, the only one that shows Mica (capturePage draws the page
  // alone, see-through areas included). Only with --mica, because Mica needs the window ACTIVE.
  if (micaShots) await desktopShot(win, `${theme}-voice-agent-1-history-mica`);

  // The other pages, by the page's own sidebar buttons (a DOM click inside this recon's window:
  // nothing reaches the OS, and main here is a fake that saves nothing).
  for (const [index, title] of [[2, "Accounts"], [3, "Voice and privacy"], [4, "Your data"], [5, "Status"]]) {
    await win.webContents.executeJavaScript(`[...document.querySelectorAll(".sidebar .nav")].find((b) => b.textContent === ${JSON.stringify(title)}).click()`);
    await sleep(400);
    const shown = await pageShown(win);
    check(`${theme}: the ${title} page shows`, shown.h1 === title, JSON.stringify(shown));
    await shot(win, `${theme}-voice-agent-${index}-${title.toLowerCase().replace(/ /g, "-")}`);
  }
  // M42d: the spending card, further down Status.
  await win.webContents.executeJavaScript(`document.querySelector('[data-card="spending"]').scrollIntoView({ block: "center" })`);
  await sleep(300);
  await shot(win, `${theme}-voice-agent-5b-spending`);
  const card = await surface(win, ".card");
  check(`${theme}: a card is ${theme}`, lightOrDark(theme, card), card.toFixed(2));
  const status = await win.webContents.executeJavaScript(`({
    setUp: [...document.querySelectorAll(".pane a, .pane button")].filter((b) => b.textContent.startsWith("Set up")).length,
    keys: [...document.querySelectorAll(".hotkeys select")].map((s) => s.selectedOptions[0].textContent),
  })`);
  check(`${theme}: Status offers "Set up" for the two rows not set, and shows the granted hotkeys`,
    status.setUp === 2 && status.keys.join("|").includes("Ctrl+Shift+Space"), JSON.stringify(status));
  // Accounts' white marks (Linear, GitHub) are inverted on a light card, and only there.
  await win.webContents.executeJavaScript(`[...document.querySelectorAll(".sidebar .nav")].find((b) => b.textContent === "Accounts").click()`);
  await sleep(300);
  const marks = await win.webContents.executeJavaScript(`["linear", "github", "slack"].map((f) => {
    const img = document.querySelector('.card-head .service-logo[data-feature="' + f + '"]');
    return img === null ? null : { feature: f, loaded: img.complete && img.naturalWidth > 0, filter: getComputedStyle(img).filter };
  })`);
  const wanted = (feature) => (theme === "light" && feature !== "slack" ? "invert(1)" : "none");
  check(`${theme}: Accounts' logos load, Linear's and GitHub's inverted only in light`,
    marks.every((m) => m !== null && m.loaded && m.filter === wanted(m.feature)), JSON.stringify(marks));

  // A deep link, as a notch "Set up" button sends one: Accounts, the Slack card open and lit.
  TARGET = { page: "accounts", card: "slack" };
  win.webContents.send("settings:navigate");
  await sleep(500);
  const lit = await win.webContents.executeJavaScript(`(() => {
    const card = document.querySelector('[data-card="slack"]');
    return { page: document.querySelector(".pane").dataset.page, lit: card?.classList.contains("lit") ?? false, open: card?.classList.contains("open") ?? false };
  })()`);
  check(`${theme}: a deep link opens Accounts with the Slack card open and lit`, lit.page === "accounts" && lit.lit && lit.open, JSON.stringify(lit));
  await shot(win, `${theme}-voice-agent-6-deep-link`);

  // The restart banner at the window's narrowest: one line, and "Restart now" whole.
  win.setSize(760, 520);
  await sleep(300);
  const saved = await win.webContents.executeJavaScript(`(async () => {
    const card = document.querySelector('[data-card="linear"]');
    if (!card.classList.contains("open")) card.querySelector(".card-head").click();
    await new Promise((r) => setTimeout(r, 200));
    const box = card.querySelector("input:not([type=radio]):not([type=checkbox])");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(box, "Engineering");
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    [...card.querySelectorAll("button")].find((b) => b.textContent === "Save").click();
    await new Promise((r) => setTimeout(r, 400));
    const banner = document.querySelector(".banner");
    if (banner === null) return null;
    const button = [...banner.querySelectorAll("button")].find((b) => b.textContent === "Restart now");
    // Lines of text, counted from the text's own boxes (a padded button is taller than one line).
    const lines = (element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    };
    return { bannerHeight: banner.getBoundingClientRect().height, sentenceLines: lines(banner.querySelector("span") ?? banner),
      buttonLines: button ? lines(button) : null, buttonFits: button ? button.scrollWidth <= button.clientWidth + 1 : false };
  })()`);
  check(`${theme}: at 760 px the restart banner is one line and "Restart now" does not wrap`,
    saved !== null && saved.sentenceLines === 1 && saved.buttonLines === 1 && saved.buttonFits, JSON.stringify(saved));
  await shot(win, `${theme}-voice-agent-7-restart-banner`);
  win.destroy();
}

// Shows the window ACTIVE (Mica draws only then) and saves the composed desktop where it sits.
// The window takes focus for about two seconds. Nothing is clicked or pressed.
const SHOT_PS1 = String.raw`
param([int]$X, [int]$Y, [int]$W, [int]$H, [string]$Path)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[D]::SetProcessDPIAware() | Out-Null
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($X, $Y, 0, 0, (New-Object System.Drawing.Size $W, $H))
$bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
"saved"
`;

async function desktopShot(win, name) {
  if (pngDir === null) return;
  const { execFileSync } = require("node:child_process");
  const script = join(pngDir, "_shot.ps1");
  writeFileSync(script, SHOT_PS1);
  win.show();
  win.focus();
  await sleep(1800);
  const scale = screen.getDisplayMatching(win.getBounds()).scaleFactor;
  const b = win.getBounds();
  execFileSync("powershell.exe", [
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
    "-X", String(Math.round(b.x * scale)), "-Y", String(Math.round(b.y * scale)),
    "-W", String(Math.round(b.width * scale)), "-H", String(Math.round(b.height * scale)),
    "-Path", join(pngDir, `${name}.png`),
  ], { encoding: "utf8" });
  rmSync(script, { force: true });
  check(`${name}: the window was active for the Mica picture`, win.isFocused(), "Windows may refuse the foreground to a script; then the picture shows the inactive look");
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
  ipcMain.handle("settings:get", () => PAYLOAD);
  ipcMain.handle("settings:updates", () => PAYLOAD.updates);
  // M39g: the deep link is taken once; History has one page; a save "needs a restart" (nothing saved).
  ipcMain.handle("settings:take-target", () => {
    const target = TARGET;
    TARGET = null;
    return target;
  });
  ipcMain.handle("settings:history-page", (_event, query, before) => (before === undefined || before === null) && !query ? HISTORY : []);
  ipcMain.handle("settings:save", () => ({ ok: true, restart: "button" }));
  ipcMain.handle("settings:setup-key", () => ({ saved: false, sentence: "I couldn't reach OpenAI. Check your internet connection.", canSaveAnyway: true }));
  ipcMain.handle("settings:setup-step", () => null);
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
    await voiceAgent(theme);
    await overlay(theme);
    await marker(theme);
  }

  check("no page reported a Content-Security-Policy violation", cspViolations.length === 0, cspViolations.join(" | "));

  for (const [label, ok, detail] of checks) console.log(`[look] ${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(`[look] ${checks.length - failed}/${checks.length} passed${pngDir ? `; screenshots in ${pngDir}` : ""}`);
  app.exit(failed === 0 ? 0 : 1);
});
