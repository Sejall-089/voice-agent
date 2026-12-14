// M42b, against the real thing: the INSTALLED app (a build of it), crashed on purpose in every way it is
// meant to recover from. No model is called, no key is needed, and the data folder is a throwaway, so a
// running Voice Agent is left alone. It shows windows for about three minutes: the Voice Agent window and
// the jobs notch, at the top of the screen.
//
//   node scripts/recover-recon.mjs "<...>\dist\win-unpacked\Voice Agent.exe" [--report]
//
// Crash reports are OFF in every phase. With --report, ONE real one is sent at the end (the notch's page,
// crashed on purpose), to be read in Sentry.
//
// The app is reached as a debugger reaches it (--inspect), which is also how it is made to throw.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import WebSocket from "ws";

const exe = process.argv[2];
if (!exe || !fs.existsSync(exe)) throw new Error("Give the path of the built Voice Agent.exe");
const PORT = 9339;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const folders = [];
let failures = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail === "" ? "" : `  (${detail})`}`);
};
async function until(what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(what).catch(() => null);
    if (value) return value;
    if (Date.now() > end) return null;
    await sleep(150);
  }
}

// Processes started for one data folder, and only those: never another Voice Agent.
function processes(folder) {
  const script = `Get-CimInstance Win32_Process -Filter "Name='Voice Agent.exe'" | ForEach-Object { "$($_.ProcessId)\t$($_.CommandLine)" }`;
  return execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(folder))
    .map((line) => ({ pid: Number(line.split("\t")[0]), main: !line.includes("--type=") }));
}
// The PowerShell helpers whose parent is this app.
function helpers(mainPid) {
  const script = `Get-CimInstance Win32_Process -Filter "Name='powershell.exe' AND ParentProcessId=${mainPid}" | ForEach-Object { "$($_.ProcessId)\t$($_.CommandLine)" }`;
  return execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => ({ pid: Number(line.split("\t")[0]), name: /keys\.ps1/.test(line) ? "keys" : /pointer\.ps1/.test(line) ? "pointer" : "other" }));
}
const kill = (pid) => execFileSync("taskkill", ["/F", "/PID", String(pid)], { stdio: "ignore" });

function app(options = {}) {
  const folder = options.folder ?? fs.mkdtempSync(path.join(os.tmpdir(), "va-recover-"));
  if (!options.folder) folders.push(folder);
  if (options.reports !== undefined)
    fs.writeFileSync(path.join(folder, "crash-state.json"), JSON.stringify({ reports: options.reports, restarts: [], day: "", sent: 0, pending: [] }));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  spawn(exe, [`--user-data-dir=${folder}`, `--inspect=127.0.0.1:${PORT}`], { env, stdio: "ignore", detached: true }).unref();
  const log = () => {
    try {
      return fs.readFileSync(path.join(folder, "logs", "voice-agent.log"), "utf8");
    } catch {
      return "";
    }
  };
  return {
    folder,
    log,
    state: () => JSON.parse(fs.readFileSync(path.join(folder, "crash-state.json"), "utf8")),
    starts: () => (log().match(/\[main\] Voice Agent \S+ starting/g) ?? []).length,
    ready: (n = 1) => until(() => log().split("[main] ready").length - 1 >= n, 30_000),
    logged: (text, ms) => until(() => log().includes(text), ms),
    count: (text) => log().split(text).length - 1,
    main: () => processes(folder).find((p) => p.main)?.pid,
    close: async () => {
      for (const p of processes(folder)) try { kill(p.pid); } catch { /* gone with its parent */ }
      await sleep(500);
    },
  };
}

// Runs code in the app's main process.
async function evaluate(expression) {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  const reply = new Promise((resolve) => socket.on("message", (data) => {
    const message = JSON.parse(data);
    if (message.id === 1) resolve(message.result);
  }));
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, includeCommandLineAPI: true, returnByValue: true, awaitPromise: true } }));
  const result = await Promise.race([reply, sleep(5_000).then(() => null)]);
  socket.close();
  if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception));
  return result?.result?.value;
}
const E = `const { BrowserWindow } = process.mainModule.require("electron");`;
const pages = () =>
  evaluate(`(() => { ${E} return BrowserWindow.getAllWindows().map((w) => ({ page: (w.webContents.getURL().match(/([a-z]+)\\.html/) ?? [])[1], pid: w.webContents.getOSProcessId(), crashed: w.webContents.isCrashed(), visible: w.isVisible(), id: w.id })); })()`);
const page = async (name) => (await pages()).find((p) => p.page === name);
const inPage = (name, code) =>
  evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("${name}.html")); return w.webContents.executeJavaScript(${JSON.stringify(code)}); })()`);

