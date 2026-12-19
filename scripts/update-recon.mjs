// M42f, against the real thing: a real install updating itself, from a small server on this PC that answers
// as GitHub does. Two installers are needed, the same app at two versions, built as "Voice Agent Update
// Test" so that nothing of a real install is touched:
//
//   in a scratch copy of the repository: package.json name "voice-agent-update-test"; electron-builder.yml
//   appId, productName and shortcutName changed, both shortcuts off, and under `publish`
//   host: 127.0.0.1:9377 and protocol: http. Build it twice, at 1.0.0-beta.1 and 1.0.0-beta.2, and put each
//   build's .exe, .blockmap and latest.yml in a folder of its own.
//
//   node scripts/update-recon.mjs <folder of beta.1> <folder of beta.2> [folder for pictures]
//
// Run it from an ordinary terminal. A program started by a packaged app (the Claude app's own shell, for one)
// writes to a private copy of AppData, and the copy the installer starts doesn't: the two then have two
// data folders, which looks exactly like an update that lost the person's data.
//
// It installs, updates and uninstalls that test app, and shows its windows, for about five minutes. Nothing
// is sent to OpenAI: there is no key.
//
// What no unit test can say: what the library really asks GitHub and with which headers; that a tag nobody
// has published and a damaged file are both refused in silence; that the app's own restart installs
// nothing; and that the button and Quit leave the new version on the disk, and the app open or closed.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

const [first, second, pictures = null] = process.argv.slice(2);
const NAME = "Voice Agent Update Test";
const APP = path.join(process.env.LOCALAPPDATA, "Programs", NAME);
const exe = path.join(APP, `${NAME}.exe`);
const DATA = path.join(process.env.APPDATA, "voice-agent-update-test");
const CACHE = path.join(process.env.LOCALAPPDATA, "voice-agent-update-test-updater");
const PORT = 9343;
const setupIn = (folder) => path.join(folder, fs.readdirSync(folder).find((name) => /\.exe$/.test(name)));
const V1 = "1.0.0-beta.1";
const V2 = "1.0.0-beta.2";
for (const folder of [APP, DATA, CACHE]) if (fs.existsSync(folder)) throw new Error(`Left over from an earlier run: ${folder}`);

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
    await sleep(200);
  }
}

// A run that ends early must not read like one that passed.
let finished = false;
process.on("exit", (code) => !finished && console.log(`\nENDED EARLY (exit code ${code}): not a pass`));

// "GitHub". `stage`: "none" no release at all, "tagged" a tag with no published release (the feed shows
// those too), "broken" published with a damaged file, "published".
let stage = "none";
const asked = [];
const FEED = "/Sejall-089/voice-agent/releases.atom";
const FILES = `/Sejall-089/voice-agent/releases/download/v${V2}/`;
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  asked.push({ path: url.pathname, headers: request.headers });
  if (url.pathname === FEED) {
    const entry = `<entry><id>tag:github.com,2008:Repository/1/v${V2}</id><link rel="alternate" type="text/html" href="http://127.0.0.1:9377/Sejall-089/voice-agent/releases/tag/v${V2}"/><title>v${V2}</title><content>No content.</content></entry>`;
    response.end(`<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>tag:github.com,2008:releases</id>${stage === "none" ? "" : entry}</feed>`);
    return;
  }
  const name = url.pathname.startsWith(FILES) ? decodeURIComponent(url.pathname.slice(FILES.length)) : "";
  const file = path.join(second, path.basename(name));
  // beta.yml is never made for GitHub: the library asks for it first, then for latest.yml.
  if (name === "" || stage === "none" || stage === "tagged" || !fs.existsSync(file)) {
    response.statusCode = 404;
    response.end("Not Found");
    return;
  }
  let bytes = fs.readFileSync(file);
  if (stage === "broken" && name.endsWith(".exe")) {
    bytes = Buffer.from(bytes);
    bytes[bytes.length - 1000] ^= 0xff;
  }
  response.setHeader("content-length", bytes.length);
  response.end(bytes);
});
await new Promise((resolve, reject) => server.listen(9377, "127.0.0.1", resolve).once("error", reject));

const powershell = (script) => execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
const running = () =>
  powershell(`Get-CimInstance Win32_Process -Filter "Name='${NAME}.exe'" | ForEach-Object { "$($_.ProcessId)\t$($_.CommandLine)" }`)
    .split("\n").filter((line) => line.includes(NAME))
    .map((line) => ({ pid: Number(line.split("\t")[0]), main: !line.includes("--type=") }));
