// M42c, against the real thing: a build of the app, started as a brand-new person starts it, taken through
// the guided setup. No real key is used and no model is called. One request goes to OpenAI: "does this key
// work?", with a made-up key, to see the real refusal. The data folder is a throwaway.
//
//   node scripts/setup-recon.mjs "<...>\dist\win-unpacked\Voice Agent.exe"
//
// It shows the Voice Agent window for about a minute, and opens the microphone for a few seconds at the
// setup's second step: only its level is read. While it runs, it holds one of the app's hotkeys.
//
// What no unit test can say: that a key saved seconds after the very first start is still there after the
// restart (Windows' key file is written late, M42a), that the real microphone opens for this page, that
// Windows grants the hotkey picked and lets go of the old one, and that Quit leaves nothing running.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const exe = process.argv[2];
if (!exe || !fs.existsSync(exe)) throw new Error("Give the path of the built Voice Agent.exe");
const PORT = 9341;
const FAKE_KEY = "sk-proj-made-up-for-setup-recon-000000000000000000";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "va-setup-"));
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
const held = () =>
  evaluate(`(() => { ${E} return ["Alt+Space", "CommandOrControl+Shift+Space", "CommandOrControl+Alt+Space", "CommandOrControl+Alt+M", "Alt+Shift+Space"].filter((c) => globalShortcut.isRegistered(c)); })()`);
const step = () => inPage(`document.querySelector(".pane")?.dataset.step ?? document.querySelector(".pane")?.dataset.page ?? null`);
const text = () => inPage(`document.querySelector(".pane").textContent`);
const press = (label) => inPage(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return Boolean(b); })()`);
const pick = (combo) =>
  inPage(`(() => { const s = document.querySelector('select[aria-label="Hotkey"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, ${JSON.stringify(combo)}); s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);

try {
  console.log("\nA brand-new person");
  start();
  check((await until(step, 40_000)) === "key", "the first start opens the setup at the key", String(await step().catch(() => null)));
  await inPage(`(() => { const b = document.querySelector("#setup-key"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(b, ${JSON.stringify(FAKE_KEY)}); b.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await press("Check and continue");
  const refusal = await until(() => inPage(`document.querySelector('[role="alert"]')?.textContent ?? null`), 15_000);
  check(refusal === "OpenAI rejected that key. Check it was copied whole.", "OpenAI itself refuses a made-up key, in our words", String(refusal));
  check((await step()) === "key" && !log().includes("setup: key saved"), "and nothing was saved");

  console.log("\nThe key, the restart, and carrying on");
  const before = running().find((p) => p.main)?.pid;
  const saved = await inPage(`window.settings.setupKey(${JSON.stringify(FAKE_KEY)}, true)`).catch(() => null);
  check(saved === null || saved === undefined || saved.saved === true, "saved", JSON.stringify(saved ?? "the app went before it could answer"));
  await ready(2);
  const now = await until(() => running().find((p) => p.main && p.pid !== before)?.pid);
  check(now !== null && !alive(before), "the app restarted by itself, and the old one is gone", `${before} -> ${now}`);
  check((await until(step)) === "microphone", "it carries on at the microphone", String(await step().catch(() => null)));
  const payload = await inPage(`window.settings.get().then((p) => ({ firstRun: p.firstRun, set: p.view.OPENAI_API_KEY.set, hotkey: p.hotkey.current }))`);
  check(payload.firstRun === false && payload.set === true, "the key saved seconds after the first start can still be read", JSON.stringify(payload));
  check(!log().includes(FAKE_KEY) && !log().includes("made-up-for-setup-recon"), "the key is not in the log");

  console.log("\nThe microphone");
  const name = await until(() => inPage(`(() => { const t = document.querySelector(".mic-name")?.textContent; return document.querySelector('.pane [role="alert"]')?.textContent ?? (t && !t.startsWith("Opening") ? t : null); })()`), 10_000);
  check((await inPage(`document.querySelector(".mic-name") !== null`)) && name !== null, "it opens, with its name", String(name));
  await press("Continue");
  check((await until(step)) === "try", "on to trying it");

  console.log("\nThe hotkey");
  const first = await held();
  check(first.length === 1 && first[0] === payload.hotkey?.combo, "Windows granted exactly the one the window names", `${first} / ${payload.hotkey?.label}`);
  let chosen = null;
  for (const combo of ["Alt+Shift+Space", "CommandOrControl+Alt+M", "CommandOrControl+Shift+Space"].filter((c) => c !== first[0])) {
    await pick(combo);
    await sleep(600);
    if ((await held())[0] === combo) {
      chosen = combo;
      break;
    }
    console.log(`      ${combo}: ${await inPage(`document.querySelector(".hotkey-note")?.textContent ?? "refused, with nothing said"`)}`);
  }
  check(chosen !== null && (await held()).join() === chosen, "another one works at once, and the old one is let go", String(await held()));
  await press("Continue");
  check((await until(step)) === "privacy", "on to privacy");
  await press("Finish");
  check((await until(() => step().then((s) => s === "history"))) === true, "Finish goes to History");

  console.log("\nQuit");
  await inPage(`[...document.querySelectorAll(".sidebar .nav")].find((b) => b.textContent === "Status").click()`);
  const main = running().find((p) => p.main).pid;
  const helpers = helpersOf(main);
  await press("Quit Voice Agent").catch(() => null);
  check((await until(() => running().length === 0)) === true, "every window and process of the app is gone");
  check((await until(() => helpers.every((pid) => !alive(pid)))) === true, "and the helpers it started", `${helpers.length} helpers`);
  check(!/restarting|stopped itself/.test(log().split("[settings] quit").at(-1)), "it is not taken for a crash");

  console.log("\nThe next start");
  start();
  await ready(3);
  await until(held);
  check((await held()).join() === chosen, "the chosen hotkey is the one it takes", String(await held()));
  check(!log().split("starting").at(-1).includes("setup - opening"), "the setup doesn't come back");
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
