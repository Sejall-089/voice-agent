// M47c, against the real thing: the BUILT app, from this folder, running routines by itself at a time this script chose.
//
//   npm run build
//   node scripts/routine-check.mjs
//
// NOTHING IS SENT AND NOTHING IS PAID FOR. The data folder is a throwaway, no .env is read (the app is started in an empty
// folder), and every request the app would make is answered inside it by a stand-in, or refused. The model's and Slack's
// answers have the real ones' shapes (tests/fakes/openaiReply.ts).
//
// Its two halves run side by side, each with an app and a folder of its own: about a minute and a quarter. It shows the jobs
// notch and one confirm window, and plays a chime or two.
//
// What no unit test can say: that the real app starts a run with nobody pressing anything, that no window of it takes the
// keyboard, that the real confirm window says when the message was written, and that a run cut off by a kill stays cut off.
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
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--half=${which}`], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      child.stdout.on("data", (data) => (text += data));
      child.on("close", (code) => {
        console.log(text.trimEnd());
        resolve(code === 0);
      });
    });
  const passed = await Promise.all([run("on-time"), run("killed")]);
  console.log(passed.every(Boolean) ? "\nBOTH HALVES PASSED" : "\nFAILED: see above");
  process.exit(passed.every(Boolean) ? 0 : 1);
}

const REPO = fileURLToPath(new URL("..", import.meta.url));
const electron = createRequire(import.meta.url)("electron");
const PORT = half === "killed" ? 9348 : 9347;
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
function start(clock) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "ELECTRON_RUN_AS_NODE" && !HERS.test(name)));
  started = spawn(electron, [REPO, `--data-dir=${folder}`, `--clock=${clock}`, `--inspect=127.0.0.1:${PORT}`], {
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
  // Its own process tree only.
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
  const add = db.prepare("INSERT INTO routines (id, what, days, time, sends, paused, active_from, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, 1)");
  for (const r of routines) add.run(r.id, r.what, r.days ?? EVERY_DAY, r.time, r.sends ?? "", r.from ?? "2026-12-28 00:00");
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
  const pressed = await until(() => pressIn("pill", "Review"), 10_000);
  check(pressed === true, "the waiting message has a Review button", pressed ? "" : String(pillText).slice(0, 200));
  const question = await until(() => inPage("confirm", "document.querySelector('.confirm-approve') && document.body.innerText"), 10_000);
  check(/Prepared at 9:0\d AM\./.test(String(question)), "the window says when it was written", String(question).replace(/\s+/g, " ").slice(0, 160));
  await pressIn("confirm", "Send");
  await until(async () => (await evaluate("globalThis.__calls")).some((call) => call.to === "slack"), 8_000);
  calls = await evaluate("globalThis.__calls");
  const posts = calls.filter((call) => call.to === "slack");
  check(posts.length === 1 && String(question).includes(JSON.parse(posts[0].body).text), "after her yes, the stand-in Slack got the text that was shown, once");
  check((await until(() => runs().includes("post 2026-12-28 09:00 done"), 8_000)) === true, "and the run is written down as done");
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
  start("2026-12-29T08:30:00");
  await said("[main] ready", 40_000);
  await evaluate(`(${standIn})(false)`);
  check((await said("were cut off when the app last stopped", 5_000)) === true, "the next start says it was cut off");
  await sleep(33_000);
  check(!started.output.includes(`${cut?.replace(" running", "").replace(" ", ": ")} started`), "and does not run it again", runs().at(-1));
  check(runs().includes(cut?.replace("running", "interrupted")), "it is written down as interrupted");
}

try {
  await (half === "killed" ? killed() : onTime());
} catch (error) {
  check(false, "the check ran to its end", String(error));
  console.log(started?.output.slice(-1_500));
} finally {
  kill();
  await sleep(500);
  for (const dir of [folder, empty]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failures === 0 ? "all passed" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
