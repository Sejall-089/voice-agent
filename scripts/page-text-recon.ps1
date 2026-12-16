# M43b recon: what UI Automation can read of the page in a browser window (docs/M43-plan.md, M43b).
#
# READ-ONLY. It reads browser windows' UI Automation trees by handle. It sends no keys, moves no mouse,
# clicks nothing, changes no window and starts nothing. Open the pages yourself first.
#
# PRIVATE BY DEFAULT: it prints no page text and no full address. For each page it prints the character
# count, the time each read took, the address's host only, and how many of the window title's words appear
# in the text (a check that the text is the page's, without showing it). -Preview prints the first 80
# characters of each page's text, for a page you are happy to show.
#
# For each top-level window of chrome, msedge, brave (and firefox, for the record) it measures:
#   - the Document elements, found by walking the RAW view and never descending into a Document, with the
#     walk's time and each Document's parent class. (First run, 2026-12-16: Brave's page Document is not a
#     control element, so the control view never reaches it. The page's own Document sits under the
#     Chrome_RenderWidgetHostHWND pane; the other Documents are Brave's own WebView panels.)
#   - whether the window was in front: in the app it always is (the hotkey's snapshot), and Chromium may drop
#     the page tree of a window another window covers. -Wait <s> waits, then reads only the window in front, so
#     the browser can be brought forward by hand first. This is the run that counts;
#   - whether the Document supports TextPattern, and how long DocumentRange.GetText(cap) takes;
#   - the fallback the host could use if TextPattern is missing: concatenating the Names of the Document's
#     raw-view descendants, capped by count and time;
#   - the address bar: an Edit control outside the Document with a ValuePattern (host printed only);
#   - three reads at 0 s, 1 s and 3 s: Chromium builds its accessibility tree only after a UI Automation
#     client asks (scripts/cold-tree-recon.ts), so the first read of a window nobody has read for a while
#     can be empty or short. A cold first read is the case the tool must handle.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/page-text-recon.ps1 [-Cap 60000] [-Preview] [-Hwnd <n>] [-Wait <s>]

param([int]$Cap = 60000, [switch]$Preview, [long]$Hwnd = 0, [int]$Wait = 0)

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class PageRecon {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public static List<long> TopLevel() {
    var all = new List<long>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) all.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
  public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
}
"@

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$CW = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$RW = [System.Windows.Automation.TreeWalker]::RawViewWalker
$BROWSERS = @("chrome", "msedge", "brave", "firefox")

function Ms($sw) { return [int]$sw.Elapsed.TotalMilliseconds }

# Breadth-first over the raw view, never into a Document. Returns documents and address-bar candidates.
function Find-Parts($root) {
  $docs = New-Object System.Collections.ArrayList
  $edits = New-Object System.Collections.ArrayList
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue(@($root, 0))
  $seen = 0
  while ($queue.Count -gt 0 -and $seen -lt 3000) {
    $item = $queue.Dequeue(); $el = $item[0]; $depth = $item[1]
    $child = $null
    try { $child = $RW.GetFirstChild($el) } catch { }
    while ($null -ne $child) {
      $seen++
      $type = $null
      try { $type = $child.Current.ControlType } catch { }
      if ($type -eq $CT::Document) { [void]$docs.Add(@($child, $el.Current.ClassName)) }
      else {
        if ($type -eq $CT::Edit) { [void]$edits.Add($child) }
        if ($depth -lt 14) { $queue.Enqueue(@($child, ($depth + 1))) }
      }
      try { $child = $RW.GetNextSibling($child) } catch { $child = $null }
    }
  }
  return @{ docs = $docs; edits = $edits; seen = $seen }
}

function Host-Of([string]$value) {
  if ([string]::IsNullOrWhiteSpace($value)) { return "(empty)" }
  $v = $value.Trim()
  if ($v -match "^[a-zA-Z]:[\\/]") { return "(a local path, $($v.Length) chars, ends $([IO.Path]::GetExtension($v)))" }
  if ($v -notmatch "^[a-zA-Z][a-zA-Z0-9+.-]*://") { $v = "https://" + $v }
  try { $u = [Uri]$v; return ("{0}://{1} (path {2} chars)" -f $u.Scheme, $u.Host, $u.PathAndQuery.Length) } catch { return "(not an address, $($value.Length) chars)" }
}

