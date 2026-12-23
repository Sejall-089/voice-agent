// M45f recon: what UI Automation can tell about the page in a browser WITHOUT the Voice Agent extension, beyond W6 (which
// found where the page is). The fallback tier decides on these, so each is measured before anything is built on it:
//
//   - the page's address, from its own Document, not from the address bar (which she may be typing in);
//   - another site's frame: can its controls be told from the page's own?
//   - which tab is showing: the same after a link is followed, another after a tab is switched?
//   - a private window: does anything say so?
//   - a real link against a button that says it is a link; what an HTML id comes through as;
//   - what each pattern does to the page (the server counts the sends).
//
// It runs its OWN throwaway browser (a temporary profile, deleted after) on the local test site, in a window that shows for
// some seconds. No key and no mouse. Nothing of hers is read: only windows of the browser it started, found by process.
// Everything printed is the test site's own, or the browser's own interface. Edge runs only as a guest: a new ordinary
// Edge profile signs in with the Windows account by itself and copies bookmarks from the other browsers (seen 2026-12-19).
//
//   node scripts/uia-page-recon.mjs [--browser <path to another Chromium browser's .exe>]
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, findChrome, freePort, json, sleep, UIA_PREAMBLE, waitFor } from "./recon-cdp.mjs";
import { startTestSite } from "./test-site.mjs";

const at = process.argv.indexOf("--browser");
const program = at > 0 ? process.argv[at + 1] : findChrome();
// Edge always: in a new ordinary profile it signs in with the Windows account and copies from the other browsers by itself.
const guest = process.argv.includes("--guest") || /msedge/i.test(program);
const onlyPages = process.argv.includes("--pages");

