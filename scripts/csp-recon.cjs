// CSP recon (M35): does the renderer Content-Security-Policy (src/main/csp.ts) hold on the BUILT
// pages in a real Electron, and does it refuse nothing the app itself loads?
//
//   npm run build
//   node scripts/csp-recon.cjs        (launches electron on this file; ELECTRON_RUN_AS_NODE cleared)
//
// Opens five HIDDEN windows — no keys, no clicks, no model calls, nothing shown — loads
// out/renderer/{index,pill,settings,confirm,overlay}.html with their real preloads, and reports:
//   1. every CSP violation Chromium logs while each page loads (expected: none);
//   2. that each page actually ran its script (bar mounted, pill root present, marker placed);
//   3. on the command bar: the chime file and a Blob-URL clip both load under media-src;
//   4. a NEGATIVE CONTROL on every page: an injected inline <script> and an eval() must be
//      REFUSED. Without this a missing policy would read as "no violations".
// Exit 0 when all hold, 1 otherwise.
"use strict";

if (!process.versions.electron) {
  const { spawnSync } = require("node:child_process");
  const electron = require("electron");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, [__filename], { stdio: "inherit", env });
  process.exit(run.status ?? 1);
}

const { app, BrowserWindow } = require("electron");
const { join } = require("node:path");
const { readdirSync, existsSync } = require("node:fs");

const OUT = join(__dirname, "..", "out");
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

function open(page, preload, search) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      ...(preload ? { preload: join(OUT, "preload", preload) } : {}),
    },
  });
  const violations = [];
  win.webContents.on("console-message", ({ message }) => {
    if (/Content Security Policy|Refused to/i.test(message)) violations.push(message);
  });
  const loaded = win.loadFile(join(OUT, "renderer", page), search ? { search } : undefined);
  return { win, violations, loaded };
}

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The negative control. Runs from executeJavaScript (which CSP does not govern) and asks the PAGE
// to do the two things the policy must refuse.
const PROBE = `(() => {
  window.__inlineRan = false;
  const s = document.createElement("script");
  s.textContent = "window.__inlineRan = true";
  document.head.appendChild(s);
  let evalRefused = false;
  try { (0, eval)("1"); } catch (e) { evalRefused = e instanceof EvalError; }
  return { inlineRan: window.__inlineRan, evalRefused };
})()`;

async function negativeControl(label, page) {
  const before = page.violations.length;
  const probe = await page.win.webContents.executeJavaScript(PROBE);
  await settle(200);
  check(
    `${label}: injected inline script refused`,
    probe.inlineRan === false && page.violations.length > before,
    `ran=${probe.inlineRan}, new violations=${page.violations.length - before}`,
  );
  check(`${label}: eval refused`, probe.evalRefused === true);
}

app.whenReady().then(async () => {
  if (!existsSync(join(OUT, "renderer", "index.html"))) {
    console.error("out/renderer is missing - run `npm run build` first.");
    app.exit(1);
    return;
  }

  // --- Command bar -----------------------------------------------------------------------
  const bar = open("index.html", "preload.js");
  await bar.loaded;
  await settle(800);
  check("index.html: no violation while loading", bar.violations.length === 0, bar.violations.join(" | "));
  const mounted = await bar.win.webContents.executeJavaScript(
    `document.getElementById("root")?.childElementCount ?? -1`,
  );
  check("index.html: React mounted the bar", mounted > 0, `root children=${mounted}`);

  const chime = readdirSync(join(OUT, "renderer", "assets")).find((f) => /^needs-you-.*\.wav$/.test(f));
  const media = await bar.win.webContents.executeJavaScript(`(async () => {
    const load = (src) => new Promise((resolve) => {
      const a = new Audio();
      a.addEventListener("canplaythrough", () => resolve("ok"), { once: true });
      a.addEventListener("error", () => resolve("error " + (a.error && a.error.code)), { once: true });
      a.src = src; a.load();
      setTimeout(() => resolve("timeout"), 3000);
    });
    // A 0.1 s silent 16-bit mono WAV, built here: the same kind of bytes player.ts receives.
    const n = 1600, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true);
    v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    const blobUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    return { chime: await load("./assets/${chime}"), blob: await load(blobUrl) };
  })()`);
  check("index.html: chime file loads", media.chime === "ok", media.chime);
  check("index.html: Blob-URL clip loads (spoken replies)", media.blob === "ok", media.blob);
  check("index.html: no violation from either", bar.violations.length === 0, bar.violations.join(" | "));
  await negativeControl("index.html", bar);

  // --- Status pill -----------------------------------------------------------------------
  const pill = open("pill.html", "pill.js");
  await pill.loaded;
  await settle(500);
  check("pill.html: no violation while loading", pill.violations.length === 0, pill.violations.join(" | "));
  const pillScript = await pill.win.webContents.executeJavaScript(
    `typeof window.pill === "object" && document.getElementById("pill") !== null`,
  );
  check("pill.html: page and bridge present", pillScript === true);
  await negativeControl("pill.html", pill);

  // --- Settings window (M35) ---------------------------------------------------------------
  // Its real preload, with no main-process handlers registered: `get` rejects, so the page shows
  // "Loading…". What is checked is the policy — the page loads its own script and stylesheet and
  // nothing is refused — plus the negative control.
  const settings = open("settings.html", "settings.js");
  await settings.loaded;
  await settle(500);
  check("settings.html: no violation while loading", settings.violations.length === 0, settings.violations.join(" | "));
  const settingsRan = await settings.win.webContents.executeJavaScript(
    `typeof window.settings === "object" && (document.getElementById("root")?.childElementCount ?? 0) > 0`,
  );
  check("settings.html: bridge present and React mounted", settingsRan === true);
  await negativeControl("settings.html", settings);

  // --- Confirm window (M39e; checked here since M42a) ---------------------------------------
  const confirm = open("confirm.html", "confirm.js");
  await confirm.loaded;
  await settle(500);
  check("confirm.html: no violation while loading", confirm.violations.length === 0, confirm.violations.join(" | "));
  const confirmReady = await confirm.win.webContents.executeJavaScript(
    `typeof window.confirmDialog === "object" && document.getElementById("confirm") !== null`,
  );
  check("confirm.html: page and bridge present", confirmReady === true);
  await negativeControl("confirm.html", confirm);

  // --- Pointing overlay --------------------------------------------------------------------
  const overlay = open("overlay.html", null, "x=40&y=60&w=120&h=30&sx=400&sy=0&label=Send&mode=window&n=1");
  await overlay.loaded;
  await settle(500);
  check("overlay.html: no violation while loading", overlay.violations.length === 0, overlay.violations.join(" | "));
  const placed = await overlay.win.webContents.executeJavaScript(`(() => {
    const box = document.getElementById("box-line"), l = document.getElementById("label");
    return { traced: (box.getAttribute("d") ?? "").length > 0, label: l.textContent, release: typeof window.release };
  })()`);
  check(
    "overlay.html: marker script ran (moved out of the page)",
    placed.traced && placed.label === "Send" && placed.release === "function",
    JSON.stringify(placed),
  );
  await negativeControl("overlay.html", overlay);

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  app.exit(failed === 0 ? 0 : 1);
});
