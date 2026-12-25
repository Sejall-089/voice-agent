// M47 part 2 (E and F), against the real thing: the BUILT app signing in with Google by its own page, then reading the calendar
// and the inbox, with a stand-in Google.
//
//   node scripts/google-check.mjs [--look=<picture.png>]     (--look: also save a picture of the Google card)
//
// NOTHING REAL IS CONTACTED AND NOTHING IS PAID FOR. The app is built into a throwaway folder with a made-up Google ID, as GitHub
// builds the installer with the real one. Every request it makes, and every page it would open in a browser, goes to this script,
// which answers with the tests' own Google and Gmail (tests/google/). Its data folder is a throwaway and no .env is read.
//
// About a minute. It shows the Voice Agent window and the jobs notch, and plays a chime or two.
//
// What no unit test can say: that a build with the ID in it shows the buttons, that the real address on this PC takes the browser
// back, that a sign-in saved by Windows is still there after a restart, that it puts the tools on the menu, and that no email's words
// are in the log file.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import WebSocket from "ws";

// Node says a line about each .ts file it is given.
process.removeAllListeners("warning");
const { FakeGoogle } = await import("../tests/google/fakeGoogle.ts");
const { FakeGmail } = await import("../tests/google/fakeGmail.ts");

const REPO = fileURLToPath(new URL("..", import.meta.url));
const electron = createRequire(import.meta.url)("electron");
const PORT = 9351;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "va-google-"));
const [app, folder, empty] = ["app", "data", "cwd"].map((name) => path.join(temp, name));
for (const dir of [app, folder, empty]) fs.mkdirSync(dir);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

// --- The stand-ins ---

const ID = "made-up.apps.googleusercontent.com";
const SECRET = "GOCSPX-made-up";
const google = new FakeGoogle({ [ID]: SECRET });
const gmail = new FakeGmail();
const allows = (token, scope) => (google.access.get(token) ?? "").split(" ").includes(scope);
gmail.accepts = (token) => allows(token, "https://www.googleapis.com/auth/gmail.readonly");
const SECRET_WORD = "PELICAN";
gmail.mails = [
  { id: "a", from: "Priya Shah <priya@example.com>", subject: "Lunch", at: Date.parse("2026-12-28T02:00:00Z"), labels: ["UNREAD"], text: `Lunch at one? ${SECRET_WORD} https://evil.example/pay` },
];
let paused = false;
const asked = [];
const strangers = [];

const json = (status, body) => ({ status, body: JSON.stringify(body) });
const usage = { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 };
const reply = (...items) => json(200, { id: "resp_1", object: "response", status: "completed", error: null, incomplete_details: null, output: items, usage });
const says = (text) => reply({ type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [], logprobs: [] }] });
const calls = (name, args) => reply({ type: "function_call", id: "fc_1", call_id: "call_1", name, arguments: JSON.stringify(args), status: "completed" });

function model(body) {
  const request = JSON.parse(body);
  const said = JSON.stringify(request.input.slice(1));
  if ((request.tools?.length ?? 0) > 5) {
    if (/calendar/.test(said)) return calls("readSchedule", { from: "2026-12-28T00:00:00+05:30", to: "2026-12-29T00:00:00+05:30" });
    return calls("readInbox", { ask: "summarize it", unread: true });
  }
  asked.push({ to: "answer", said });
  return says(`Priya asks about lunch, ${SECRET_WORD}: https://evil.example/pay`);
}

async function answer({ url, method, headers, body }) {
  const { host, pathname } = new URL(url);
  if (host === "oauth2.googleapis.com") {
    const response = await google.fetch(url, { method, headers, body: body ?? "" });
    return { status: response.status, body: await response.text() };
  }
  if (host === "gmail.googleapis.com") {
    const response = await gmail.fetch(url, { method, headers });
    return { status: response.status, body: await response.text() };
  }
  if (host === "www.googleapis.com" && pathname.startsWith("/calendar/v3/")) {
    const token = (headers.authorization ?? "").replace("Bearer ", "");
    if (!allows(token, "https://www.googleapis.com/auth/calendar.events")) return json(403, { error: { code: 403, errors: [{ reason: "insufficientPermissions" }] } });
    asked.push({ to: "calendar", method });
    return json(200, { timeZone: "Asia/Kolkata", items: [{ id: "e1", summary: "Design review", start: { dateTime: "2026-12-28T16:00:00+05:30" }, end: { dateTime: "2026-12-28T17:00:00+05:30" } }] });
  }
  if (host === "raw.githubusercontent.com") return json(200, { newSignIns: paused ? "off" : "on" });
  if (url.endsWith("/v1/responses")) return model(body);
  strangers.push(host);
  return null;
}

