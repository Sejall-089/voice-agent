# M44a recon: what Windows says about a window before "Do it" may act in it (docs/M44-plan.md, TARGETFACTS).
#
# READ-ONLY. It lists top-level windows and reads, for each, its class, its process, and that process's integrity
# level. It reads no UI Automation tree, sends no keys, moves no mouse, clicks nothing and changes no window. Open
# the windows yourself first.
#
# PRIVATE BY DEFAULT: a window title is printed as its length only (titles hold file and document names). -Titles
# prints them. Process names and window classes are printed: they are programs, not your content.
#
# "Do it" must refuse, before it acts, in (spec.md §2, "Added after v0 (M44)"):
#   - the app's own windows;
#   - an elevated window (its integrity level is above ours: 12288 against an ordinary 8192);
#   - a terminal (Windows Terminal, cmd, PowerShell, pwsh) or the Run box;
#   - a browser (Show me only; websites are M45);
#   - the taskbar or the desktop.
# This prints what each of those looks like on this PC, so the rule in core/task/targets.ts is written from it:
#   - each window's class, process name, executable file name, and integrity level against this script's;
#   - for a window hosted by ApplicationFrameHost (Settings, Calculator and other Store apps), the process of its
#     hosted CoreWindow: the frame belongs to ApplicationFrameHost, and the app is the child's process;
#   - how many integrity levels could not be read. The dictation check lets an unreadable level go
#     (WindowsInputInjector runsAboveUs); "Do it" must refuse one, so this counts how often that would bite;
#   - the guess the planned rule would make for each window: own, elevated, terminal, run-box, browser, taskbar,
#     desktop, or ordinary;
#   - the Windows display language three ways, since "Do it" is offered only under English (the risky-name list is
#     English): the UI culture, the first language in the user's list, and GetUserDefaultUILanguage.
#
# Run it with: her terminal open, an elevated Notepad she starts ("Run as administrator"), the Run box (Win+R), a
# browser, the Voice Agent window and notch, Settings and Calculator. -Wait <s> then also reports which window was
# in front (so a window that only exists while focused, like the Run box, can be brought forward first).
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/target-facts-recon.ps1 [-Wait <s>] [-Titles] [-All]
#   -All includes visible windows with no title (tool windows, the notch, overlays).

