// M47c, against the real thing: the BUILT app, from this folder, running routines by itself at a time this script chose.
//
//   npm run build
//   node scripts/routine-check.mjs [--look=<picture.png>]     (--look: also save a picture of the Routines page)
//
// NOTHING IS SENT AND NOTHING IS PAID FOR. The data folder is a throwaway, no .env is read (the app is started in an empty
// folder), and every request the app would make is answered inside it by a stand-in, or refused. The model's and Slack's
// answers have the real ones' shapes (tests/fakes/openaiReply.ts).
//
// Its four parts run side by side, each with an app and a folder of its own: about a minute and a quarter. It shows the jobs
// notch, one confirm window and the Voice Agent window, and plays a chime or two. One part turns the PC's volume down 2% and up again.
//
// What no unit test can say: that the real app starts a run with nobody pressing anything, that no window of it takes the
// keyboard, that the real confirm window says when the message was written, that the Routines
// page's buttons reach the real routines (M47e), and that a run cut off by a kill stays cut off.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import WebSocket from "ws";

const half = process.argv.find((arg) => arg.startsWith("--half="))?.slice(7);
if (half === undefined) {
  const run = (which) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--half=${which}`, ...process.argv.slice(2)], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      child.stdout.on("data", (data) => (text += data));
      child.on("close", (code, signal) => {
        console.log(text.trimEnd());
        // Every part ends with its verdict. One without it was cut off, and that must not look like a pass or a plain failure.
        if (!/^(?:all passed|\d+ FAILED)$/m.test(text.trimEnd().split("\n").at(-1))) console.log(`CUT OFF: ${which} ended without a verdict (exit ${code}, signal ${signal}, ${new Date().toISOString()})`);
        resolve(code === 0);
      });
    });
  const passed = await Promise.all([run("on-time"), run("killed"), run("page"), run("part2")]);
  console.log(passed.every(Boolean) ? "\nALL FOUR PARTS PASSED" : "\nFAILED: see above");
  process.exit(passed.every(Boolean) ? 0 : 1);
}

const REPO = fileURLToPath(new URL("..", import.meta.url));
const electron = createRequire(import.meta.url)("electron");
const PORT = { "on-time": 9347, killed: 9348, page: 9349, part2: 9350 }[half];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "va-routine-"));
const empty = fs.mkdtempSync(path.join(os.tmpdir(), "va-routine-cwd-"));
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

const HERS = /^(OPENAI|ANTHROPIC|SLACK|LINEAR|GITHUB|GOOGLE|LLM|POINTING|WHISPER|PIPER|CHROME|REAL_MODEL)/;
let started = null;
function start(clock, ...more) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "ELECTRON_RUN_AS_NODE" && !HERS.test(name)));
  started = spawn(electron, [REPO, `--data-dir=${folder}`, `--clock=${clock}`, `--inspect=127.0.0.1:${PORT}`, ...more], {
    cwd: empty,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, OPENAI_API_KEY: "sk-proj-made-up-for-routine-check", SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/made/up" },
  });
  started.output = "";
  for (const stream of [started.stdout, started.stderr]) stream.on("data", (data) => (started.output += data));
  return started;
}
const said = (text, ms) => until(() => started.output.includes(text), ms);
function kill() {
  // Its own process tree only, and only while it runs: Windows gives a dead program's number to the next one.
  if (started === null || started.exitCode !== null || started.signalCode !== null) return;
  try {
    execFileSync("taskkill", ["/F", "/T", "/PID", String(started.pid)], { stdio: "ignore" });
  } catch {
    // Already gone.
  }
}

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
  const result = await Promise.race([reply, sleep(10_000).then(() => null)]);
  socket.close();
  if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception));
  return result?.result?.value;
}
const E = `const { BrowserWindow } = process.mainModule.require("electron");`;
const inPage = (name, code) =>
  evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("${name}.html")); return w === undefined ? null : w.webContents.executeJavaScript(${JSON.stringify(code)}); })()`);
const pressIn = (name, label) =>
  inPage(name, `(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); b?.click(); return Boolean(b); })()`);
const windows = () =>
  evaluate(`(() => { ${E} return BrowserWindow.getAllWindows().map((w) => ({ page: (w.webContents.getURL().match(/([a-z]+)\\.html/) ?? [])[1], visible: w.isVisible(), focused: w.isFocused() })); })()`);

