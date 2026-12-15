// M42 (for SignPath), against the real installer: "Send crash reports" unticked at install reaches the app.
// It builds the app as "Voice Agent Install Test" (its own name, folders and data, no shortcuts), so nothing
// of a real install is touched, then:
//
//   1. installs it silently with /CRASHREPORTS=0: the installer's note must be in the data folder THE APP
//      REALLY USES, and the app's first start must turn reports off and remove the note;
//   2. installs it again over that, plain /S: nothing written, and reports stay off (the installer can only
//      turn them off);
//   3. runs it as an update does (--updated /S /CRASHREPORTS=0): nothing written;
//   4. uninstalls it and removes its data.
//
//   npm run build
//   node scripts/installer-privacy-recon.mjs
//
// Run it from an ordinary terminal. A program started by a packaged app (the Claude app's own shell, for one)
// writes to a private copy of AppData, and the copy the installer starts doesn't (M42f): the note would then
// seem to be missing. The test app shows its first-run window for a few seconds. It sends nothing: there is
// no key, and it is stopped before its first update check (a minute after start). No key presses.
//
// What it can't do: look at the two pages. A person does (docs/M42-live-checklist.md R7).
import { execFileSync, execSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "Voice Agent Install Test";
const PACKAGE = "voice-agent-install-test";
const APP = path.join(process.env.LOCALAPPDATA, "Programs", NAME);
const exe = path.join(APP, `${NAME}.exe`);
const DATA = path.join(process.env.APPDATA, PACKAGE);
const CACHE = path.join(process.env.LOCALAPPDATA, `${PACKAGE}-updater`);
const NOTE = path.join(DATA, "crash-reports-off-at-install");
const STATE = path.join(DATA, "crash-state.json");
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "va-install-test-build-"));

for (const folder of [APP, DATA, CACHE]) if (fs.existsSync(folder)) throw new Error(`Left over from an earlier run: ${folder}`);
if (!fs.existsSync(path.join(root, "out", "main", "main.js"))) throw new Error("Run `npm run build` first.");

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
    await sleep(250);
  }
}
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const powershell = (script) => execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
// Only the test app's own processes, never a real Voice Agent.
const running = () =>
  powershell(`Get-CimInstance Win32_Process -Filter "Name='${NAME}.exe'" | ForEach-Object { "$($_.ProcessId)" }`)
    .split("\n").map((line) => Number(line.trim())).filter((pid) => pid > 0);
const stop = async () => {
  for (const pid of running()) try { process.kill(pid); } catch { /* gone with its parent */ }
  await until(() => running().length === 0, 20_000);
};
const log = () => {
  try {
    return fs.readFileSync(path.join(DATA, "logs", "voice-agent.log"), "utf8");
  } catch {
    return "";
  }
};
const reports = () => {
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8")).reports;
  } catch {
    return "no crash-state.json";
  }
};

console.log(`Building "${NAME}" into ${OUT} (about two minutes)`);
const overrides = [
  `-c.extraMetadata.name=${PACKAGE}`,
  `-c.productName=${NAME}`,
  "-c.appId=io.github.voiceagent.installtest",
  `-c.nsis.shortcutName=${NAME}`,
  "-c.nsis.createDesktopShortcut=false",
  "-c.nsis.createStartMenuShortcut=false",
  "-c.nsis.artifactName=Install-Test-Setup.${ext}",
  `-c.directories.output=${OUT}`,
];
execFileSync("node", ["scripts/installer-privacy.mjs"], { cwd: root, env, stdio: "inherit" });
// One command line through the shell (npx is a .cmd), with an argument holding a space quoted for it.
const quoted = overrides.map((arg) => (arg.includes(" ") ? `"${arg}"` : arg));
execSync(`npx electron-builder --win nsis --publish never ${quoted.join(" ")}`, { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
const setup = path.join(OUT, "Install-Test-Setup.exe");
check(fs.existsSync(setup), "the test installer was built");

try {
  // 1. Unticked, as a silent install says it.
  execFileSync(setup, ["/S", "/CRASHREPORTS=0"], { env });
  check(fs.existsSync(exe), "installed (/S /CRASHREPORTS=0)");
  check(fs.existsSync(NOTE), "the installer left its note in the app's data folder", NOTE);
  spawn(exe, [], { env, stdio: "ignore", detached: true }).unref();
  const applied = await until(() => log().includes("[main] crash reports: turned off at install"));
  check(Boolean(applied), "the app's first start logged: crash reports: turned off at install");
  check(reports() === false, "crash-state.json says reports are off", String(reports()));
  check(!fs.existsSync(NOTE), "and the note is gone");
  await stop();

  // 2. Installed again, box ticked (plain /S): the installer can't turn them back on.
  execFileSync(setup, ["/S"], { env });
  check(!fs.existsSync(NOTE), "a plain install writes no note");
  check(reports() === false, "and reports stay off", String(reports()));

  // 3. As an update runs it.
  execFileSync(setup, ["--updated", "/S", "/CRASHREPORTS=0"], { env });
  check(!fs.existsSync(NOTE), "an update writes no note, even with /CRASHREPORTS=0");

  // The other way: a fresh data folder and a plain install leave reports on.
  await stop();
  fs.rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  execFileSync(setup, ["/S"], { env });
  check(!fs.existsSync(NOTE), "a first plain install writes no note");
  spawn(exe, [], { env, stdio: "ignore", detached: true }).unref();
  await until(() => log().includes("[main] ready"), 60_000);
  check(!log().includes("turned off at install"), "and the app leaves reports on (no 'turned off at install')");
  check(reports() !== false, "crash-state.json doesn't say off", String(reports()));
} finally {
  console.log("\nCleaning up");
  await stop();
  const uninstaller = path.join(APP, `Uninstall ${NAME}.exe`);
  if (fs.existsSync(uninstaller)) execFileSync(uninstaller, ["/S"], { env });
  await until(() => !fs.existsSync(exe), 60_000);
  await sleep(3000);
  for (const folder of [APP, DATA, CACHE, OUT]) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  check(![APP, DATA, CACHE].some((folder) => fs.existsSync(folder)), "the test app and its data are gone");
}
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
