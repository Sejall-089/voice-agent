// Chrome-helper recon (M35, B3 — checklist S10). Runs the REAL launcher against a REAL Chrome.
//
//   npx vite-node scripts/chrome-helper-recon.ts
//
// !! IT OPENS A VISIBLE CHROME WINDOW FOR ABOUT 10–20 SECONDS !! — a throwaway profile under %TEMP%
// (its folder name has a space on purpose: that changes how the command line is quoted), signed in
// to nothing, with the two tabs the launcher always opens (Gmail's and Notion's sign-in pages;
// nothing is typed into them). At the end it stops ONLY the Chrome it started (the processes whose
// command line names its throwaway profile) and deletes that profile. No model call, no Google or
// Notion account is touched.
//
// It asserts:
//   1. the launcher's own check passes: the agent's Chrome holds the port, answering, loopback only;
//   2. the port is the one the APP picked and saved — a real number, never 0;
//   3. netstat agrees — every listener on the port is 127.0.0.1 / [::1] — and the process holding it
//      is, by its real command line, the browser process of the agent's profile;
//   4. the real command line has that port, NO --remote-allow-origins and NO --enable-automation;
//   W. navigator.webdriver is FALSE in the agent's Chrome (H3, 2026-11-20: with port 0 it was true,
//      and Google refused sign-in). Read from a 127.0.0.1 page opened over HTTP, nothing attached;
//   5. NEGATIVE CONTROL: a page inside that Chrome (origin https://mail.google.com or notion.so)
//      cannot open the browser's debugging WebSocket — Chrome refuses a web origin;
//   6. POSITIVE CONTROL: Node, sending no Origin, CAN — so (5) is a refusal, not a dead port;
//   L. a second Launch while it is open keeps the same port;
//   7. after Chrome is stopped, the app's endpoint says "The agent's Chrome isn't open";
//   8. IMPOSTOR: another program listening on that saved port, answering like Chrome, is not used.
// Exit 0 when all hold, 1 otherwise.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { CHROME_NOT_RUNNING, agentEndpoint } from "../src/core/browser/chromeEndpoint.ts";
import { CHROME_PORT, isAgentChrome, listenersOn, loopbackOnly, savedPort } from "../src/core/browser/chromeHelper.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import { ChromeLauncher, createChromeIo } from "../src/main/chrome/ChromeLauncher.ts";

const results: { name: string; ok: boolean }[] = [];
const check = (name: string, ok: boolean, detail = ""): void => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => execFile(file, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (_e, out) => resolve(String(out ?? ""))));

const profile = mkdtempSync(join(tmpdir(), "va chrome-helper-recon-"));
const store = new InMemorySettings();
const io = createChromeIo();

// The Chrome processes started for THIS profile, browser process first (no --type=).
async function ourChrome(): Promise<{ pid: number; cmd: string }[]> {
  const json = await run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress",
  ]);
  const rows = (JSON.parse(json || "[]") as { ProcessId: number; CommandLine: string | null }[] | { ProcessId: number; CommandLine: string | null });
  const list = Array.isArray(rows) ? rows : [rows];
  return list
    .filter((row) => (row.CommandLine ?? "").includes(profile))
    .map((row) => ({ pid: row.ProcessId, cmd: row.CommandLine ?? "" }))
    .sort((a, b) => Number(a.cmd.includes("--type=")) - Number(b.cmd.includes("--type=")));
}

// One CDP call over a raw socket (no Origin header — as the app connects).
function cdp<T>(wsUrl: string, method: string, params: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    socket.on("open", () => socket.send(JSON.stringify({ id: 1, method, params })));
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as { id?: number; result?: T; error?: unknown };
      if (message.id !== 1) return;
      socket.close();
      if (message.error !== undefined) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result as T);
    });
    socket.on("error", reject);
  });
}

