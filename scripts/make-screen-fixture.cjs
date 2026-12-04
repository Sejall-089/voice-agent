// Draws the screenshot the M36 eval shows the model (tests/eval/screenTalk.eval.test.ts): a
// Notepad-like window with a Windows-style "Access is denied" error dialog over it, at the size
// the app sends (1280x720), as JPEG quality 70 — the app's own encoding.
//
//   env -u ELECTRON_RUN_AS_NODE npx electron scripts/make-screen-fixture.cjs
//
// Shows nothing on screen (offscreen window). Writes tests/eval/fixtures/screen-error-dialog.jpg.
"use strict";

const { app, BrowserWindow } = require("electron");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const HTML = `<!doctype html><html><body style="margin:0;overflow:hidden;width:1280px;height:720px;background:#2b5797;font:14px 'Segoe UI',sans-serif">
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

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HTML)}`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const image = await win.capturePage();
  const out = join(__dirname, "..", "tests", "eval", "fixtures", "screen-error-dialog.jpg");
  writeFileSync(out, image.resize({ width: 1280 }).toJPEG(70));
  console.log(`wrote ${out} (${image.getSize().width}x${image.getSize().height})`);
  app.exit(0);
});