const mainPid = () => running().find((p) => p.main)?.pid ?? null;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const install = (folder) => execFileSync(setupIn(folder), ["/S"], { env });
const onDisk = () => !fs.existsSync(exe) ? "" : powershell(`(Get-Item '${exe}').VersionInfo.FileVersion`).trim();
const start = () => spawn(exe, [`--inspect=127.0.0.1:${PORT}`], { env, stdio: "ignore", detached: true }).unref();
const log = () => {
  try {
    return fs.readFileSync(path.join(DATA, "logs", "voice-agent.log"), "utf8");
  } catch {
    return "";
  }
};
// The app's own first line; "installing, then starting again" is not one.
const starts = () => (log().match(/\[main\] Voice Agent \S+ starting/g) ?? []).length;
const ready = (n) => until(() => log().split("[main] ready").length - 1 >= n, 60_000);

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
const E = `const { BrowserWindow } = process.mainModule.require("electron");`;
const inWindow = (page, code) =>
  evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("${page}")); return w.webContents.executeJavaScript(${JSON.stringify(code)}); })()`);
const inPage = (code) => inWindow("settings.html", code);
const inNotch = (code) => inWindow("index.html", code);
const state = async () => (await inPage(`window.settings.updates()`)).state.kind;
async function picture(page, name) {
  if (pictures === null) return;
  const png = await evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("${page}")); return (await w.webContents.capturePage()).toPNG().toString("base64"); })()`);
  fs.writeFileSync(path.join(pictures, name), Buffer.from(png, "base64"));
}
const openWindow = async () => {
  await evaluate(`(() => { ${E} process.mainModule.require("electron").app.emit("second-instance"); })()`);
  return until(() => inPage(`window.settings !== undefined && document.querySelector("button") !== null`));
};
const look = async () => {
  await inPage(`window.settings.checkForUpdates()`);
  await until(async () => !["checking", "downloading"].includes(await state()), 90_000);
  return state();
};
const downloads = () => asked.filter((a) => a.path.endsWith(".exe")).length;