const READER = `${UIA_PREAMBLE}
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Wins {
  public delegate bool F(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  public static long Owner(long h) { return GetAncestor(new IntPtr(h), 3).ToInt64(); }
  public static long[] Of(uint pid) {
    var found = new List<long>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) found.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return found.ToArray();
  }
}
'@
$VP = [System.Windows.Automation.ValuePattern]
$DOC = [System.Windows.Automation.ControlType]::Document
$TRUE_ = [System.Windows.Automation.Condition]::TrueCondition
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$P = [ordered]@{ invoke = $AE::IsInvokePatternAvailableProperty; toggle = $AE::IsTogglePatternAvailableProperty; expand = $AE::IsExpandCollapsePatternAvailableProperty; select = $AE::IsSelectionItemPatternAvailableProperty; value = $AE::IsValuePatternAvailableProperty }
function Id($e) { return ($e.GetRuntimeId() -join ".") }
function Val($e) { try { return [string]$e.GetCurrentPattern($VP::Pattern).Current.Value } catch { return $null } }
function Ro($e) { try { return [bool]$e.GetCurrentPattern($VP::Pattern).Current.IsReadOnly } catch { return $null } }
function Own($top) {
  $out = @(); $queue = New-Object System.Collections.Queue; $queue.Enqueue(@($top, 0))
  while ($queue.Count -gt 0 -and $out.Count -lt 400) {
    $item = $queue.Dequeue(); $child = $null; try { $child = $TW.GetFirstChild($item[0]) } catch { }
    while ($null -ne $child) {
      try {
        $c = $child.Current
        $out += @{ depth = $item[1]; type = $c.ControlType.ProgrammaticName.Replace("ControlType.", ""); name = $c.Name; cls = $c.ClassName; id = $c.AutomationId; role = $c.LocalizedControlType; off = $c.IsOffscreen; help = $c.HelpText; status = $c.ItemStatus; enabled = $c.IsEnabled; value = (Val $child) }
        if ($c.ClassName -ne "Chrome_RenderWidgetHostHWND" -and $item[1] -lt 18) { $queue.Enqueue(@($child, ($item[1] + 1))) }
      } catch { }
      try { $child = $TW.GetNextSibling($child) } catch { $child = $null }
    }
  }
  return $out
}
# Every page-like Document in the window, with the classes above it: a dialog, a side panel and a bubble hold one too.
function Pages($top) {
  $out = @(); $queue = New-Object System.Collections.Queue; $queue.Enqueue(@($top, 0, "")); $seen = 0
  while ($queue.Count -gt 0 -and $seen -lt 4000) {
    $item = $queue.Dequeue(); $child = $null; try { $child = $TW.GetFirstChild($item[0]) } catch { }
    while ($null -ne $child) {
      $seen++; $kind = $null; $cls = ""; try { $kind = $child.Current.ControlType; $cls = $child.Current.ClassName } catch { }
      if ($kind -eq $DOC) { if ($item[0].Current.ClassName -eq "Chrome_RenderWidgetHostHWND") { $r = $child.Current.BoundingRectangle; $out += @{ under = $item[2]; width = $(if ($r.IsEmpty) { 0 } else { [int]$r.Width }); scheme = ((Val $child) -replace ':.*$', '') } } }
      elseif ($item[1] -lt 18) { $queue.Enqueue(@($child, ($item[1] + 1), ($item[2] + ">" + $cls))) }
      try { $child = $TW.GetNextSibling($child) } catch { $child = $null }
    }
  }
  return $out
}
function Root($top) {
  $child = $TW.GetFirstChild($top)
  while ($null -ne $child) { if ($child.Current.ClassName -match 'BrowserRootView$') { return $child.Current.Name }; $child = $TW.GetNextSibling($child) }
  return $null
}
function Page($top) {
  $queue = New-Object System.Collections.Queue; $queue.Enqueue(@($top, 0)); $seen = 0
  while ($queue.Count -gt 0 -and $seen -lt 4000) {
    $item = $queue.Dequeue(); $node = $item[0]; $child = $null
    try { $child = $TW.GetFirstChild($node) } catch { }
    while ($null -ne $child) {
      $seen++; $kind = $null; try { $kind = $child.Current.ControlType } catch { }
      if ($kind -eq $DOC) { if ($node.Current.ClassName -eq "Chrome_RenderWidgetHostHWND") { return @($child, $node) } }
      elseif ($item[1] -lt 16) { $queue.Enqueue(@($child, ($item[1] + 1))) }
      try { $child = $TW.GetNextSibling($child) } catch { $child = $null }
    }
  }
  return $null
}
while ($true) {
  $line = [Console]::In.ReadLine(); if ($null -eq $line) { break }
  $q = $line | ConvertFrom-Json
  try {
    if ($q.do -eq "windows") {
      $rows = @([Wins]::Of([uint32]$q.pid) | ForEach-Object { @{ handle = $_; cls = [ReconWin]::Cls($_); title = [ReconWin]::Title($_); owner = [Wins]::Owner($_) } })
      $fg = [ReconWin]::GetForegroundWindow().ToInt64()
      $out = @{ windows = $rows; front = $fg; ours = ([ReconWin]::Pid($fg) -eq [uint32]$q.pid) }
    }
    elseif ($q.do -eq "pages") { $out = @{ pages = @(Pages $AE::FromHandle([IntPtr][int64]$q.handle)); root = (Root $AE::FromHandle([IntPtr][int64]$q.handle)) } }
    elseif ($q.do -eq "own") { $out = @{ own = @(Own $AE::FromHandle([IntPtr][int64]$q.handle)) } }
    else {
      $top = $AE::FromHandle([IntPtr][int64]$q.handle)
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $found = $null
      while ($true) {
        $found = Page $top
        if (($null -ne $found -and $found[0].Current.BoundingRectangle.Width -gt 0) -or $clock.ElapsedMilliseconds -gt 2000) { break }
        Start-Sleep -Milliseconds 100
      }
      $tabCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
      if ($null -eq $found) { $out = @{ page = $null; name = $top.Current.Name; ms = $clock.ElapsedMilliseconds } }
      else {
        $page = $found[0]; $hwnd = [int64]$found[1].Current.NativeWindowHandle
        if ($q.do -eq "act") {
          $cond = New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, [string]$q.name)
          $el = @($page.FindAll($DESC, $cond) | Where-Object { [bool]$_.GetCurrentPropertyValue($P[[string]$q.how]) })[0]
          $act = [Diagnostics.Stopwatch]::StartNew(); $said = "ok"
          try {
            switch ([string]$q.how) {
              "invoke" { $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
              "toggle" { $el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle() }
              "select" { $el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() }
              "expand" { $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() }
              "value" { $el.GetCurrentPattern($VP::Pattern).SetValue([string]$q.text) }
            }
          } catch { $said = $_.Exception.GetBaseException().GetType().Name }
          $out = @{ said = $said; ms = $act.ElapsedMilliseconds; type = $el.Current.ControlType.ProgrammaticName }
        }
        else {
          $all = @($page.FindAll($DESC, $TRUE_))
          $docs = @($all | Where-Object { $_.Current.ControlType -eq $DOC })
          $inner = @{}
          foreach ($d in $docs) { $k = Val $d; foreach ($e in $d.FindAll($DESC, $TRUE_)) { $inner[(Id $e)] = $k } }
          $rows = @($all | ForEach-Object {
            $e = $_; $c = $e.Current
            @{ type = $c.ControlType.ProgrammaticName.Replace("ControlType.", ""); name = $c.Name; id = $c.AutomationId; cls = $c.ClassName
               can = @($P.Keys | Where-Object { [bool]$e.GetCurrentPropertyValue($P[$_]) }); value = (Val $e); password = $c.IsPassword; ro = (Ro $e); frame = $inner[(Id $e)] }
          })
          $tabs = @()
          foreach ($t in $top.FindAll($DESC, $tabCond)) {
            $rt = Id $t
            if (@($all | Where-Object { (Id $_) -eq $rt }).Count -gt 0) { continue }
            $sel = $null; try { $sel = $t.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected } catch { }
            $tabs += @{ id = $rt; selected = $sel; name = $t.Current.Name }
          }
          $out = @{ page = (Val $page); pageName = $page.Current.Name; pageId = (Id $page); hwnd = $hwnd; name = $top.Current.Name; tabs = $tabs; rows = $rows; ms = $clock.ElapsedMilliseconds }
        }
      }
    }
  } catch { $out = @{ error = $_.Exception.GetBaseException().Message } }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Depth 6 -Compress))
}
`;

