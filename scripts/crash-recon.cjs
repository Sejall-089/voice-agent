// M42b recon: what Electron really does when a page or the main process fails. Nothing of the app is
// loaded, the data folder is a throwaway, and every window is off screen (x = -4000). Run with
// ELECTRON_RUN_AS_NODE unset:   electron scripts/crash-recon.cjs [--phase=main-<n> --dir=<folder>]
//
//   A  forcefullyCrashRenderer on a hidden and on a shown window: the reason, how long, what reload()
//      does inside the handler and just after it, and whether the window's shape and preload survive
//   B  the page's process killed from outside (taskkill), as Windows or a person would
//   C  a page stuck in a loop: does "unresponsive" ever fire, with and without input
//   D  a send to a page that is gone, or is loading
//   E  an uncaught exception in main with a listener: does the app live, and does relaunch + quit
//      start a new copy (a child copy of this script writes what it saw to a file)
const { app, BrowserWindow, ipcMain } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? "").split("=").slice(1).join("=");
const dir = arg("dir") || fs.mkdtempSync(path.join(os.tmpdir(), "va-crash-"));
app.setPath("userData", path.join(dir, "ud"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (line) => { console.log(line); fs.appendFileSync(path.join(dir, "out.txt"), `${line}\n`); };

if (arg("phase") === "main") {
  const runs = path.join(dir, "runs.txt");
  const how = arg("how");
  fs.appendFileSync(runs, `start ${Date.now()}\n`);
  const count = fs.readFileSync(runs, "utf8").split("\n").filter((l) => l.startsWith("start")).length;
  app.on("will-quit", () => fs.appendFileSync(runs, `will-quit ${Date.now()}\n`));
  process.on("uncaughtException", (error, origin) => {
    fs.appendFileSync(runs, `uncaught ${origin} ${error.constructor.name}\n`);
    if (count === 1) { app.relaunch(); app.quit(); }
  });
  app.whenReady().then(() => {
    const win = new BrowserWindow({ show: false });
    void win.loadURL("data:text/html,x");
    if (count > 1) { fs.appendFileSync(runs, "second copy is up\n"); setTimeout(() => app.exit(0), 300); return; }
    if (how === "ready") throw new TypeError("thrown inside whenReady");
    setTimeout(() => { throw new TypeError("thrown from a timer"); }, 300);
  });
  if (how === "ready") process.on("unhandledRejection", (e) => { fs.appendFileSync(runs, `unhandledRejection ${e.constructor.name}\n`); app.relaunch(); app.quit(); });
} else {
  const preload = path.join(dir, "preload.js");
  fs.writeFileSync(preload, `const { ipcRenderer } = require("electron"); ipcRenderer.send("hello"); ipcRenderer.on("ping", (_e, n) => ipcRenderer.send("pong", n));`);
  const page = path.join(dir, "page.html");
  fs.writeFileSync(page, "<body style='background:#234'>page<input autofocus></body>");
  let hellos = 0; const pongs = [];
  ipcMain.on("hello", () => { hellos += 1; });
  ipcMain.on("pong", (_e, n) => pongs.push(n));
  const make = async (show) => {
    const win = new BrowserWindow({ x: -4000, y: 100, width: 400, height: 200, show: false, frame: false, transparent: true, resizable: false, webPreferences: { preload, backgroundThrottling: false } });
    await win.loadFile(page);
    win.setShape([{ x: 10, y: 10, width: 100, height: 50 }]);
    if (show) win.showInactive();
    return win;
  };
  const gone = (win) => new Promise((r) => win.webContents.once("render-process-gone", (_e, d) => r({ at: Date.now(), ...d })));
  const loaded = (win, ms = 5000) => Promise.race([new Promise((r) => win.webContents.once("did-finish-load", () => r(Date.now()))), sleep(ms).then(() => null)]);

  app.on("window-all-closed", () => {});
  app.on("child-process-gone", (_e, d) => note(`   child-process-gone: ${d.type} ${d.reason}`));
  app.whenReady().then(async () => {
    for (const shown of [false, true]) {
      const win = await make(shown);
      const before = hellos; const t = Date.now(); const g = gone(win);
      win.webContents.forcefullyCrashRenderer();
      const d = await g;
      note(`A ${shown ? "shown " : "hidden"}: gone after ${d.at - t} ms, reason ${d.reason}, exit ${d.exitCode}, crashed ${win.webContents.isCrashed()}, visible ${win.isVisible()}, destroyed ${win.isDestroyed()}`);
      let threw = null; try { win.webContents.send("ping", "dead"); } catch (e) { threw = e.message; }
      note(`D   send to a gone page: ${threw === null ? "no error" : "threw"}`);
      const r = Date.now(); const l = loaded(win); win.webContents.reload();
      const at = await l; await sleep(200);
      note(`A   reload after the event: ${at === null ? "NEVER LOADED" : `loaded in ${at - r} ms`}, preload ran ${hellos - before}, visible ${win.isVisible()}, crashed ${win.webContents.isCrashed()}, dead ping answered ${pongs.includes("dead")}`);
      win.destroy();
    }
    {
      const win = await make(true); const before = hellos; const l = loaded(win);
      win.webContents.once("render-process-gone", () => win.webContents.reload());
      const t = Date.now(); win.webContents.forcefullyCrashRenderer();
      const at = await l; await sleep(200);
      note(`A   reload INSIDE the handler: ${at === null ? "NEVER LOADED" : `loaded ${at - t} ms after the crash`}, preload ran ${hellos - before}`);
      win.destroy();
    }
    {
      const win = await make(true); const g = gone(win); const t = Date.now();
      execFileSync("taskkill", ["/F", "/PID", String(win.webContents.getOSProcessId())]);
      const d = await g; const l = loaded(win); win.webContents.reload(); const at = await l;
      note(`B killed from outside: gone after ${d.at - t} ms, reason ${d.reason}, exit ${d.exitCode}; reload ${at === null ? "NEVER LOADED" : "loaded"}`);
      const l2 = loaded(win); win.webContents.reload(); win.webContents.send("ping", "loading"); await l2; await sleep(200);
      note(`D   send while loading: ${pongs.includes("loading") ? "arrived" : "LOST"}`);
      win.destroy();
    }
    for (const input of [false, true]) {
      const win = await make(true); let at = null; const t = Date.now();
      win.on("unresponsive", () => { at ??= Date.now() - t; });
      void win.webContents.executeJavaScript("setTimeout(() => { const e = Date.now() + 120000; while (Date.now() < e); }, 50)").catch(() => {});
      await sleep(300);
      if (input) for (let i = 0; i < 3; i++) { win.webContents.sendInputEvent({ type: "mouseDown", x: 20, y: 20, button: "left", clickCount: 1 }); win.webContents.sendInputEvent({ type: "mouseUp", x: 20, y: 20, button: "left", clickCount: 1 }); await sleep(100); }
      for (let i = 0; i < 45 && at === null; i++) await sleep(1000);
      note(`C stuck page, ${input ? "with input" : "no input  "}: unresponsive ${at === null ? "never in 45 s" : `after ${at} ms`}`);
      const g = gone(win); win.webContents.forcefullyCrashRenderer(); const d = await Promise.race([g, sleep(5000)]);
      const l = loaded(win); win.webContents.reload();
      note(`C   then forcefullyCrashRenderer: ${d ? `gone, ${d.reason}` : "NO EVENT"}; reload ${(await l) === null ? "NEVER LOADED" : "loaded"}`);
      win.destroy();
    }
    for (const how of ["timer", "ready"]) {
      const sub = path.join(dir, how); fs.mkdirSync(sub);
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
      spawn(process.execPath, [__filename, "--phase=main", `--how=${how}`, `--dir=${sub}`], { env, stdio: "ignore" });
      await sleep(8000);
      note(`E thrown from ${how}: ${fs.readFileSync(path.join(sub, "runs.txt"), "utf8").trim().replace(/\d{10,}/g, "").split("\n").map((x) => x.trim()).join(" > ")}`);
    }
    note("done"); app.exit(0);
  });
}
