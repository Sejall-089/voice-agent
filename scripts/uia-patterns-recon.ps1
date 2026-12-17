# M44a recon: which UI Automation actions the controls of a window expose (docs/M44-plan.md, "Recon before fixtures").
#
# READ-ONLY. It reads one window's UI Automation tree by handle. It sends no keys, moves no mouse, clicks nothing,
# invokes no pattern, changes no window and starts nothing. Open the app yourself first.
#
# PRIVATE BY DEFAULT: it prints counts only, never a control name, a window title or a value. -Names prints the
# control list (type, name, automation id, actions, states), and only for Windows' own apps where names are the
# app's own words: Notepad, Settings and Calculator. Use an EMPTY, UNTITLED Notepad: a Notepad tab is named after
# its file. File Explorer is never named (its controls are your files). A text field's value is never read.
#
# What it answers, for the window it reads:
#   - which patterns each control exposes (Invoke, Toggle, ExpandCollapse, SelectionItem, Value, plus ScrollItem
#     for the record) and their states (toggled, expanded, selected, read-only);
#   - how many named controls offer NONE of the five actions M44 uses: those a "Do it" run can only point at;
#   - how often a control is a password field (IsPassword), disabled, or has no automation id;
#   - what reading those costs. Three ways, each twice (cold, then warm):
#       A. today's ENUM: one FindAll (control elements, on screen), then seven Current properties per element;
#       B. A plus each pattern's availability asked per element (GetCurrentPropertyValue);
#       C. everything through one CacheRequest, so UIA fetches it with the FindAll itself.
#     The host's new read (M44d) takes whichever is cheapest and gives the same answers; the script checks that B
#     and C agree.
#
# Which window, one of:
#   -Wait <s>         wait, then read the window in front (default: 5 s, so you can bring the app forward);
#   -Process <name>   the first visible titled top-level window of that process (notepad, explorer...). Settings and
#                     Calculator are hosted by ApplicationFrameHost: use -Process ApplicationFrameHost -Title Settings;
#   -Hwnd <n>         that window.
#
# -Out <file.json> writes the rows as JSON for test fixtures, only together with -Names (and so only for the apps
# above). Run it for Notepad, Settings, File Explorer (counts only) and Calculator.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-patterns-recon.ps1 [-Wait 5] [-Process notepad] [-Title Settings] [-Hwnd <n>] [-Names] [-Out <file.json>]