// What Windows itself does with a window when the screen is captured: 17 is "leave it out".
async function affinity(name) {
  const handle = await evaluate(`(() => { ${E} return String(BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("${name}.html")).getNativeWindowHandle().readBigUInt64LE()); })()`);
  const script = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);'; $a = 0; [void][W.U]::GetWindowDisplayAffinity([IntPtr]${handle}, [ref]$a); $a`;
  return execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
}

// A job as the app writes one, "running" when the app went. Its instruction would be noticed if run.
function plantRunningJob(folder, id) {
  const db = new Database(path.join(folder, "memory.db"));
  db.pragma("busy_timeout = 5000");
  db.prepare("INSERT INTO jobs (id, instruction, kind, state, background, created_at, updated_at) VALUES (?, 'send hello to #general', 'work', 'running', 1, ?, ?)").run(id, Date.now(), Date.now());
  db.close();
}
function jobs(folder) {
  const db = new Database(path.join(folder, "memory.db"), { readonly: true });
  const rows = { jobs: db.prepare("SELECT id, state FROM jobs").all(), actions: db.prepare("SELECT count(*) AS n FROM action_log").get().n };
  db.close();
  return rows;
}

const wanted = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7);
const phase = async (name, run) => {
  if (wanted && !name.includes(wanted)) return;
  console.log(`\n${name}`);
  try {
    await run();
  } catch (error) {
    check(false, "the phase ran to its end", String(error));
  }
};

await phase("1 windows", async () => {
  const first = app({ reports: false });
  check(await first.ready(), "the app starts");
  await first.close();
  plantRunningJob(first.folder, "planted-1"); // so that the jobs notch has something to show
  const a = app({ folder: first.folder });
  await a.ready(2);
  check(jobs(a.folder).jobs[0].state === "interrupted", "a job that was running is interrupted at the next start", jobs(a.folder).jobs[0].state);
  for (const name of ["index", "settings", "pill"]) {
    const before = await until(() => page(name));
    if (!before) { check(false, `${name}: its window is there`); continue; }
    // What it has drawn. The jobs notch may be an icon alone, so not its text.
    const drawn = name === "pill" ? "document.body.innerHTML.length" : "document.body.innerText.length";
    const text = name === "index" ? null : await until(() => inPage(name, drawn));
    const hidden = name === "pill" ? await affinity(name) : null;
    const backs = a.count("is back");
    kill(before.pid);
    const back = await until(() => a.count("is back") > backs);
    const after = await page(name);
    check(back && after && after.pid !== before.pid && !after.crashed && after.id === before.id, `${name}: its page was killed and came back, in the same window`, `${before.pid} to ${after?.pid}`);
    check(after?.visible === before.visible, `${name}: still ${before.visible ? "on screen" : "hidden"}`);
    if (name !== "index") {
      const read = () => inPage(name, drawn);
      const same = await until(async () => (await read()) === text, 5_000);
      check(text > 0 && same === true, `${name}: it shows what it showed`, `${text} and ${await read()} characters`);
      if (name === "pill") check((await affinity(name)) === hidden && hidden === "17", `${name}: still left out of screen captures`, `Windows says ${hidden}, then ${await affinity(name)}`);
    }
  }
  check(a.starts() === 2, "the app itself was not restarted");
  console.log(`      pages that died without Electron saying so: ${a.count("did not say so")}`);
  for (const name of ["settings", "pill"]) {
    const before = await page(name);
    const backs = a.count("is back");
    const began = Date.now();
    void inPage(name, "setTimeout(() => { for (;;); }, 50); 1").catch(() => {});
    const back = await until(() => a.count("is back") > backs, 60_000);
    const after = await page(name);
    check(back && after?.pid !== before.pid, `${name}: frozen, stopped and brought back`, `${Math.round((Date.now() - began) / 1000)} s`);
  }

  console.log("2 helpers");
  for (const name of ["keys", "pointer"]) {
    const before = await until(() => helpers(a.main()).find((h) => h.name === name));
    if (!before) { check(false, `${name}: its process is there`); continue; }
    kill(before.pid);
    const after = await until(() => helpers(a.main()).find((h) => h.name === name && h.pid !== before.pid));
    check(after !== null, `${name}: killed, and a new one started`, `${before.pid} to ${after?.pid}`);
  }
  check(await a.logged("[recovery] the key watcher is running"), "keys: the new one is running");

  console.log("3 graphics process");
  const gpu = await evaluate(`process.mainModule.require("electron").app.getAppMetrics().find((m) => m.type === "GPU").pid`);
  kill(gpu);
  check(await a.logged("Chromium's GPU process went away"), "killed, and the app noticed");
  await sleep(1500);
  check((await evaluate(`process.mainModule.require("electron").app.getAppMetrics().some((m) => m.type === "GPU")`)) === true, "Chromium started another");
  check(a.starts() === 2, "the app itself was not restarted");
  check(a.count("[crash]") === 0 && a.state().pending.length === 0, "with crash reports off, none was written down or sent");

  console.log("4 an error nothing caught, with a job running");
  const oldMain = a.main();
  const oldHelpers = helpers(oldMain).map((h) => h.pid);
  plantRunningJob(a.folder, "planted-2");
  const actions = jobs(a.folder).actions;
  await evaluate(`setTimeout(() => { throw new TypeError("sk-proj-PLANTED0123456789 tell Dana") }, 100), 1`);
  check(await a.ready(3), "the app restarted by itself and is ready");
  check(a.main() !== oldMain && processes(a.folder).filter((p) => p.main).length === 1, "one copy, a new one", `${oldMain} to ${a.main()}`);
  check((await until(() => oldHelpers.every((pid) => !alive(pid)))) === true, "the old copy's helper processes are gone", `${oldHelpers.length}`);
  check(a.log().includes("[recovery] restarting the app after: TypeError"), "the log says what happened");
  check(!a.log().includes("PLANTED") && !a.log().includes("Dana"), "and not the error's message");
  const then = jobs(a.folder);
  check(then.jobs.every((job) => job.state === "interrupted"), "the running job is interrupted", then.jobs.map((job) => job.state).join(", "));
  await sleep(3000);
  check(jobs(a.folder).actions === actions, "nothing was run again", `${actions} actions before and after`);
  await a.close();
});