// Runs in the app. `hang`: the search never answers.
function standIn(hang) {
  globalThis.__calls = [];
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const usage = { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 };
  const reply = (item) => json({ id: "resp_1", object: "response", status: "completed", error: null, incomplete_details: null, output: [{ type: "reasoning", id: "rs_1", summary: [] }, item], usage });
  const says = (text) => reply({ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [], logprobs: [] }] });
  const calls = (name, args) => reply({ type: "function_call", id: "fc_1", call_id: "call_1", name, arguments: JSON.stringify(args), status: "completed" });
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    const body = typeof init?.body === "string" ? init.body : "";
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (url.includes("hooks.slack.com")) {
      globalThis.__calls.push({ to: "slack", body });
      return new Response("ok", { status: 200 });
    }
    if (url.endsWith("/v1/responses")) {
      const request = JSON.parse(body);
      if (request.tools?.some((tool) => tool.type === "web_search")) {
        globalThis.__calls.push({ to: "search" });
        if (hang) await new Promise(() => undefined);
        return says("Three things happened in AI.");
      }
      if (request.tools?.length > 5) {
        const asked = JSON.stringify(request.input.slice(1));
        globalThis.__calls.push({ to: "plan", picture: asked.includes("input_image"), asked: /AI news/.test(asked) ? "news" : /social/.test(asked) ? "post" : "other" });
        const volume = /volume (up|down)/.exec(asked);
        if (volume !== null) return calls("systemVolume", { direction: volume[1], percent: 2 });
        if (/email/.test(asked)) return calls("readEmail", { query: "from Priya" });
        return /social/.test(asked) ? calls("sendMessage", { channel: "#social", notes: "good morning" }) : calls("webSearch", { query: "top AI news", care: "quick" });
      }
      globalThis.__calls.push({ to: "format" });
      return says("Good morning");
    }
    globalThis.__calls.push({ to: "refused" });
    throw new TypeError("fetch failed");
  };
  return true;
}

const EVERY_DAY = "1,2,3,4,5,6,0";
function seed(routines) {
  const db = new DatabaseSync(path.join(folder, "memory.db"));
  const add = db.prepare("INSERT INTO routines (id, what, days, time, sends, paused, active_from, created_at, schedule, needs_you) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)");
  routines.forEach((r, i) =>
    add.run(r.id, r.what, r.schedule ? "" : (r.days ?? EVERY_DAY), r.time ?? 0, r.sends ?? "", r.from ?? "2026-12-28 00:00", i, r.schedule ? JSON.stringify(r.schedule) : null, r.needsYou ? 1 : 0),
  );
  db.close();
}
const runs = () => {
  const db = new DatabaseSync(path.join(folder, "memory.db"));
  const rows = db.prepare("SELECT routine_id || ' ' || slot || ' ' || outcome AS line FROM routine_runs ORDER BY rowid").all().map((row) => row.line);
  db.close();
  return rows;
};
const NEWS = "tell me the top AI news";
const POST = "post good morning to the #social channel";

