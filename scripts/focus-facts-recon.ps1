# Keys recon: what an app tells Windows about the place the keyboard is in (docs/keys-plan.md, step 1).
#
# READ-ONLY. It asks UI Automation which control has the keyboard, about three times a second, and prints one line each
# time that changes. It sends no keys, moves no mouse, clicks nothing and changes no window. You do the clicking.
#
# PRIVATE: it prints no name, title or text. For each control it prints the program, the kind of control, whether it can be
# edited, what can be done to it, and whether its name or id holds a word from the app's lists: yes or no, never the word.
#
# Why: a task is to ask before Enter, Space or Delete only when the key could do harm where the keyboard is. That rule
# can only use what apps really report. An app that says nothing useful means "can't tell", and then it asks.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/focus-facts-recon.ps1 [-Seconds 120]
#   Then click into the places listed, about 3 seconds in each. Ctrl+C here ends it early.

param([int]$Seconds = 120)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class FocusRecon {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
}
'@
$AE = [System.Windows.Automation.AutomationElement]
$RAW = [System.Windows.Automation.TreeWalker]::RawViewWalker
$PATTERNS = [ordered]@{
  invoke = $AE::IsInvokePatternAvailableProperty; toggle = $AE::IsTogglePatternAvailableProperty
  expand = $AE::IsExpandCollapsePatternAvailableProperty; select = $AE::IsSelectionItemPatternAvailableProperty
  value = $AE::IsValuePatternAvailableProperty; text = $AE::IsTextPatternAvailableProperty
}
$LISTS = [ordered]@{
  search = '\b(search|find|filter)\b'
  message = '\b(message|reply|comment|chat|post|write|compose|type)\b'
  risky = "\b(delete|send|buy|pay|purchase|remove|submit|post|sign out|log out|uninstall|reset|erase|format|discard|don't save|empty|transfer|install|overwrite|replace|restart|shut down)\b"
  answer = '\b(ok|yes|no|continue|confirm|allow|accept|agree|proceed|next|finish|done|apply)\b'
}
# "SearchEditBox" -> "Search Edit Box".
function Words([string]$t) { return (($t -creplace '([a-z0-9])([A-Z])', '$1 $2') -replace '[_\-.]+', ' ').Replace([string][char]0x2019, "'") }
function Listed([string[]]$texts) {
  $hits = @()
  foreach ($k in $LISTS.Keys) { foreach ($t in $texts) { if ((Words $t) -match $LISTS[$k]) { $hits += $k; break } } }
  if ($hits.Count -eq 0) { return '-' } else { return ($hits -join ',') }
}
function Kind($e) { try { return $e.Current.ControlType.ProgrammaticName.Replace('ControlType.', '') } catch { return '?' } }

Write-Output "Watching for $Seconds seconds. Click into each place, about 3 seconds in each. Names and text are never printed."
Write-Output ''
$until = (Get-Date).AddSeconds($Seconds); $last = ''; $seen = ''; $n = 0
while ((Get-Date) -lt $until) {
  Start-Sleep -Milliseconds 300
  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    $e = $AE::FocusedElement
    $fg = [FocusRecon]::GetForegroundWindow()
    if ($null -eq $e) { continue }
    $c = $e.Current
    $id = "$fg|" + ($e.GetRuntimeId() -join '.')
    # Seen twice in a row, so a place passed through on the way is left out.
    if ($id -ne $seen) { $seen = $id; continue }
    if ($id -eq $last) { continue }
    $last = $id; $n++
    $program = '?'; try { $program = (Get-Process -Id $c.ProcessId).ProcessName } catch { }
    $does = @(foreach ($k in $PATTERNS.Keys) { if ([bool]$e.GetCurrentPropertyValue($PATTERNS[$k])) { $k } }) -join ','
    $edit = 'unknown'
    $p = $null
    if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { if ($p.Current.IsReadOnly) { $edit = 'no' } else { $edit = 'yes' } }
    $up = $null; try { $up = $RAW.GetParent($e) } catch { }
    $upKind = '-'; $upWords = '-'
    if ($null -ne $up) { $upKind = Kind $up; try { $upWords = Listed @($up.Current.Name, $up.Current.AutomationId) } catch { $upWords = '?' } }
    Write-Output ("{0,2}. {1} | {2} | editable {3} | can {4} | password {5} | named {6} | own words: {7} | kind says: {8} | inside {9} ({10}) | window {11} | {12} ms" -f `
      $n, $program, (Kind $e), $edit, $(if ($does -eq '') { '-' } else { $does }), $(if ($c.IsPassword) { 'yes' } else { 'no' }), `
      $(if ([string]::IsNullOrWhiteSpace($c.Name)) { 'no' } else { 'yes' }), (Listed @($c.Name, $c.AutomationId)), `
      (Listed @($c.LocalizedControlType, $c.ClassName)), $upKind, $upWords, [FocusRecon]::Cls($fg), $clock.ElapsedMilliseconds)
  } catch {
    # The control went away while it was being read, or the app did not answer.
    if ($seen -ne 'failed') { Write-Output ("    (could not be read: {0})" -f $_.Exception.GetType().Name); $seen = 'failed' }
  }
}
Write-Output ''
Write-Output "Done: $n places."
