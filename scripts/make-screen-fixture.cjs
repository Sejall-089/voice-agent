// Draws the screenshots the M36 eval shows the model (tests/eval/screenTalk.eval.test.ts), at the
// size the app sends (1280 wide), as JPEG quality 70 — the app's own encoding.
//
//   env -u ELECTRON_RUN_AS_NODE npx electron scripts/make-screen-fixture.cjs
//
// Shows nothing on screen (offscreen windows). Writes, in tests/eval/fixtures/:
//   screen-error-dialog.jpg   an older-style Notepad with an "Access is denied" dialog over it
//   screen-notepad11.jpg      (M36 fix) WINDOWS 11 Notepad as the live run saw it: tabs, a
//                             File / Edit / View menu, a settings gear, and NO Format menu. The
//                             first fixture drew a Format menu, so the eval could not see that
//                             the planner's explanation named a menu this Notepad does not have.
//   screen-chart.jpg          (M36 fix) a bar chart page in a browser, the live run's H2 page
//
// They are drawn, not captured: a real capture of this machine shows whatever else was open.
"use strict";

const { app, BrowserWindow } = require("electron");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

const BODY = "margin:0;overflow:hidden;width:1280px;height:720px;font:14px 'Segoe UI',sans-serif";

const ERROR_DIALOG = `<!doctype html><html><body style="${BODY};background:#2b5797">
<div style="position:absolute;left:80px;top:50px;width:1000px;height:600px;background:#fff;border:1px solid #888">
  <div style="height:32px;background:#f3f3f3;display:flex;align-items:center;padding:0 12px">report.txt - Notepad</div>
  <div style="height:28px;display:flex;gap:18px;align-items:center;padding:0 12px;border-bottom:1px solid #ddd">
    <span>File</span><span>Edit</span><span>Format</span><span>View</span><span>Help</span>
  </div>
  <pre style="margin:12px;font:15px Consolas,monospace">Quarterly numbers
Revenue up 12%
Churn down to 3.1%</pre>
</div>
<div style="position:absolute;left:400px;top:250px;width:440px;height:170px;background:#fff;border:1px solid #666;box-shadow:0 8px 30px rgba(0,0,0,.4)">
  <div style="height:30px;background:#f3f3f3;display:flex;align-items:center;padding:0 12px">Save As</div>
  <div style="display:flex;gap:16px;padding:18px">
    <div style="width:32px;height:32px;border-radius:50%;background:#e81123;color:#fff;font:bold 22px sans-serif;display:flex;align-items:center;justify-content:center">×</div>
    <div>C:\\Program Files\\report.txt<br>Access is denied.<br>Contact your administrator to get permission.</div>
  </div>
  <div style="position:absolute;right:16px;bottom:14px;border:1px solid #0067c0;padding:4px 26px">OK</div>
</div></body></html>`;

// Windows 11 Notepad, light theme, as this machine's is (looked at 2026-12-04): the tab strip, then
// File / Edit / View, an account icon and a "⋯" button (UI Automation: "User avatar" and "More
// options"; Settings, and the font, are behind ⋯); a status bar at the bottom. No Format menu, no
// gear. The first version of this drew a gear, from memory, and the eval passed on it.
const NOTEPAD11 = `<!doctype html><html><body style="${BODY};background:#1f3b5c">
<div style="position:absolute;left:120px;top:60px;width:1040px;height:600px;background:#fff;border:1px solid #999;border-radius:8px;overflow:hidden">
  <div style="height:40px;background:#eef1f5;display:flex;align-items:flex-end;padding:0 10px;gap:4px">
    <div style="background:#fff;border-radius:8px 8px 0 0;padding:9px 14px;display:flex;gap:28px">
      <span>📝 Quarterly report draft</span><span>✕</span></div>
    <div style="padding:9px 12px;font-size:18px">+</div>
    <div style="margin-left:auto;display:flex;gap:26px;padding:9px 8px"><span>—</span><span>☐</span><span>✕</span></div>
  </div>
  <div style="height:38px;display:flex;align-items:center;gap:26px;padding:0 16px;border-bottom:1px solid #e3e3e3">
    <span>File</span><span>Edit</span><span>View</span>
    <span style="margin-left:150px;width:24px;height:24px;border-radius:50%;background:#e6e6e6;display:flex;align-items:center;justify-content:center;font-size:13px">👤</span>
    <span style="font-size:18px;letter-spacing:1px">⋯</span>
  </div>
  <div style="padding:14px 16px;font:16px Consolas,monospace">Quarterly report draft. Churn down to 3.1 percent.</div>
  <div style="position:absolute;bottom:0;left:0;right:0;height:30px;border-top:1px solid #e3e3e3;display:flex;gap:40px;align-items:center;padding:0 16px;color:#555;font-size:12px">
    <span>Ln 1, Col 51</span><span>50 characters</span><span style="margin-left:auto">100%</span><span>Windows (CRLF)</span><span>UTF-8</span>
  </div>
</div></body></html>`;