await phase("5 a damaged database: an app that can't start", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "va-recover-"));
  folders.push(folder);
  fs.writeFileSync(path.join(folder, "memory.db"), "this is not a database, and never was one. ".repeat(200));
  const a = app({ folder, reports: false });
  check(await a.logged("[recovery] giving up", 60_000), "it gives up");
  await sleep(6_000);
  check(a.starts() === 4, "after one start and three restarts", `${a.starts()} starts`);
  const main = a.main();
  // What the box says, as a screen reader is told it.
  const script = `Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes;
    $w = [Windows.Automation.AutomationElement]::RootElement.FindAll('Children', (New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty, ${main ?? 0})));
    foreach ($x in $w) { foreach ($e in $x.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)) { $e.Current.Name } }`;
  const said = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" }).replace(/\s+/g, " ").trim();
  check(said.includes("Voice Agent has stopped") && said.includes("restart your PC"), "and says so, in a box", said || "no box");
  await a.close();
});

if (process.argv.includes("--report"))
  await phase("6 one crash report", async () => {
    const a = app(); // As a stranger has it: nothing on the disk, so on.
    await a.ready();
    const before = await until(() => page("index"));
    // Sent as always, and a copy of the exact bytes kept for printing here.
    await evaluate(`(() => { const real = globalThis.fetch; globalThis.fetch = (url, options) => { globalThis.sentReport = { url: String(url), body: options.body }; return real(url, options); }; return 1; })()`);
    kill(before.pid);
    check(await a.logged("[crash] report sent: page-gone notch"), "sent, and Sentry took it");
    const report = await evaluate("globalThis.sentReport");
    console.log(`      to ${report?.url}\n${report?.body}`);
    const { pending, sent } = a.state();
    check(pending.length === 0 && sent === 1, "one of today's ten, none waiting", `${sent} sent, ${pending.length} waiting`);
    await a.close();
  });

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
await sleep(1000);
if (process.argv.includes("--keep")) console.log(folders.join("\n"));
else for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