param([int]$Wait = 5, [string]$Process = "", [string]$Title = "", [long]$Hwnd = 0, [switch]$Names, [string]$Out = "")

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class PatRecon {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public static List<long> TopLevel() {
    var all = new List<long>();
    EnumWindows((h, l) => { if (IsWindowVisible(h) && GetWindowTextLength(h) > 0) all.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
  public static List<long> Children(long parent) {
    var all = new List<long>();
    EnumChildWindows(new IntPtr(parent), (h, l) => { all.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
  public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
  public static string Text(long h) { var s = new StringBuilder(512); GetWindowText(new IntPtr(h), s, 512); return s.ToString(); }
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
}
'@
# The host is per-monitor DPI aware (WindowsElements.ts); so is this, or every rect is off by the scale.
[void][PatRecon]::SetProcessDpiAwarenessContext([IntPtr](-4))

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)
$NOT_SUPPORTED = $AE::NotSupported

$TogglePattern = [System.Windows.Automation.TogglePattern]
$ExpandPattern = [System.Windows.Automation.ExpandCollapsePattern]
$SelectPattern = [System.Windows.Automation.SelectionItemPattern]
$ValuePattern = [System.Windows.Automation.ValuePattern]

# Each action M44 uses, by the availability property UIA answers it with.
$ACTIONS = [ordered]@{
  invoke = $AE::IsInvokePatternAvailableProperty
  toggle = $AE::IsTogglePatternAvailableProperty
  expand = $AE::IsExpandCollapsePatternAvailableProperty
  select = $AE::IsSelectionItemPatternAvailableProperty
  value  = $AE::IsValuePatternAvailableProperty
  scrollItem = $AE::IsScrollItemPatternAvailableProperty
}

# Apps whose control names are their own words. Explorer is left out on purpose: its controls are file names.
$NAMEABLE = @("notepad", "ApplicationFrameHost", "SystemSettings", "CalculatorApp", "Calculator")
. (Join-Path $PSScriptRoot "uia-redact.ps1")

function Ms($sw) { return [int]$sw.Elapsed.TotalMilliseconds }

function Process-Name([long]$h) {
  try { return (Get-Process -Id ([PatRecon]::Pid($h))).ProcessName } catch { return "(unknown)" }
}

function Resolve-Target {
  if ($Hwnd -ne 0) { return $Hwnd }
  if ($Process -ne "") {
    foreach ($h in [PatRecon]::TopLevel()) {
      if ((Process-Name $h) -ne $Process) { continue }
      if ($Title -ne "" -and ([PatRecon]::Text($h)).IndexOf($Title, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
      return $h
    }
    throw "no visible titled window of process '$Process'$(if ($Title) { " with '$Title' in its title" })"
  }
  Write-Host "Reading the window in front in $Wait s. Bring the app forward now."
  Start-Sleep -Seconds $Wait
  return [PatRecon]::GetForegroundWindow().ToInt64()
}

function Rect-Of($r) {
  if ($null -eq $r -or [double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Width)) { return @{ x = 0; y = 0; width = 0; height = 0 } }
  return @{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height }
}

# A. Today's ENUM, as the host does it.
function Read-AsToday($root) {
  $rows = New-Object System.Collections.ArrayList
  foreach ($e in $root.FindAll($DESC, $NARROW)) {
    try {
      $c = $e.Current
      [void]$rows.Add(@{ controlType = $c.ControlType.ProgrammaticName.Replace("ControlType.", ""); name = $c.Name; rect = (Rect-Of $c.BoundingRectangle)
        enabled = [bool]$c.IsEnabled; offscreen = [bool]$c.IsOffscreen; focusable = [bool]$c.IsKeyboardFocusable; automationId = $c.AutomationId })
    } catch { }
  }
  return $rows
}

# A state is recorded only when UIA gave one: NotSupported (or nothing) leaves it out.
function Add-State($row, [string]$key, $value) {
  if ($null -eq $value -or $value -eq $NOT_SUPPORTED) { return }
  $row.states[$key] = "$value"
}

# B. A, plus each pattern's availability and state asked element by element.
function Read-PerElement($root) {
  $rows = New-Object System.Collections.ArrayList
  foreach ($e in $root.FindAll($DESC, $NARROW)) {
    try {
      $c = $e.Current
      $row = @{ controlType = $c.ControlType.ProgrammaticName.Replace("ControlType.", ""); name = $c.Name; rect = (Rect-Of $c.BoundingRectangle)
        enabled = [bool]$c.IsEnabled; automationId = $c.AutomationId; password = [bool]$c.IsPassword; actions = @(); states = @{} }
      foreach ($k in $ACTIONS.Keys) { if ([bool]$e.GetCurrentPropertyValue($ACTIONS[$k])) { $row.actions += $k } }
      if ($row.actions -contains "toggle") { Add-State $row "toggle" ($e.GetCurrentPropertyValue($TogglePattern::ToggleStateProperty)) }
      if ($row.actions -contains "expand") { Add-State $row "expand" ($e.GetCurrentPropertyValue($ExpandPattern::ExpandCollapseStateProperty)) }
      if ($row.actions -contains "select") { Add-State $row "selected" ($e.GetCurrentPropertyValue($SelectPattern::IsSelectedProperty)) }
      if ($row.actions -contains "value") { Add-State $row "readOnly" ($e.GetCurrentPropertyValue($ValuePattern::IsReadOnlyProperty)) }
      [void]$rows.Add($row)
    } catch { }
  }
  return $rows
}

# C. Everything in one CacheRequest, fetched with the FindAll.
function Read-Cached($root) {
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::IsEnabledProperty,
                   $AE::AutomationIdProperty, $AE::IsPasswordProperty)) { $cr.Add($p) }
  foreach ($p in $ACTIONS.Values) { $cr.Add($p) }
  foreach ($pat in @($TogglePattern::Pattern, $ExpandPattern::Pattern, $SelectPattern::Pattern, $ValuePattern::Pattern)) { $cr.Add($pat) }
  foreach ($p in @($TogglePattern::ToggleStateProperty, $ExpandPattern::ExpandCollapseStateProperty, $SelectPattern::IsSelectedProperty,
                   $ValuePattern::IsReadOnlyProperty)) { $cr.Add($p) }
  $rows = New-Object System.Collections.ArrayList
  $cr.Push()
  try { $found = $root.FindAll($DESC, $NARROW) } finally { $cr.Pop() }
  foreach ($e in $found) {
    try {
      $row = @{ controlType = ($e.GetCachedPropertyValue($AE::ControlTypeProperty)).ProgrammaticName.Replace("ControlType.", "")
        name = [string]$e.GetCachedPropertyValue($AE::NameProperty); rect = (Rect-Of $e.GetCachedPropertyValue($AE::BoundingRectangleProperty))
        enabled = [bool]$e.GetCachedPropertyValue($AE::IsEnabledProperty); automationId = [string]$e.GetCachedPropertyValue($AE::AutomationIdProperty)
        password = [bool]$e.GetCachedPropertyValue($AE::IsPasswordProperty); actions = @(); states = @{} }
      foreach ($k in $ACTIONS.Keys) { if ([bool]$e.GetCachedPropertyValue($ACTIONS[$k])) { $row.actions += $k } }
      if ($row.actions -contains "toggle") { Add-State $row "toggle" ($e.GetCachedPropertyValue($TogglePattern::ToggleStateProperty)) }
      if ($row.actions -contains "expand") { Add-State $row "expand" ($e.GetCachedPropertyValue($ExpandPattern::ExpandCollapseStateProperty)) }
      if ($row.actions -contains "select") { Add-State $row "selected" ($e.GetCachedPropertyValue($SelectPattern::IsSelectedProperty)) }
      if ($row.actions -contains "value") { Add-State $row "readOnly" ($e.GetCachedPropertyValue($ValuePattern::IsReadOnlyProperty)) }
      [void]$rows.Add($row)
    } catch { }
  }
  return $rows
}

function Timed([scriptblock]$read, $root) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $rows = & $read $root
  return @{ rows = $rows; ms = (Ms $sw) }
}

# What a candidate is in core/screen/elements.ts, in brief: a name and a size. (The window-fraction and dedup rules
# are left to the fixtures; this only has to count the controls a model could be offered.)
function Is-Named($row) { return ($row.name.Trim().Length -gt 0) -and ($row.rect.width -gt 0) -and ($row.rect.height -gt 0) }

$M44_ACTIONS = @("invoke", "toggle", "expand", "select", "value")
function Is-Actionable($row) {
  foreach ($a in $row.actions) {
    if ($a -eq "value") { if ($row.states.readOnly -ne "True") { return $true } }
    elseif ($M44_ACTIONS -contains $a) { return $true }
  }
  return $false
}

$target = Resolve-Target
if ($target -eq 0) { throw "no window in front" }
$proc = Process-Name $target
$root = $AE::FromHandle([IntPtr]$target)
$titleLength = ([PatRecon]::Text($target)).Length
$canName = $NAMEABLE -contains $proc
""
"=== window hwnd=$target, process $proc, class $([PatRecon]::Cls($target)), title $titleLength chars"
if ($proc -eq "ApplicationFrameHost") {
  $hosted = @([PatRecon]::Children($target) | Where-Object { [PatRecon]::Cls($_) -eq "Windows.UI.Core.CoreWindow" } | ForEach-Object { Process-Name $_ })
  "    hosts: $(if ($hosted.Count) { $hosted -join ', ' } else { '(no CoreWindow child: a suspended or minimized app?)' })"
}

$a1 = Timed ${function:Read-AsToday} $root; $a2 = Timed ${function:Read-AsToday} $root
$b1 = Timed ${function:Read-PerElement} $root; $b2 = Timed ${function:Read-PerElement} $root
$c1 = Timed ${function:Read-Cached} $root; $c2 = Timed ${function:Read-Cached} $root
""
"--- cost of a read (cold, then warm)"
"  A. today's ENUM:                 $($a1.ms) ms, $($a2.ms) ms   ($($a2.rows.Count) elements)"
"  B. plus patterns, per element:   $($b1.ms) ms, $($b2.ms) ms   ($($b2.rows.Count) elements)"
"  C. everything in a CacheRequest: $($c1.ms) ms, $($c2.ms) ms   ($($c2.rows.Count) elements)"

# Do B and C agree? Compared on (type, name, id, rect, actions, states): the host may take either.
function Key-Of($row) {
  $s = ($row.states.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ","
  return "$($row.controlType)|$($row.name)|$($row.automationId)|$($row.rect.x),$($row.rect.y),$($row.rect.width),$($row.rect.height)|$($row.actions -join '+')|$s"
}
$bKeys = @($b2.rows | ForEach-Object { Key-Of $_ } | Sort-Object)
$cKeys = @($c2.rows | ForEach-Object { Key-Of $_ } | Sort-Object)
$diff = @(Compare-Object $bKeys $cKeys)
"  B and C agree: $(if ($diff.Count -eq 0) { 'yes, row for row' } else { "NO, $($diff.Count) rows differ (a window changing between reads also does this: run again)" })"

$rows = $c2.rows
# Personal strings (her open tabs, account, PC and network names) become "<private N>" before anything is printed
# or written (scripts/uia-redact.ps1).
if ($Names -and $canName) {
  $private = Get-PrivateStrings @($rows)
  foreach ($r in $rows) { $r.name = Redact-Name $r.name $private }
  $redactedCount = $private.Count
}
$named = @($rows | Where-Object { Is-Named $_ })
""
"--- the controls ($($rows.Count) elements, $($named.Count) named with a size)"
$noAction = @($named | Where-Object { -not (Is-Actionable $_) })
$disabled = @($named | Where-Object { -not $_.enabled })
$password = @($rows | Where-Object { $_.password })
$readOnly = @($named | Where-Object { $_.actions -contains "value" -and $_.states.readOnly -eq "True" })
$noId = @($named | Where-Object { [string]::IsNullOrEmpty($_.automationId) })
"  offer none of the five actions (point only): $($noAction.Count) of $($named.Count)"
"  disabled:                                    $($disabled.Count)"
"  password fields:                             $($password.Count)"
"  Value read-only:                             $($readOnly.Count)"
"  no automation id:                            $($noId.Count) of $($named.Count)"
""
"--- named controls by type, and how many of each offer each action"
"  {0,-14} {1,5} {2,7} {3,7} {4,7} {5,7} {6,7} {7,7} {8,6}" -f "type", "count", "invoke", "toggle", "expand", "select", "value", "scroll", "none"
foreach ($group in ($named | Group-Object { $_.controlType } | Sort-Object Count -Descending)) {
  $g = @($group.Group)
  $n = { param($a) @($g | Where-Object { $_.actions -contains $a }).Count }
  "  {0,-14} {1,5} {2,7} {3,7} {4,7} {5,7} {6,7} {7,7} {8,6}" -f $group.Name, $g.Count, (& $n "invoke"), (& $n "toggle"), (& $n "expand"),
    (& $n "select"), (& $n "value"), (& $n "scrollItem"), @($g | Where-Object { -not (Is-Actionable $_) }).Count
}
$states = @($named | ForEach-Object { $_.states.GetEnumerator() } | Group-Object { "$($_.Name)=$($_.Value)" } | Sort-Object Name)
if ($states.Count -gt 0) { "  states seen: $(($states | ForEach-Object { "$($_.Name) x$($_.Count)" }) -join ', ')" }

if ($Names) {
  ""
  if (-not $canName) {
    "--- names: not printed for $proc (only $($NAMEABLE -join ', ')). Counts above only."
  } else {
    "--- the named controls, in UIA's order (type | name | automation id | actions | states | enabled)"
    "    ($redactedCount personal strings replaced with <private N>: open tabs, account, PC and network names, emails)"
    foreach ($r in $named) {
      $s = ($r.states.GetEnumerator() | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ","
      "  {0} | {1} | {2} | {3} | {4} | {5}" -f $r.controlType, $r.name, $r.automationId, ($r.actions -join "+"), $s, $(if ($r.enabled) { "enabled" } else { "DISABLED" })
    }
    if ($Out -ne "") {
      $payload = @{ process = $proc; windowClass = [PatRecon]::Cls($target); windowRect = (Rect-Of $root.Current.BoundingRectangle); elements = @($rows) }
      $payload | ConvertTo-Json -Depth 6 | Set-Content -Path $Out -Encoding utf8
      "  written: $Out"
    }
  }
} elseif ($Out -ne "") {
  ""
  "--- -Out needs -Names (and one of $($NAMEABLE -join ', ')). Nothing written."
}
