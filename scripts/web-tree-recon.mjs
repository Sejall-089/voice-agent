// M45a recon W1: how big a web page's tree is, and what reading it costs (docs/M45-plan.md, "Recon before fixtures").
// It fixes the caps of the list a web task's model is shown (150 in view, 50 out of view, as planned) and each
// round's cost, from real pages instead of a guess.
//
// READ-ONLY. Over the Chrome DevTools Protocol it calls only Accessibility.getFullAXTree, DOMSnapshot.captureSnapshot,
// Page.getLayoutMetrics, Page.getFrameTree and Runtime.evaluate of a constant (the device pixel ratio). It clicks,
// types and scrolls nothing.
//
// PRIVATE: counts only. It never prints an address, a title, a name or any page text. A page of the local test site
// (ours) or of the fixed public list below is labelled by its name in this script; her own tabs are labelled
// "tab 1", "tab 2"...
//
// Three ways to run it:
//   node scripts/web-tree-recon.mjs
//       The DRY RUN: starts the local test site and a HEADLESS throwaway Chrome (a temporary profile, deleted after;
//       no window appears), reads every test-site page, and stops both.
//   node scripts/web-tree-recon.mjs --public
//       The same, plus the fixed public pages below (signed out: a throwaway profile).
//   node scripts/web-tree-recon.mjs --agent [--wait 20]
//       Her agent's Chrome (launched from Settings): reads every tab already open in it. Nothing is opened or
//       closed. Found from its process command line (its profile folder and port), as core/browser/chromeHelper.ts
//       does; its port must be loopback-only. With --wait, it reads twice, `wait` seconds apart: scroll the page in
//       front between the two reads, to see whether element ids survive a scroll.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import WebSocket from "ws";
import { startTestSite } from "./test-site.mjs";

const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const flag = (name, fallback) => {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : Number(argv[at + 1]);
};

const TEST_PAGES = [
  "index", "search", "form", "fields", "links", "widgets", "frames", "overlay", "long", "dialogs", "checkout", "redirect",
];
const PUBLIC_PAGES = [
  ["wikipedia", "https://en.wikipedia.org/wiki/Main_Page"],
  ["youtube", "https://www.youtube.com/"],
  ["github", "https://github.com/"],
  ["amazon.in", "https://www.amazon.in/"],
  ["mdn", "https://developer.mozilla.org/en-US/"],
  ["hacker news", "https://news.ycombinator.com/"],
];

// The roles a task could act on (the planned compaction keeps these, their labels, headings and landmarks).
const ACTIONABLE = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "listbox", "option", "checkbox", "radio", "switch", "tab",
  "menuitem", "menuitemcheckbox", "menuitemradio", "slider", "spinbutton", "treeitem", "gridcell", "textField",
  "PopUpButton", "ToggleButton", "MenuListPopup",
]);
const CONTEXT = new Set(["heading", "navigation", "main", "banner", "contentinfo", "search", "form", "dialog", "alertdialog"]);
const CAP_IN_VIEW = 150;
const CAP_OUT_OF_VIEW = 50;