// The live run's chart page, in a plain browser frame.
const CHART = `<!doctype html><html><body style="${BODY};background:#dfe3e8">
<div style="position:absolute;left:40px;top:20px;width:1200px;height:680px;background:#fff;border:1px solid #aaa">
  <div style="height:34px;background:#f1f3f4;display:flex;align-items:center;padding:0 12px;gap:10px">
    <span style="background:#fff;padding:5px 14px;border-radius:6px">Signups dashboard</span></div>
  <div style="height:30px;display:flex;align-items:center;padding:0 12px;color:#555;border-bottom:1px solid #ddd">file:///C:/dashboards/signups.html</div>
  <div style="padding:10px 30px">
    <div style="font-size:26px;font-weight:600">Weekly signups, Q3</div>
    <div style="color:#666;margin:4px 0 6px">Source: product analytics. Week 9 had the pricing-page outage.</div>
    <svg width="900" height="420" viewBox="0 0 900 420" font-size="14">
      <line x1="60" y1="360" x2="880" y2="360" stroke="#333"/><line x1="60" y1="20" x2="60" y2="360" stroke="#333"/>
      <text x="20" y="364">0</text><text x="12" y="264">500</text><text x="6" y="164">1000</text><text x="6" y="64">1500</text>
      <g fill="#4a7bd0">
        <rect x="80" y="230" width="50" height="130"/><rect x="150" y="214" width="50" height="146"/>
        <rect x="220" y="196" width="50" height="164"/><rect x="290" y="180" width="50" height="180"/>
        <rect x="360" y="160" width="50" height="200"/><rect x="430" y="140" width="50" height="220"/>
        <rect x="500" y="118" width="50" height="242"/><rect x="570" y="100" width="50" height="260"/>
        <rect x="640" y="300" width="50" height="60" fill="#d04a4a"/><rect x="710" y="90" width="50" height="270"/>
        <rect x="780" y="70" width="50" height="290"/>
      </g>
      <g text-anchor="middle"><text x="105" y="380">W1</text><text x="175" y="380">W2</text><text x="245" y="380">W3</text><text x="315" y="380">W4</text><text x="385" y="380">W5</text><text x="455" y="380">W6</text><text x="525" y="380">W7</text><text x="595" y="380">W8</text><text x="665" y="380">W9</text><text x="735" y="380">W10</text><text x="805" y="380">W11</text></g>
    </svg>
  </div>
</div></body></html>`;

const FIXTURES = [
  ["screen-error-dialog.jpg", ERROR_DIALOG],
  ["screen-notepad11.jpg", NOTEPAD11],
  ["screen-chart.jpg", CHART],
];

// Destroying the only window would otherwise start quitting the app before the next one loads.
app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  for (const [name, html] of FIXTURES) {
    const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { offscreen: true } });
    // From a file: a second data: URL in one run failed to load (ERR_FAILED) on Electron 33.
    const page = join(tmpdir(), `m36-fixture-${name}.html`);
    writeFileSync(page, html, "utf8");
    await win.loadFile(page);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const image = await win.capturePage();
    const out = join(__dirname, "..", "tests", "eval", "fixtures", name);
    writeFileSync(out, image.resize({ width: 1280 }).toJPEG(70));
    console.log(`wrote ${out} (${image.getSize().width}x${image.getSize().height})`);
    win.destroy();
  }
  app.exit(0);
});
