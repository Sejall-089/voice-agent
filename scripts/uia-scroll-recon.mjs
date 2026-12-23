// M45g recon: what UI Automation reports for a page's controls that are out of view, in a browser WITHOUT the Voice
// Agent extension, and what ScrollItem does. The UI Automation tier lists out-of-view controls and scrolls to them on
// these numbers, so they are measured before anything is built on them:
//
//   - a row below the fold: is IsOffscreen set? is its rectangle below the page's? does it offer ScrollItem?
//   - is it found with the app's own on-screen condition (IsControlElement and not IsOffscreen)?
//   - ScrollIntoView on one row: how long; is it in the page's rectangle after; did the page scroll; was anything
//     pressed (the page counts clicks); is its rectangle steady a moment later;
//   - the same for a row already in view (does it move?) and for the page scrolled back to the top.
//
// It runs its OWN throwaway browser (a temporary profile, deleted after; Edge only as a guest) on the local test site's
// long.html, in a window that shows for some seconds. No key and no mouse. Nothing of hers is read: only windows of the
// browser it started, found by process. Everything printed is a count or the test site's own.
//
//   node scripts/uia-scroll-recon.mjs [--browser <path to another Chromium browser's .exe>]
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, findChrome, freePort, json, sleep, UIA_PREAMBLE, waitFor } from "./recon-cdp.mjs";
import { startTestSite } from "./test-site.mjs";

const at = process.argv.indexOf("--browser");
const program = at > 0 ? process.argv[at + 1] : findChrome();
const guest = /msedge/i.test(program);

const READER = `${UIA_PREAMBLE}
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Wins {
  public delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  public static long[] Of(uint pid) {
    var found = new List<long>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h) && GetAncestor(h, 3) == h) found.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return found.ToArray();
  }
}
'@
$DOC = [System.Windows.Automation.ControlType]::Document
$BTN = [System.Windows.Automation.ControlType]::Button
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$SI = [System.Windows.Automation.ScrollItemPattern]
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)
$btnCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $BTN)
function Box-Of($r) { if ($r.IsEmpty) { return $null }; return @{ x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height } }
function Page($top) {
  $queue = New-Object System.Collections.Queue; $queue.Enqueue(@($top, 0)); $seen = 0
  while ($queue.Count -gt 0 -and $seen -lt 4000) {
    $item = $queue.Dequeue(); $node = $item[0]; $child = $null
    try { $child = $TW.GetFirstChild($node) } catch { }
    while ($null -ne $child) {
      $seen++; $kind = $null; try { $kind = $child.Current.ControlType } catch { }
      if ($kind -eq $DOC) { if ($node.Current.ClassName -eq "Chrome_RenderWidgetHostHWND") { return $child } }
      elseif ($item[1] -lt 16) { $queue.Enqueue(@($child, ($item[1] + 1))) }
      try { $child = $TW.GetNextSibling($child) } catch { $child = $null }
    }
  }
  return $null
}
function Rows($page) {
  return @($page.FindAll($DESC, $btnCond) | ForEach-Object {
    $c = $_.Current
    @{ name = $c.Name; off = $c.IsOffscreen; rect = (Box-Of $c.BoundingRectangle); scroll = [bool]$_.GetCurrentPropertyValue($AE::IsScrollItemPatternAvailableProperty) }
  })
}
while ($true) {
  $line = [Console]::In.ReadLine(); if ($null -eq $line) { break }
  $q = $line | ConvertFrom-Json
  try {
    if ($q.do -eq "windows") { $out = @{ windows = @([Wins]::Of([uint32]$q.pid)) } }
    else {
      $top = $AE::FromHandle([IntPtr][int64]$q.handle)
      $page = $null; $clock = [Diagnostics.Stopwatch]::StartNew()
      while ($true) { $page = Page $top; if (($null -ne $page -and $page.Current.BoundingRectangle.Width -gt 0) -or $clock.ElapsedMilliseconds -gt 2000) { break }; Start-Sleep -Milliseconds 100 }
      if ($null -eq $page) { $out = @{ error = "no page" } }
      elseif ($q.do -eq "read") {
        $t = [Diagnostics.Stopwatch]::StartNew(); $all = Rows $page; $ms = $t.ElapsedMilliseconds
        $onCount = @($page.FindAll($DESC, (New-Object System.Windows.Automation.AndCondition($NARROW, $btnCond)))).Count
        $out = @{ page = (Box-Of $page.Current.BoundingRectangle); rows = $all; narrow = $onCount; ms = $ms }
      }
      elseif ($q.do -eq "time") {
        $c = $NARROW; if ([bool]$q.all) { $c = $isControl }
        $t = [Diagnostics.Stopwatch]::StartNew(); $n = @($page.FindAll($DESC, $c)).Count
        $out = @{ ms = $t.ElapsedMilliseconds; n = $n }
      }
      else {
        $cond = New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, [string]$q.name)
        $el = $page.FindFirst($DESC, (New-Object System.Windows.Automation.AndCondition($btnCond, $cond)))
        $t = [Diagnostics.Stopwatch]::StartNew(); $said = "ok"
        try { $el.GetCurrentPattern($SI::Pattern).ScrollIntoView() } catch { $said = $_.Exception.GetBaseException().GetType().Name }
        $out = @{ said = $said; ms = $t.ElapsedMilliseconds }
      }
    }
  } catch { $out = @{ error = $_.Exception.GetBaseException().Message } }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Depth 6 -Compress))
}
`;

