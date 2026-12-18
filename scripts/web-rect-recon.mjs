// M45a recon W2: does an element's box from CDP, mapped to the screen, land where UI Automation says the element is?
// (docs/M45-plan.md, "Recon before fixtures".) The half-second box drawn before a CDP act (M45d) is drawn from the
// CDP box only if this lands within a few pixels; otherwise that act shows its notch line only.
//
// The mapping measured: screen = the page Document's UI Automation rectangle (its top-left) + the CDP border box
// (CSS px, from DOM.getBoxModel) x window.devicePixelRatio. Compared with UI Automation's own rectangle for the same
// element, matched by role and name (a name used once on both sides only).
//
// READ-ONLY on her browsers. Over CDP it calls Accessibility.getFullAXTree, DOM.getBoxModel, Page.getLayoutMetrics
// and Runtime.evaluate of constants; through UI Automation it reads rectangles. It clicks, types and presses nothing.
// In the DRY RUN only, it also scrolls its OWN throwaway page (the test site's long list) with window.scrollTo, to
// check the mapping after a scroll; --agent never scrolls.
//
// PRIVATE: counts and pixel differences only. Names are read to match the two sides and are never printed.
//
//   node scripts/web-rect-recon.mjs
//       The DRY RUN: starts the local test site and a throwaway Chrome WITH A WINDOW (a temporary profile, deleted
//       after; UI Automation can read only a real window). The window opens at the top-left for about 20 s. Nothing
//       is pressed.
//   node scripts/web-rect-recon.mjs --agent [--wait 6]
//       Her agent's Chrome (launched from Settings): after `wait` seconds, reads the tabs that are showing and the
//       agent Chrome window in front (bring it forward in the wait). Nothing is opened, closed or scrolled. Run it
//       again with the page zoomed (Ctrl+plus) and on her other display, if she has one.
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

// CDP role -> the UI Automation control type Chromium gives it (the type must match as well as the name).
const UIA_TYPE = {
  button: "Button", link: "Hyperlink", textbox: "Edit", searchbox: "Edit", checkbox: "CheckBox", radio: "RadioButton",
  combobox: "ComboBox", tab: "TabItem", menuitem: "MenuItem", option: "ListItem", switch: "Button",
  PopUpButton: "ComboBox", spinbutton: "Spinner", slider: "Slider",
};

// Reads, for one Chrome browser process, the page Document's rectangle and every named element under it (type,
// name, rectangle). Prints one JSON line, which only this script reads.
// (PowerShell wants param() first, before the shared preamble.)
const UIA_READ = "param([int]$ProcessId, [int]$PreferForeground = 0)\n" + UIA_PREAMBLE + String.raw`
$cond = New-Object System.Windows.Automation.PropertyCondition($AE::ProcessIdProperty, $ProcessId)
$windows = @($AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $cond))
$fg = [ReconWin]::GetForegroundWindow().ToInt64()
$win = $null
if ($PreferForeground -eq 1) { $win = $windows | Where-Object { $_.Current.NativeWindowHandle -eq $fg } | Select-Object -First 1 }
if ($null -eq $win) { $win = $windows | Where-Object { -not $_.Current.BoundingRectangle.IsEmpty } | Sort-Object { $_.Current.BoundingRectangle.Width * $_.Current.BoundingRectangle.Height } -Descending | Select-Object -First 1 }
if ($null -eq $win) { Write-Output '{"error":"no window"}'; return }
$hwnd = [long]$win.Current.NativeWindowHandle
$docCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Document)
function NativeAbove($element) {
  $e = $element; $steps = 0
  while ($null -ne $e -and $steps -lt 60) {
    $h = $e.Current.NativeWindowHandle
    if ($h -ne 0) { return [ReconWin]::Cls([long]$h) }
    $e = $TW.GetParent($e); $steps += 1
  }
  return ""
}
$page = $null; $under = @()
for ($try = 0; $try -lt 4; $try++) {
  foreach ($doc in $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, $docCond)) {
    if ((NativeAbove $doc) -ne "Chrome_RenderWidgetHostHWND") { continue }
    $all = @($doc.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition))
    if ($all.Count -ge $under.Count) { $page = $doc; $under = $all }
  }
  if ($under.Count -ge 5) { break }
  Start-Sleep -Milliseconds 1000
}
if ($null -eq $page) { Write-Output '{"error":"no page document"}'; return }
$elements = foreach ($e in $under) {
  $name = $e.Current.Name
  if ([string]::IsNullOrWhiteSpace($name)) { continue }
  @{ n = $name; t = ($e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''); r = (Rect $e.Current.BoundingRectangle); off = $e.Current.IsOffscreen }
}
@{
  foreground = ($hwnd -eq $fg); window = (Rect $win.Current.BoundingRectangle); doc = (Rect $page.Current.BoundingRectangle);
  dpi = [ReconWin]::GetDpiForWindow([IntPtr]$hwnd); elements = @($elements)
} | ConvertTo-Json -Compress -Depth 5
`;