async function onTime() {
  // Monday. The first tick is 30 s after the start.
  console.log("\nAt 9:00, by itself");
  start("2026-12-28T08:59:45");
  check((await said("[main] ready", 40_000)) === true, "the app started");
  await evaluate(`(${standIn})(false)`);
  seed([
    { id: "early", what: NEWS, time: 7 * 60 },
    { id: "news", what: NEWS, time: 9 * 60 },
    { id: "post", what: POST, time: 9 * 60, sends: "sendMessage" },
    { id: "yesterday", what: NEWS, time: 22 * 60, from: "2026-12-26 00:00" },
  ]);
  const done = await until(() => runs().filter((line) => line.endsWith("done")).length === 2 && started.output.includes("post: 2026-12-28 09:00 started"), 60_000);
  check(done === true, "three runs started with nobody pressing anything", runs().join("; "));
  check(runs().includes("yesterday 2026-12-27 22:00 missed"), "yesterday's was written down as missed, and not run");
  check(/early: 2026-12-28 07:00 started as \S+, 12\d minutes late/.test(started.output), "the 7:00 one ran late, and the log says so");
  await until(async () => (await evaluate("globalThis.__calls")).some((call) => call.to === "format"));
  await sleep(1_500);
  let calls = await evaluate("globalThis.__calls");
  check(!calls.some((call) => call.to === "slack"), "nothing was posted to Slack");
  check(calls.filter((call) => call.to === "plan").every((call) => call.picture === false), "no picture of the screen went with any of them");
  const now = await windows();
  check(now.every((w) => !w.focused), "no window took the keyboard");
  check(!now.some((w) => w.page === "confirm" && w.visible), "no confirm window opened");
  check(now.some((w) => w.page === "pill" && w.visible), "the jobs notch is showing");
  check((await said("held chime for", 15_000)) === true, "the chime was decided", (started.output.match(/held chime for .*/) ?? ["no line"])[0].replace(/job-\S+/g, "a job"));

  console.log("\nReview");
  const pillText = await until(() => inPage("pill", "document.body.innerText"));
  await inPage("pill", "window.pill.expand(true)");
  // Read off the notch, not from the log: what she looks for after her PC has slept.
  check((await until(async () => String(await inPage("pill", "document.body.innerText")).includes("Late: this was for 7:00 AM."), 5_000)) === true, "the list shows that the 7:00 one was late");
  const pressed = await until(() => pressIn("pill", "Review"), 10_000);
  check(pressed === true, "the waiting message has a Review button", pressed ? "" : String(pillText).slice(0, 200));
  const question = await until(() => inPage("confirm", "document.querySelector('.confirm-approve') && document.body.innerText"), 10_000);
  check(/Prepared at 9:0\d AM\./.test(String(question)), "the window says when it was written", String(question).replace(/\s+/g, " ").slice(0, 160));
  // Its buttons are drawn a moment before it is on screen, and an answer to a question nobody could see is ignored.
  await until(async () => (await windows()).some((w) => w.page === "confirm" && w.visible));
  await pressIn("confirm", "Send");
  await until(async () => (await evaluate("globalThis.__calls")).some((call) => call.to === "slack"), 8_000);
  calls = await evaluate("globalThis.__calls");
  const posts = calls.filter((call) => call.to === "slack");
  check(posts.length === 1 && String(question).includes(JSON.parse(posts[0].body).text), "after her yes, the stand-in Slack got the text that was shown, once");
  check((await until(() => runs().includes("post 2026-12-28 09:00 done"), 8_000)) === true, "and the run is written down as done");
}

// M47 part 2. The volume goes down 2% and up 2%, for real.
async function part2() {
  console.log("\nHourly, once only, Start, the volume, and quitting");
  start("2026-12-28T11:20:00");
  check((await said("[main] ready", 40_000)) === true, "the app started");
  await evaluate(`(${standIn})(false)`);
  const everyDay = { kind: "week", days: [1, 2, 3, 4, 5, 6, 0], every: 1, from: "2026-12-28" };
  seed([
    { id: "hourly", what: NEWS, schedule: { rule: everyDay, times: [540, 600, 660, 720] } },
    { id: "once", what: NEWS, schedule: { rule: { kind: "once", date: "2026-12-28" }, times: [660] } },
    { id: "gone", what: "tell me the football score", schedule: { rule: { kind: "once", date: "2026-12-27" }, times: [660] }, from: "2026-12-26 00:00" },
    { id: "quieter", what: "turn the volume down a bit", schedule: { rule: everyDay, times: [660] } },
    { id: "louder", what: "turn the volume up a bit", schedule: { rule: everyDay, times: [660] } },
    { id: "ready", what: "open my music", schedule: { rule: everyDay, times: [660] }, needsYou: true },
  ]);
  const ended = (id, how) => runs().includes(`${id} ${how}`);
  await until(() => ended("louder", "2026-12-28 11:00 done") && ended("ready", "2026-12-28 11:00 running"), 60_000);
  const hourly = runs().filter((line) => line.startsWith("hourly"));
  check(hourly.join() === "hourly 2026-12-28 09:00 missed,hourly 2026-12-28 10:00 missed,hourly 2026-12-28 11:00 done", "hourly, started at 11:20: the 11:00 one ran, the two before it were missed", hourly.join("; "));
  check(/hourly: 2026-12-28 11:00 started as \S+, 2\d minutes late/.test(started.output), "and it was late");
  check(ended("once", "2026-12-28 11:00 done"), "a once-only one ran");
  check(ended("gone", "2026-12-27 11:00 missed"), "one whose day is over was not run");
  check(ended("quieter", "2026-12-28 11:00 done") && ended("louder", "2026-12-28 11:00 done"), "the volume went down and up with nobody asked");
  await inPage("pill", "window.pill.expand(true)");
  const list = String(await until(async () => { const text = String(await inPage("pill", "document.body.innerText")); return text.includes("Start") && text; }));
  check(/This was for yesterday at 11:00 AM, and the app wasn't running\. It didn't run\./.test(list), "and the notch says so");
  check(list.includes("Ready. Press Start"), "one that needs her screen is ready, with a Start button");
  const others = async () => (await evaluate("globalThis.__calls")).filter((call) => call.asked === "other").length;
  const before = await others();
  check(!(await windows()).some((w) => w.focused), "no window took the keyboard");
  await pressIn("pill", "Start");
  check((await until(() => ended("ready", "2026-12-28 11:00 done"), 15_000)) === true && (await others()) === before + 1, "it was planned only after Start, and then ran");

  await evaluate(`(() => { const { BrowserWindow, ipcMain } = process.mainModule.require("electron"); const bar = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html")); ipcMain.emit("commandbar:open-settings", { sender: bar.webContents }); return true; })()`);
  await until(() => pressIn("settings", "Status"));
  await until(() => pressIn("settings", "Quit Voice Agent"));
  const warning = await until(() => inPage("settings", `[...document.querySelectorAll('[role="status"]')].map((x) => x.textContent).find((x) => x.includes("won't run"))`));
  check(String(warning).includes("Your next routine is today at 12:00 PM, and it won't run while Voice Agent is closed."), "quitting says what won't run", String(warning));
  await pressIn("settings", "Quit anyway");
  check((await until(() => started.exitCode !== null, 10_000)) === true, "Quit anyway quits");
}

