# M39i, live finding F6: what UI Automation knows INSIDE a control the pointer boxes.
#
# READ-ONLY. It reads Notepad's UI Automation tree and prints rectangles. It sends no keys, moves
# no mouse, clicks nothing and changes no window. Notepad must already be open; nothing is started.
#
# Why: the pointer's box is the control's rectangle plus 3 px (core/screen/flight.ts TRACE_GAP),
# and for Notepad's "View" menu and "Settings" button that rectangle is the whole padded item.
# Sejal wants the box to hug the word or the icon. The app's reader asks UIA for CONTROL elements
# only (WindowsElements.ts, $NARROW), so a text or image part inside a control never reaches it.
# This walks the RAW view under each named control, so we can see whether the word's and the
# glyph's own rectangles exist before anything is built on them.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/hug-recon.ps1 [names...]
# Default names: View Settings File Edit

param([string[]]$Names = @("View", "Settings", "File", "Edit"))

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$TW = [System.Windows.Automation.TreeWalker]::RawViewWalker

function Rect-Text($r) {
  if ($r.IsEmpty) { return "(empty)" }
  return ("{0},{1} {2}x{3}" -f [int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height)
}

function Show-Subtree($el, [int]$depth) {
  if ($depth -gt 4) { return }
  $child = $TW.GetFirstChild($el)
  while ($null -ne $child) {
    try {
      $c = $child.Current
      $pad = "  " * ($depth + 1)
      "{0}{1} name={2} rect={3} control={4} class={5}" -f $pad, $c.ControlType.ProgrammaticName.Replace("ControlType.", ""),
        ('"' + $c.Name + '"'), (Rect-Text $c.BoundingRectangle), $c.IsControlElement, $c.ClassName
    } catch { "  (unreadable child)" }
    Show-Subtree $child ($depth + 1)
    $child = $TW.GetNextSibling($child)
  }
}

$proc = Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($null -eq $proc) { "No Notepad window is open. Open one and run this again."; exit 1 }
$root = $AE::FromHandle($proc.MainWindowHandle)
"Notepad window: " + (Rect-Text $root.Current.BoundingRectangle)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class HugDpi { [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h); }
"@
"Window DPI: " + [HugDpi]::GetDpiForWindow($proc.MainWindowHandle) + " (96 = 100 %)"

foreach ($name in $Names) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $name)
  $found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  ""
  "=== '$name': $($found.Count) element(s)"
  foreach ($el in $found) {
    $c = $el.Current
    "{0} rect={1} control={2} class={3}" -f $c.ControlType.ProgrammaticName.Replace("ControlType.", ""), (Rect-Text $c.BoundingRectangle), $c.IsControlElement, $c.ClassName
    Show-Subtree $el 0
  }
}
