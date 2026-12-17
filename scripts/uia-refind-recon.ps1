# M44a recon: can a control be found again, exactly once, by name, type, automation id and rect? (docs/M44-plan.md)
#
# READ-ONLY. It reads one window's UI Automation tree by handle, three times. It sends no keys, moves no mouse,
# clicks nothing, invokes no pattern, changes no window and starts nothing. Between the second and third reads it
# asks YOU to resize or scroll the window by hand, then press Enter here (-NoChange skips that).
#
# PRIVATE BY DEFAULT: counts only, never a control name or a window title. -Names prints the names of controls that
# repeat or move, and only for Notepad, Settings and Calculator (an EMPTY, UNTITLED Notepad: its tab is named
# after its file). File Explorer is never named.
#
# Why: in "Do it" the model names a control by its number in a list read moments earlier, and the host must find
# that same control again in the act's own call, and refuse if it finds none or more than one (M44d's ACT). That rule
# is only as good as the key it matches on. This measures it:
#   - read A, read B at once, read C after your change;
#   - for each named control of A, how many controls of B and of C match on
#       name + type, name + type + automation id, and each of those within a rect tolerance of
#       0, 2, 4, 8, 16, 32 and 64 px (each edge);
#     unique (found again), none (lost) or several (refused). The tolerance the host uses is the smallest that
#     keeps B's "unique" at its best without letting "several" in;
#   - how far the rect of a control found again moved (median, 90th percentile, max), in B and in C;
#   - how many (name, type, id) groups repeat inside one read, which no tolerance can split if they sit together;
#   - automation ids: how many are empty, and how many differ between A and B for the same control (a runtime id
#     would make them useless);
#   - the cost of finding one control by a narrow FindAll (name, type, id), against reading the whole window.
#
# Which window: -Wait <s> (default 5, then the window in front), -Process <name> [-Title <text>], or -Hwnd <n>,
# exactly as scripts/uia-patterns-recon.ps1.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-refind-recon.ps1 [-Wait 5] [-Process notepad] [-Title Settings] [-Hwnd <n>] [-NoChange] [-Names]

