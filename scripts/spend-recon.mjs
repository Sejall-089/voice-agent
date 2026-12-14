// M42d, against the real thing: a build of the app at its monthly limit, then with the limit off. The data
// folder is a throwaway and the key is made up, so nothing can be charged.
//
//   node scripts/spend-recon.mjs "<...>\dist\win-unpacked\Voice Agent.exe" [folder for pictures]
//
// It shows the Voice Agent window and the notch for about a minute. ONE request goes to OpenAI, after the
// limit is turned off: "what time is it", with the made-up key, the screen and the clipboard both off.
//
// What no unit test can say: that the real notch shows the refusal and its button, that the button opens
// the limit, that nothing is asked of OpenAI at the limit, and that the total is there after a restart.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import WebSocket from "ws";

const exe = process.argv[2];
if (!exe || !fs.existsSync(exe)) throw new Error("Give the path of the built Voice Agent.exe");
const PORT = 9342;
const pictures = process.argv[3] ?? null;
const FAKE_KEY = "sk-proj-made-up-for-spend-recon-000000000000000000";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "va-spend-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail === "" ? "" : `  (${detail})`}`);
};
async function until(what, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(what).catch(() => null);
    if (value) return value;
    if (Date.now() > end) return null;
    await sleep(150);
  }
}
const powershell = (script) => execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
// The app's own processes for this folder, then the helpers it started.
function running() {
  return powershell(`Get-CimInstance Win32_Process -Filter "Name='Voice Agent.exe'" | ForEach-Object { "$($_.ProcessId)\t$($_.CommandLine)" }`)
    .split("\n")
    .filter((line) => line.includes(folder))
    .map((line) => ({ pid: Number(line.split("\t")[0]), main: !line.includes("--type=") }));
}
const helpersOf = (pid) =>
  powershell(`Get-CimInstance Win32_Process -Filter "Name='powershell.exe' AND ParentProcessId=${pid}" | ForEach-Object { $_.ProcessId }`)
    .split("\n").map(Number).filter((n) => n > 0);
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function start() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn(exe, [`--user-data-dir=${folder}`, `--inspect=127.0.0.1:${PORT}`], { env, stdio: "ignore", detached: true }).unref();
}
const log = () => {
  try {
    return fs.readFileSync(path.join(folder, "logs", "voice-agent.log"), "utf8");
  } catch {
    return "";
  }
};
const ready = (n) => until(() => log().split("[main] ready").length - 1 >= n, 40_000);

async function evaluate(expression) {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  const reply = new Promise((resolve) =>
    socket.on("message", (data) => {
      const message = JSON.parse(data);
      if (message.id === 1) resolve(message.result);
    }),
  );
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, includeCommandLineAPI: true, returnByValue: true, awaitPromise: true } }));
  const result = await Promise.race([reply, sleep(15_000).then(() => null)]);
  socket.close();
  if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception));
  return result?.result?.value;
}
const E = `const { BrowserWindow, globalShortcut } = process.mainModule.require("electron");`;
const inPage = (code) =>
  evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("settings.html")); return w.webContents.executeJavaScript(${JSON.stringify(code)}); })()`);
const text = () => inPage(`document.querySelector(".pane").textContent`);
const press = (label) => inPage(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return Boolean(b); })()`);

// The notch: its page's address ends in index.html.
const inNotch = (code) =>
  evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html")); return w.webContents.executeJavaScript(${JSON.stringify(code)}); })()`);
const notchVisible = () =>
  evaluate(`(() => { ${E} return BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html")).isVisible(); })()`);
