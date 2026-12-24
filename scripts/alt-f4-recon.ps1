# Keys recon (K5): why does Alt+F4, sent by a task, not close Notepad? (docs/keys-live-checklist.md)
#
# IT SENDS KEYS: Alt+F4 and nothing else, and only to windows this script opened. Just before each send it checks that its own
# window is the one in front; if not, it sends nothing and says "skipped". Keep your hands off the mouse and keyboard while it runs
# (about 30 seconds). Close every Notepad window first: it stops if one is open.
#
# PRIVATE: it reads no title, no text and no name. It prints only whether each window it opened closed.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/alt-f4-recon.ps1
#   ... -DryRun    compiles, opens nothing and sends nothing
param([switch]$DryRun, [switch]$Window)
$ErrorActionPreference = 'Stop'

if ($Window) {
  # The plain window it compares with, in a process of its own.
  Add-Type -AssemblyName System.Windows.Forms
  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Alt+F4 check'; $form.StartPosition = 'CenterScreen'
  [System.Windows.Forms.Application]::Run($form)
  exit
}

Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class AltF4 {
  // The app's own structs (src/main/shell/WindowsInputInjector.ts).
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public KEYBDINPUT ki; public int pad1; public int pad2; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr l);

  public static IntPtr[] Notepads() {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => { var s = new StringBuilder(64); GetClassName(h, s, 64); if (IsWindowVisible(h) && s.ToString() == "Notepad") found.Add(h); return true; }, IntPtr.Zero);
    return found.ToArray();
  }
  public static IntPtr WindowOf(uint wanted) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { uint pid; GetWindowThreadProcessId(h, out pid); if (pid == wanted && IsWindowVisible(h)) { var s = new StringBuilder(64); GetClassName(h, s, 64); if (s.ToString().StartsWith("WindowsForms")) { found = h; return false; } } return true; }, IntPtr.Zero);
    return found;
  }
  // As the app's BRINGFORWARD: an empty mouse event, which moves and presses nothing.
  public static bool ToFront(IntPtr h) {
    for (int i = 0; i < 10 && GetForegroundWindow() != h; i++) { SendInput(1, new INPUT[1], Marshal.SizeOf(typeof(INPUT))); SetForegroundWindow(h); Thread.Sleep(100); }
    return GetForegroundWindow() == h;
  }
  static INPUT Key(ushort vk, bool up, bool scan) {
    var i = new INPUT(); i.type = 1; i.ki.wVk = vk; i.ki.wScan = scan ? (ushort)MapVirtualKey(vk, 0) : (ushort)0; i.ki.dwFlags = up ? 2u : 0u; return i;
  }
  // scan: with the key's hardware code. gap: 0 is one batch (how the app sends it), else each event on its own, that many ms apart.
  public static bool Send(IntPtr h, bool scan, int gap) {
    var keys = new[] { Key(0x12, false, scan), Key(0x73, false, scan), Key(0x73, true, scan), Key(0x12, true, scan) };
    int size = Marshal.SizeOf(typeof(INPUT));
    if (GetForegroundWindow() != h) return false;
    if (gap == 0) { SendInput(4, keys, size); return true; }
    SendInput(1, new[] { keys[0] }, size); Thread.Sleep(gap);
    if (GetForegroundWindow() == h) { SendInput(1, new[] { keys[1] }, size); Thread.Sleep(gap); SendInput(1, new[] { keys[2] }, size); Thread.Sleep(gap); }
    SendInput(1, new[] { keys[3] }, size);
    return true;
  }
  // What Windows itself does with Alt+F4 in an ordinary window: ask the window to close. No key.
  public static void AskToClose(IntPtr h) { PostMessage(h, 0x0112, (IntPtr)0xF060, IntPtr.Zero); }
}
'@
if ($DryRun) { Write-Output 'Compiled. Nothing opened, nothing sent.'; exit }
if ([AltF4]::Notepads().Count -gt 0) { Write-Output 'A Notepad window is open. Close it first, then run this again. Nothing was sent.'; exit }

function Closed([IntPtr]$h) {
  for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 100; if (-not [AltF4]::IsWindow($h)) { return $true } }
  return $false
}
function Say([string]$what, [string]$result) { Write-Output ("{0,-52} {1}" -f $what, $result) }

$own = Start-Process powershell -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Window'
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 60 -and $h -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 100; $h = [AltF4]::WindowOf($own.Id) }
if ($h -eq [IntPtr]::Zero) { Say 'plain window, as the app sends it' 'skipped: it did not open' }
elseif (-not [AltF4]::ToFront($h) -or -not [AltF4]::Send($h, $false, 0)) { Say 'plain window, as the app sends it' 'skipped: not in front' }
elseif (Closed $h) { Say 'plain window, as the app sends it' 'CLOSED' } else { Say 'plain window, as the app sends it' 'stayed open' }
if (-not $own.HasExited) { Stop-Process -Id $own.Id }

$ways = @(
  @{ n = 'Notepad, as the app sends it'; scan = $false; gap = 0 }
  @{ n = 'Notepad, with hardware codes'; scan = $true; gap = 0 }
  @{ n = 'Notepad, one event at a time'; scan = $false; gap = 40 }
  @{ n = 'Notepad, hardware codes, one event at a time'; scan = $true; gap = 40 }
  @{ n = 'Notepad, asked to close (no key)'; ask = $true }
)
$pad = [IntPtr]::Zero
foreach ($way in $ways) {
  if ($pad -eq [IntPtr]::Zero -or -not [AltF4]::IsWindow($pad)) {
    Start-Process notepad.exe; $pad = [IntPtr]::Zero
    for ($i = 0; $i -lt 80 -and $pad -eq [IntPtr]::Zero; $i++) { Start-Sleep -Milliseconds 100; $all = [AltF4]::Notepads(); if ($all.Count -eq 1) { $pad = $all[0] } }
    Start-Sleep -Milliseconds 1200
  }
  if ($pad -eq [IntPtr]::Zero) { Say $way.n 'skipped: Notepad did not open'; continue }
  if ($way.ask) { [AltF4]::AskToClose($pad) }
  elseif (-not [AltF4]::ToFront($pad) -or -not [AltF4]::Send($pad, $way.scan, $way.gap)) { Say $way.n 'skipped: not in front'; continue }
  if (Closed $pad) { Say $way.n 'CLOSED' } else { Say $way.n 'stayed open' }
}
if ([AltF4]::IsWindow($pad)) { Write-Output 'One Notepad window this script opened is still open. You can close it.' }
