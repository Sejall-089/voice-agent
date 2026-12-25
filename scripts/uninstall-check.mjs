// M47 part 2 (G), against the real thing: uninstalling takes "Start Voice Agent with Windows" away with the app.
//
//   node scripts/uninstall-check.mjs <a test installer .exe>
//
// The installer is this app built under another name, so that nothing of a real install is touched (a real one's entry is read before and
// after). In a copy of the repo made with `git archive`: package.json name "voice-agent-uninstall-test"; in electron-builder.yml, appId
// io.github.voiceagent.uninstalltest, productName "Voice Agent Uninstall Test", no shortcuts; then `npm ci` (a linked node_modules makes an app
// that can't start), electron-vite build, scripts/build-bridge.mjs, any out/THIRD_PARTY_LICENSES.txt, and electron-builder --win --publish never.
//
// Run it from an ordinary terminal: a program started by a packaged app (the Claude app's own shell) writes to a private copy of
// the registry, and the installer would be checked against that. About a minute. It shows the test app's window. Crash reports are off,
// there is no OpenAI key, and nothing is sent.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";

const setup = process.argv[2];
const NAME = "Voice Agent Uninstall Test";
const KEY = "voice-agent-uninstall-test";
const APP = path.join(process.env.LOCALAPPDATA, "Programs", NAME);
const exe = path.join(APP, `${NAME}.exe`);
const uninstaller = path.join(APP, `Uninstall ${NAME}.exe`);
const DATA = path.join(process.env.APPDATA, KEY);
const CACHE = path.join(process.env.LOCALAPPDATA, `${KEY}-updater`);
const PORT = 9352;
const RUN = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const APPROVED = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
for (const folder of [APP, DATA, CACHE]) if (fs.existsSync(folder)) throw new Error(`Left over from an earlier run: ${folder}`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail === "" ? "" : `  (${detail})`}`);
};
async function until(what, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(what).catch(() => null);
    if (value) return value;
    if (Date.now() > end) return null;
    await sleep(200);
  }
}
const read = (key, name) => {
  try {
    return execFileSync("reg.exe", ["query", key, "/v", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").at(-1).trim();
  } catch {
    return null;
  }
};
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "ELECTRON_RUN_AS_NODE" && !/^(OPENAI|ANTHROPIC)/.test(name)));
const install = () => execFileSync(setup, ["/S", "/CRASHREPORTS=0"], { env });
async function uninstall() {
  execFileSync(uninstaller, ["/S"], { env });
  await until(() => !fs.existsSync(exe));
  await sleep(2_000);
}

async function evaluate(expression) {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  const reply = new Promise((resolve) => socket.on("message", (data) => JSON.parse(data).id === 1 && resolve(JSON.parse(data).result)));
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, includeCommandLineAPI: true, returnByValue: true, awaitPromise: true } }));
  const result = await Promise.race([reply, sleep(10_000).then(() => null)]);
  socket.close();
  if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception));
  return result?.result?.value;
}
const inPage = (code) =>
  evaluate(`(async () => { const { BrowserWindow } = process.mainModule.require("electron"); const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("settings.html")); return w === undefined ? null : w.webContents.executeJavaScript(${JSON.stringify(code)}); })()`);

const others = () => JSON.stringify([RUN, APPROVED].map((key) => ["voice-agent", "Voice Agent", "electron.app.Voice Agent"].map((name) => read(key, name))));
const hers = others();
let app = null;
try {
  install();
  check(fs.existsSync(exe), "it is installed");
  app = spawn(exe, [`--inspect=127.0.0.1:${PORT}`], { env, stdio: "ignore" });
  await until(() => inPage("window.settings !== undefined"));
  await inPage("window.settings.setStartWithWindows(true)");
  check(read(RUN, KEY)?.includes(`"${exe}" --at-login`), "turned on in the app: Windows has the entry", String(read(RUN, KEY)?.slice(0, 60)));
  // As Task Manager writes it, so that there is a note to take away.
  if (read(APPROVED, KEY) === null) execFileSync("reg.exe", ["add", APPROVED, "/v", KEY, "/t", "REG_BINARY", "/d", "020000000000000000000000", "/f"], { stdio: "ignore" });
  execFileSync("taskkill", ["/F", "/T", "/PID", String(app.pid)], { stdio: "ignore" });
  await sleep(1_000);

  execFileSync(uninstaller, ["/S", "--updated"], { env });
  await until(() => !fs.existsSync(exe));
  await sleep(2_000);
  check(read(RUN, KEY) !== null, "an update's uninstall keeps it");
  install();
  await uninstall();
  check(read(RUN, KEY) === null && read(APPROVED, KEY) === null, "a real uninstall takes it away, and Task Manager's note of it");

  install();
  const elsewhere = '"C:\\Somewhere else\\Voice Agent Uninstall Test.exe" --at-login';
  execFileSync("reg.exe", ["add", RUN, "/v", KEY, "/t", "REG_SZ", "/d", elsewhere, "/f"], { stdio: "ignore" });
  await uninstall();
  check(read(RUN, KEY)?.includes("Somewhere else"), "one that starts a copy in another folder is left alone");
  check(others() === hers, "and nothing of a real install's was touched");
} catch (error) {
  check(false, "the check ran to its end", String(error?.stack ?? error));
} finally {
  if (app !== null && app.exitCode === null) try { execFileSync("taskkill", ["/F", "/T", "/PID", String(app.pid)], { stdio: "ignore" }); } catch { /* gone */ }
  if (fs.existsSync(uninstaller)) await uninstall();
  for (const key of [RUN, APPROVED]) if (read(key, KEY) !== null) execFileSync("reg.exe", ["delete", key, "/v", KEY, "/f"], { stdio: "ignore" });
  for (const folder of [APP, DATA, CACHE]) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  check(![APP, DATA, CACHE].some((folder) => fs.existsSync(folder)), "the test app and its data are gone");
}
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