const median = (list) => {
  if (list.length === 0) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

// The CDP side: every actionable, named node with a box, in CSS px relative to the viewport.
async function cdpBoxes(client) {
  await client.send("Accessibility.enable", {});
  await client.send("DOM.enable", {});
  await client.send("DOM.getDocument", { depth: 0 });
  let ax = await client.send("Accessibility.getFullAXTree", {});
  for (let waited = 0; (ax.nodes ?? []).length < 20 && waited < 3000; waited += 500) {
    await sleep(500);
    ax = await client.send("Accessibility.getFullAXTree", {});
  }
  const out = [];
  for (const node of ax.nodes ?? []) {
    if (node.ignored || node.backendDOMNodeId === undefined) continue;
    const role = node.role?.value ?? "";
    const name = String(node.name?.value ?? "").trim();
    if (!(role in UIA_TYPE) || name.length === 0) continue;
    try {
      const { model } = await client.send("DOM.getBoxModel", { backendNodeId: node.backendDOMNodeId });
      const q = model.border;
      const xs = [q[0], q[2], q[4], q[6]];
      const ys = [q[1], q[3], q[5], q[7]];
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      out.push({ role, name, box: [x, y, Math.max(...xs) - x, Math.max(...ys) - y] });
    } catch {
      // no box (display: none, or not rendered): not comparable
    }
  }
  const view = (
    await client.send("Runtime.evaluate", {
      expression: "JSON.stringify([window.devicePixelRatio, window.innerWidth, window.innerHeight, document.visibilityState])",
      returnByValue: true,
    })
  ).result.value;
  const [dpr, innerWidth, innerHeight, visibility] = JSON.parse(view);
  return { boxes: out, dpr, innerWidth, innerHeight, visibility };
}

function compare(cdp, uia) {
  const counts = (list, key) => {
    const m = new Map();
    for (const item of list) m.set(key(item), (m.get(key(item)) ?? 0) + 1);
    return m;
  };
  const cdpCount = counts(cdp.boxes, (b) => `${UIA_TYPE[b.role]}\u0000${b.name}`);
  const uiaCount = counts(uia.elements, (e) => `${e.t}\u0000${String(e.n).trim()}`);
  const [docLeft, docTop, docWidth, docHeight] = uia.doc;
  const deltas = [];
  let offscreen = 0;
  for (const b of cdp.boxes) {
    const key = `${UIA_TYPE[b.role]}\u0000${b.name}`;
    if (cdpCount.get(key) !== 1 || uiaCount.get(key) !== 1) continue;
    const e = uia.elements.find((el) => `${el.t}\u0000${String(el.n).trim()}` === key);
    if (e === undefined || e.r === null) continue;
    if (e.off) offscreen += 1;
    const [x, y, w, h] = b.box;
    const predicted = [docLeft + x * cdp.dpr, docTop + y * cdp.dpr, w * cdp.dpr, h * cdp.dpr];
    const d = predicted.map((v, i) => Math.abs(v - e.r[i]));
    deltas.push({ d, off: e.off });
  }
  const shown = deltas.filter((x) => !x.off);
  const within = (list, px) => list.filter((x) => x.d.every((v) => v <= px)).length;
  const maxOf = (list, i) => (list.length === 0 ? 0 : Math.max(...list.map((x) => x.d[i])));
  const medOf = (list, i) => median(list.map((x) => x.d[i]));
  return (
    `matched ${deltas.length} of ${cdp.boxes.length} (on screen ${shown.length}, off screen ${offscreen}); ` +
    `on screen within 1 px ${within(shown, 1)}, within 2 px ${within(shown, 2)}, within 4 px ${within(shown, 4)}; ` +
    `max |left| ${maxOf(shown, 0).toFixed(1)}, |top| ${maxOf(shown, 1).toFixed(1)}, |width| ${maxOf(shown, 2).toFixed(1)}, ` +
    `|height| ${maxOf(shown, 3).toFixed(1)} px; median |left| ${medOf(shown, 0).toFixed(1)}, |top| ${medOf(shown, 1).toFixed(1)}; ` +
    `Document ${docWidth}x${docHeight} vs viewport x ratio ${(cdp.innerWidth * cdp.dpr).toFixed(0)}x${(cdp.innerHeight * cdp.dpr).toFixed(0)}; ` +
    `ratio ${cdp.dpr}, window DPI ${uia.dpi} (${(uia.dpi / 96).toFixed(2)})`
  );
}

async function dryRun() {
  const site = await startTestSite({ port: 0, other: 0 });
  const chrome = await throwawayChrome({
    headless: false,
    extra: ["--window-position=40,40", "--window-size=1100,820", "--force-renderer-accessibility"],
  });
  try {
    const version = await json(chrome.base, "/json/version");
    console.log(`Chrome ${version.Browser.replace(/^Chrome\//, "")} with a window, a temporary profile.`);
    const [target] = (await json(chrome.base, "/json/list")).filter((t) => t.type === "page");
    const client = await connect(target.webSocketDebuggerUrl);
    try {
      await client.send("Page.enable", {});
      const cases = [
        ["form", "form.html", null],
        ["widgets", "widgets.html", null],
        ["links", "links.html", null],
        ["checkout", "checkout.html", null],
        ["long list, top", "long.html", null],
        ["long list, scrolled 3000 px", "long.html", "window.scrollTo(0, 3000)"],
      ];
      for (const [label, page, script] of cases) {
        await client.send("Page.navigate", { url: `${site.origin}/${page}` });
        await sleep(1200);
        if (script !== null) {
          await client.send("Runtime.evaluate", { expression: script });
          await sleep(500);
        }
        const cdp = await cdpBoxes(client);
        const uia = powershellJson(UIA_READ, ["-ProcessId", String(chrome.pid)]);
        if (uia.error) console.log(`  ${label}: UI Automation: ${uia.error}`);
        else console.log(`  ${label}: ${compare(cdp, uia)}`);
      }
    } finally {
      client.close();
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
  console.log(`Waiting ${wait} s: bring the agent's Chrome forward, with a page showing.`);
  await sleep(wait * 1000);
  const uia = powershellJson(UIA_READ, ["-ProcessId", String(agent.pid), "-PreferForeground", "1"]);
  if (uia.error) throw new Error(`UI Automation: ${uia.error}`);
  console.log(`UI Automation read ${uia.foreground ? "the agent's Chrome window in front" : "the agent's largest Chrome window (it was not in front)"}.`);
  const base = `http://127.0.0.1:${agent.port}`;
  const targets = (await json(base, "/json/list")).filter((t) => t.type === "page");
  let n = 0;
  for (const target of targets) {
    n += 1;
    const client = await connect(target.webSocketDebuggerUrl);
    try {
      const cdp = await cdpBoxes(client);
      // Only a tab that is showing can be where UI Automation looked; the others are said and skipped.
      if (cdp.visibility !== "visible") console.log(`  tab ${n}: not showing, skipped`);
      else console.log(`  tab ${n} (showing): ${compare(cdp, uia)}`);
    } catch (error) {
      console.log(`  tab ${n}: not readable (${error.message.slice(0, 60).replace(/https?:\S+/g, "<address>")})`);
    } finally {
      client.close();
    }
  }
}

try {
  if (has("--agent")) await agentRun(flag("--wait", 6));
  else await dryRun();
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
}