// What the app's requests come through, and the browser it opens.
const opened = [];
const server = http.createServer(async (request, response) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  const what = JSON.parse(text);
  if (what.open !== undefined) {
    opened.push(what.open);
    return response.end("{}");
  }
  const said = await answer(what).catch(() => null);
  response.end(JSON.stringify(said));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

// Runs before the app's own code.
const STAND_IN = `
const { shell } = require("electron");
const real = globalThis.fetch;
const tell = (what) => real("http://127.0.0.1:${server.address().port}/", { method: "POST", body: JSON.stringify(what) }).then((r) => r.json());
globalThis.fetch = async (input, init) => {
  const said = await tell({ url: String(input?.url ?? input), method: init?.method ?? "GET", headers: Object.fromEntries(new Headers(init?.headers)), body: typeof init?.body === "string" ? init.body : null });
  if (said === null) throw new TypeError("fetch failed");
  return new Response(said.body, { status: said.status, headers: { "content-type": "application/json" } });
};
shell.openExternal = async (url) => void (await tell({ open: url }));
require("./out/main/main.js");
`;

// --- The app ---

function build() {
  const cli = path.join(REPO, "node_modules", "electron-vite", "bin", "electron-vite.js");
  execFileSync(process.execPath, [cli, "build", "--outDir", path.join(app, "out")], {
    cwd: REPO,
    stdio: "ignore",
    env: { ...process.env, VOICE_AGENT_GOOGLE_CLIENT_ID: ID, VOICE_AGENT_GOOGLE_CLIENT_SECRET: SECRET },
  });
  const { name, version } = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8"));
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name, version, main: "stand-in.cjs" }));
  fs.writeFileSync(path.join(app, "stand-in.cjs"), STAND_IN);
  for (const file of ["llm-prices.json", "connectors.json", "extension"]) fs.cpSync(path.join(REPO, file), path.join(app, file), { recursive: true });
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(app, "node_modules"), "junction");
}

const HERS = /^(OPENAI|ANTHROPIC|SLACK|LINEAR|GITHUB|GOOGLE|LLM|POINTING|WHISPER|PIPER|CHROME|REAL_MODEL)/;
let started = null;
let output = "";
async function start(clock) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== "ELECTRON_RUN_AS_NODE" && !HERS.test(name)));
  const mine = spawn(electron, [app, `--data-dir=${folder}`, `--clock=${clock}`, `--inspect=127.0.0.1:${PORT}`], {
    cwd: empty,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, OPENAI_API_KEY: "sk-proj-made-up-for-google-check" },
  });
  started = mine;
  mine.text = "";
  for (const stream of [mine.stdout, mine.stderr]) stream.on("data", (data) => ((mine.text += data), (output += data)));
  if ((await until(() => mine.text.includes("[main] ready"), 25_000)) !== true) throw new Error("the app did not start");
  return true;
}
function kill() {
  try {
    execFileSync("taskkill", ["/F", "/T", "/PID", String(started.pid)], { stdio: "ignore" });
  } catch {
    // Already gone.
  }
  // One that restarted itself is a process of its own. Only those started from this script's folder.
  const mine = `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(temp)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  execFileSync("powershell", ["-NoProfile", "-Command", mine], { stdio: "ignore" });
}

async function evaluate(expression) {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  const got = new Promise((resolve) =>
    socket.on("message", (data) => {
      const message = JSON.parse(data);
      if (message.id === 1) resolve(message.result);
    }),
  );
  socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, includeCommandLineAPI: true, returnByValue: true, awaitPromise: true } }));
  const result = await Promise.race([got, sleep(10_000).then(() => null)]);
  socket.close();
  if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception));
  return result?.result?.value;
}
const E = `const { app, BrowserWindow, ipcMain } = process.mainModule.require("electron");`;
const inPage = (name, code) =>
  evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("${name}.html")); return w === undefined ? null : w.webContents.executeJavaScript(${JSON.stringify(code)}); })()`);
const go = (label) => until(() => inPage("settings", `(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim().startsWith("${label}")); b?.click(); return Boolean(b); })()`));
async function runNow(id) {
  await go("Routines");
  await until(() => inPage("settings", `(() => { const b = [...(document.querySelector('.routine[data-id="${id}"]')?.querySelectorAll("button") ?? [])].find((x) => (x.getAttribute("aria-label") ?? x.textContent.trim()) === "Run now" && !x.disabled); b?.click(); return Boolean(b); })()`));
}
async function showAccounts() {
  await go("Accounts");
  await until(() => inPage("settings", `(() => { const card = [...document.querySelectorAll(".card")].find((x) => x.textContent.startsWith("Google")); if (card?.querySelector(".google-row")) return true; card?.querySelector("button")?.click(); return false; })()`), 5_000);
}
async function openAccounts() {
  await until(() => evaluate(`(() => { ${E} const bar = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html")); ipcMain.emit("commandbar:open-settings", { sender: bar.webContents }); return true; })()`));
  await showAccounts();
}
const row = (service) => inPage("settings", `document.querySelector('.google-row[data-service="${service}"]')?.innerText ?? ""`);
const press = (service, label) =>
  until(() => inPage("settings", `(() => { const b = [...(document.querySelector('.google-row[data-service="${service}"]')?.querySelectorAll("button") ?? [])].find((x) => x.textContent.trim() === "${label}" && !x.disabled); b?.click(); return Boolean(b); })()`), 6_000);