param([int]$Wait = 5, [string]$Process = "", [string]$Title = "", [long]$Hwnd = 0, [switch]$NoChange, [switch]$Names)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class RefindRecon {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  public static List<long> TopLevel() {
    var all = new List<long>();
    EnumWindows((h, l) => { if (IsWindowVisible(h) && GetWindowTextLength(h) > 0) all.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
  public static string Text(long h) { var s = new StringBuilder(512); GetWindowText(new IntPtr(h), s, 512); return s.ToString(); }
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
}
'@
[void][RefindRecon]::SetProcessDpiAwarenessContext([IntPtr](-4))

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)
$NAMEABLE = @("notepad", "ApplicationFrameHost", "SystemSettings", "CalculatorApp", "Calculator")
. (Join-Path $PSScriptRoot "uia-redact.ps1")
$script:private = @()
$TOLERANCES = @(0, 2, 4, 8, 16, 32, 64)

function Ms($sw) { return [int]$sw.Elapsed.TotalMilliseconds }
function Process-Name([long]$h) { try { return (Get-Process -Id ([RefindRecon]::Pid($h))).ProcessName } catch { return "(unknown)" } }

function Resolve-Target {
  if ($Hwnd -ne 0) { return $Hwnd }
  if ($Process -ne "") {
    foreach ($h in [RefindRecon]::TopLevel()) {
      if ((Process-Name $h) -ne $Process) { continue }
      if ($Title -ne "" -and ([RefindRecon]::Text($h)).IndexOf($Title, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
      return $h
    }
    throw "no visible titled window of process '$Process'$(if ($Title) { " with '$Title' in its title" })"
  }
  Write-Host "Reading the window in front in $Wait s. Bring the app forward now."
  Start-Sleep -Seconds $Wait
  return [RefindRecon]::GetForegroundWindow().ToInt64()
}

# One read, in one CacheRequest (scripts/uia-patterns-recon.ps1's read C), named controls with a size only.
function Read-Named($root) {
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::AutomationIdProperty)) { $cr.Add($p) }
  $cr.Push()
  try { $found = $root.FindAll($DESC, $NARROW) } finally { $cr.Pop() }
  $rows = New-Object System.Collections.ArrayList
  foreach ($e in $found) {
    try {
      $r = $e.GetCachedPropertyValue($AE::BoundingRectangleProperty)
      if ($null -eq $r -or [double]::IsInfinity($r.X) -or $r.Width -le 0 -or $r.Height -le 0) { continue }
      $name = [string]$e.GetCachedPropertyValue($AE::NameProperty)
      if ($name.Trim().Length -eq 0) { continue }
      [void]$rows.Add([pscustomobject]@{ name = $name; type = ($e.GetCachedPropertyValue($AE::ControlTypeProperty)).ProgrammaticName.Replace("ControlType.", "")
        id = [string]$e.GetCachedPropertyValue($AE::AutomationIdProperty); x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height; ct = $e.GetCachedPropertyValue($AE::ControlTypeProperty) })
    } catch { }
  }
  return $rows
}

function Near($a, $b, [int]$t) {
  return ([math]::Abs($a.x - $b.x) -le $t) -and ([math]::Abs($a.y - $b.y) -le $t) -and ([math]::Abs(($a.x + $a.w) - ($b.x + $b.w)) -le $t) -and ([math]::Abs(($a.y + $a.h) - ($b.y + $b.h)) -le $t)
}

function Drift($a, $b) {
  return [math]::Max([math]::Max([math]::Abs($a.x - $b.x), [math]::Abs($a.y - $b.y)), [math]::Max([math]::Abs(($a.x + $a.w) - ($b.x + $b.w)), [math]::Abs(($a.y + $a.h) - ($b.y + $b.h))))
}

function Pct([int[]]$values, [double]$p) {
  if ($values.Count -eq 0) { return "-" }
  $sorted = @($values | Sort-Object)
  return $sorted[[math]::Min($sorted.Count - 1, [int][math]::Floor($p * $sorted.Count))]
}

# For each control of $from: matches in $to on name+type (with or without the id), within each tolerance.
function Compare-Reads($from, $to, [string]$label) {
  ""
  "--- $label ($($from.Count) named controls, then $($to.Count))"
  "  {0,-22} {1,9} {2,8} {3,8}" -f "key", "unique", "none", "several"
  foreach ($withId in @($false, $true)) {
    foreach ($t in @(-1) + $TOLERANCES) {
      $u = 0; $n = 0; $s = 0
      foreach ($a in $from) {
        $m = @($to | Where-Object { $_.name -eq $a.name -and $_.type -eq $a.type -and (-not $withId -or $_.id -eq $a.id) -and ($t -lt 0 -or (Near $a $_ $t)) })
        if ($m.Count -eq 1) { $u++ } elseif ($m.Count -eq 0) { $n++ } else { $s++ }
      }
      $key = "name+type$(if ($withId) { '+id' })$(if ($t -ge 0) { ", rect $t" } else { '' })"
      "  {0,-22} {1,9} {2,8} {3,8}" -f $key, $u, $n, $s
    }
  }
  # Drift of each control found again on name+type+id alone, exactly once.
  $drifts = New-Object System.Collections.ArrayList
  $moved = New-Object System.Collections.ArrayList
  foreach ($a in $from) {
    $m = @($to | Where-Object { $_.name -eq $a.name -and $_.type -eq $a.type -and $_.id -eq $a.id })
    if ($m.Count -eq 1) { $d = Drift $a $m[0]; [void]$drifts.Add($d); if ($d -gt 0) { [void]$moved.Add(@($a, $d)) } }
  }
  $ints = [int[]]@($drifts)
  "  rect drift of those found once on name+type+id: median $(Pct $ints 0.5) px, 90th $(Pct $ints 0.9) px, max $(if ($ints.Count) { ($ints | Measure-Object -Maximum).Maximum } else { '-' }) px; $($moved.Count) of $($ints.Count) moved at all"
  if ($script:canName -and $moved.Count -gt 0) {
    foreach ($pair in ($moved | Sort-Object { $_[1] } -Descending | Select-Object -First 10)) { "     moved $($pair[1]) px: $($pair[0].type) | $(Redact-Name $pair[0].name $script:private)" }
  }
}

$target = Resolve-Target
if ($target -eq 0) { throw "no window in front" }
$proc = Process-Name $target
$script:canName = $Names -and ($NAMEABLE -contains $proc)
$root = $AE::FromHandle([IntPtr]$target)
""
"=== window hwnd=$target, process $proc, title $(([RefindRecon]::Text($target)).Length) chars"
if ($Names -and -not $script:canName) { "    (names not printed for $proc; only $($NAMEABLE -join ', '))" }

$sw = [Diagnostics.Stopwatch]::StartNew(); $readA = @(Read-Named $root); $readMs = Ms $sw
$sw = [Diagnostics.Stopwatch]::StartNew(); $readB = @(Read-Named $root); $readMs2 = Ms $sw
if ($script:canName) { $script:private = Get-PrivateStrings @($readA) }
"    whole-window read: $readMs ms, then $readMs2 ms"

# Groups that repeat inside one read.
$groups = @($readA | Group-Object { "$($_.type)|$($_.name)|$($_.id)" } | Where-Object { $_.Count -gt 1 })
$inGroups = ($groups | Measure-Object -Property Count -Sum).Sum
"    (name, type, id) groups that repeat inside read A: $($groups.Count), covering $([int]$inGroups) of $($readA.Count) controls"
if ($script:canName) { foreach ($g in ($groups | Sort-Object Count -Descending | Select-Object -First 10)) { "       x$($g.Count): $(Redact-Name $g.Name $script:private)" } }
$noId = @($readA | Where-Object { [string]::IsNullOrEmpty($_.id) }).Count
"    empty automation id in read A: $noId of $($readA.Count)"
# Same control (name, type, rect exact, found once that way) with a different id in B: a runtime id.
$idChanged = 0; $idCompared = 0
foreach ($a in $readA) {
  $m = @($readB | Where-Object { $_.name -eq $a.name -and $_.type -eq $a.type -and (Near $a $_ 0) })
  if ($m.Count -eq 1 -and -not [string]::IsNullOrEmpty($a.id)) { $idCompared++; if ($m[0].id -ne $a.id) { $idChanged++ } }
}
"    automation id changed between A and B for the same control: $idChanged of $idCompared"

Compare-Reads $readA $readB "A against B, read at once"

# The cost of finding ONE control, as ACT will: a narrow FindAll on name, type (and id when it has one).
$sample = @($readA | Get-Random -Count ([math]::Min(8, $readA.Count)) -SetSeed 44)
$times = New-Object System.Collections.ArrayList
$foundCounts = New-Object System.Collections.ArrayList
foreach ($s in $sample) {
  $conds = @((New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $s.name)),
             (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $s.ct)), $NARROW)
  if (-not [string]::IsNullOrEmpty($s.id)) { $conds += New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $s.id) }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $hits = $root.FindAll($DESC, (New-Object System.Windows.Automation.AndCondition($conds)))
  [void]$times.Add((Ms $sw)); [void]$foundCounts.Add($hits.Count)
}
""
"--- finding one control by a narrow FindAll (name, type, id), $($sample.Count) controls"
"    ms each: $($times -join ', ')   (whole-window read: $readMs2 ms)"
"    elements found each: $($foundCounts -join ', ')   (1 is found once; a rect check then splits any 2+)"

if (-not $NoChange) {
  ""
  Write-Host "Now resize the window, or scroll it, by hand. Then come back here and press Enter." -ForegroundColor Yellow
  [void](Read-Host)
  $readC = @(Read-Named $root)
  Compare-Reads $readA $readC "A against C, after your resize or scroll"
}