const folder = mkdtempSync(join(tmpdir(), "va-uia-page-"));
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
const profile = mkdtempSync(join(tmpdir(), "va-uia-page-profile-"));
const port = await freePort();
const child = spawn(program, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check", "--window-position=40,40", "--window-size=1100,820", ...(guest ? ["--guest"] : []), "about:blank"], { stdio: "ignore" });
const base = `http://127.0.0.1:${port}`;
// Edge starts itself again and leaves the first process, so the browser is asked which one it is.
let pid = child.pid;

async function tabClient(match = () => true) {
  let page;
  for (let tries = 0; page === undefined && tries < 50; tries += 1) {
    if (tries > 0) await sleep(200);
    page = (await json(base, "/json/list")).find((entry) => entry.type === "page" && match(entry));
  }
  return connect(page.webSocketDebuggerUrl);
}
try {
  if (!(await waitFor(base, 20_000))) throw new Error("the browser did not start");
  console.log(`Browser: ${(await json(base, "/json/version")).Browser}`);
  const root = await connect((await json(base, "/json/version")).webSocketDebuggerUrl);
  pid = (await root.send("SystemInfo.getProcessInfo")).processInfo.find(({ type }) => type === "browser").id;
  const cdp = await tabClient();
  await cdp.send("Page.enable");
  const go = async (path) => {
    const loaded = cdp.once("Page.loadEventFired", 8000);
    await cdp.send("Page.navigate", { url: path.startsWith("http") || path.includes(":") ? path : `${site.origin}/${path}` });
    await loaded;
    await sleep(400);
  };
  const run = async (expression) => (await cdp.send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
  const frames = async () => (await ask({ do: "windows", pid })).windows.filter(({ cls, owner, handle, title }) => cls === "Chrome_WidgetWin_1" && owner === handle && title !== "");
  await go("form.html");
  const [main] = await frames();
  const read = () => ask({ do: "read", handle: main.handle });
  const selected = (r) => r.tabs.filter((tab) => tab.selected).map(({ id }) => id);
  const show = (row) => `${row.type} "${row.name}" id=${row.id} can=${[].concat(row.can).join("+")} value=${JSON.stringify(row.value)} password=${row.password} readonly=${row.ro} frame=${row.frame ?? "-"}`;

  let r = await read();
  console.log(`\n== the page's address: ${r.page} (wanted ${site.origin}/form.html), read in ${r.ms} ms`);
  console.log(`   title "${main.title}", UIA name "${r.name}"; tabs ${r.tabs.length}, selected ${selected(r).length}`);
  for (const row of r.rows.filter(({ can }) => [].concat(can).length > 0)) console.log(`   ${show(row)}`);
  console.log(`   every page in the window: ${JSON.stringify(await ask({ do: "pages", handle: main.handle }))}`);
  if (onlyPages) {
    // While a page is loading: what in the browser's own interface says so.
    await go("form.html");
    const marks = async () => new Set((await ask({ do: "own", handle: main.handle })).own.filter(({ cls }) => !/^(Ink|Label)/.test(cls)).map((e) => `${e.type}|${e.cls}|${e.help}|${e.status}|${e.enabled}|${e.name.replace(/\d+(\.\d+)? MB/, "N MB")}`));
    const still = await marks();
    await run(`setTimeout(() => { location.href = "/__slow?ms=2500"; }, 50); 1`);
    await sleep(700);
    const loading = await marks();
    console.log(`   reload and tab: ${JSON.stringify([...loading].filter((e) => /Reload|Tab\|/.test(e)))}`);
    console.log(`   only while loading: ${JSON.stringify([...loading].filter((e) => !still.has(e)))}`);
    console.log(`   only when loaded: ${JSON.stringify([...still].filter((e) => !loading.has(e)))}`);
    await sleep(3000);
    await go("dialogs.html");
    await ask({ do: "act", handle: main.handle, name: "Show a message", how: "invoke" });
    await sleep(700);
    console.log(`   with its alert up: ${JSON.stringify(await ask({ do: "pages", handle: main.handle }))}`);
    await cdp.send("Page.handleJavaScriptDialog", { accept: true });
    throw new Error("done (--pages)");
  }
  const formTab = selected(r)[0];
  const formPage = r;

  console.log("\n== what the patterns do (form.html)");
  await run(`window.heard = []; for (const t of ["input","change","click"]) document.addEventListener(t, (e) => heard.push(t + ":" + (e.target.id || e.target.name || e.target.tagName)), true); 1`);
  for (const step of [["Your name", "value", "Test Name"], ["Topic", "value", "A bug"], ["A bug", "select"], ["By phone", "select"], ["Send me the newsletter", "toggle"], ["Message", "value", "Two\nlines"], ["Preview", "invoke"]]) {
    const said = await ask({ do: "act", handle: main.handle, name: step[0], how: step[1], text: step[2] });
    await sleep(250);
    console.log(`   ${step[1]} "${step[0]}": ${JSON.stringify(said)}; heard ${JSON.stringify(await run("heard.splice(0)"))}`);
  }
  console.log(`   the page now: ${JSON.stringify(await run(`[document.getElementById("name").value, document.getElementById("topic").value, document.querySelector("[name=answer]:checked").value, document.querySelector("[name=news]").checked, document.getElementById("message").value, document.getElementById("previewed").textContent]`))}`);

  await go("fields.html");
  r = await read();
  console.log(`\n== same tab after going to another page: same tab id ${selected(r)[0] === formTab}, same page id ${r.pageId === formPage.pageId}, same window ${r.hwnd === formPage.hwnd}`);
  for (const row of r.rows.filter(({ can }) => [].concat(can).length > 0)) console.log(`   ${show(row)}`);

  await go("frames.html");
  r = await read();
  console.log(`\n== frames.html: the page ${r.page}`);
  for (const row of r.rows.filter(({ type, can }) => type === "Document" || [].concat(can).length > 0)) console.log(`   ${show(row)}`);

  await go("links.html");
  await run(`document.querySelector("ul").insertAdjacentHTML("beforeend", '<li><button role="link">Says it is a link</button></li><li><a href="javascript:void 0">A script link</a></li><li><a href="mailto:a@example.com">Mail</a></li><li><a role="button" href="/widgets.html">A link that says button</a></li><li><button aria-pressed="false">Like</button></li><li><button aria-expanded="false">More</button></li><li><details><summary>Details</summary>x</details></li><li><input type="checkbox" role="switch" aria-label="Switch"></li><li><div role="checkbox" aria-checked="false" tabindex="0">Div box</div></li><li><input list="l" aria-label="Combo"><datalist id="l"><option>x</datalist></li><li><a href="/x">Link <button>inside</button></a></li>'); 1`);
  await sleep(500);
  r = await read();
  console.log("\n== links.html, with disguises");
  for (const row of r.rows.filter(({ can }) => [].concat(can).length > 0)) console.log(`   ${show(row)}`);
  await go("widgets.html");
  r = await read();
  console.log("\n== widgets.html");
  for (const row of r.rows.filter(({ can }) => [].concat(can).length > 0)) console.log(`   ${show(row)}`);

  console.log("\n== kinds of field, and a drop-down's options");
  await go("form.html");
  await run(`document.querySelector("main").innerHTML += ["color","date","number","search","range","tel","time"].map((t) => '<input type="' + t + '" aria-label="' + t + '">').join("") + '<div contenteditable aria-label="Box" role="textbox">x</div><input list="l" aria-label="With a list"><datalist id="l"><option>x</datalist><input readonly aria-label="Read only" value="y"><input disabled aria-label="Off"><button disabled>Off button</button><div onclick="1" aria-label="Plain">Plain div</div>'; 1`);
  await sleep(500);
  r = await read();
  for (const row of r.rows.filter(({ can }) => [].concat(can).length > 0).slice(2)) console.log(`   ${show(row)}`);
  await run(`window.heard = []; document.getElementById("topic").addEventListener("change", () => heard.push("changed")); 1`);
  for (const step of [["Topic", "expand"], ["A bug", "select"]]) {
    const said = await ask({ do: "act", handle: main.handle, name: step[0], how: step[1] });
    await sleep(500);
    r = await read();
    const up = await ask({ do: "windows", pid });
    console.log(`   ${step[1]} "${step[0]}": ${JSON.stringify(said)}; options in the page's part ${r.rows.filter(({ type }) => type === "ListItem").length}; front is the main window ${up.front === main.handle}; windows ${up.windows.length}; chosen ${await run('document.getElementById("topic").value')} ${await run("heard.length")}`);
    for (const row of r.rows.filter(({ type }) => type === "ListItem" || type === "List")) console.log(`     ${show(row)}`);
  }

  console.log("\n== tabs");
  const before = await read();
  const { targetId } = await root.send("Target.createTarget", { url: `${site.origin}/more.html` });
  await sleep(1200);
  r = await read();
  console.log(`   a new tab: ${before.tabs.length} -> ${r.tabs.length} tabs, selected one is ${selected(r)[0] === formTab ? "THE SAME" : "another"}, page ${r.page}; the first tab's id still listed ${r.tabs.some(({ id }) => id === formTab)}`);
  await json(base, `/json/close/${targetId}`).catch(() => undefined);
  await sleep(800);
  r = await read();
  console.log(`   closed again: ${r.tabs.length} tab(s), the first id selected ${selected(r)[0] === formTab}, page ${r.page}`);

  console.log("\n== pages of the browser's own, and files");
  for (const url of ["chrome://settings/", "chrome://newtab/", "about:blank", "data:text/html,<button>Hi</button>", "chrome-error://none/", "http://127.0.0.1:9/"]) {
    await cdp.send("Page.navigate", { url }).catch(() => undefined);
    await sleep(900);
    r = await read();
    console.log(`   ${url} -> ${JSON.stringify(r.page)} with ${r.rows?.length ?? 0} elements`);
  }

  console.log("\n== a page's own alert");
  await go("dialogs.html");
  const pressing = ask({ do: "act", handle: main.handle, name: "Show a message", how: "invoke" });
  console.log(`   the press: ${JSON.stringify(await Promise.race([pressing, sleep(4000).then(() => "no answer in 4 s")]))}`);
  await sleep(500);
  const up = await ask({ do: "windows", pid });
  console.log(`   windows: ${JSON.stringify(up.windows.map(({ cls, title, owner, handle }) => ({ cls, title, main: handle === main.handle, ownedByMain: owner === main.handle && handle !== main.handle, front: handle === up.front })))}; front is ours ${up.ours}`);
  r = await read();
  console.log(`   the page reads as ${JSON.stringify(r.page)} with ${r.rows?.length ?? 0} elements`);
  const normal = (await ask({ do: "own", handle: main.handle })).own;
  for (const e of normal.filter((e) => e.type === "Window" || /dialog|alert/i.test(e.role))) console.log(`   in the window: ${JSON.stringify(e)}`);
  for (const e of normal.filter(({ cls }) => /dialog|message/i.test(cls))) console.log(`   in the window: ${JSON.stringify(e)}`);
  await cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch((error) => console.log(`   (${error.message})`));

  console.log("\n== a private window");
  spawn(program, [`--user-data-dir=${profile}`, /msedge/i.test(program) ? "--inprivate" : "--incognito", `${site.origin}/form.html`], { stdio: "ignore" });
  await sleep(3000);
  for (const frame of (await frames()).filter(({ handle }) => handle !== main.handle)) {
    const p = await ask({ do: "read", handle: frame.handle });
    console.log(`   title "${frame.title}", UIA name "${p.name}", page ${p.page}, tabs ${JSON.stringify(p.tabs)}`);
    const key = (e) => `${e.type}|${e.cls}|${e.id}|${e.name}|${e.value ?? ""}`;
    const theirs = (await ask({ do: "own", handle: frame.handle })).own;
    const ours = (await ask({ do: "own", handle: main.handle })).own;
    const [a, b] = [new Set(ours.map(key)), new Set(theirs.map(key))];
    console.log("   only in the private window:");
    for (const e of theirs.filter((e) => !a.has(key(e)))) console.log(`     ${JSON.stringify(e)}`);
    console.log("   only in the ordinary one:");
    for (const e of ours.filter((e) => !b.has(key(e)))) console.log(`     ${JSON.stringify(e)}`);
  }
  console.log(`   the counts: ${JSON.stringify(await (await fetch(`${site.origin}/__counts`)).json())}`);
} finally {
  reader.stdin.end();
  execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  await site.close();
  await sleep(1000);
  for (const path of [folder, profile]) try { rmSync(path, { recursive: true, force: true }); } catch { console.log("(a temporary folder is still in use)"); }
}