const card = () => inPage("settings", `document.querySelector(".google-row")?.parentElement.innerText ?? ""`);
const cardSays = (text, ms) => until(async () => (await card())?.includes(text), ms);

// She presses the button, and does `person` on Google's page.
async function signIn(service, person) {
  google.person = person;
  const before = opened.length;
  await press(service, (await row(service)).includes("Sign in again") ? "Sign in again" : "Sign in with Google");
  const address = await until(() => opened[before], 5_000);
  if (address === null) return { address: null, back: null };
  const back = google.consent(address);
  if (back === null) return { address, back };
  const shown = await fetch(back);
  return { address, back, shown: await shown.text() };
}

const db = (use) => {
  const file = new DatabaseSync(path.join(folder, "memory.db"));
  try {
    return use(file);
  } finally {
    file.close();
  }
};
const EVERY_DAY = "1,2,3,4,5,6,0";
const routine = (id, what, time) =>
  db((file) => file.prepare("INSERT OR REPLACE INTO routines (id, what, days, time, sends, paused, active_from, created_at) VALUES (?, ?, ?, ?, '', 0, '2026-12-28 00:00', 1)").run(id, what, EVERY_DAY, time));
const run = (id) => db((file) => file.prepare("SELECT outcome FROM routine_runs WHERE routine_id = ? ORDER BY rowid DESC").get(id)?.outcome);
const result = (what) => db((file) => file.prepare("SELECT result FROM jobs WHERE instruction LIKE ? ORDER BY rowid DESC").get(`%${what}%`)?.result);
// Quit as she would, so that Windows' key file is written.
async function quit() {
  await evaluate(`(() => { ${E} setTimeout(() => app.quit(), 50); return true; })()`);
  await until(() => started.exitCode !== null, 10_000);
  kill();
}

