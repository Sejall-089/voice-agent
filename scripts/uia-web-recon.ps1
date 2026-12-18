# M45a recon W6: what UI Automation sees of a web page in each browser (docs/M45-plan.md, "Recon before fixtures").
# The UI Automation tier (Firefox, or a browser without the extension) may act only on the PAGE's part of the window,
# never on the browser's own interface. This says how the page's part can be told apart, per browser, and what its
# controls offer.
#
# READ-ONLY. It reads the window in front through UI Automation. It sends no keys, moves no mouse, clicks nothing,
# invokes no pattern and starts nothing.
#
# PRIVATE: it prints counts and window CLASS names only. Never a control name, a title, an address or a value. Run it
# with the local test site in front (node scripts/test-site.mjs, then open http://127.0.0.1:8745/form.html and, a
# second time, /fields.html), in Brave, Edge and Firefox in turn.
#
# What it answers, for the window in front:
#   - every Document element in the window: the class of the nearest native window above it, how deep it is, its
#     size, and how many controls sit under it, by type;
#   - which Document is the page: Chromium's page Document sits under a Chrome_RenderWidgetHostHWND (M43b); this
#     records what Firefox's sits under;
#   - how many controls are NOT under the page (the browser's own interface: toolbars, tabs, menus);
#   - on the page: how many controls offer Invoke, Toggle, ExpandCollapse, SelectionItem, Value and ScrollItem; how
#     many Edits report IsPassword (fields.html has one real password field and one marked only by autocomplete,
#     which UI Automation cannot see), and how many are off-screen.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-web-recon.ps1 [-Wait 6]

param([int]$Wait = 6)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class WebRecon {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
}
'@
[void][WebRecon]::SetProcessDpiAwarenessContext([IntPtr](-4))
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
# The RAW view for walking up: the control view skips Chromium's page window (Chrome_RenderWidgetHostHWND), so every
# Document there seemed to sit straight under the frame (the dry run, 2026-12-18). M43b found the page in the raw view.
$TW = [System.Windows.Automation.TreeWalker]::RawViewWalker

Write-Output "Waiting $Wait s: bring the browser forward, with the test site's page showing."
Start-Sleep -Seconds $Wait
$hwnd = [WebRecon]::GetForegroundWindow().ToInt64()
$process = (Get-Process -Id ([WebRecon]::Pid($hwnd))).ProcessName
Write-Output "In front: process $process, class $([WebRecon]::Cls($hwnd))."

$root = $AE::FromHandle([IntPtr]$hwnd)
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
Write-Output "The window holds $($all.Count) elements (control view)."

$docCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Document)
$docs = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $docCond)

# The class of the nearest native window at or above an element, and how many steps up it is.
function NativeAbove($element) {
  $e = $element; $steps = 0
  while ($null -ne $e -and $steps -lt 60) {
    $h = $e.Current.NativeWindowHandle
    if ($h -ne 0) { return @{ cls = [WebRecon]::Cls([long]$h); steps = $steps } }
    $e = $TW.GetParent($e); $steps += 1
  }
  return @{ cls = "(none)"; steps = $steps }
}

function Has($element, $pattern) {
  return [bool]$element.GetCurrentPropertyValue($pattern)
}

$pageDocs = @()
$i = 0
foreach ($doc in $docs) {
  $i += 1
  $above = NativeAbove $doc
  $r = $doc.Current.BoundingRectangle
  $under = $doc.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $types = @{}
  foreach ($e in $under) { $t = $e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''; $types[$t] = 1 + [int]$types[$t] }
  $top = ($types.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 8 | ForEach-Object { "$($_.Key) $($_.Value)" }) -join ", "
  Write-Output ("  Document {0}: under native class {1} ({2} steps up), {3}x{4}, {5} controls under it ({6})" -f $i, $above.cls, $above.steps, [int]$r.Width, [int]$r.Height, $under.Count, $top)
  if ($above.cls -eq "Chrome_RenderWidgetHostHWND" -or $above.cls -eq "MozillaWindowClass") { $pageDocs += ,@($doc, $under) }
}
if ($docs.Count -eq 0) { Write-Output "  No Document element in the window." }

# The page: the largest Document under a page-content window class (both guesses are printed above, so a wrong
# guess shows itself).
if ($pageDocs.Count -eq 0) {
  Write-Output "No Document sits under a known page window class: compare the classes above (the page's is the one to record)."
  return
}
$page = $pageDocs | Sort-Object { $_[1].Count } -Descending | Select-Object -First 1
$pageElements = $page[1]
Write-Output "The page (the largest Document under a page class): $($pageElements.Count) controls; the rest of the window, $($all.Count - $pageElements.Count - 1), is the browser's own."

$P = @{
  Invoke = $AE::IsInvokePatternAvailableProperty
  Toggle = $AE::IsTogglePatternAvailableProperty
  ExpandCollapse = $AE::IsExpandCollapsePatternAvailableProperty
  SelectionItem = $AE::IsSelectionItemPatternAvailableProperty
  Value = $AE::IsValuePatternAvailableProperty
  ScrollItem = $AE::IsScrollItemPatternAvailableProperty
}
$counts = @{}; foreach ($k in $P.Keys) { $counts[$k] = 0 }
$edits = 0; $passwords = 0; $offscreen = 0; $hyperlinks = 0; $buttons = 0; $invokeNotLink = 0
foreach ($e in $pageElements) {
  foreach ($k in $P.Keys) { if (Has $e $P[$k]) { $counts[$k] += 1 } }
  $t = $e.Current.ControlType
  if ($t -eq [System.Windows.Automation.ControlType]::Edit) { $edits += 1; if ($e.Current.IsPassword) { $passwords += 1 } }
  if ($t -eq [System.Windows.Automation.ControlType]::Hyperlink) { $hyperlinks += 1 }
  if ($t -eq [System.Windows.Automation.ControlType]::Button) { $buttons += 1 }
  if ((Has $e $P.Invoke) -and $t -ne [System.Windows.Automation.ControlType]::Hyperlink) { $invokeNotLink += 1 }
  if ($e.Current.IsOffscreen) { $offscreen += 1 }
}
Write-Output ("On the page, controls offering: " + (($P.Keys | Sort-Object | ForEach-Object { "$_ $($counts[$_])" }) -join ", "))
Write-Output "Hyperlinks $hyperlinks, Buttons $buttons; Invoke on something that is not a Hyperlink $invokeNotLink (each would be confirmed on this tier)."
Write-Output "Edits $edits, of which IsPassword $passwords; off-screen controls $offscreen."