try {
  console.log("\nInstalling version 1");
  install(first);
  check(onDisk().startsWith(V1), "it is installed", onDisk());
  start();
  await ready(1);
  await openWindow();
  // Or nothing would be offered: the setup is on screen, over the Status page too.
  await inPage(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Skip setup").click()`);
  await until(() => inPage(`document.querySelector(".setup-steps") === null`));

  console.log("\nNothing to update to");
  check((await look()) === "failed", "no release at all is a quiet failure");
  stage = "tagged";
  check((await look()) === "failed", "a tag with no published release is a quiet failure", asked.slice(-2).map((a) => `${path.basename(a.path)} 404`).join(", "));
  stage = "broken";
  check((await look()) === "failed", "a damaged file is refused");
  check(/nothing came of downloading: .*ERR_CHECKSUM_MISMATCH/.test(log()), "because of its checksum", log().split("\n").filter((l) => l.includes("downloading:")).at(-1)?.slice(25) ?? "");
  check((await inNotch(`document.querySelector(".command-echo")`)) === null, "and the notch said nothing about any of it");

  console.log("\nAn update");
  stage = "published";
  const before = downloads();
  check((await look()) === "ready", "it is downloaded", `${downloads() - before} file request(s)`);
  const ids = new Set(asked.map((a) => a.headers["x-user-staging-id"]));
  check(ids.size === 1 && ids.has("00000000-0000-0000-0000-000000000000"), "every request carried the same made-up id", [...ids].join(", "));
  console.log(`      what a request says: ${JSON.stringify(asked.at(-1).headers)}`);
  await inPage(`[...document.querySelectorAll(".sidebar .nav")].find((b) => b.textContent === "Status").click()`);
  await until(() => inPage(`document.querySelector(".update-row") !== null`));
  await inPage(`document.querySelector(".update-row").scrollIntoView({ block: "center" })`);
  await sleep(400);
  await picture("settings.html", "update-1-status.png");
  const offered = await until(() => inNotch(`document.querySelector(".setup-button")?.textContent ?? null`), 150_000);
  check(offered === "Restart to update", "the notch offers it by itself", String(offered));
  await sleep(600);
  await picture("index.html", "update-2-notch.png");

  console.log("\nThe app's own restart");
  const was = mainPid();
  const count = starts();
  await inPage(`window.settings.restart()`).catch(() => null);
  check((await until(() => starts() > count && mainPid() !== was && mainPid() !== null, 60_000)) === true, "it restarts");
  await sleep(6000);
  check(onDisk().startsWith(V1) && mainPid() !== null, "and stays on version 1, running", onDisk());
  for (const p of running()) try { process.kill(p.pid); } catch { /* gone with its parent */ }
  await until(() => running().length === 0);

  console.log("\nRestart to update");
  start();
  await until(() => evaluate("1"));
  await until(() => inNotch("1"));
  await sleep(1500);
  await openWindow();
  const had = downloads();
  check((await look()) === "ready" && downloads() === had, "the file it already had is used");
  const at = Date.now();
  const n = starts();
  await inNotch(`(window.api.restartToUpdate(), true)`).catch(() => null);
  check((await until(() => starts() > n && mainPid() !== null, 120_000)) === true, "it closes, installs and starts again by itself", `${Math.round((Date.now() - at) / 1000)} s`);
  check(onDisk().startsWith(V2), "version 2 is on the disk", onDisk());
  // M42g (C3): an update runs the old uninstaller, which must leave the stored installer alone (build/installer.nsh).
  check(fs.existsSync(path.join(CACHE, "installer.exe")), "the stored installer survives the update");
  check(new RegExp(`updated from ${V1} to ${V2}`).test(log()), "and it is version 2 that runs");
  check(running().filter((p) => p.main).length === 1, "once");
  await sleep(3000);
  check(log().split("starting").at(-1).includes("no OpenAI key - opening Settings"), "with what version 1 had saved: the finished setup stays finished");
  for (const p of running()) try { process.kill(p.pid); } catch { /* gone with its parent */ }
  await until(() => running().length === 0);

  console.log("\nQuit, with an update ready");
  install(first);
  check(onDisk().startsWith(V1), "version 1 is put back", onDisk());
  start();
  await until(() => evaluate("1"));
  await until(() => inNotch("1"));
  await sleep(1500);
  await openWindow();
  check((await look()) === "ready", "the update is ready");
  const m = starts();
  await inPage(`window.settings.quit(false)`).catch(() => null);
  check((await until(() => onDisk().startsWith(V2), 120_000)) === true, "it is installed", onDisk());
  await sleep(8000);
  check(running().length === 0 && starts() === m, "and the app stays closed");
  check(fs.existsSync(path.join(DATA, "memory.db")), "the person's data is still there");

  console.log("\nThe first start of the new version");
  start();
  await until(() => evaluate("1"));
  const told = await until(() => inNotch(`document.querySelector(".command-echo")?.textContent ?? null`), 150_000);
  check(String(told).includes(`Updated to version ${V2}.`), "the notch says it was updated", String(told));
  await sleep(600);
  await picture("index.html", "update-3-updated.png");
} catch (error) {
  check(false, "the script ran to its end", String(error?.stack ?? error));
} finally {
  for (const p of running()) try { process.kill(p.pid); } catch { /* gone with its parent */ }
  await sleep(1500);
  console.log("\nCleaning up");
  server.close();
  server.closeAllConnections();
  if (failures > 0) {
    fs.writeFileSync(path.join(os.tmpdir(), "update-recon.log"), log());
    console.log(`\nIts log: ${path.join(os.tmpdir(), "update-recon.log")}`);
  }
  // M45e: what "Add to your browser" leaves on a PC. The keys have one name on every PC, so one that is another install's
  // (hers) is never touched here, and must still be there afterwards.
  const HOSTS = ["Google\\Chrome", "Microsoft\\Edge"].map((browser) => `HKCU\\Software\\${browser}\\NativeMessagingHosts\\io.github.voiceagent.browser`);
  const hostOf = (key) => {
    try {
      return execFileSync("reg.exe", ["query", key, "/ve"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return null;
    }
  };
  const before = HOSTS.map(hostOf);
  const added = path.join(DATA, "browser");
  fs.mkdirSync(added, { recursive: true });
  fs.writeFileSync(path.join(added, "host.json"), "{}");
  HOSTS.forEach((key, at) => before[at] === null && execFileSync("reg.exe", ["add", key, "/ve", "/t", "REG_SZ", "/d", path.join(added, "host.json"), "/f"], { stdio: "ignore" }));
  const uninstaller = path.join(APP, `Uninstall ${NAME}.exe`);
  if (fs.existsSync(uninstaller)) execFileSync(uninstaller, ["/S"], { env });
  await until(() => !fs.existsSync(exe), 60_000);
  await sleep(3000);
  // M42g (C3): a real uninstall removes the 126 MB stored installer too, and keeps the person's data.
  check(!fs.existsSync(CACHE), "the uninstaller removed the stored installer");
  check(fs.existsSync(path.join(DATA, "memory.db")), "and left the person's data");
  check(!fs.existsSync(added), "and removed what was added for the browsers");
  check(HOSTS.every((key, at) => hostOf(key) === before[at]), "and its own entries for the browsers, and no other install's");
  for (const folder of [APP, DATA, CACHE]) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  check(![APP, DATA, CACHE].some((folder) => fs.existsSync(folder)), "the test app and its data are gone");
}
finished = true;
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