async function killed() {
  console.log("\nKilled in the middle of a run");
  start("2026-12-29T08:59:45");
  await said("[main] ready", 40_000);
  seed([{ id: "news", what: NEWS, time: 9 * 60, from: "2026-12-29 00:00" }]);
  await evaluate(`(${standIn})(true)`);
  await until(async () => (await evaluate("globalThis.__calls")).some((call) => call.to === "search"), 45_000);
  const cut = runs().find((line) => line.endsWith("running"));
  check(cut !== undefined, "a run was going when the app was killed", cut);
  kill();
  await sleep(1_000);
  // M47f. This start is one Windows makes at sign-in, on an app that would otherwise open its window again.
  const db = new DatabaseSync(path.join(folder, "memory.db"));
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app.reopenAfterRestart', ?)").run(JSON.stringify({ page: "history" }));
  db.close();
  start("2026-12-29T08:30:00", "--at-login");
  await said("[main] ready", 40_000);
  await evaluate(`(${standIn})(false)`);
  check((await said("were cut off when the app last stopped", 5_000)) === true, "the next start says it was cut off");
  await sleep(33_000);
  check(!started.output.includes(`${cut?.replace(" running", "").replace(" ", ": ")} started`), "and does not run it again", runs().at(-1));
  const open = await windows();
  check(started.output.includes("started with Windows - no window opened") && !open.some((w) => w.page === "settings"), "started as Windows does it, no window opened", open.map((w) => w.page).join(", "));
  check(runs().includes(cut?.replace("running", "interrupted")), "it is written down as interrupted");
}

