// M45a recon W3: of a Chrome's many tabs, which is the one she sees? (docs/M45-plan.md, "Recon before fixtures".)
// A web task on the port tier must act in the tab of the window in front, never in a tab behind it. The app knows the
// window in front (its handle, rectangle and title, through Windows); CDP knows tabs. This measures which rule joins
// them to exactly one tab, with two windows and several tabs:
//   visible  document.visibilityState is "visible" (the shown tab of every window that is not minimized or covered)
//   focus    document.hasFocus()
//   bounds   visible, and its window's bounds (Browser.getWindowForTarget) match the window in front
//   title    the window in front's title starts with the tab's title (titles can repeat: counted, not trusted)
//
// READ-ONLY on her browsers: --agent calls only Target.getTargets, Browser.getWindowForTarget and Runtime.evaluate of
// constants, and reads window rectangles and titles through Windows. It opens, closes, moves and presses nothing.
// The DRY RUN arranges its OWN throwaway Chrome (opens its windows and tabs, switches tabs, moves and minimises its
// windows) and touches nothing else.
//
// PRIVATE: counts and yes/no only. Titles are read to compare and never printed; tabs are "window 1 tab 2", numbered
// in CDP's own order (Target.getTargets), which is not the order of the tab strip.
//
//   node scripts/web-front-recon.mjs
//       The DRY RUN: the local test site and a throwaway Chrome WITH WINDOWS (a temporary profile, deleted after),
//       two windows at the top-left for about 20 s. Windows may keep them from coming in front of what she has open;
//       the run says when, and the rules that need the window in front are then measured by her run.
//   node scripts/web-front-recon.mjs --agent [--wait 8]
//       Her agent's Chrome (launched from Settings) with TWO windows and SEVERAL tabs in each: in the wait, bring one
//       window forward with a tab of her choosing showing. Then again with the other window in front, and once with a
//       window minimised.
import { startTestSite } from "./test-site.mjs";
import {
  agentChrome, connect, json, loopbackOnly, powershellJson, sleep, throwawayChrome, UIA_PREAMBLE,
} from "./recon-cdp.mjs";

const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const flag = (name, fallback) => {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : Number(argv[at + 1]);
};

// The process's top-level windows and the window in front. Titles stay in this pipe.
const WINDOWS_READ = "param([int]$ProcessId)\n" + UIA_PREAMBLE + String.raw`
$fg = [ReconWin]::GetForegroundWindow().ToInt64()
$cond = New-Object System.Windows.Automation.PropertyCondition($AE::ProcessIdProperty, $ProcessId)
$windows = foreach ($w in $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)) {
  $h = [long]$w.Current.NativeWindowHandle
  if ([ReconWin]::Cls($h) -ne "Chrome_WidgetWin_1") { continue }
  @{ h = $h; r = (Rect $w.Current.BoundingRectangle); title = [ReconWin]::Title($h); dpi = [ReconWin]::GetDpiForWindow([IntPtr]$h); front = ($h -eq $fg) }
}
@{ frontIsThis = [bool](@($windows) | Where-Object { $_.front }); windows = @($windows) } | ConvertTo-Json -Compress -Depth 4
`;

async function tabStates(browserWs, base) {
  const browser = await connect(browserWs);
  const tabs = [];
  try {
    const { targetInfos } = await browser.send("Target.getTargets", {});
    for (const info of targetInfos.filter((t) => t.type === "page")) {
      const win = await browser.send("Browser.getWindowForTarget", { targetId: info.targetId });
      tabs.push({ id: info.targetId, title: info.title, windowId: win.windowId, bounds: win.bounds });
    }
  } finally {
    browser.close();
  }
  const list = (await json(base, "/json/list")).filter((t) => t.type === "page");
  for (const tab of tabs) {
    const entry = list.find((t) => t.id === tab.id);
    if (entry === undefined) continue;
    const client = await connect(entry.webSocketDebuggerUrl);
    try {
      const value = (
        await client.send("Runtime.evaluate", {
          expression: "JSON.stringify([document.visibilityState, document.hasFocus(), window.devicePixelRatio])",
          returnByValue: true,
        })
      ).result.value;
      [tab.visibility, tab.focus, tab.dpr] = JSON.parse(value);
    } finally {
      client.close();
    }
  }
  return tabs;
}

// Chrome's window bounds are in DIP; Windows' rectangle is in physical pixels at the window's own DPI.
function sameBounds(bounds, rect, dpi) {
  if (rect === null || bounds.windowState === "minimized") return false;
  const scale = dpi / 96;
  const dip = [rect[0] / scale, rect[1] / scale, rect[2] / scale, rect[3] / scale];
  const chrome = [bounds.left, bounds.top, bounds.width, bounds.height];
  return chrome.every((v, i) => Math.abs(v - dip[i]) <= 2);
}

