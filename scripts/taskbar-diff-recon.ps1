# Taskbar pointing, queued finding: one "The taskbar changed while I was looking" refusal on the
# desktop with both reads at 33 controls. Does any button move or change identity between two
# reads a couple of seconds apart, with nobody touching anything?
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/taskbar-diff-recon.ps1 -Seconds 60
#
# Reads Shell_TrayWnd the way the host does (IsControlElement AND NOT IsOffscreen) every -EveryMs
# ms. Each Button is keyed the way core/screen/taskbar.ts `identity` keys it: its AutomationId
# when no other element shares it, else the first word of its name. Prints a line when a key's
# rect changes, a key appears or vanishes, or a key matches more than one button: each of those
# would fail `sameButtonStill`. Prints the key (an AutomationId or a first word such as "Clock")
# and rects only, never a whole name.
#
# READ-ONLY: it clicks, moves and presses nothing.
param([int]$Seconds = 60, [int]$EveryMs = 2000)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class T {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
}
"@
[T]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen  = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW    = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)

function Read-Buttons() {
  $el = $AE::FromHandle([T]::FindWindow("Shell_TrayWnd", $null))
  $rows = @()
  foreach ($e in $el.FindAll($DESC, $NARROW)) {
    try {
      $c = $e.Current
      $r = $c.BoundingRectangle
      $rows += [pscustomobject]@{
        type = $c.ControlType.ProgrammaticName; id = $c.AutomationId.Trim(); name = $c.Name
        rect = "{0},{1} {2}x{3}" -f [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height
      }
    } catch { }
  }
  $buttons = @{}
  foreach ($row in $rows) {
    if ($row.type -ne "ControlType.Button") { continue }
    $shared = @($rows | Where-Object { $_.id -eq $row.id }).Count -gt 1
    $key = if ($row.id.Length -gt 0 -and -not $shared) { "id:$($row.id)" } else { "name:" + (($row.name -split '\s')[0]).ToLower() }
    if ($buttons.ContainsKey($key)) { $buttons[$key] += @($row.rect) } else { $buttons[$key] = @($row.rect) }
  }
  return @{ count = $rows.Count; buttons = $buttons }
}

$end = (Get-Date).AddSeconds($Seconds)
$prev = $null; $n = 0; $changes = 0
"[diff] reading the taskbar every $EveryMs ms for $Seconds s"
while ((Get-Date) -lt $end) {
  $n++
  $t = (Get-Date).ToString("HH:mm:ss.fff")
  $now = Read-Buttons
  foreach ($k in $now.buttons.Keys) {
    if ($now.buttons[$k].Count -gt 1) { "[diff] $t $k matches $($now.buttons[$k].Count) buttons: $($now.buttons[$k] -join ' | ')"; $changes++ }
  }
  if ($null -ne $prev) {
    foreach ($k in $prev.buttons.Keys) {
      if (-not $now.buttons.ContainsKey($k)) { "[diff] $t $k vanished (was $($prev.buttons[$k] -join ' | '))"; $changes++ }
      elseif (($prev.buttons[$k] -join '|') -ne ($now.buttons[$k] -join '|')) { "[diff] $t $k moved: $($prev.buttons[$k] -join ' | ') -> $($now.buttons[$k] -join ' | ')"; $changes++ }
    }
    foreach ($k in $now.buttons.Keys) { if (-not $prev.buttons.ContainsKey($k)) { "[diff] $t $k appeared at $($now.buttons[$k] -join ' | ')"; $changes++ } }
    if ($prev.count -ne $now.count) { "[diff] $t count $($prev.count) -> $($now.count)" }
  } else {
    "[diff] $t first read: $($now.count) controls, $($now.buttons.Count) button keys: $(($now.buttons.Keys | Sort-Object) -join ', ')"
  }
  $prev = $now
  Start-Sleep -Milliseconds $EveryMs
}
"[diff] done: $n reads, $changes changes"
