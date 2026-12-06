# Taskbar pointing, finding 3.2: watch the taskbar read for the moment it comes back EMPTY.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/taskbar-watch.ps1 -Seconds 600
#
# Reads Shell_TrayWnd every -EveryMs ms the way the app's host does (IsControlElement AND NOT
# IsOffscreen) and prints a line only when the count changes or the read is empty. An empty read
# also prints what was true at that moment: the controls counted with off-screen ones included,
# the raw element count, the tray's children, its rect and visibility, the app in front, the
# cursor position, and an immediate second read. -WithWindow also reads the window in front first,
# as the host does before each taskbar read.
#
# READ-ONLY: it clicks, moves and presses nothing. It prints the foreground process name and class
# to this console only.
#
# Since 2026-12-07 it also TIMES each empty stretch ("empty for N s" when it ends) and, while the
# taskbar reads empty, tries two other ways in, printed at most every 2 s:
#   - kids: each child window of Shell_TrayWnd read on its own (EnumChildWindows + FromHandle);
#   - at Start / at Brave: what UI Automation reports at the centre of those buttons, from the last
#     good read (FromPoint). It prints their AutomationIds only.
#
# What it showed on 2026-12-06: see docs/taskbar-live-checklist.md, Findings.
param([int]$Seconds = 30, [int]$EveryMs = 150, [switch]$WithWindow, [switch]$CheckOthers)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class W {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  public static System.Collections.Generic.List<IntPtr> Children(IntPtr parent) {
    var list = new System.Collections.Generic.List<IntPtr>();
    EnumChildWindows(parent, (h, l) => { list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }
}
"@
[W]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen  = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW    = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)
$TRUE_C    = [System.Windows.Automation.Condition]::TrueCondition

function Fg() {
  $h = [W]::GetForegroundWindow()
  $sb = New-Object System.Text.StringBuilder 256
  [W]::GetClassName($h, $sb, 256) | Out-Null
  $procId = 0; [W]::GetWindowThreadProcessId($h, [ref]$procId) | Out-Null
  $p = ""; try { $p = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { }
  return "$p/$($sb.ToString())"
}

$spots = @{}          # AutomationId -> centre point, from the last good read
$emptySince = $null; $lastAlt = [DateTime]::MinValue

function Try-Others($h) {
  $kidCounts = @()
  foreach ($k in [W]::Children($h)) {
    try { $kidCounts += $AE::FromHandle($k).FindAll($DESC, $NARROW).Count } catch { $kidCounts += "x" }
  }
  $at = @()
  foreach ($id in @("StartButton", "Appid: Brave")) {
    if (-not $spots.ContainsKey($id)) { continue }
    $p = $spots[$id]
    $got = "nothing"
    try { $hit = $AE::FromPoint($p); if ($null -ne $hit) { $got = "'" + $hit.Current.AutomationId + "' (" + $hit.Current.ControlType.ProgrammaticName.Replace("ControlType.", "") + ")" } } catch { $got = "threw" }
    $at += "at $id -> $got"
  }
  return "; kids [$($kidCounts -join ',')]; $($at -join '; ')"
}

$end = (Get-Date).AddSeconds($Seconds)
$last = -1; $n = 0; $empties = 0
"[watch] sampling the taskbar every $EveryMs ms for $Seconds s"
while ((Get-Date) -lt $end) {
  $n++
  $t = (Get-Date).ToString("HH:mm:ss.fff")
  if ($WithWindow) {
    # What the app's host does just before TRAY: PROBE and ENUM the window in front.
    try {
      $fgEl = $AE::FromHandle([W]::GetForegroundWindow())
      $null = $fgEl.FindAll($DESC, $NARROW).Count
      foreach ($e in $fgEl.FindAll($DESC, $NARROW)) { try { $null = $e.Current.Name; $null = $e.Current.BoundingRectangle } catch { } }
    } catch { }
  }
  $h = [W]::FindWindow("Shell_TrayWnd", $null)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $count = -1; $err = ""
  $found = $null
  try { $el = $AE::FromHandle($h); $found = $el.FindAll($DESC, $NARROW); $count = $found.Count } catch { $err = $_.Exception.GetType().Name }
  $ms = $sw.ElapsedMilliseconds
  if ($count -gt 0) {
    foreach ($e in $found) {
      try {
        $c = $e.Current
        if ($c.AutomationId -eq "StartButton" -or $c.AutomationId -eq "Appid: Brave") {
          $b = $c.BoundingRectangle
          $spots[$c.AutomationId] = New-Object System.Windows.Point(($b.X + $b.Width / 2), ($b.Y + $b.Height / 2))
        }
      } catch { }
    }
    if ($null -ne $emptySince) {
      "[watch] $t empty for $([math]::Round(((Get-Date) - $emptySince).TotalSeconds, 1)) s, now $count"
      $emptySince = $null
    }
  } elseif ($null -eq $emptySince) { $emptySince = Get-Date }
  $due = $count -le 0 -and ((Get-Date) - $lastAlt).TotalSeconds -ge 2
  if ($count -ne $last -or $due) {
    $extra = ""
    if ($count -le 0) {
      $lastAlt = Get-Date
      $empties++
      $all = -1; $any = -1; $kids = -1
      try { $all = $el.FindAll($DESC, $isControl).Count } catch { }
      try { $any = $el.FindAll($DESC, $TRUE_C).Count } catch { }
      try { $kids = $el.FindAll([System.Windows.Automation.TreeScope]::Children, $TRUE_C).Count } catch { }
      $r = New-Object W+R; [W]::GetWindowRect($h, [ref]$r) | Out-Null
      $again = -1; try { $again = $el.FindAll($DESC, $NARROW).Count } catch { }
      $extra = "; controls (off screen too) $all; raw $any; children $kids; rect $($r.L),$($r.T)-$($r.Ri),$($r.B); visible $([W]::IsWindowVisible($h)); read again at once $again$(Try-Others $h)"
    }
    $cp = New-Object W+P; [W]::GetCursorPos([ref]$cp) | Out-Null
    "[watch] $t narrow $count in $ms ms$(if ($err) { " (threw $err)" }); front $(Fg); cursor $($cp.X),$($cp.Y)$extra"
    $last = $count
  }
  Start-Sleep -Milliseconds $EveryMs
}
if ($CheckOthers) { "[watch] the other ways in, on a normal taskbar$(Try-Others ([W]::FindWindow('Shell_TrayWnd', $null)))" }
"[watch] done: $n reads, $empties empty"