const folder = mkdtempSync(join(tmpdir(), "va-uia-scroll-"));
writeFileSync(join(folder, "read.ps1"), `\uFEFF${READER}`, "utf8");
const reader = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(folder, "read.ps1")], { stdio: ["pipe", "pipe", "inherit"] });
let buffer = "";
const waiting = [];
reader.stdout.on("data", (bytes) => {
  buffer += bytes;
  for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
    waiting.shift()?.(JSON.parse(buffer.slice(0, end)));
    buffer = buffer.slice(end + 1);
  }
});
const ask = (question) => new Promise((resolve) => {
  waiting.push(resolve);
  reader.stdin.write(`${JSON.stringify(question)}\n`);
});

const site = await startTestSite({ port: 0, other: 0 });
const profile = mkdtempSync(join(tmpdir(), "va-uia-scroll-profile-"));
const port = await freePort();
const child = spawn(program, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check", "--window-position=40,40", "--window-size=1100,820", ...(guest ? ["--guest"] : []), "about:blank"], { stdio: "ignore" });
const base = `http://127.0.0.1:${port}`;
let pid = child.pid;

const inside = (r, page) => r !== null && r.y >= page.y && r.y + r.h <= page.y + page.h && r.x >= page.x && r.x + r.w <= page.x + page.w;
const below = (r, page) => r !== null && r.y >= page.y + page.h;
const above = (r, page) => r !== null && r.y + r.h <= page.y;
const tally = (read) => {
  const { page, rows } = read;
  const kinds = {};
  for (const row of rows) {
    const where = row.rect === null ? "no rect" : inside(row.rect, page) ? "inside" : below(row.rect, page) ? "below" : above(row.rect, page) ? "above" : "partly";
    const key = `${where}, offscreen ${row.off}, scrollItem ${row.scroll}`;
    kinds[key] = (kinds[key] ?? 0) + 1;
  }
  return kinds;
};

try {
  if (!(await waitFor(base, 20_000))) throw new Error("the browser did not start");
  console.log(`Browser: ${(await json(base, "/json/version")).Browser}`);
  const root = await connect((await json(base, "/json/version")).webSocketDebuggerUrl);
  pid = (await root.send("SystemInfo.getProcessInfo")).processInfo.find(({ type }) => type === "browser").id;
  let page;
  for (let tries = 0; page === undefined && tries < 50; tries += 1) {
    if (tries > 0) await sleep(200);
    page = (await json(base, "/json/list")).find((entry) => entry.type === "page");
  }
  const cdp = await connect(page.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  const loaded = cdp.once("Page.loadEventFired", 8000);
  await cdp.send("Page.navigate", { url: `${site.origin}/long.html` });
  await loaded;
  await sleep(600);
  const run = async (expression) => (await cdp.send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
  await run(`window.clicks = 0; document.addEventListener("click", () => { clicks += 1; }, true); 1`);
  const [handle] = (await ask({ do: "windows", pid })).windows;
  const read = () => ask({ do: "read", handle });
  const row = (r, name) => r.rows.find((entry) => entry.name === name);

  let r = await read();
  if (r.rows === undefined) throw new Error(`the read failed: ${JSON.stringify(r)}`);
  console.log(`\n== long.html at the top: ${r.rows.length} buttons read in ${r.ms} ms; ${r.narrow} found with the app's on-screen condition`);
  console.log(`   ${JSON.stringify(tally(r))}`);

  for (const [name, why] of [["Open the archive", "a row far below"], ["Open item 3", "a row in view"], ["Open item 30", "a row just below"]]) {
    const before = row(r, name);
    const scrollY = await run("scrollY");
    const said = await ask({ do: "scroll", handle, name });
    await sleep(150);
    r = await read();
    if (r.rows === undefined) throw new Error(`the read after scrolling failed: ${JSON.stringify(r)}; the scroll said ${JSON.stringify(said)}`);
    const after = row(r, name);
    await sleep(500);
    const later = row(await read(), name);
    console.log(`\n== ScrollIntoView, ${why}: ${JSON.stringify(said)}`);
    console.log(`   before: offscreen ${before?.off}, inside the page ${inside(before?.rect ?? null, r.page)}; after: offscreen ${after?.off}, inside ${inside(after?.rect ?? null, r.page)}`);
    console.log(`   the page scrolled ${(await run("scrollY")) - scrollY} px; its rect steady 0.5 s later ${JSON.stringify(after?.rect) === JSON.stringify(later?.rect)}; clicks ${await run("clicks")}; chosen "${await run("document.getElementById('chosen').textContent")}"`);
    console.log(`   now: ${JSON.stringify(tally(r))}; ${r.narrow} with the on-screen condition`);
  }
  // A very big page (her largest had about 3,100 controls, W1): every control read, against the on-screen ones only.
  await run(`document.querySelector("main").insertAdjacentHTML("beforeend", Array.from({ length: 3000 }, (_, i) => '<a href="/more.html#' + i + '">Link ' + i + '</a> ').join("")); scrollTo(0, 0); 1`);
  await sleep(800);
  for (const how of ["all", "on screen"]) {
    const times = [];
    for (let i = 0; i < 3; i += 1) times.push((await ask({ do: "time", handle, all: how === "all" })).ms);
    console.log(`\n== 3,000 links added: every control element (${how}) read in ${times.join(", ")} ms`);
  }
  console.log(`\n   the counts: ${JSON.stringify(await (await fetch(`${site.origin}/__counts`)).json())}`);
} finally {
  reader.stdin.end();
  try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch { }
  await site.close();
  await sleep(1000);
  for (const path of [folder, profile]) try { rmSync(path, { recursive: true, force: true }); } catch { console.log("(a temporary folder is still in use)"); }
}