// ---- a minimal CDP client (the recon must not depend on code it measures) ----
async function connect(wsUrl) {
  const socket = new WebSocket(wsUrl, { maxPayload: 256 * 1024 * 1024 });
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  let next = 1;
  const pending = new Map();
  socket.on("message", (data) => {
    const message = JSON.parse(data.toString("utf8"));
    if (typeof message.id !== "number") return;
    const waiter = pending.get(message.id);
    if (waiter === undefined) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  return {
    send(method, params = {}) {
      const id = next++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, 30_000);
        pending.set(id, {
          resolve: (v) => { clearTimeout(timer); resolve(v); },
          reject: (e) => { clearTimeout(timer); reject(e); },
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => socket.close(),
  };
}

async function json(base, path, init) {
  const response = await fetch(`${base}${path}`, init);
  return response.json();
}

// ---- reading one page ----
function bytesOf(value) {
  return Buffer.byteLength(JSON.stringify(value));
}

// Chrome builds a page's accessibility tree only once something asks for accessibility. The first dry run read
// YouTube's and GitHub's trees as 2 and 9 nodes beside DOM snapshots of 843 and 30 KB: not built yet. So the domain
// is enabled first, and a tree that is tiny beside a big DOM is read again after a pause (and both times are said).
async function readPage(client) {
  await client.send("Accessibility.enable", {});
  let t0 = performance.now();
  let ax = await client.send("Accessibility.getFullAXTree", {});
  let waited = 0;
  while ((ax.nodes ?? []).length < 20 && waited < 3000) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    waited += 500;
    t0 = performance.now();
    ax = await client.send("Accessibility.getFullAXTree", {});
  }
  ax.waited = waited;
  const t1 = performance.now();
  const snap = await client.send("DOMSnapshot.captureSnapshot", { computedStyles: [], includeDOMRects: true });
  const t2 = performance.now();
  const metrics = await client.send("Page.getLayoutMetrics", {});
  const frames = await client.send("Page.getFrameTree", {});
  const dpr = (await client.send("Runtime.evaluate", { expression: "window.devicePixelRatio", returnByValue: true })).result.value;
  return { ax, snap, metrics, frames, dpr, axMs: t1 - t0, snapMs: t2 - t1 };
}

function frameOrigins(tree) {
  const out = [];
  const walk = (node) => {
    out.push(node.frame.securityOrigin ?? "");
    for (const child of node.childFrames ?? []) walk(child);
  };
  walk(tree.frameTree);
  return out;
}

// backendNodeId -> its layout box in the top document (CSS px, page coordinates).
function boxesOf(snap) {
  const boxes = new Map();
  const doc = snap.documents[0];
  if (doc === undefined) return boxes;
  const ids = doc.nodes.backendNodeId ?? [];
  const { nodeIndex = [], bounds = [] } = doc.layout ?? {};
  for (let i = 0; i < nodeIndex.length; i += 1) boxes.set(ids[nodeIndex[i]], bounds[i]);
  return boxes;
}

function measure(read) {
  const nodes = read.ax.nodes ?? [];
  const viewport = read.metrics.cssVisualViewport ?? read.metrics.visualViewport;
  const boxes = boxesOf(read.snap);
  const roles = new Map();
  let ignored = 0;
  let unnamed = 0;
  let inView = 0;
  let outOfView = 0;
  let noBox = 0;
  let contextLines = 0;
  let chars = 0;
  const actionableIds = [];
  for (const node of nodes) {
    if (node.ignored) {
      ignored += 1;
      continue;
    }
    const role = node.role?.value ?? "";
    const name = String(node.name?.value ?? "");
    if (CONTEXT.has(role)) {
      contextLines += 1;
      chars += 12 + role.length + Math.min(name.length, 100);
    }
    if (!ACTIONABLE.has(role)) continue;
    roles.set(role, (roles.get(role) ?? 0) + 1);
    if (name.trim().length === 0) unnamed += 1;
    actionableIds.push(node.backendDOMNodeId);
    const box = boxes.get(node.backendDOMNodeId);
    if (box === undefined || box[2] <= 0 || box[3] <= 0) {
      noBox += 1;
      continue;
    }
    const [x, y, w, h] = box;
    const visible =
      x + w > viewport.pageX && x < viewport.pageX + viewport.clientWidth && y + h > viewport.pageY && y < viewport.pageY + viewport.clientHeight;
    // One list line: number, role, the name (cut at 100), its states. The planned line shape, sized not printed.
    const line = 8 + role.length + Math.min(name.length, 100) + 24;
    if (visible) {
      inView += 1;
      if (inView <= CAP_IN_VIEW) chars += line;
    } else {
      outOfView += 1;
      if (outOfView <= CAP_OUT_OF_VIEW) chars += line;
    }
  }
  const origins = frameOrigins(read.frames);
  const top = origins[0];
  const crossOrigin = origins.slice(1).filter((origin) => origin !== top).length;
  const byRole = [...roles.entries()].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(", ") || "-";
  return {
    text:
      `AX nodes ${nodes.length} (ignored ${ignored}); actionable ${actionableIds.length}: ${byRole}; unnamed ${unnamed}; ` +
      `in view ${inView}, out of view ${outOfView}, no box ${noBox}; context lines ${contextLines}; frames ${origins.length - 1} ` +
      `(cross-origin ${crossOrigin}); snapshot documents ${read.snap.documents.length}; ` +
      `compacted list ~${chars} chars (~${Math.round(chars / 4)} tokens, capped ${CAP_IN_VIEW}+${CAP_OUT_OF_VIEW}); ` +
      `AX tree ${(bytesOf(read.ax) / 1024).toFixed(0)} KB in ${read.axMs.toFixed(0)} ms` +
      `${read.ax.waited > 0 ? ` (after ${read.ax.waited} ms waiting for it to be built)` : ""}` +
      `, snapshot ${(bytesOf(read.snap) / 1024).toFixed(0)} KB ` +
      `in ${read.snapMs.toFixed(0)} ms; viewport ${viewport.clientWidth}x${viewport.clientHeight} CSS px at ratio ${read.dpr}`,
    actionableIds,
    tokens: Math.round(chars / 4),
  };
}

async function measureTarget(target, label, again) {
  const client = await connect(target.webSocketDebuggerUrl);
  try {
    const first = measure(await readPage(client));
    let stable = "";
    if (again > 0) {
      await new Promise((resolve) => setTimeout(resolve, again * 1000));
      const second = measure(await readPage(client));
      const before = new Set(first.actionableIds);
      const kept = second.actionableIds.filter((id) => before.has(id)).length;
      stable = `; ids kept on the second read: ${kept} of ${first.actionableIds.length}`;
    }
    console.log(`  ${label}: ${first.text}${stable}`);
    return first.tokens;
  } catch (error) {
    console.log(`  ${label}: not readable (${error.message.slice(0, 80).replace(/https?:\S+/g, "<address>")})`);
    return null;
  } finally {
    client.close();
  }
}

// ---- where Chrome is ----
function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function findChrome() {
  const roots = [process.env.ProgramFiles, process.env.LOCALAPPDATA, process.env["ProgramFiles(x86)"]].filter(Boolean);
  return roots.map((root) => join(root, "Google", "Chrome", "Application", "chrome.exe")).find((p) => existsSync(p)) ?? null;
}

async function waitFor(base, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      await json(base, "/json/version");
      return true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  return false;
}

// The agent's Chrome: the browser process (no --type=) whose --user-data-dir is the app's chrome-profile folder.
function agentPort() {
  const profile = join(process.env.APPDATA ?? "", "voice-agent", "chrome-profile").toLowerCase();
  const out = execFileSync(
    "powershell",
    ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.CommandLine }"],
    { encoding: "utf8" },
  );
  for (const line of out.split(/\r?\n/)) {
    const lower = line.toLowerCase();
    if (lower.includes("--type=") || !lower.includes(profile)) continue;
    const match = /--remote-debugging-port=(\d+)/.exec(line);
    if (match) return Number(match[1]);
  }
  return null;
}

function loopbackOnly(port) {
  const out = execFileSync("netstat", ["-ano", "-p", "TCP"], { encoding: "utf8" });
  const rows = out.split(/\r?\n/).filter((l) => /LISTENING/.test(l) && new RegExp(`:${port}\\s`).test(l));
  return rows.length > 0 && rows.every((l) => /\s127\.0\.0\.1:/.test(l));
}

// ---- runs ----
async function dryRun(withPublic) {
  const chrome = findChrome();
  if (chrome === null) throw new Error("Google Chrome is not installed where Chrome installs itself.");
  const site = await startTestSite({ port: 0, other: 0 });
  const profile = mkdtempSync(join(tmpdir(), "va-web-recon-"));
  const port = await freePort();
  const child = spawn(
    chrome,
    [
      "--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run",
      "--no-default-browser-check", "--window-size=1366,900", "about:blank",
    ],
    { stdio: "ignore" },
  );
  const base = `http://127.0.0.1:${port}`;
  const tokens = [];
  try {
    if (!(await waitFor(base, 15_000))) throw new Error("the headless Chrome did not start in time");
    const version = await json(base, "/json/version");
    console.log(`Headless Chrome ${String(version.Browser).replace(/^HeadlessChrome\//, "")}, a temporary profile.`);
    const pages = [
      ...TEST_PAGES.map((name) => [`test site: ${name}`, `${site.origin}/${name === "index" ? "" : `${name}.html`}`]),
      ...(withPublic ? PUBLIC_PAGES.map(([name, url]) => [`public: ${name}`, url]) : []),
    ];
    for (const [label, url] of pages) {
      const target = await json(base, `/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
      await new Promise((resolve) => setTimeout(resolve, label.startsWith("public") ? 4000 : 800));
      const t = await measureTarget(target, label, 0);
      if (t !== null) tokens.push(t);
      await fetch(`${base}/json/close/${target.id}`).catch(() => {});
    }
  } finally {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 800));
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      console.log("(The temporary profile is still in use; Windows will clear the temp folder.)");
    }
    await site.close();
  }
  summary(tokens);
}

async function agentRun(again) {
  const port = agentPort();
  if (port === null) throw new Error("The agent's Chrome isn't open with a debugging port. Launch it from Settings first.");
  if (!loopbackOnly(port)) throw new Error("The agent's Chrome port is not loopback-only, so it is not read.");
  const base = `http://127.0.0.1:${port}`;
  const targets = (await json(base, "/json/list")).filter((t) => t.type === "page");
  console.log(`The agent's Chrome: ${targets.length} tab(s).${again > 0 ? ` Reading twice, ${again} s apart: scroll the page in front now.` : ""}`);
  const tokens = [];
  let n = 0;
  for (const target of targets) {
    n += 1;
    const t = await measureTarget(target, `tab ${n}`, again);
    if (t !== null) tokens.push(t);
  }
  summary(tokens);
}

function summary(tokens) {
  if (tokens.length === 0) return;
  const sorted = [...tokens].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const max = sorted[sorted.length - 1];
  // gpt-6.1-terra: $1 per million input tokens, $5 per million output (llm-prices.json). The rest of a round's
  // request (the system prompt, the goal, the steps so far) is taken as about 900 tokens; the answer as 200.
  const cost = (list) => ((list + 900) * 1 + 200 * 5) / 1_000_000;
  console.log(
    `Compacted list: median ~${median} tokens, largest ~${max}. A round at the median ≈ $${cost(median).toFixed(4)}, ` +
      `at the largest ≈ $${cost(max).toFixed(4)} (plus about $0.002 with a screenshot).`,
  );
}

try {
  if (has("--agent")) await agentRun(flag("--wait", 0));
  else await dryRun(has("--public"));
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
}
