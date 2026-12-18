# M45a recon W5 (F12, M44's 5.4): a browser's own menu taller than the screen. The task's list dropped its last items,
# Settings among them, because they were outside the window (scripts/browser-menu-recon.ts measured that). M45 keeps
# such controls, marked "(out of view)", and scrolls one into view with UI Automation's ScrollItem pattern. This
# asks whether the menu's items offer that pattern, and how UI Automation reports the ones out of view.
#
# READ-ONLY. It reads the window in front and the menu windows of the same process. It sends no keys, moves no mouse,
# clicks nothing and invokes no pattern (ScrollIntoView is NOT called: whether it works is the act recon's question,
# on her say).
#
# PRIVATE: counts only. Names are compared in memory to say whether an item named "Settings" exists and where it is;
# no name is printed.
#
# Run it with the browser's main menu OPEN (the button at the top right): start it, then within the wait click the
# browser and open the menu, and leave it open until it prints.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-offscreen-recon.ps1 [-Wait 8]

param([int]$Wait = 8)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class OffRecon {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; }
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
  public static List<long> OfProcess(uint pid) {
    var all = new List<long>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) all.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
  public static int[] Monitor(long h) {
    var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(mi);
    GetMonitorInfo(MonitorFromWindow(new IntPtr(h), 2), ref mi);
    return new int[] { mi.rcMonitor.L, mi.rcMonitor.T, mi.rcMonitor.R, mi.rcMonitor.B };
  }
}
'@
[void][OffRecon]::SetProcessDpiAwarenessContext([IntPtr](-4))
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]

Write-Output "Waiting $Wait s: click the browser and open its main menu now, and leave it open."
Start-Sleep -Seconds $Wait
$front = [OffRecon]::GetForegroundWindow().ToInt64()
$pid0 = [OffRecon]::Pid($front)
Write-Output "In front: process $((Get-Process -Id $pid0).ProcessName)."
$screen = [OffRecon]::Monitor($front)
Write-Output ("Its monitor: {0}x{1}." -f ($screen[2] - $screen[0]), ($screen[3] - $screen[1]))

$itemCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)
$items = @()
foreach ($h in [OffRecon]::OfProcess($pid0)) {
  try { $found = $AE::FromHandle([IntPtr]$h).FindAll([System.Windows.Automation.TreeScope]::Descendants, $itemCond) } catch { continue }
  foreach ($e in $found) { $items += $e }
}
Write-Output "Menu items in that process's visible windows: $($items.Count)."
if ($items.Count -eq 0) { Write-Output "No menu items: was the menu open?"; return }

$below = 0; $offFlag = 0; $scrollItem = 0; $belowWithScroll = 0; $belowOffFlag = 0; $zeroSize = 0
$settings = "not found"
foreach ($e in $items) {
  $r = $e.Current.BoundingRectangle
  $isBelow = (-not $r.IsEmpty) -and ($r.Bottom -gt $screen[3])
  $hasScroll = [bool]$e.GetCurrentPropertyValue($AE::IsScrollItemPatternAvailableProperty)
  if ($r.IsEmpty -or $r.Width -le 0 -or $r.Height -le 0) { $zeroSize += 1 }
  if ($isBelow) { $below += 1 }
  if ($e.Current.IsOffscreen) { $offFlag += 1 }
  if ($hasScroll) { $scrollItem += 1 }
  if ($isBelow -and $hasScroll) { $belowWithScroll += 1 }
  if ($isBelow -and $e.Current.IsOffscreen) { $belowOffFlag += 1 }
  if ($e.Current.Name.Trim().ToLower() -eq "settings") {
    $settings = "found; below the screen's edge: $(if ($isBelow) { 'yes' } else { 'no' }); IsOffscreen: $($e.Current.IsOffscreen); ScrollItem: $(if ($hasScroll) { 'yes' } else { 'no' })"
  }
}
Write-Output "Below the screen's bottom edge: $below (of them, IsOffscreen set: $belowOffFlag; offering ScrollItem: $belowWithScroll)."
Write-Output "All items: IsOffscreen set $offFlag, offering ScrollItem $scrollItem, no size $zeroSize."
Write-Output "An item named Settings: $settings."
