# Taskbar recon (taskbar pointing, after M37). READ-ONLY.
#
# Reads the Windows taskbar (Shell_TrayWnd) through UI Automation the way the app's host does
# (src/main/uia/WindowsElements.ts): PerMonitorV2 DPI awareness first, then the same
# IsControlElement AND NOT IsOffscreen condition. It never clicks, never sends a key and never
# changes focus.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/taskbar-recon.ps1
#       five reads in a row (timing, and whether the count holds from the first touch), the
#       tray's rect, every row, and Shell_SecondaryTrayWnd if there is one.
#   ... -Fixture tests/fixtures/uia/taskbar.json
#       also writes the first read as a WindowElements fixture for tests/FakeElements.ts.
#   ... -WaitForDesktop 5
#       waits five seconds, then reports what the host's FG walk would pick. Press Win+D yourself
#       inside the wait; this script presses nothing.

param(
  [string]$Fixture = "",
  [int]$WaitForDesktop = 0
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TbRecon {
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    public static string ClassOf(IntPtr h) { var sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }
}
'@
[void][TbRecon]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)

function Rect-Of($r) {
  if ($null -eq $r -or [double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Width)) {
    return [ordered]@{ x = 0; y = 0; width = 0; height = 0 }
  }
  return [ordered]@{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height }
}

function Read-Tray([IntPtr]$h) {
  $el = $AE::FromHandle($h)
  $rows = New-Object System.Collections.ArrayList
  foreach ($e in $el.FindAll($DESC, $NARROW)) {
    $c = $e.Current
    [void]$rows.Add([ordered]@{
      controlType  = $c.ControlType.ProgrammaticName.Replace("ControlType.", "")
      name         = $c.Name
      rect         = (Rect-Of $c.BoundingRectangle)
      enabled      = [bool]$c.IsEnabled
      offscreen    = [bool]$c.IsOffscreen
      focusable    = [bool]$c.IsKeyboardFocusable
      automationId = $c.AutomationId
    })
  }
  $w = $el.Current
  return [ordered]@{
    windowTitle = $w.Name
    windowClass = $w.ClassName
    windowRect  = (Rect-Of $w.BoundingRectangle)
    elements    = $rows.ToArray()
  }
}

$tray = [TbRecon]::FindWindow("Shell_TrayWnd", $null)
if ($tray -eq [IntPtr]::Zero) { Write-Output "Shell_TrayWnd: not found"; exit 1 }

$first = $null
for ($i = 1; $i -le 5; $i++) {
  $started = Get-Date
  $read = Read-Tray $tray
  $ms = [int]((Get-Date) - $started).TotalMilliseconds
  Write-Output ("read {0}: {1} controls in {2} ms" -f $i, $read.elements.Count, $ms)
  if ($null -eq $first) { $first = $read }
}

$r = $first.windowRect
Write-Output ("Shell_TrayWnd: title '{0}', class {1}, rect {2},{3} {4}x{5}" -f $first.windowTitle, $first.windowClass, $r.x, $r.y, $r.width, $r.height)
foreach ($row in $first.elements) {
  $n = if ($row.name.Length -gt 60) { $row.name.Substring(0, 60) } else { $row.name }
  Write-Output ("  {0,-14} {1,-60} {2},{3} {4}x{5} enabled={6} offscreen={7}" -f $row.controlType, $n, $row.rect.x, $row.rect.y, $row.rect.width, $row.rect.height, $row.enabled, $row.offscreen)
}

$second = [TbRecon]::FindWindow("Shell_SecondaryTrayWnd", $null)
Write-Output ("Shell_SecondaryTrayWnd: {0}" -f $(if ($second -eq [IntPtr]::Zero) { "not found" } else { "found" }))

if ($Fixture -ne "") {
  $json = $first | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($Fixture, $json + "`n", (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "fixture written: $Fixture"
}

if ($WaitForDesktop -gt 0) {
  Write-Output "Waiting $WaitForDesktop s: press Win+D now (this script presses nothing)."
  Start-Sleep -Seconds $WaitForDesktop
  $fg = [TbRecon]::GetForegroundWindow()
  Write-Output ("foreground: class {0}, title length {1}" -f [TbRecon]::ClassOf($fg), [TbRecon]::GetWindowTextLength($fg))
  # The host's FG walk: the first visible, titled window from the foreground down.
  $h = $fg
  $guard = 0
  while ($h -ne [IntPtr]::Zero -and $guard -lt 50) {
    if ([TbRecon]::IsWindowVisible($h) -and [TbRecon]::GetWindowTextLength($h) -gt 0) { break }
    $h = [TbRecon]::GetWindow($h, 2)
    $guard += 1
  }
  if ($h -eq [IntPtr]::Zero) { Write-Output "FG walk: nothing"; exit 0 }
  $el = $AE::FromHandle($h)
  $count = $el.FindAll($DESC, $NARROW).Count
  $named = 0
  foreach ($e in $el.FindAll($DESC, $NARROW)) { if ($e.Current.Name.Trim().Length -gt 0) { $named += 1 } }
  Write-Output ("FG walk picks: class {0}, title '{1}', {2} controls on screen, {3} named" -f $el.Current.ClassName, $el.Current.Name, $count, $named)
}