function Title-Words-Found([string]$title, [string]$text) {
  $words = @($title -split "[^\p{L}\p{N}]+" | Where-Object { $_.Length -ge 4 } | Select-Object -Unique)
  if ($words.Count -eq 0) { return "no title words" }
  $hit = @($words | Where-Object { $text.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count
  return "$hit of $($words.Count) title words in the text"
}

# The fallback: Names of the Document's raw descendants, depth-first, capped by count, length and time.
function Walk-Names($doc) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $sb = New-Object System.Text.StringBuilder
  $stack = New-Object System.Collections.Stack
  $stack.Push($doc)
  $count = 0
  while ($stack.Count -gt 0 -and $count -lt 20000 -and $sb.Length -lt $Cap -and $sw.ElapsedMilliseconds -lt 8000) {
    $el = $stack.Pop(); $count++
    try {
      $c = $el.Current
      if ($c.ControlType -eq $CT::Text -and -not [string]::IsNullOrEmpty($c.Name)) { [void]$sb.Append($c.Name).Append(" ") }
    } catch { }
    $kids = New-Object System.Collections.ArrayList
    try { $k = $RW.GetFirstChild($el); while ($null -ne $k) { [void]$kids.Add($k); $k = $RW.GetNextSibling($k) } } catch { }
    for ($i = $kids.Count - 1; $i -ge 0; $i--) { $stack.Push($kids[$i]) }
  }
  $why = if ($sb.Length -ge $Cap) { "cap" } elseif ($sw.ElapsedMilliseconds -ge 8000) { "8 s limit" } elseif ($count -ge 20000) { "20000 elements" } else { "end" }
  return @{ text = $sb.ToString(); ms = (Ms $sw); count = $count; why = $why }
}

function Read-Window([long]$h, [string]$proc) {
  $root = $AE::FromHandle([IntPtr]$h)
  $title = $root.Current.Name
  $fg = if ([PageRecon]::GetForegroundWindow().ToInt64() -eq $h) { " [in front]" } else { "" }
  ""
  "=== $proc hwnd=$h$fg, title $($title.Length) chars"
  foreach ($after in @(0, 1000, 3000)) {
    if ($after -gt 0) { Start-Sleep -Milliseconds $after }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $parts = Find-Parts $root
    $findMs = Ms $sw
    "  -- read after +$after ms: walk $findMs ms over $($parts.seen) elements, $($parts.docs.Count) Document(s), $($parts.edits.Count) Edit(s) outside them"
    foreach ($e in $parts.edits) {
      try {
        $vp = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        "     Edit name=`"$($e.Current.Name)`" value: $(Host-Of $vp.Current.Value)"
      } catch { "     Edit name=`"$($e.Current.Name)`" (no ValuePattern)" }
    }
    $i = 0
    foreach ($pair in $parts.docs) {
      $i++
      $doc = $pair[0]
      $c = $doc.Current
      $kids = 0; try { $k = $RW.GetFirstChild($doc); while ($null -ne $k -and $kids -lt 50) { $kids++; $k = $RW.GetNextSibling($k) } } catch { }
      $r = $c.BoundingRectangle
      $size = if ($r.IsEmpty) { "offscreen/empty" } else { "{0}x{1}" -f [int]$r.Width, [int]$r.Height }
      "     Document $i under $($pair[1]): name $($c.Name.Length) chars, $size, class=$($c.ClassName), control=$($c.IsControlElement), children $kids$(if ($kids -ge 50) { '+' })"
      $tp = $null
      try { $tp = $doc.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern) } catch { }
      if ($null -eq $tp) { "       TextPattern: NOT supported" }
      else {
        $sw = [Diagnostics.Stopwatch]::StartNew()
        try {
          $text = $tp.DocumentRange.GetText($Cap)
          "       TextPattern: GetText($Cap) $(Ms $sw) ms, $($text.Length) chars$(if ($text.Length -ge $Cap) { ' (AT THE CAP)' }), $(Title-Words-Found $title $text)"
          if ($Preview) { "       preview: " + ($text.Substring(0, [Math]::Min(80, $text.Length)) -replace "\s+", " ") }
        } catch { "       TextPattern: GetText threw $($_.Exception.GetType().Name) after $(Ms $sw) ms" }
      }
      if ($after -eq 0) {
        $w = Walk-Names $doc
        "       fallback walk: $($w.ms) ms, $($w.count) elements, $($w.text.Length) chars, stopped at $($w.why), $(Title-Words-Found $title $w.text)"
      }
    }
  }
}

if ($Wait -gt 0) {
  "Waiting $Wait s: bring the browser window to the front now (click its title bar)."
  Start-Sleep -Seconds $Wait
  $Hwnd = [PageRecon]::GetForegroundWindow().ToInt64()
}
$targets = @()
foreach ($h in [PageRecon]::TopLevel()) {
  if ($Hwnd -ne 0 -and $h -ne $Hwnd) { continue }
  $cls = [PageRecon]::Cls($h)
  if ($cls -ne "Chrome_WidgetWin_1" -and $cls -ne "MozillaWindowClass") { continue }
  $p = Get-Process -Id ([PageRecon]::Pid($h)) -ErrorAction SilentlyContinue
  if ($null -eq $p -or $BROWSERS -notcontains $p.ProcessName) { continue }
  $root = $AE::FromHandle([IntPtr]$h)
  if ([string]::IsNullOrEmpty($root.Current.Name)) { continue }
  $targets += ,@($h, $p.ProcessName)
}
if ($Wait -gt 0 -and $targets.Count -eq 0) { "The window in front is not a browser window; nothing read."; exit 1 }
"Browser windows: $($targets.Count). Cap: $Cap characters."
foreach ($t in $targets) { Read-Window $t[0] $t[1] }
