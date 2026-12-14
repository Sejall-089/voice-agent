// M42b. A page whose process has died WITHOUT Electron saying so. A program started in the same moment as
// a page inherits the page's pipe from node's spawn, and holds it open; Chromium learns of a page's death
// only from that pipe closing. This makes that happen on purpose, then tries ways to get the page back.
//
//   (clear ELECTRON_RUN_AS_NODE)  npx electron scripts/page-lost-recon.cjs
//
// Windows are at x = -4000. Nothing is sent anywhere; the data folder is a throwaway.
const { app, BrowserWindow } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "va-page-lost-"));
app.setPath("userData", folder);
const file = path.join(folder, "page.html");
fs.writeFileSync(file, "<title>page</title><body>here</body>");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const within = (promise, ms) => Promise.race([promise.then((v) => v ?? true, (e) => `error ${e.code ?? e.message}`), sleep(ms).then(() => "NOTHING")]);
const helper = () => spawn("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep 120"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });

const open = () => {
  const win = new BrowserWindow({ x: -4000, y: 0, width: 300, height: 200, show: false });
  win.showInactive();
  win.events = [];
  win.webContents.on("render-process-gone", (_e, d) => win.events.push(d.reason));
  return win;
};
// Until a page is found whose pipe is held: which spawn catches it is a race.
async function lost(label) {
  for (let attempt = 1; attempt <= 12; attempt++) {
    const win = open();
    const loaded = win.loadFile(file);
    const held = [];
    for (let n = 0; n < 4; n++) { held.push(helper()); await sleep(4); }
    await loaded;
    const pid = win.webContents.getOSProcessId();
    process.kill(pid);
    await sleep(700);
    if (win.events.length === 0 && !alive(pid)) {
      console.log(`${label}: process ${pid} is dead, Electron has said nothing (try ${attempt}; isCrashed ${win.webContents.isCrashed()})`);
      return { win, held, pid };
    }
    held.forEach((h) => h.kill());
    win.destroy();
  }
  console.log(`${label}: could not make it happen`);
  return null;
}
const here = (win) => within(win.webContents.executeJavaScript("document.body.innerText"), 1500);
const ways = {
  "reload": async (win) => { win.webContents.reload(); await sleep(1500); },
  "forcefullyCrashRenderer, then reload": async (win) => { win.webContents.forcefullyCrashRenderer(); await sleep(300); win.webContents.reload(); await sleep(1500); },
  "loadFile again": async (win) => within(win.loadFile(file), 3000),
  "about:blank, then the page": async (win) => { await within(win.loadURL("about:blank"), 3000); await within(win.loadFile(file), 3000); },
  "data: page, then the page": async (win) => { await within(win.loadURL("data:text/html,"), 3000); await within(win.loadFile(file), 3000); },
};

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  for (const [name, way] of Object.entries(ways)) {
    const it = await lost(name);
    if (!it) continue;
    const began = Date.now();
    await way(it.win);
    const took = Date.now() - began;
    const text = await here(it.win);
    console.log(`   page says: ${text}; process ${it.pid} to ${it.win.webContents.getOSProcessId()}; ${took} ms; events ${JSON.stringify(it.win.events)}`);
    // The holder ends later: does the OLD page's death arrive, and hurt the new one?
    it.held.forEach((h) => h.kill());
    await sleep(800);
    console.log(`   after the holder ended: page says: ${await here(it.win)}; events ${JSON.stringify(it.win.events)}`);
    it.win.destroy();
  }
  app.on("quit", () => { try { fs.rmSync(folder, { recursive: true, force: true }); } catch {} });
  app.quit();
});