const said = () => inNotch(`document.querySelector(".command-echo .echo-text")?.textContent ?? null`);
async function picture(page, name) {
  if (pictures === null) return;
  const png = await evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(${JSON.stringify(page)})); return (await w.webContents.capturePage()).toPNG().toString("base64"); })()`);
  fs.writeFileSync(path.join(pictures, name), Buffer.from(png, "base64"));
}
const type = (selector, value) =>
  inPage(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(b, ${JSON.stringify(value)}); b.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
const stop = async () => {
  const main = running().find((p) => p.main);
  await evaluate(`(() => { ${E} process.mainModule.require("electron").app.quit(); })()`).catch(() => null);
  if ((await until(() => running().length === 0)) !== true) throw new Error(`did not quit: ${main?.pid}`);
};
const openWindow = () => until(() => text().catch(() => null));

try {
  console.log("\nSetting it up: a made-up key, the screen and the clipboard off, a $1 limit");
  start();
  await ready(1);
  await openWindow();
  await inPage(`window.settings.setScreen(false)`);
  await inPage(`window.settings.setClipboard(false)`);
  const saved = await inPage(`window.settings.save({ OPENAI_API_KEY: ${JSON.stringify(FAKE_KEY)} })`);
  check(saved?.ok === true, "the key is saved");
  await press("Skip setup").catch(() => null);
  await inPage(`window.settings.setupStep("done")`);
  await stop();
  // $1.25 already spent this month, written where the app keeps it.
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const db = new DatabaseSync(path.join(folder, "memory.db"));
  db.prepare("INSERT INTO settings (key, value) VALUES ('spend.month', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    JSON.stringify({ month, usd: 1.25, unpriced: 0, since: null }),
  );
  // And one past instruction, so that "Ask again" (the hotkey's own path) has something to ask.
  const row = { id: "recon", instruction: "what time is it", kind: "work", state: "done", result: "It is noon.", created_at: Date.now() - 60_000, updated_at: Date.now() - 59_000 };
  db.prepare(`INSERT INTO jobs (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
  db.close();

  console.log("\nAfter a restart");
  start();
  await ready(2);
  await evaluate(`(() => { ${E} process.mainModule.require("electron").app.emit("second-instance"); })()`);
  await openWindow();
  await press("Status");
  await until(async () => (await text()).includes("this month"));
  check((await text()).includes("About $1.25 this month"), "the total is still there");
  await type("#spend-limit", "lots");
  await press("Save");
  check((await until(async () => (await text()).includes("Type an amount in dollars"))) === true, "something that isn't an amount is refused");
  await type("#spend-limit", "1");
  await press("Save");
  check((await until(async () => (await text()).includes("Reached: new instructions are refused"))) === true, "a $1 limit is taken, and is already reached");
  await picture("settings.html", "spend-1-status-reached.png");

  console.log("\nAn instruction at the limit");
  // The notch is hidden: this is what a press of the hotkey meets.
  await inPage(`window.settings.historyAskAgain("recon")`);
  const refusal = await until(said);
  check(refusal === "You've reached your $1.00 limit for this month.", "the notch says so", String(refusal));
  check((await notchVisible()) === true, "and is on screen");
  await sleep(700);
  await picture("index.html", "spend-2-notch.png");
  await sleep(2500);
  check(/refused - the monthly limit is reached/.test(log()), "the log says why");
  check(!/\[realtime\]|\[llm\] |\[main\] (ok|answered|error)|ask again accepted/.test(log().split("starting").at(-1)), "nothing was started, and OpenAI was not asked");

  console.log("\nThe button, and turning it off");
  await inPage(`[...document.querySelectorAll(".sidebar .nav")].find((b) => b.textContent === "History").click()`);
  await inNotch(`(document.querySelector(".setup-button").click(), true)`);
  check((await until(() => inPage(`document.querySelector('[data-card="spending"]')?.classList.contains("lit") ?? false`), 5000)) === true, "Change limit opens the limit, lit");
  await press("Turn off");
  check((await until(async () => !(await text()).includes("Reached:"))) === true, "the limit is off");
  await inPage(`window.settings.historyAskAgain("recon")`);
  await until(() => inNotch(`document.querySelector("textarea, input")?.value === "what time is it"`));
  await inNotch(`(window.api.submit("what time is it"), true)`);
  const answer = await until(async () => { const line = await said(); return line === refusal ? null : line; }, 30_000);
  check(answer === "OpenAI rejected your key. Check it in Settings, under Accounts.", "now OpenAI is asked, and its refusal of the made-up key is in our words", String(answer));
  check(!log().includes(FAKE_KEY), "the key is not in the log");
} catch (error) {
  check(false, "the script ran to its end", String(error));
} finally {
  for (const p of running()) try { execFileSync("taskkill", ["/F", "/PID", String(p.pid)], { stdio: "ignore" }); } catch { /* gone with its parent */ }
  await sleep(800);
  if (failures > 0) console.log(`\nThe log is kept: ${folder}`);
  else fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
}
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