function report(label, tabs, read, truthId) {
  const front = read.windows.find((w) => w.front) ?? null;
  const windowIds = [...new Set(tabs.map((t) => t.windowId))];
  const picks = { visible: [], focus: [], bounds: [], title: [] };
  const lines = [];
  for (const tab of tabs) {
    const w = windowIds.indexOf(tab.windowId) + 1;
    const n = tabs.filter((t) => t.windowId === tab.windowId).indexOf(tab) + 1;
    const visible = tab.visibility === "visible";
    const bounds = front !== null && visible && sameBounds(tab.bounds, front.r, front.dpi);
    const title = front !== null && tab.title.length > 0 && front.title.startsWith(tab.title);
    if (visible) picks.visible.push(tab.id);
    if (tab.focus) picks.focus.push(tab.id);
    if (bounds) picks.bounds.push(tab.id);
    if (title) picks.title.push(tab.id);
    const state = tab.bounds.windowState === "normal" ? "" : `, window ${tab.bounds.windowState}`;
    lines.push(`window ${w} tab ${n}: ${tab.visibility}${tab.focus ? ", focus" : ""}${bounds ? ", bounds match the front" : ""}${title ? ", title match" : ""}${state}`);
  }
  const say = (rule) => {
    const ids = picks[rule];
    const right = truthId === null ? "" : ids.length === 1 ? (ids[0] === truthId ? " (the right one)" : " (THE WRONG ONE)") : "";
    return `${rule} picks ${ids.length}${right}`;
  };
  // Every window the browser reports, matched to a Windows window by its bounds: how many match.
  const matched = windowIds.filter((id) => {
    const t = tabs.find((x) => x.windowId === id);
    return read.windows.some((w) => sameBounds(t.bounds, w.r, w.dpi));
  }).length;
  console.log(`${label}: the window in front is ${front === null ? "NOT this Chrome" : "this Chrome"}; ` +
    `${windowIds.length} window(s), ${tabs.length} tab(s); windows matched by bounds ${matched} of ${windowIds.length}; ` +
    `${say("visible")}, ${say("focus")}, ${say("bounds")}, ${say("title")}`);
  for (const line of lines) console.log(`    ${line}`);
}

async function dryRun() {
  const site = await startTestSite({ port: 0, other: 0 });
  const chrome = await throwawayChrome({ headless: false, extra: ["--window-position=40,40", "--window-size=900,700"] });
  try {
    const version = await json(chrome.base, "/json/version");
    console.log(`Chrome ${version.Browser.replace(/^Chrome\//, "")} with windows, a temporary profile.`);
    const browser = await connect(version.webSocketDebuggerUrl);
    try {
      const [blank] = (await json(chrome.base, "/json/list")).filter((t) => t.type === "page");
      const open = async (page, newWindow) =>
        (await browser.send("Target.createTarget", { url: `${site.origin}/${page}`, newWindow })).targetId;
      const a1 = await open("index.html", false);
      const a2 = await open("form.html", false);
      const a3 = await open("links.html", false);
      await browser.send("Target.closeTarget", { targetId: blank.id });
      const b1 = await open("widgets.html", true);
      const b2 = await open("long.html", false);
      await sleep(1500);
      const { windowId: bWindow } = await browser.send("Browser.getWindowForTarget", { targetId: b1 });
      await browser.send("Browser.setWindowBounds", { windowId: bWindow, bounds: { left: 500, top: 140, width: 900, height: 700 } });
      const { windowId: aWindow } = await browser.send("Browser.getWindowForTarget", { targetId: a1 });

      const step = async (label, truth) => {
        await sleep(1200);
        const tabs = await tabStates(version.webSocketDebuggerUrl, chrome.base);
        const read = powershellJson(WINDOWS_READ, ["-ProcessId", String(chrome.pid)]);
        report(label, tabs, read, read.frontIsThis ? truth : null);
      };
      await browser.send("Target.activateTarget", { targetId: b2 });
      await step("1. two windows overlapping, window 2's second tab activated last", b2);
      await browser.send("Target.activateTarget", { targetId: a2 });
      await step("2. window 1's second tab activated", a2);
      await browser.send("Target.activateTarget", { targetId: a3 });
      await step("3. window 1's third tab activated", a3);
      await browser.send("Browser.setWindowBounds", { windowId: aWindow, bounds: { windowState: "minimized" } });
      await step("4. window 1 minimised", b2);
      await browser.send("Browser.setWindowBounds", { windowId: aWindow, bounds: { windowState: "normal" } });
      await browser.send("Browser.setWindowBounds", { windowId: bWindow, bounds: { left: 40, top: 40, width: 900, height: 700 } });
      await browser.send("Target.activateTarget", { targetId: b1 });
      await step("5. window 2 exactly over window 1, its first tab activated", b1);
      void a1;
    } finally {
      browser.close();
    }
  } finally {
    await chrome.close();
    await site.close();
  }
}

async function agentRun(wait) {
  const agent = agentChrome();
  if (agent === null) throw new Error("The agent's Chrome isn't open with a debugging port. Launch it from Settings first.");
  if (!loopbackOnly(agent.port)) throw new Error("The agent's Chrome port is not loopback-only, so it is not read.");
  const base = `http://127.0.0.1:${agent.port}`;
  const version = await json(base, "/json/version");
  console.log(`Waiting ${wait} s: bring one of the agent's Chrome windows forward, with the tab of your choice showing.`);
  await sleep(wait * 1000);
  const tabs = await tabStates(version.webSocketDebuggerUrl, base);
  const read = powershellJson(WINDOWS_READ, ["-ProcessId", String(agent.pid)]);
  // Her run has no known truth: the window in front is the truth, and "bounds" and "title" are compared with it.
  report("The agent's Chrome", tabs, read, null);
}

try {
  if (has("--agent")) await agentRun(flag("--wait", 8));
  else await dryRun();
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
}
