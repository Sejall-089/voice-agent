// M45a recon X1: what a Voice Agent extension can do in her Chromium browsers (docs/M45-plan.md, "The extension").
// A prototype extension (scripts/x1/extension) and native host (scripts/x1/host.mjs) answer:
//   - which registry key each browser reads its native hosts from (one probe host per key);
//   - how long the browser takes to start the host, and whether a .bat launcher works;
//   - that the extension's id is the fixed one its key gives (so the host can allow only it);
//   - attaching the debugger to the test site's tab, and the browser's "debugging" bar;
//   - the accessibility tree and DOM snapshot through it (time, size against the 64 MiB limit);
//   - which CDP commands the extension may not send (Browser.setDownloadBehavior, Target.setAutoAttach);
//   - a download cancelled by the extension's downloads API;
//   - attaching to a browser page refused;
//   - the bar's Cancel ending the session, and the reason the extension is given.
//
// IT CHANGES HER PC, ON HER SAY ONLY: --install writes registry keys under HKCU (only names starting
// com.voiceagent.x1, under the five browsers' NativeMessagingHosts keys) and a folder in %LOCALAPPDATA%; --remove
// deletes both and checks they are gone. She loads the extension herself (Developer mode, "Load unpacked"). The run
// attaches only to a tab on the local test site, and clicks only the test site's download link, inside that tab,
// through the debugger. Her mouse and keyboard are never used.
//
// PRIVATE: it prints yes/no, counts, sizes and milliseconds; never an address (only whether a tab is the test site's),
// a title or page text.
//
//   node scripts/extension-recon.mjs --install
//   node scripts/extension-recon.mjs --run [--wait 120]     (the test site is started on 8745 by this run)
//   node scripts/extension-recon.mjs --remove
//
// Run all three from an ORDINARY terminal (the Claude app's Terminal panel will do), never from a command the Claude
// app runs for itself: those see a private copy of HKCU and %LOCALAPPDATA%, so an install from there reports success
// and the browsers find nothing (2026-12-18, the first install; the same lesson as M42f).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startTestSite } from "./test-site.mjs";

const HERE = fileURLToPath(new URL("./x1/", import.meta.url));
const FOLDER = join(process.env.LOCALAPPDATA ?? "", "voice-agent-recon", "x1");
const PIPE = "\\\\.\\pipe\\voice-agent-x1-recon";
const HOST = "com.voiceagent.x1";
const KEYS = {
  chrome: "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts",
  brave: "HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts",
  edge: "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts",
  chromium: "HKCU\\Software\\Chromium\\NativeMessagingHosts",
  vivaldi: "HKCU\\Software\\Vivaldi\\NativeMessagingHosts",
};

const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const flag = (name, fallback) => {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : Number(argv[at + 1]);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const yes = (b) => (b ? "yes" : "NO");

// The id Chrome gives an unpacked extension with a "key": the first 32 hex digits of SHA-256 of the key, as a-p.
function extensionId() {
  const manifest = JSON.parse(readFileSync(join(HERE, "extension", "manifest.json"), "utf8"));
  const hex = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32);
  return [...hex].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join("");
}