async function page() {
  console.log("\nThe Routines page");
  start("2026-12-28T08:00:00");
  check((await said("[main] ready", 40_000)) === true, "the app started");
  await evaluate(`(${standIn})(false)`);
  seed([
    { id: "news", what: NEWS, time: 9 * 60, days: "1,2,3,4,5" },
    { id: "post", what: POST, time: 22 * 60, sends: "sendMessage" },
  ]);
  // The bar's own gear button.
  await until(async () => (await windows()).some((w) => w.page === "index"));
  await evaluate(`(() => { const { BrowserWindow, ipcMain } = process.mainModule.require("electron"); const bar = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html")); ipcMain.emit("commandbar:open-settings", { sender: bar.webContents }); return true; })()`);
  await until(() => pressIn("settings", "Routines"));
  const row = (id) => inPage("settings", `document.querySelector('.routine[data-id="${id}"]')?.innerText ?? ""`);
  const press = (id, label) =>
    inPage("settings", `(() => { const b = [...(document.querySelector('.routine[data-id="${id}"]')?.querySelectorAll("button") ?? [])].find((x) => (x.getAttribute("aria-label") ?? x.textContent.trim()) === "${label}"); b?.click(); return Boolean(b); })()`);
  const type = (id, text) =>
    inPage("settings", `(() => { const field = document.querySelector('.routine[data-id="${id}"] input[type=text]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(text)}); field.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  const shows = (id, text, ms = 10_000) => until(async () => (await row(id)).includes(text), ms);
  const saved = (id) => {
    const db = new DatabaseSync(path.join(folder, "memory.db"));
    const found = db.prepare("SELECT what, sends, paused FROM routines WHERE id = ?").get(id);
    db.close();
    return found;
  };

  check((await shows("news", "Next: today at 9:00 AM")) === true, "a routine is listed with its next run", (await row("news")).replace(/\s+/g, " "));
  await press("news", "Run now");
  check((await shows("news", "Last run: today at 8:0")) === true && (await row("news")).includes("done"), "Run now ran it, and the page says so by itself");
  const label = `document.querySelector(".word")?.textContent ?? document.querySelector(".dot")?.getAttribute("aria-label") ?? ""`;
  check((await until(async () => String(await inPage("pill", label)).startsWith("Routine: "), 8_000)) === true, "the notch names the routine, not an answer", String(await inPage("pill", label)));
  await press("post", "Run now");
  check((await shows("post", "Waiting for your yes in the notch", 15_000)) === true, "a message waits for her yes, and the page says so");
  const look = process.argv.find((arg) => arg.startsWith("--look="))?.slice(7);
  if (look !== undefined) {
    await press("news", "Edit");
    await sleep(400);
    fs.writeFileSync(look, Buffer.from(await evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("settings.html")); return (await w.webContents.capturePage()).toPNG().toString("base64"); })()`), "base64"));
    await press("news", "Cancel");
  }
  const withWindows = await inPage("settings", `(() => { const box = document.querySelector(".start-with-windows"); return { grey: box.querySelector("input").disabled, says: box.innerText }; })()`);
  check(withWindows.grey && /Only the installed app/.test(withWindows.says), "from the code, Start with Windows is grey and says why");
  await press("news", "Pause");
  check((await shows("news", "Paused")) === true && saved("news").paused === 1, "Pause is saved");
  await press("news", "Resume");
  check((await shows("news", "Next: today at 9:00 AM")) === true && saved("news").paused === 0, "Resume too");

  await press("news", "Edit");
  await type("news", "tell me what is in my email");
  await press("news", "Save");
  const refused = await until(() => inPage("settings", `document.querySelector('.routine [role="alert"]')?.innerText`));
  check(/email/i.test(String(refused)) && saved("news").what === NEWS, "an edit that needs her email is refused, and nothing is saved", String(refused));
  await type("news", "post hello to the #social channel");
  await press("news", "Save");
  check((await shows("news", "Asks you before each Slack message")) === true && saved("news").sends === "sendMessage", "one that posts is saved, and will ask her");
  check(!(await evaluate("globalThis.__calls")).some((call) => call.to === "slack"), "nothing was posted by any of it");

  await press("news", "Delete");
  await until(async () => (await row("news")) === "");
  await pressIn("settings", "Undo");
  check((await shows("news", "post hello")) === true, "Delete, then Undo: it is back");
  await press("news", "Delete");
  check((await until(() => saved("news") === undefined, 9_000)) === true, "Delete alone: gone after the few seconds an Undo has");
  await press("post", "Delete");
  // Closing the window ends the Undo.
  await evaluate(`(() => { ${E} BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("settings.html")).close(); return true; })()`);
  check((await until(() => saved("post") === undefined, 3_000)) === true, "closing the window deletes at once");
  await sleep(1_000);
  const notch = await inPage("pill", "document.body.innerText");
  check(!String(notch).includes("Review"), "and its message can't be sent any more");
  check(!(await evaluate("globalThis.__calls")).some((call) => call.to === "slack"), "nothing was ever posted");
}

try {
  await { killed, "on-time": onTime, page, part2 }[half]();
} catch (error) {
  check(false, "the check ran to its end", String(error));
  console.log(started?.output.slice(-1_500));
} finally {
  kill();
  await sleep(500);
  for (const dir of [folder, empty]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      // Windows can hold a file for a moment after its program is ended. Not a result of the check, and said.
      console.log(`NOTE  ${dir} could not be deleted (${error.code}): delete it by hand`);
    }
  }
}
console.log(failures === 0 ? "all passed" : `${failures} FAILED`);
// Not process.exit alone: on Windows that drops what is still on its way out of a pipe.
process.stdout.write("", () => process.exit(failures === 0 ? 0 : 1));