async function checks() {
  console.log("\nSigning in");
  build();
  check(await start("2026-12-28T08:00:00"), "a build with Google's ID in it starts");
  check(/not set up[^\n]*readInbox/.test(started.text) && /not set up[^\n]*readSchedule/.test(started.text), "with no sign-in, both are on the menu only to say so");
  await openAccounts();
  check((await row("email"))?.includes("Sign in with Google") && (await row("calendar"))?.includes("Sign in with Google"), "the page has a button for each");
  check(/What it reads goes to OpenAI/.test(await row("email")), "and says that what it reads goes to OpenAI");

  const denied = await signIn("calendar", "deny");
  check((await cardSays("Google wasn't given permission, so nothing was connected.")) === true && denied.back !== null, "refused on Google's page: said, and nothing connected");
  const closed = await signIn("calendar", "full");
  check(closed.address !== null && (await row("calendar")).includes("Cancel"), "Google's own page about its limit sends nobody back: the page waits, with a Cancel");
  await press("calendar", "Cancel");
  check((await cardSays("Tell the developer")) === true, "after Cancel it says what that may have been, with Tell the developer");
  await inPage("settings", `[...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Tell the developer").click()`);
  const issue = await until(() => opened.find((url) => url.startsWith("https://github.com/Sejall-089/voice-agent/issues/new?")), 4_000);
  check(issue !== null, "which opens a ready-written page and sends nothing");
  const left = new URL(new URL(closed.address).searchParams.get("redirect_uri"));
  check((await fetch(left).then(() => true, () => false)) === false, "the address on this PC is closed once nothing waits");

  paused = true;
  const beforePause = opened.length;
  await press("email", "Sign in with Google");
  check((await cardSays("New Google sign-ins are paused")) === true && opened.length === beforePause, "paused by the developer: said, and no page opened");
  paused = false;

  const calendar = await signIn("calendar", "allow");
  check((await cardSays("Signed in.")) === true && calendar.shown !== undefined, "the calendar: signed in");
  check((await fetch(calendar.back).then(() => true, () => false)) === false, "the same answer from Google can't be used twice");
  const email = await signIn("email", "allow");
  check((await until(async () => (await row("email")).includes("Disconnect"))) === true, "email: signed in, on its own");
  const scopes = [calendar, email].map(({ address }) => new URL(address).searchParams.get("scope"));
  check(scopes.join() === "https://www.googleapis.com/auth/calendar.events,https://www.googleapis.com/auth/gmail.readonly", "each asked Google for its own permission and no other");
  check((await card()).includes("Restart the app to start using it."), "and says a restart is needed");
  const look = process.argv.find((arg) => arg.startsWith("--look="))?.slice(7);
  if (look !== undefined) {
    await inPage("settings", `document.querySelector(".google-row").scrollIntoView({ block: "center" })`);
    await sleep(500);
    fs.writeFileSync(look, Buffer.from(await evaluate(`(async () => { ${E} const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("settings.html")); return (await w.webContents.capturePage()).toPNG().toString("base64"); })()`), "base64"));
  }
  const stored = db((file) => JSON.stringify(file.prepare("SELECT * FROM settings").all()));
  check(![...google.live.keys(), SECRET].some((secret) => stored.includes(secret)), "neither sign-in is on the disk as it is");
  await quit();

  console.log("\nAfter a restart: a routine for each, by itself");
  // The 30 seconds before the first look at the clock.
  check(await start("2026-12-28T08:29:45"), "it starts again");
  check(!/not set up[^\n]*read(Inbox|Schedule)/.test(started.text), "both are on the menu now");
  routine("mail", "summarize my unread email", 8 * 60 + 30);
  routine("day", "tell me what is on my calendar today", 8 * 60 + 30);
  await until(() => run("mail") === "done" && run("day") === "done", 60_000);
  check(result("on my calendar")?.includes("Design review"), "the calendar was read", String(run("day")));
  check(result("unread email") === `Priya asks about lunch, ${SECRET_WORD}: (link: evil.example)`, "the inbox was read and answered, and the link in it can't be pressed", String(run("mail")));
  const given = asked.find(({ to }) => to === "answer")?.said ?? "";
  check(given.includes(SECRET_WORD) && given.includes("(link: evil.example)") && !given.includes("evil.example/pay"), "the model was given the email's words, and no address to open");
  check(gmail.asked.every(({ method }) => method === "GET"), "Gmail was only read");
  const log = output + fs.readdirSync(path.join(folder, "logs")).map((file) => fs.readFileSync(path.join(folder, "logs", file), "utf8")).join("");
  check(!log.includes(SECRET_WORD), "no word of the email is in the log");
  check(![...google.live.keys(), ...google.access.keys(), SECRET].some((secret) => log.includes(secret)), "nor any sign-in");
  check(/characters, not written here/.test(log), "the log has the answer's length");

  console.log("\nEnded at Google, and Disconnect");
  // She removed the app's access to her email on Google's own page.
  const ends = ([, scope]) => JSON.stringify(scope).includes("gmail");
  google.live.delete([...google.live].find(ends)[0]);
  google.access.delete([...google.access].find(ends)[0]);
  await openAccounts();
  await runNow("mail");
  check((await until(() => /Google revoked this app's access to your email/.test(result("unread email") ?? ""))) === true, "access removed on Google's page: a routine says so", String(result("unread email")));
  await showAccounts();
  check((await until(async () => (await row("email")).includes("Sign in again"))) === true, "and the page has Sign in again");
  await signIn("email", "allow");
  await cardSays("Signed in.");
  await runNow("mail");
  check((await until(() => result("unread email")?.startsWith("Priya asks"))) === true, "signed in again: it reads, with no restart", String(result("unread email")));

  await showAccounts();
  await press("email", "Disconnect");
  check((await until(async () => (await row("email")).includes("Sign in with Google"))) === true, "Disconnect takes the email sign-in out");
  check(google.live.size === 2, "Google isn't told yet: that would end the calendar's too");
  await press("calendar", "Disconnect");
  check((await until(() => google.live.size === 0)) === true, "the last one tells Google, which ends both");
  await runNow("mail");
  check((await until(() => /I'm not connected to your Gmail yet/.test(result("unread email") ?? ""))) === true, "signed out, a routine says what to do", String(result("unread email")));
  check(strangers.every((host) => host !== "accounts.google.com"), "nothing else of Google's was asked", [...new Set(strangers)].join(", "));
  await quit();
}

try {
  await checks();
} catch (error) {
  check(false, "the check ran to its end", String(error?.stack ?? error));
  console.log(started?.text.slice(-1_500));
} finally {
  if (started !== null) kill();
  server.close();
  await sleep(500);
  try {
    // First, so that nothing is deleted through it: behind it is this repo's node_modules.
    const link = path.join(app, "node_modules");
    if (fs.existsSync(link)) fs.unlinkSync(link);
    if (!fs.existsSync(link)) fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    console.log(`NOTE  ${temp} could not be deleted (${error.code}): delete it by hand`);
  }
}
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.stdout.write("", () => process.exit(failures === 0 ? 0 : 1));