function reg(args) {
  return execFileSync("reg", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function install() {
  const id = extensionId();
  mkdirSync(FOLDER, { recursive: true });
  const node = process.execPath;
  const host = join(HERE, "host.mjs");
  const bat = (name, extra) => {
    const file = join(FOLDER, `${name}.bat`);
    writeFileSync(file, `@echo off\r\n"${node}" "${host}" ${extra}%*\r\n`, "utf8");
    return file;
  };
  const manifest = (name, path) => {
    const file = join(FOLDER, `${name}.json`);
    writeFileSync(
      file,
      JSON.stringify({ name, description: "Voice Agent recon X1 (test only)", path, type: "stdio", allowed_origins: [`chrome-extension://${id}/`] }, null, 2),
    );
    return file;
  };
  const main = manifest(HOST, bat("host", ""));
  for (const [browser, key] of Object.entries(KEYS)) {
    reg(["add", `${key}\\${HOST}`, "/ve", "/t", "REG_SZ", "/d", main, "/f"]);
    const probe = `${HOST}_${browser}`;
    reg(["add", `${key}\\${probe}`, "/ve", "/t", "REG_SZ", "/d", manifest(probe, bat(`probe-${browser}`, `--probe ${browser} `)), "/f"]);
  }
  console.log(`Installed: ${Object.keys(KEYS).length * 2} registry keys (com.voiceagent.x1*, under each browser's NativeMessagingHosts) and ${FOLDER}.`);
  console.log(`The extension's id will be ${id}.`);
  console.log(`Next, in Brave (brave://extensions) and in Edge (edge://extensions): turn on Developer mode, "Load unpacked",`);
  console.log(`and pick ${join(HERE, "extension")}. Then run: node scripts/extension-recon.mjs --run`);
}

function remove() {
  let removed = 0;
  for (const key of Object.values(KEYS)) {
    for (const name of [HOST, ...Object.keys(KEYS).map((b) => `${HOST}_${b}`)]) {
      try {
        reg(["delete", `${key}\\${name}`, "/f"]);
        removed += 1;
      } catch {
        // not there
      }
    }
  }
  // Windows can hold the folder for a moment (her first --remove stopped here with EPERM, after the keys were gone):
  // try for a while, and whatever happens go on to say what is left.
  let folderError = "";
  try {
    rmSync(FOLDER, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (error) {
    folderError = ` (${error.code ?? "failed"}: delete ${FOLDER} by hand)`;
  }
  let left = 0;
  for (const key of Object.values(KEYS)) {
    try {
      left += reg(["query", key]).split(/\r?\n/).filter((l) => l.toLowerCase().includes(HOST)).length;
    } catch {
      // the key itself is not there
    }
  }
  console.log(`Removed ${removed} registry keys; com.voiceagent.x1 keys left: ${left}; the folder is gone: ${yes(!existsSync(FOLDER))}${folderError}.`);
  console.log("Remove the extension from each browser's extensions page too (its Remove button).");
}

// ---- the run: a pipe server the host connects to ----
function serve() {
  return new Promise((resolve) => {
    const waiting = [];
    const events = [];
    let socket = null;
    let next = 1;
    const pending = new Map();
    const server = createServer((s) => {
      socket = s;
      let buffered = "";
      s.on("data", (chunk) => {
        buffered += chunk.toString("utf8");
        let at;
        while ((at = buffered.indexOf("\n")) !== -1) {
          const message = JSON.parse(buffered.slice(0, at));
          buffered = buffered.slice(at + 1);
          if (typeof message.id === "number" && pending.has(message.id)) {
            const done = pending.get(message.id);
            pending.delete(message.id);
            done(message);
          } else {
            events.push(message);
            for (const w of waiting.splice(0)) w();
          }
        }
      });
      s.on("close", () => {
        socket = null;
      });
    });
    server.listen(PIPE, () =>
      resolve({
        events,
        connected: () => socket !== null,
        nextEvent: (test, ms) =>
          new Promise((done) => {
            const timer = setTimeout(() => done(null), ms);
            const check = () => {
              const found = events.find(test);
              if (found !== undefined) {
                events.splice(events.indexOf(found), 1);
                clearTimeout(timer);
                done(found);
              } else waiting.push(check);
            };
            check();
          }),
        ask: (op, body = {}) =>
          new Promise((done) => {
            if (socket === null) return done({ ok: false, error: "not connected" });
            const id = next++;
            const t0 = performance.now();
            const timer = setTimeout(() => {
              pending.delete(id);
              done({ ok: false, error: "no answer in 30 s" });
            }, 30_000);
            pending.set(id, (m) => {
              clearTimeout(timer);
              done({ ...m, ms: performance.now() - t0 });
            });
            socket.write(`${JSON.stringify({ id, op, ...body })}\n`);
          }),
        close: () => server.close(),
      }),
    );
  });
}

async function run(wait) {
  const site = await startTestSite({ port: 8745, other: 8746 });
  const pipe = await serve();
  try {
    console.log(`The test site is on ${site.origin}. In the browser under test, open ${site.origin}/links.html in the window in front,`);
    console.log(`then load (or reload, or click the toolbar icon of) the "Voice Agent recon X1" extension. Waiting up to ${wait} s.`);
    const host = await pipe.nextEvent((e) => e.event === "host", wait * 1000);
    const hello = await pipe.nextEvent((e) => e.event === "hello", 10_000);
    if (host === null || hello === null) throw new Error("the extension did not connect (is it loaded, and was --install run?)");
    const browser = / Edg\//.test(hello.ua) ? "Edge" : hello.brave ? "Brave" : / OPR\//.test(hello.ua) ? "Opera" : / Vivaldi\//.test(hello.ua) ? "Vivaldi" : "Chrome or another Chromium";
    const version = /Chrome\/([\d.]+)/.exec(hello.ua)?.[1] ?? "?";
    console.log(`1. Connected: ${browser} (Chromium ${version}); the browser started the .bat host, which reached the pipe ${host.startedMs} ms after it started;`);
    console.log(`   the extension's id is the fixed one ${yes(hello.id === extensionId())}; the host was told the caller ${yes(host.origin === `chrome-extension://${extensionId()}/`)}.`);

    const probe = await pipe.ask("probe");
    console.log(`2. Which registry keys this browser reads: ${Object.entries(probe.results ?? {}).map(([k, v]) => `${k} ${v}`).join("; ")}.`);

    const win = await pipe.ask("window");
    if (!win.ok) throw new Error(`windows: ${win.error}`);
    const tabs = win.window.tabs;
    const active = tabs.find((t) => t.active);
    const onSite = active !== undefined && active.url.startsWith(`${site.origin}/`);
    console.log(`3. The focused window: ${tabs.length} tab(s), focused ${yes(win.window.focused)}, ${win.window.state}, private ${yes(win.window.incognito)}; the tab showing is the test site's ${yes(onSite)}.`);
    if (!onSite) throw new Error(`open ${site.origin}/links.html in the window in front, then run again`);

    const attach = await pipe.ask("attach", { tabId: active.id });
    console.log(`4. Attached to the test site's tab ${yes(attach.ok)} in ${Math.round(attach.ms)} ms${attach.ok ? "" : ` (${attach.error})`}. The browser's "debugging" bar should show now.`);
    if (!attach.ok) return;
    const cdp = (method, params) => pipe.ask("cdp", { tabId: active.id, method, params });
    await cdp("Accessibility.enable", {});
    await cdp("DOM.enable", {});
    const ax = await cdp("Accessibility.getFullAXTree", {});
    const snap = await cdp("DOMSnapshot.captureSnapshot", { computedStyles: [], includeDOMRects: true });
    console.log(`5. Through the extension: AX tree ${ax.ok ? `${ax.result.nodes.length} nodes, ${(ax.bytes / 1024).toFixed(0)} KB, ${Math.round(ax.ms)} ms` : ax.error}; ` +
      `DOM snapshot ${snap.ok ? `${(snap.bytes / 1024).toFixed(0)} KB, ${Math.round(snap.ms)} ms` : snap.error} (the limit from the browser is 64 MiB).`);

    const dl = await cdp("Browser.setDownloadBehavior", { behavior: "deny" });
    const auto = await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    console.log(`6. Browser.setDownloadBehavior allowed ${yes(dl.ok)}${dl.ok ? "" : ` (${dl.error})`}; Target.setAutoAttach (flat) allowed ${yes(auto.ok)}${auto.ok ? "" : ` (${auto.error})`}.`);
    if (auto.ok) await cdp("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true });

    await pipe.ask("guardDownloads", { on: true });
    const before = site.counts.downloads;
    const rect = await cdp("Runtime.evaluate", {
      expression: "JSON.stringify((() => { const r = document.querySelector('a[download]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })())",
      returnByValue: true,
    });
    if (rect.ok) {
      const [x, y] = JSON.parse(rect.result.result.value);
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
        await cdp("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
      }
      await sleep(2500);
    }
    const counted = await pipe.ask("counts");
    await pipe.ask("guardDownloads", { on: false });
    console.log(`7. A download while guarded: clicked through the debugger ${yes(rect.ok)}; downloads created ${counted.downloads?.created ?? "?"}, cancelled ${counted.downloads?.cancelled ?? "?"}; the server answered ${site.counts.downloads - before}.`);

    const browserPage = tabs.find((t) => !/^https?:/.test(t.url) && t.url.length > 0);
    if (browserPage === undefined) console.log("8. A browser page: none open in that window (open its settings in a second tab to test this), skipped.");
    else {
      const refused = await pipe.ask("attach", { tabId: browserPage.id });
      if (refused.ok) await pipe.ask("detach", { tabId: browserPage.id });
      console.log(`8. Attaching to a browser page refused ${yes(!refused.ok)}${refused.ok ? "" : ` (${refused.error.replace(/[a-z-]+:\/\/\S*/gi, "<address>")})`}.`);
    }

    const detach = await pipe.ask("detach", { tabId: active.id });
    console.log(`9. Detached ${yes(detach.ok)}; the bar should go away now (watch: does it take a moment?).`);
    await sleep(3000);
    const again = await pipe.ask("attach", { tabId: active.id });
    if (!again.ok) return console.log(`10. Attaching again failed (${again.error}).`);
    console.log("10. Attached again: press Cancel on the browser's debugging bar within 30 s.");
    const cancelled = await pipe.nextEvent((e) => e.event === "detach", 30_000);
    console.log(`    The extension was told ${cancelled === null ? "nothing in 30 s" : `the session ended, reason "${cancelled.reason}"`}.`);
    if (cancelled === null) await pipe.ask("detach", { tabId: active.id });
  } finally {
    pipe.close();
    await site.close();
  }
}

try {
  if (has("--install")) install();
  else if (has("--remove")) remove();
  else if (has("--run")) await run(flag("--wait", 120));
  else console.log("Say --install, --run or --remove (see the top of this file).");
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
}