param([int]$Wait = 0, [switch]$Titles, [switch]$All)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class TargetRecon {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("kernel32.dll")] public static extern ushort GetUserDefaultUILanguage();
  [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool QueryFullProcessImageName(IntPtr p, int flags, StringBuilder s, ref int size);
  [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] public static extern bool GetTokenInformation(IntPtr t, int cls, IntPtr buf, int len, out int ret);
  [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthority(IntPtr sid, uint n);
  [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);

  public static List<long> TopLevel(bool all) {
    var list = new List<long>();
    EnumWindows((h, l) => { if (IsWindowVisible(h) && (all || GetWindowTextLength(h) > 0)) list.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return list;
  }
  public static List<long> Children(long parent) {
    var list = new List<long>();
    EnumChildWindows(new IntPtr(parent), (h, l) => { list.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return list;
  }
  public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
  public static string Text(long h) { var s = new StringBuilder(512); GetWindowText(new IntPtr(h), s, 512); return s.ToString(); }
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }

  // The same reading as src/main/shell/WindowsInputInjector.ts IntegrityOfProcess: -1 when it cannot be read.
  public static int IntegrityOfProcess(IntPtr process) {
    IntPtr token;
    if (!OpenProcessToken(process, 0x0008, out token)) return -1;
    try {
      int size; GetTokenInformation(token, 25, IntPtr.Zero, 0, out size);
      if (size <= 0) return -1;
      IntPtr buf = Marshal.AllocHGlobal(size);
      try {
        if (!GetTokenInformation(token, 25, buf, size, out size)) return -1;
        IntPtr sid = Marshal.ReadIntPtr(buf);
        int count = Marshal.ReadByte(GetSidSubAuthorityCount(sid));
        return Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)(count - 1)));
      } finally { Marshal.FreeHGlobal(buf); }
    } finally { CloseHandle(token); }
  }
  public static int IntegrityOfPid(uint pid) {
    if (pid == 0) return -1;
    IntPtr p = OpenProcess(0x1000, false, pid); if (p == IntPtr.Zero) return -1;
    try { return IntegrityOfProcess(p); } finally { CloseHandle(p); }
  }
  // The executable's file name, read with PROCESS_QUERY_LIMITED_INFORMATION (works for most elevated processes too).
  public static string ImageOfPid(uint pid) {
    IntPtr p = OpenProcess(0x1000, false, pid); if (p == IntPtr.Zero) return "";
    try { var s = new StringBuilder(1024); int n = 1024; return QueryFullProcessImageName(p, 0, s, ref n) ? s.ToString() : ""; } finally { CloseHandle(p); }
  }
}
'@

$TERMINALS = @("WindowsTerminal", "OpenConsole", "conhost", "cmd", "powershell", "pwsh", "wt")
$TERMINAL_CLASSES = @("CASCADIA_HOSTING_WINDOW_CLASS", "ConsoleWindowClass", "PseudoConsoleWindow")
$BROWSERS = @("chrome", "msedge", "brave", "firefox", "opera", "vivaldi")
$DESKTOP_CLASSES = @("Progman", "WorkerW")
$TASKBAR_CLASSES = @("Shell_TrayWnd", "Shell_SecondaryTrayWnd")

function Process-Of([uint32]$processId) {
  try { return (Get-Process -Id $processId).ProcessName } catch { return "(unknown)" }
}

$ownLevel = [TargetRecon]::IntegrityOfProcess([TargetRecon]::GetCurrentProcess())

function Level-Word([int]$level) {
  switch ($level) { -1 { "unreadable" } 0 { "untrusted" } 4096 { "low" } 8192 { "medium" } 8448 { "medium+" } 12288 { "high (admin)" } 16384 { "system" } default { "$level" } }
}

# The planned rule (core/task/targets.ts), as this recon would apply it. Fails closed: unreadable is refused.
function Guess([string]$cls, [string]$proc, [string]$image, [int]$level, [string]$title) {
  if ($TASKBAR_CLASSES -contains $cls) { return "taskbar" }
  if ($DESKTOP_CLASSES -contains $cls) { return "desktop" }
  if ($image -match "\\Voice Agent\.exe$" -or ($proc -eq "electron" -and $image -match "voice-agent")) { return "own" }
  if ($level -lt 0) { return "unreadable (refused)" }
  if ($level -gt $ownLevel) { return "elevated" }
  if ($TERMINAL_CLASSES -contains $cls -or $TERMINALS -contains $proc) { return "terminal" }
  if ($cls -eq "#32770" -and $proc -eq "explorer") { return "explorer dialog (Run box?)" }
  if ($BROWSERS -contains $proc) { return "browser" }
  return "ordinary"
}

if ($Wait -gt 0) { Write-Host "Reading in $Wait s. Bring the window forward now."; Start-Sleep -Seconds $Wait }
$fg = [TargetRecon]::GetForegroundWindow().ToInt64()

""
"=== this script's integrity level: $ownLevel ($(Level-Word $ownLevel)). The app runs as an ordinary user, so the same unless started as admin."
""
"--- the display language"
"  UI culture:                  $([Globalization.CultureInfo]::CurrentUICulture.Name)"
try { "  first in the language list:  $((Get-WinUserLanguageList)[0].LanguageTag)" } catch { "  first in the language list:  (could not read: $($_.Exception.GetType().Name))" }
$lcid = [TargetRecon]::GetUserDefaultUILanguage()
"  GetUserDefaultUILanguage:    $lcid ($(try { [Globalization.CultureInfo]::GetCultureInfo([int]$lcid).Name } catch { '?' }))"

""
"--- windows (hwnd | class | process | exe | integrity | the planned rule's guess | title)"
$unreadable = 0; $count = 0
$windows = @([TargetRecon]::TopLevel([bool]$All))
foreach ($name in $TASKBAR_CLASSES + $DESKTOP_CLASSES) {
  $h = [TargetRecon]::FindWindow($name, $null).ToInt64()
  if ($h -ne 0 -and -not ($windows -contains $h)) { $windows += $h }
}
foreach ($h in $windows) {
  $count++
  $cls = [TargetRecon]::Cls($h)
  $procId = [TargetRecon]::Pid($h)
  $proc = Process-Of $procId
  $image = [TargetRecon]::ImageOfPid($procId)
  $level = [TargetRecon]::IntegrityOfPid($procId)
  if ($level -lt 0) { $unreadable++ }
  $title = [TargetRecon]::Text($h)
  $shownTitle = if ($Titles) { "`"$title`"" } else { "title $($title.Length) chars" }
  $front = if ($h -eq $fg) { "  [IN FRONT]" } else { "" }
  "  {0} | {1} | {2} | {3} | {4} {5} | {6} | {7}{8}" -f $h, $cls, $proc, ([IO.Path]::GetFileName($image)), $level, (Level-Word $level), (Guess $cls $proc $image $level $title), $shownTitle, $front
  if ($proc -eq "ApplicationFrameHost") {
    foreach ($kid in [TargetRecon]::Children($h)) {
      if ([TargetRecon]::Cls($kid) -ne "Windows.UI.Core.CoreWindow") { continue }
      $kidPid = [TargetRecon]::Pid($kid)
      $kidLevel = [TargetRecon]::IntegrityOfPid($kidPid)
      "      hosts CoreWindow {0}: process {1}, exe {2}, integrity {3} {4}" -f $kid, (Process-Of $kidPid), ([IO.Path]::GetFileName([TargetRecon]::ImageOfPid($kidPid))), $kidLevel, (Level-Word $kidLevel)
    }
  }
}
""
"--- $count windows; integrity unreadable for $unreadable (each would be refused by a fail-closed rule)"
if ($fg -ne 0 -and -not ($windows -contains $fg)) { "    the window in front ($fg, class $([TargetRecon]::Cls($fg))) is not in the list above (untitled: run with -All)" }