async function main(): Promise<void> {
  const launcher = new ChromeLauncher(profile, store, io);
  const result = await launcher.launch();
  check("1 the launcher's own check passes (our Chrome holds the port, answers, loopback only)", result.kind === "ok", JSON.stringify(result));
  if (result.kind !== "ok") return;
  const port = result.port;
  check("2 the port is the one the app picked and saved, never 0", port !== 0 && savedPort(store) === port, `${port} (saved ${store.get(CHROME_PORT)})`);

  const netstat = await io.netstat();
  check("3 netstat: every listener on the port is loopback", loopbackOnly(netstat, port) === "ok");
  const rows = listenersOn(netstat, port);
  console.log(`        ${JSON.stringify(rows)}`);
  const holder = rows[0] === undefined ? null : await io.commandLine(rows[0].pid);
  check("3 the process holding the port is the agent's Chrome browser process (real command line)", holder !== null && isAgentChrome(holder, profile), holder?.slice(0, 160));

  const procs = await ourChrome();
  const browser = procs[0];
  check(
    "4 the real command line: the app's port, a dedicated profile, no --remote-allow-origins, no --enable-automation",
    browser !== undefined &&
      browser.cmd.includes(`--remote-debugging-port=${port}`) &&
      !browser.cmd.includes("--remote-debugging-port=0") &&
      isAgentChrome(browser.cmd, profile) &&
      !procs.some((p) => /remote-allow-origins|enable-automation/.test(p.cmd)),
    browser?.cmd.slice(0, 200),
  );

  const base = `http://127.0.0.1:${port}`;

  // W. navigator.webdriver, with NOTHING attached: a page served from 127.0.0.1, opened over the HTTP
  // endpoint (PUT /json/new — no WebSocket, no session), reports what it sees back to this server.
  let report: { webdriver?: unknown; ua?: unknown } | null = null;
  const reporter = createServer((req, res) => {
    if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk: Buffer) => (body += String(chunk)));
      req.on("end", () => {
        report = JSON.parse(body) as { webdriver?: unknown; ua?: unknown };
        res.end();
      });
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<!doctype html><title>webdriver</title><script>
      fetch("/report", { method: "POST", body: JSON.stringify({ webdriver: navigator.webdriver, ua: navigator.userAgent }) });
    </script>`);
  });
  await new Promise<void>((resolve) => reporter.listen(0, "127.0.0.1", () => resolve()));
  const reportUrl = `http://127.0.0.1:${(reporter.address() as AddressInfo).port}/`;
  await fetch(`${base}/json/new?${reportUrl}`, { method: "PUT" });
  for (let i = 0; i < 40 && report === null; i++) await wait(250);
  const seen = report as { webdriver?: unknown; ua?: unknown } | null;
  check("W navigator.webdriver is false in the agent's Chrome (nothing attached)", seen !== null && seen.webdriver === false, JSON.stringify(seen?.webdriver));
  check("W the user agent is ordinary Chrome (not Headless)", typeof seen?.ua === "string" && /Chrome\//.test(seen.ua) && !/Headless/.test(seen.ua), String(seen?.ua));
  reporter.close();

  // Wait for a real page from a real web origin to exist in that Chrome.
  let page: { webSocketDebuggerUrl: string; url: string } | undefined;
  for (let i = 0; i < 40 && page === undefined; i++) {
    const list = (await (await fetch(`${base}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    page = list.find((t) => t.type === "page" && /^https:\/\//.test(t.url));
    if (page === undefined) await wait(500);
  }
  const version = (await (await fetch(`${base}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  // A page's attempt to open the browser's debugging socket: "open", "refused" or "timeout".
  const tryFrom = async (pageWs: string): Promise<string> =>
    (
      await cdp<{ result: { value: string } }>(pageWs, "Runtime.evaluate", {
        awaitPromise: true,
        returnByValue: true,
        expression: `new Promise((resolve) => {
          const ws = new WebSocket(${JSON.stringify(version.webSocketDebuggerUrl)});
          ws.onopen = () => resolve("open");
          ws.onerror = () => resolve("refused");
          setTimeout(() => resolve("timeout"), 4000);
        })`,
      })
    ).result.value;

  // 5a. A real public site. Measured on the first run: "timeout", not "refused" — Chrome's Local
  // Network Access holds a public page's request to 127.0.0.1 behind a permission prompt, so the
  // origin check is never even reached. Either way the page must NOT get in.
  if (page === undefined) {
    check("5a a public web page exists to try from", false, "no https page loaded in 20 s (offline?)");
  } else {
    const value = await tryFrom(page.webSocketDebuggerUrl);
    check(`5a NEGATIVE CONTROL: a page at ${new URL(page.url).origin} cannot open the debugging socket`, value !== "open", value);
  }

  // 5b. The origin check itself, with no network rule in the way: a page served from 127.0.0.1
  // (local → local). Without --remote-allow-origins Chrome must REFUSE it outright.
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>chrome-helper recon</title>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const localUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  await cdp(version.webSocketDebuggerUrl, "Target.createTarget", { url: localUrl });
  let localPage: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 20 && localPage === undefined; i++) {
    const list = (await (await fetch(`${base}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    localPage = list.find((t) => t.type === "page" && t.url === localUrl);
    if (localPage === undefined) await wait(250);
  }
  const local = localPage === undefined ? "no page" : await tryFrom(localPage.webSocketDebuggerUrl);
  check(`5b NEGATIVE CONTROL: a page at ${new URL(localUrl).origin} is REFUSED by the origin check`, local === "refused", local);
  server.close();
  const fromNode = await new Promise<string>((resolve) => {
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    ws.on("open", () => {
      ws.close();
      resolve("open");
    });
    ws.on("error", () => resolve("refused"));
  });
  check("6 POSITIVE CONTROL: Node (no Origin) can — the port is alive", fromNode === "open", fromNode);

  const again = await launcher.launch();
  check("L a second Launch while it is open keeps the same port", again.kind === "ok" && again.port === port, JSON.stringify(again));

  // Stop only our Chrome, then the endpoint must not trust the saved port.
  if (browser !== undefined) await run("taskkill", ["/PID", String(browser.pid), "/T", "/F"]);
  await wait(1500);
  check("   our Chrome stopped", (await ourChrome()).length === 0);
  const endpoint = agentEndpoint(() => launcher.locate());
  const say = (): Promise<string> =>
    endpoint.url().then(
      () => "connected",
      (error: unknown) => (error as Error).message,
    );
  const after = await say();
  check("7 after Chrome is closed, the app says it isn't open", after === CHROME_NOT_RUNNING, after);

  // 8. Another program takes the saved port and answers /json/version exactly like a Chrome would.
  const impostor = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ Browser: "Chrome/157.0.0.0", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/00000000-0000-0000-0000-000000000000` }));
  });
  const listening = await new Promise<boolean>((resolve) => {
    impostor.once("error", () => resolve(false));
    impostor.listen(port, "127.0.0.1", () => resolve(true));
  });
  if (!listening) {
    check("8 IMPOSTOR: could take the saved port to test with", false, "port busy");
  } else {
    const answeredLikeChrome = (await io.browserId(port)) !== null;
    const verdict = await say();
    check("8 IMPOSTOR: another program on the saved port, answering like Chrome, is NOT used", answeredLikeChrome && verdict === CHROME_NOT_RUNNING, verdict);
    impostor.close();
  }
}

main()
  .catch((error: unknown) => check("the recon ran to the end", false, String(error)))
  .finally(async () => {
    for (const p of await ourChrome()) await run("taskkill", ["/PID", String(p.pid), "/T", "/F"]);
    await wait(500);
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      console.log(`        (could not delete ${profile})`);
    }
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed === 0 ? 0 : 1);
  });
