import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ElementNotFoundError } from "../../core/errors.ts";
import { ReplyQueue } from "./replyQueue.ts";
import { isStillCurrent } from "./stillCurrent.ts";
import { judgeSelection, type SelectionFacts } from "../../core/files/selection.ts";
import type { HostRequest, FindReply, FocusReply, FoundElement } from "../../core/task/act.ts";
import type { TargetFacts } from "../../core/task/targets.ts";
import { VOICE_AGENT_FACTS, type FrontAppFacts } from "../../core/screen/frontApp.ts";
import type { Front } from "../../core/task/follow.ts";
import type { OpenWindow } from "../../core/task/open.ts";
import type { TaskElement } from "../../core/task/types.ts";
import type { BrowserLook, PlainElement, PlainFind, PlainFocus, PlainRead } from "../../core/web/plain.ts";
import type {
  ElementSurface,
  InnerQuery,
  TargetCheck,
  NativeRect,
  FileSelection,
  FrontKind,
  PageRead,
  UiElement,
  WindowElements,
  WindowProbe,
} from "../../core/types.ts";

// The real `ElementSurface` (M16): a PERSISTENT PowerShell child process hosting the UI
// Automation client, spawned and compiled ONCE.
//
// Modelled directly on WindowsInputInjector (M12), and for the same reasons. PowerShell rather
// than a native node addon because a second native module is a second thing tied to Node's and
// Electron's versions, for something PowerShell — already on every
// Windows machine this targets — does with zero new dependencies. Persistent rather than
// per-call because `Add-Type` plus loading the UIAutomation assemblies is the expensive part and
// it is paid once, not on every "where is X".
//
// WARM, WITH M14'S PIPER LESSON APPLIED. A long-lived helper process that answers questions is
// exactly the shape that produced M14's worst bug: a warm process that had died still looked
// alive, and a queued request waited forever. So: the child's `exit` fails every outstanding
// waiter immediately, `this.child` is nulled so the next call respawns rather than writing into
// a dead pipe, and every request carries its own timeout. There is no in-process caching of
// results at all — each PROBE and ENUM re-reads the tree — so a stale host cannot serve an
// answer from a previous invocation. The only state that survives a call is the compiled
// P/Invoke and the loaded assemblies.
//
// THE SCRIPT IS RUN FROM A FILE (`-File`), NOT PIPED (`-Command -`), AND THAT IS A CORRECTION
// TO M12's PATTERN RATHER THAN A PREFERENCE. WindowsInputInjector writes its script into stdin
// and then writes commands down the same pipe. Measured at M16.8: with `-Command -`, PowerShell
// treats stdin as the SCRIPT SOURCE and keeps consuming it, so `[Console]::In.ReadLine()` inside
// the loop never sees the commands. The host prints READY and then answers nothing.
//
// This was reproduced against M12's own host script, unchanged, so it is the invocation and not
// anything specific to this file. (M12's dictation does work in the shipped app, so the
// behaviour may differ under electron's spawn — but a script file removes the ambiguity
// entirely, because stdin is then exclusively the command channel and nothing else is reading
// it.) Worth carrying back to WindowsInputInjector if it ever misbehaves.
//
// PROTOCOL: one line in, one line out, over the child's stdin/stdout. Payloads cross as base64
// of UTF-8 JSON — no shell quoting, no escaping, and no chance of a control name containing a
// newline or a quote breaking the framing. Control names really do contain both: recon found VS
// Code exposing an entire source file as one element's Name.
//
//   PROBE <hwnd>  -> "PROBE <count> <base64 windowClass>"   or  "ERR <base64 message>"
//   ENUM  <hwnd>  -> "ENUM <base64 json>"                   or  "ERR <base64 message>"
//   FG            -> "FG <hwnd> <passed>"                   (the foreground window right now, ours skipped; and
//                                                             the windows on screen passed over to reach it,
//                                                             comma-separated or "-", M44 F11)
//   CHECK <hwnd>  -> "CHECK <fgHwnd> <x> <y> <w> <h>"       or  "ERR <base64 message>"
//   TRAY          -> "TRAY <base64 json>" or "TRAY none"    or  "ERR <code>"   (taskbar pointing)
//   INNER <hwnd> <base64 json {name,x,y,width,height}>
//                 -> "INNER <x> <y> <w> <h>" or "INNER none" or  "ERR <code>"   (M39i, the hug)
//   PAGETEXT <hwnd> <cap>
//                 -> "PAGETEXT <waitedMs> <0|1 cut> <base64 text> <base64 address>"
//                    or "PAGETEXT none <no-page|not-ready> <waitedMs>" or "ERR <code>"   (M43b)
//   EXPLORERSEL <hwnd>
//                 -> "EXPLORERSEL seen <tab-top|single-tab|desktop> <count> <base64 path> <0|1 regular file>
//                     <attributes> <bytes>" (what was seen; core/files/selection.ts decides)
//                    or "EXPLORERSEL none not-explorer" or "ERR <code>"                  (M43c)
//   FRONTKIND <hwnd> -> "FRONTKIND <browser|explorer|desktop|other>" or "ERR <code>"     (M43c)
//   FRONTAPP <hwnd>  -> "FRONTAPP <process> <description> <product> <hosted process> <hosted description>
//                        <hosted product>", each base64 or "-" for empty; the hosted three "-" with no app inside
//                        a Store frame. Never the window's title.                          (M44 F8)
//   FILEFACTS <base64 path>
//                 -> "EXPLORERSEL seen chosen 1 <base64 path> <0|1 regular file> <attributes> <bytes>",
//                    the same facts for a file picked in the open-file dialog            (M43c part 2)
//
//   TASKENUM <hwnd> -> "TASKENUM <base64 json>": ENUM's rows plus actions, states, password            (M44d)
//   TARGETFACTS <hwnd>
//                 -> "TARGETFACTS <pid> <integrity> <own integrity> <base64 class> <base64 process> <base64 exe>"
//   FIND <hwnd> <base64 json {controlType}>
//                 -> "FIND <fgHwnd> <base64 json {windowRect, found[]}>": every control of that type, kept for DOACT.
//                    For a Button, the older dialogs' buttons too (rows with `own`, judged by oldButton)
//   DOACT <index> <base64 json {action, open, text}>
//                 -> "DOACT <ok|late|unsupported|disabled|none|failed|stale|not-front>"
//   FOCUS <hwnd>  -> "FOCUS <fgHwnd> <0|1 inside> <0|1 password>"
//   TASKWINDOWS 0 -> "TASKWINDOWS <base64 json {windows[]: handle, pid, title, image, rect}>", top first  (M45d)
//   PAGERECT <hwnd> -> "PAGERECT <x> <y> <w> <h>" or "PAGERECT none"                                       (M45d)
//
// `<hwnd>` of 0 means "whatever is in the foreground right now", which is only correct before
// this app's own window takes focus — M16.9 supplies the snapshot taken at hotkey time.

const STARTUP_TIMEOUT_MS = 15_000; // Add-Type + two UIAutomation assemblies on a cold machine
const PROBE_TIMEOUT_MS = 5_000; // measured at 60-370ms through the host; a liveness check, not a budget
const ENUM_TIMEOUT_MS = 20_000; // measured at ~830ms through the host, with generous headroom
// M43b. A raw walk (150-335 ms in recon), up to 3 s of polling for a cold page, and GetText (up to
// 100 ms at the 60,000-character cap), with headroom for a loaded machine.
const PAGE_TIMEOUT_MS = 15_000;
// M43c. The selection took about 80 ms in recon (the first window-handle read 35-47 ms, a cross-process
// call into Explorer); headroom for a busy Explorer. The window kind is one class name and at most one
// process lookup.
const SELECTION_TIMEOUT_MS = 10_000;
// M44d. FIND is one narrowed FindAll through a CacheRequest (her R2: 22 to 59 ms); DOACT's pattern call is bounded at
// 3 s inside the host (it answers "late" then), so 10 s is headroom for a loaded machine, not a wait for the act.
const ACT_TIMEOUT_MS = 10_000;

const HOST_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$OutputEncoding = [System.Text.Encoding]::UTF8

# DPI AWARENESS FIRST, AND IT IS LOAD-BEARING. Without it Windows lies to this process about
# coordinates — recon measured it reporting 1280x720 for a 1920x1080 panel — and every rect would
# be off by the scale factor with nothing to indicate it. Set before any UIA call.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VaUia {
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr l);
    // Every window nested inside the parent, at any depth (EnumChildWindows recurses).
    public static System.Collections.Generic.List<IntPtr> Descendants(IntPtr parent) {
        var list = new System.Collections.Generic.List<IntPtr>();
        EnumChildWindows(parent, (h, l) => { list.Add(h); return true; }, IntPtr.Zero);
        return list;
    }
    public static IntPtr PerMonitorV2 = new IntPtr(-4);
    public const uint GW_HWNDNEXT = 2;
}
'@
[void][VaUia]::SetProcessDpiAwarenessContext([VaUia]::PerMonitorV2)

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

# M43c: which file is selected in File Explorer. Copied from scripts/explorer-selection-recon.ps1, whose
# runs settled the method (2026-12-16): every tab of one Explorer window is its own Shell.Windows() entry,
# all with the SAME window handle, and both tabs' own windows report visible; the tab in front is the one
# whose own window (IShellBrowser.GetWindow) is FIRST among the ShellTabWindowClass children in stacking
# order (FindWindowEx). It followed her click in both runs.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
[ComImport, Guid("6d5140c1-7436-11ce-8034-00aa006009fa"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IVaServiceProvider { [PreserveSig] int QueryService(ref Guid sid, ref Guid iid, out IntPtr obj); }
[ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IVaShellBrowser { [PreserveSig] int GetWindow(out IntPtr hwnd); [PreserveSig] int ContextSensitiveHelp(bool enter); }
public static class VaFiles {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
    public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
    // The ShellTabWindowClass children of an Explorer window, top of the stacking order first.
    public static long[] TabWindows(long top) {
        var list = new System.Collections.Generic.List<long>(); IntPtr after = IntPtr.Zero;
        for (int i = 0; i < 64; i++) { after = FindWindowEx(new IntPtr(top), after, "ShellTabWindowClass", null); if (after == IntPtr.Zero) break; list.Add(after.ToInt64()); }
        return list.ToArray();
    }
    // A tab's own window, asked from the tab; 0 when it cannot be had.
    public static long TabWindow(object window) {
        var sp = window as IVaServiceProvider; if (sp == null) return 0;
        Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"); Guid iid = new Guid("000214E2-0000-0000-C000-000000000046");
        IntPtr p; int hr = sp.QueryService(ref sid, ref iid, out p); if (hr != 0 || p == IntPtr.Zero) return 0;
        try { var sb = (IVaShellBrowser)Marshal.GetObjectForIUnknown(p); IntPtr h; if (sb.GetWindow(out h) != 0) return 0; return h.ToInt64(); }
        finally { Marshal.Release(p); }
    }
}
'@
$SHELL_APP = $null
$BROWSERS = @("chrome", "msedge", "brave")

# M44d, "Do it": what the task commands need. The integrity level as WindowsInputInjector reads it (and her R3 run of
# scripts/target-facts-recon.ps1), the executable's path, and ONE pattern call on a thread of its own with a bound: a
# Win32 Invoke that opens a modal dialog does not return until the dialog closes, and must not hang this host (the
# next command would wait behind it). A call still running at the bound is reported "late": it was sent.
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;
public static class VaTask {
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool QueryFullProcessImageName(IntPtr p, int flags, StringBuilder s, ref int size);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool GetTokenInformation(IntPtr t, int cls, IntPtr buf, int len, out int ret);
    [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthority(IntPtr sid, uint n);
    [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out int value, int size);
    delegate bool EachWindow(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EachWindow f, IntPtr l);
    public static string Title(long h) { var s = new StringBuilder(1024); GetWindowText(new IntPtr(h), s, 1024); return s.ToString(); }
    // M45d. The windows a person would call open, top first (EnumWindows' order): shown, not minimised, with a title,
    // owned by no other, not a tool window (the desktop is one), and not cloaked (a Store app's window that was closed
    // stays, shown to nobody: DWMWA_CLOAKED, 14).
    public static long[] OpenWindows() {
        var found = new System.Collections.Generic.List<long>();
        EnumWindows((h, l) => {
            int cloaked;
            if (IsWindowVisible(h) && !IsIconic(h) && GetWindowTextLength(h) > 0 && RootOwner(h.ToInt64()) == h.ToInt64()
                && (GetWindowLong(h, -20) & 0x80) == 0
                && (DwmGetWindowAttribute(h, 14, out cloaked, 4) != 0 || cloaked == 0)) found.Add(h.ToInt64());
            return true;
        }, IntPtr.Zero);
        return found.ToArray();
    }
    public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
    // M44e. GA_ROOTOWNER (3): the window itself when nothing owns it; for a dialog, the window it was opened from.
    public static long RootOwner(long h) { return GetAncestor(new IntPtr(h), 3).ToInt64(); }
    public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
    // An older button's kind (the low four bits of its style): 0 and 1 are push buttons, the rest ticks, radio buttons,
    // group boxes and buttons that draw themselves. -1 for no window.
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
    public static int ButtonKind(long h) { return IsWindow(new IntPtr(h)) ? GetWindowLong(new IntPtr(h), -16) & 15 : -1; }
    // Presses an older dialog's button with the message Windows has for it (BM_CLICK, 0xF5): no pointer moves and no point
    // is named. Posted, because a sent one waits for the dialog the press may open. Everything is checked again here, last.
    public static string PressOld(long button, long window) {
        IntPtr b = new IntPtr(button);
        if (!IsWindow(b) || !IsWindowVisible(b)) return "none";
        int kind = ButtonKind(button);
        if (Cls(button) != "Button" || (kind != 0 && kind != 1)) return "unsupported";
        if (!IsWindowEnabled(b)) return "disabled";
        // GA_ROOT (2): the button's own window must be the one read, and still the one in front.
        if (GetAncestor(b, 2).ToInt64() != window || GetForegroundWindow().ToInt64() != window) return "not-front";
        return PostMessage(b, 0x00F5, IntPtr.Zero, IntPtr.Zero) ? "ok" : "failed";
    }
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
    public static int OwnIntegrity() { return IntegrityOfProcess(GetCurrentProcess()); }
    public static string ImageOfPid(uint pid) {
        IntPtr p = OpenProcess(0x1000, false, pid); if (p == IntPtr.Zero) return "";
        try { var s = new StringBuilder(1024); int n = 1024; return QueryFullProcessImageName(p, 0, s, ref n) ? s.ToString() : ""; } finally { CloseHandle(p); }
    }
    public static string Run(AutomationElement el, string action, bool open, string text, int timeoutMs) {
        string result = "failed";
        var worker = new System.Threading.Thread(() => {
            try {
                switch (action) {
                    case "invoke": ((InvokePattern)el.GetCurrentPattern(InvokePattern.Pattern)).Invoke(); break;
                    case "toggle": ((TogglePattern)el.GetCurrentPattern(TogglePattern.Pattern)).Toggle(); break;
                    case "expand": {
                        var pattern = (ExpandCollapsePattern)el.GetCurrentPattern(ExpandCollapsePattern.Pattern);
                        if (open) pattern.Expand(); else pattern.Collapse();
                        break;
                    }
                    case "select": ((SelectionItemPattern)el.GetCurrentPattern(SelectionItemPattern.Pattern)).Select(); break;
                    case "value": ((ValuePattern)el.GetCurrentPattern(ValuePattern.Pattern)).SetValue(text); break;
                    // M45g. Into view only: measured in Chrome, Brave and Edge, nothing is pressed (uia-scroll-recon).
                    case "scroll": ((ScrollItemPattern)el.GetCurrentPattern(ScrollItemPattern.Pattern)).ScrollIntoView(); break;
                    default: result = "unsupported"; return;
                }
                result = "ok";
            }
            catch (ElementNotEnabledException) { result = "disabled"; }
            catch (ElementNotAvailableException) { result = "none"; }
            catch (InvalidOperationException) { result = "unsupported"; }
            catch (Exception) { result = "failed"; }
        });
        worker.IsBackground = true;
        worker.Start();
        if (!worker.Join(timeoutMs)) return "late";
        return result;
    }
}
'@
$OWN_LEVEL = [VaTask]::OwnIntegrity()

$AE    = [System.Windows.Automation.AutomationElement]
$TRUE_C = [System.Windows.Automation.Condition]::TrueCondition
$DESC  = [System.Windows.Automation.TreeScope]::Descendants

# The narrowing condition pushed INTO UIA. Recon measured this at ~10x cheaper than pulling the
# whole tree back and filtering here, because it collapses the cross-process round-trips.
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen  = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW    = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)

function To-B64([string]$s) {
  if ($null -eq $s) { $s = "" }
  return [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($s))
}

# M44 F8. Base64, or "-" for nothing, so an empty field still takes its place in the line.
function B64-Or-Dash([string]$s) {
  if ([string]::IsNullOrEmpty($s)) { return "-" }
  return To-B64 $s
}

# M44 F8. What a process says about itself: its name, and its file's description and product name (what Explorer
# shows as "File description"). Read from the file's version resource; the process is not touched.
function Label-Of([uint32]$procId) {
  $name = ""; $desc = ""; $product = ""
  try { $name = (Get-Process -Id $procId).ProcessName } catch { }
  $image = [VaTask]::ImageOfPid($procId)
  if (-not [string]::IsNullOrEmpty($image)) {
    try {
      $info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($image)
      $desc = [string]$info.FileDescription
      $product = [string]$info.ProductName
    } catch { }
  }
  return ("{0} {1} {2}" -f (B64-Or-Dash $name), (B64-Or-Dash $desc), (B64-Or-Dash $product))
}

# UIA's FindAll can fail transiently with "Unrecognized error" while a window is busy, closing,
# or rebuilding its tree — observed live once on File Explorer, and NOT reproducible on the
# immediate retry. One retry costs a few hundred milliseconds on a path that was about to fail
# anyway, and turns the most likely case (a window mid-redraw) into a normal answer.
function Find-Retrying($el, $cond) {
  try {
    return $el.FindAll($DESC, $cond)
  } catch {
    Start-Sleep -Milliseconds 250
    return $el.FindAll($DESC, $cond)
  }
}

function Get-Target([string]$raw) {
  $h = [IntPtr]::Zero
  if ($raw -eq "0") { $h = [VaUia]::GetForegroundWindow() } else { $h = [IntPtr][int64]$raw }
  if ($h -eq [IntPtr]::Zero) { throw "no target window" }
  $el = $AE::FromHandle($h)
  if ($null -eq $el) { throw "that window is gone" }
  return $el
}

function Rect-Of($r) {
  # UIA reports (-inf,-inf,0,0) for an element with no screen presence. JSON cannot carry
  # infinity, so it becomes an explicitly zero-sized rect at the origin — which every filter in
  # core/screen/elements.ts already drops on the width/height check.
  if ($null -eq $r -or [double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Width)) {
    return @{ x = 0; y = 0; width = 0; height = 0 }
  }
  return @{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height }
}

# M44d. Everything a task's round needs about each control, in ONE CacheRequest fetched with the FindAll: her R1 runs
# measured it the cheapest read in all four apps (Notepad 47 ms against today's ENUM's 72), and row for row the same
# as asking each element. Copied from scripts/uia-patterns-recon.ps1's read C, the one measured.
$TogglePat = [System.Windows.Automation.TogglePattern]
$ExpandPat = [System.Windows.Automation.ExpandCollapsePattern]
$SelectPat = [System.Windows.Automation.SelectionItemPattern]
$ValuePat = [System.Windows.Automation.ValuePattern]
$TASK_ACTIONS = [ordered]@{
  invoke = $AE::IsInvokePatternAvailableProperty
  toggle = $AE::IsTogglePatternAvailableProperty
  expand = $AE::IsExpandCollapsePatternAvailableProperty
  select = $AE::IsSelectionItemPatternAvailableProperty
  value  = $AE::IsValuePatternAvailableProperty
  # M45g. Reported, never one of a control's actions: only scrollTo uses it.
  scroll = $AE::IsScrollItemPatternAvailableProperty
}
$TASK_CACHE = New-Object System.Windows.Automation.CacheRequest
foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::IsEnabledProperty,
                 $AE::AutomationIdProperty, $AE::IsPasswordProperty, $AE::IsOffscreenProperty, $AE::IsKeyboardFocusableProperty,
                 $AE::ClassNameProperty, $AE::NativeWindowHandleProperty)) { $TASK_CACHE.Add($p) }
foreach ($p in $TASK_ACTIONS.Values) { $TASK_CACHE.Add($p) }
foreach ($pat in @($TogglePat::Pattern, $ExpandPat::Pattern, $SelectPat::Pattern, $ValuePat::Pattern)) { $TASK_CACHE.Add($pat) }
foreach ($p in @($TogglePat::ToggleStateProperty, $ExpandPat::ExpandCollapseStateProperty, $SelectPat::IsSelectedProperty,
                 $ValuePat::IsReadOnlyProperty)) { $TASK_CACHE.Add($p) }

function Find-Cached($el, $cond) {
  $TASK_CACHE.Push()
  try { return @(Find-Retrying $el $cond) } finally { $TASK_CACHE.Pop() }
}

# A state is reported only when UIA gave one: NotSupported (or nothing) leaves it out.
function Add-CachedState($row, $e, [string]$key, $prop) {
  $v = $e.GetCachedPropertyValue($prop)
  if ($null -eq $v -or $v -eq $AE::NotSupported) { return }
  $row.states[$key] = "$v"
}

function Task-Row($e) {
  $row = @{
    controlType  = ($e.GetCachedPropertyValue($AE::ControlTypeProperty)).ProgrammaticName.Replace("ControlType.", "")
    name         = [string]$e.GetCachedPropertyValue($AE::NameProperty)
    rect         = (Rect-Of $e.GetCachedPropertyValue($AE::BoundingRectangleProperty))
    enabled      = [bool]$e.GetCachedPropertyValue($AE::IsEnabledProperty)
    offscreen    = [bool]$e.GetCachedPropertyValue($AE::IsOffscreenProperty)
    focusable    = [bool]$e.GetCachedPropertyValue($AE::IsKeyboardFocusableProperty)
    automationId = [string]$e.GetCachedPropertyValue($AE::AutomationIdProperty)
    password     = [bool]$e.GetCachedPropertyValue($AE::IsPasswordProperty)
    actions      = @()
    states       = @{}
  }
  foreach ($k in $TASK_ACTIONS.Keys) { if ([bool]$e.GetCachedPropertyValue($TASK_ACTIONS[$k])) { $row.actions += $k } }
  if ($row.actions -contains "toggle") { Add-CachedState $row $e "toggle" $TogglePat::ToggleStateProperty }
  if ($row.actions -contains "expand") { Add-CachedState $row $e "expand" $ExpandPat::ExpandCollapseStateProperty }
  if ($row.actions -contains "select") { Add-CachedState $row $e "selected" $SelectPat::IsSelectedProperty }
  if ($row.actions -contains "value") { Add-CachedState $row $e "readOnly" $ValuePat::IsReadOnlyProperty }
  # An older dialog's button (a Save window's Save, a message box's Yes) is a Pane here with no action: Windows' own helper
  # that says more fails to load from PowerShell, and forced on it changes every window's list (docs/dialogs-plan.md). So
  # its window's class and kind are REPORTED, and oldButton() below judges them.
  if ($row.controlType -eq "Pane" -and $row.actions.Count -eq 0) {
    $own = [int64]$e.GetCachedPropertyValue($AE::NativeWindowHandleProperty)
    if ($own -ne 0) { $row.own = @{ cls = [VaTask]::Cls($own); kind = [VaTask]::ButtonKind($own) } }
  }
  return $row
}
# The controls FIND looks among for one type. For a button, the older dialogs' too, which core then judges by their rows.
$OLD_BUTTONS = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Pane)),
  (New-Object System.Windows.Automation.OrCondition(
    (New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, "Button")),
    (New-Object System.Windows.Automation.PropertyCondition($AE::ClassNameProperty, "CCPushButton")))))

# M45f. A browser's window as the UI Automation tier sees it, REPORTED: core/web/plain.ts judges it. Measured in Chrome,
# Brave and Edge (scripts/uia-page-recon.mjs, 2026-12-19). ONE raw walk of the browser's own interface, never into a page:
#   - the frame's name (its BrowserRootView: "... - Google Chrome (Incognito)" in a private window);
#   - every tab (a TabItem whose class ends in Tab) and whether it is the one showing;
#   - the documents where a tab's page goes: under a Chrome_RenderWidgetHostHWND inside the tab area (a class ending in
#     MultiContentsView). A dialog's, a side panel's or a bubble's document is elsewhere;
#   - a page's own dialog (alert, confirm): its class starts JavaScript...Dialog, and its page's document is gone meanwhile.
# Nothing in a page is read here. A cold window gives its page no size at first, so it is looked at again for up to 2 s.
$RAW = [System.Windows.Automation.TreeWalker]::RawViewWalker
$LOOK_CACHE = New-Object System.Windows.Automation.CacheRequest
$LOOK_CACHE.Add($AE::ControlTypeProperty)
$LOOK_CACHE.Add($AE::ClassNameProperty)
$LOOK_CACHE.TreeFilter = [System.Windows.Automation.Automation]::RawViewCondition
$DOC_TYPE = [System.Windows.Automation.ControlType]::Document
$TAB_TYPE = [System.Windows.Automation.ControlType]::TabItem
$DOC_COND = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $DOC_TYPE)

function Value-Of($e) { try { return [string]$e.GetCurrentPattern($ValuePat::Pattern).Current.Value } catch { return $null } }
function Id-Of($e) { return ($e.GetRuntimeId() -join ".") }

function Look-Once($top) {
  $name = $null; $asking = $false; $seen = 0
  $tabs = New-Object System.Collections.ArrayList
  $pages = New-Object System.Collections.ArrayList
  $els = New-Object System.Collections.ArrayList
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue(@($top, 0, $false, ""))
  while ($queue.Count -gt 0 -and $seen -lt 6000) {
    $item = $queue.Dequeue(); $node = $item[0]; $depth = $item[1]; $inTabArea = $item[2]; $nodeClass = $item[3]
    $child = $null
    try { $child = $RAW.GetFirstChild($node, $LOOK_CACHE) } catch { }
    while ($null -ne $child) {
      $seen++
      $kind = $null; $cls = ""
      try { $kind = $child.Cached.ControlType; $cls = [string]$child.Cached.ClassName } catch { }
      if ($cls -match '^JavaScript[A-Za-z]*Dialog') { $asking = $true }
      if ($kind -eq $DOC_TYPE) {
        if ($inTabArea -and $nodeClass -eq "Chrome_RenderWidgetHostHWND") {
          try {
            $c = $child.Current
            [void]$pages.Add(@{ id = (Id-Of $child); address = (Value-Of $child); title = [string]$c.Name; rect = (Rect-Of $c.BoundingRectangle) })
            [void]$els.Add($child)
          } catch { }
        }
      }
      elseif ($kind -eq $TAB_TYPE -and $cls -match 'Tab$') {
        $selected = $false
        try { $selected = [bool]$child.GetCurrentPattern($SelectPat::Pattern).Current.IsSelected } catch { }
        try { [void]$tabs.Add(@{ id = (Id-Of $child); selected = $selected }) } catch { }
      }
      else {
        if ($depth -eq 0 -and $cls -match 'BrowserRootView$') { try { $name = [string]$child.Current.Name } catch { } }
        if ($depth -lt 18) { $queue.Enqueue(@($child, ($depth + 1), ($inTabArea -or ($cls -match 'MultiContentsView$')), $cls)) }
      }
      try { $child = $RAW.GetNextSibling($child, $LOOK_CACHE) } catch { $child = $null }
    }
  }
  return @{ name = $name; tabs = $tabs.ToArray(); pages = $pages.ToArray(); asking = $asking; els = $els.ToArray() }
}

function Look-Browser($top) {
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ($true) {
    $look = Look-Once $top
    $ready = @($look.pages | Where-Object { $_.rect.width -gt 0 }).Count -gt 0
    if ($ready -or $look.asking -or $clock.ElapsedMilliseconds -ge 2000) { return $look }
    Start-Sleep -Milliseconds 100
  }
}

function Look-Payload($top, $look) {
  return @{ foreground = ([VaUia]::GetForegroundWindow()).ToInt64(); windowRect = (Rect-Of $top.Current.BoundingRectangle)
            name = $look.name; tabs = @($look.tabs); pages = @($look.pages); asking = $look.asking }
}

# The page's element with this id, or null.
function Page-Of($look, [string]$id) {
  for ($i = 0; $i -lt $look.pages.Count; $i++) { if ($look.pages[$i].id -eq $id) { return $look.els[$i] } }
  return $null
}

# M45f. The page's elements as TASKENUM's rows, plus the frames each is in (their addresses, outermost first), and a link's
# address or a button's value. What a field holds is never reported.
$WEB_CACHE = $TASK_CACHE.Clone()
$WEB_CACHE.Add($AE::RuntimeIdProperty)
$WEB_CACHE.Add($ValuePat::ValueProperty)
function Key-Of($e) { return ($e.GetCachedPropertyValue($AE::RuntimeIdProperty) -join ".") }
function Web-Rows($page, $cond) {
  $frames = New-Object System.Collections.ArrayList
  $member = @{}
  $docs = @()
  try { $docs = @(Find-Retrying $page $DOC_COND) } catch { }
  for ($i = 0; $i -lt $docs.Count; $i++) {
    [void]$frames.Add((Value-Of $docs[$i]))
    $inside = @()
    $WEB_CACHE.Push()
    try { $inside = @(Find-Retrying $docs[$i] $isControl) } catch { } finally { $WEB_CACHE.Pop() }
    foreach ($e in $inside) {
      try { $k = Key-Of $e; if (-not $member.ContainsKey($k)) { $member[$k] = New-Object System.Collections.ArrayList }; [void]$member[$k].Add($i) } catch { }
    }
  }
  $items = @()
  $WEB_CACHE.Push()
  try { $items = @(Find-Retrying $page $cond) } finally { $WEB_CACHE.Pop() }
  $rows = New-Object System.Collections.ArrayList
  foreach ($e in $items) {
    $row = $null
    try {
      $row = Task-Row $e
      $row.value = $null
      if ($row.controlType -eq "Hyperlink" -or $row.controlType -eq "Button") {
        $v = $e.GetCachedPropertyValue($ValuePat::ValueProperty)
        if ($v -is [string]) { $row.value = $v }
      }
      $k = Key-Of $e
      $row.frames = $(if ($member.ContainsKey($k)) { @($member[$k].ToArray()) } else { @() })
    } catch { $row = $null }
    if ($null -eq $row) { $row = @{ name = ""; controlType = ""; automationId = ""; rect = @{ x = 0; y = 0; width = 0; height = 0 }; enabled = $false; password = $true; actions = @(); states = @{}; value = $null; frames = @() } }
    [void]$rows.Add($row)
  }
  return @{ frames = $frames.ToArray(); rows = $rows.ToArray(); items = $items }
}

# What DOACT acted on last, for READBACK.
$script:acted = $null

# What FIND last found, for DOACT: the elements in their reported order, and the window they were found in. Cleared by
# every DOACT and every FIND, so an act can only ever name an element from the FIND just before it.
$script:found = @()
$script:foundHandle = 0

Write-Output "READY"

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line.Length -eq 0) { continue }
  $parts = $line.Split(" ")
  $cmd = $parts[0]
  $arg = if ($parts.Length -gt 1) { $parts[1] } else { "0" }

  try {
    if ($cmd -eq "PROBE") {
      $el = Get-Target $arg
      $n = (Find-Retrying $el $NARROW).Count
      $cls = ""
      try { $cls = $el.Current.ClassName } catch { }
      Write-Output ("PROBE {0} {1}" -f $n, (To-B64 $cls))
    }
    elseif ($cmd -eq "ENUM" -or $cmd -eq "TRAY" -or $cmd -eq "TRAYKID") {
      # TRAY (taskbar pointing): the Windows taskbar, read exactly as ENUM reads a window. It is a
      # top-level window of its own (Shell_TrayWnd), on screen whatever is in front, so it is
      # found by class rather than by the snapshot. Recon (scripts/taskbar-recon.ps1): 31 controls,
      # ~180 ms cold and ~50 ms warm, the same count from the first read.
      #
      # TRAYKID (taskbar finding 3.2): the same buttons, read through a window nested inside the
      # taskbar. After Start or Search opens, Shell_TrayWnd's own tree reads EMPTY, once for 241 s,
      # while one of its nested windows still reads every button at the same rects
      # (scripts/taskbar-watch.ps1, 2026-12-07: 29 controls at every sample, two sessions). The
      # rect, title and class reported are the taskbar's own. Whether to use it is decided in
      # TypeScript (readTaskbarThrough), where a test can reach the rule.
      #
      # EVERY NESTED WINDOW, THE ONE WITH THE MOST CONTROLS, exactly as the watcher reads them. The
      # first version asked FindWindowEx for one direct child by class
      # (DesktopWindowContentBridge, the class seen with the taskbar readable), and in R.3 it read
      # 0 four times while the watcher's walk of every nested window read 29 at the same moments.
      $rectEl = $null
      if ($cmd -eq "TRAY" -or $cmd -eq "TRAYKID") {
        $tray = [VaUia]::FindWindow("Shell_TrayWnd", $null)
        if ($tray -eq [IntPtr]::Zero) { Write-Output "TRAY none"; continue }
        $rectEl = $AE::FromHandle($tray)
        if ($null -eq $rectEl) { Write-Output "TRAY none"; continue }
        $el = $rectEl
        if ($cmd -eq "TRAYKID") {
          $best = $null; $bestCount = 0
          foreach ($kid in [VaUia]::Descendants($tray)) {
            try {
              $kidEl = $AE::FromHandle($kid)
              $n = $kidEl.FindAll($DESC, $NARROW).Count
              if ($n -gt $bestCount) { $best = $kidEl; $bestCount = $n }
            } catch { }
          }
          if ($null -eq $best) { Write-Output "TRAY none"; continue }
          $el = $best
        }
      } else {
        $el = Get-Target $arg
        $rectEl = $el
      }
      # NARROWED AT THE SOURCE, and this is the single biggest cost in the milestone.
      # Measured on a real VS Code window at M16.8: pulling the whole tree took 9541ms for 3026
      # elements; the same window through this condition took 826ms for 174 — and produced a
      # BYTE-IDENTICAL candidate list (85 both ways, 0 lost, 0 gained). The elements it skips are
      # exactly the ones core/screen/elements.ts drops anyway, so this is a pre-filter rather than
      # a second opinion, and isPointable still re-checks offscreen and enabled on what arrives.
      $rows = New-Object System.Collections.ArrayList
      foreach ($e in (Find-Retrying $el $NARROW)) {
        try {
          $c = $e.Current
          [void]$rows.Add(@{
            controlType  = $c.ControlType.ProgrammaticName.Replace("ControlType.", "")
            name         = $c.Name
            rect         = (Rect-Of $c.BoundingRectangle)
            enabled      = [bool]$c.IsEnabled
            offscreen    = [bool]$c.IsOffscreen
            focusable    = [bool]$c.IsKeyboardFocusable
            automationId = $c.AutomationId
          })
        } catch { }
      }
      $w = $rectEl.Current
      $payload = @{
        windowTitle = $w.Name
        windowClass = $w.ClassName
        windowRect  = (Rect-Of $w.BoundingRectangle)
        elements    = $rows.ToArray()
      }
      $json = $payload | ConvertTo-Json -Depth 6 -Compress
      $reply = if ($cmd -eq "TRAYKID") { "TRAY" } else { $cmd }
      Write-Output ("{0} {1}" -f $reply, (To-B64 $json))
    }
    elseif ($cmd -eq "FG") {
      # ARG IS A COMMA-SEPARATED LIST OF THIS APP'S OWN WINDOW HANDLES, AND SKIPPING THEM IS
      # DEFENCE IN DEPTH RATHER THAN THE PRIMARY FIX (M16.11).
      #
      # The primary fix is that the caller now AWAITS this before its bar takes focus. But the
      # bug that made it necessary — the app recording ITSELF as the target window — was bad
      # enough that it is worth being unable to express at all. If the foreground is one of ours,
      # walk down the Z-order to the first visible, titled window that is not.
      $own = @()
      if ($arg -ne "0") { $own = $arg.Split(",") | ForEach-Object { [int64]$_ } }
      $h = [VaUia]::GetForegroundWindow()
      # M44 F11: every window on screen (visible, not minimized) passed over on the way down, so a task can tell
      # the Voice Agent window was in front, even under the island when the hotkey is pressed from it (her R.6).
      $passed = @()
      $guard = 0
      while ($h -ne [IntPtr]::Zero -and $guard -lt 50) {
        $isOurs = $own -contains $h.ToInt64()
        if (-not $isOurs -and [VaUia]::IsWindowVisible($h) -and [VaUia]::GetWindowTextLength($h) -gt 0) { break }
        if ([VaUia]::IsWindowVisible($h) -and -not [VaUia]::IsIconic($h)) { $passed += $h.ToInt64() }
        $h = [VaUia]::GetWindow($h, [VaUia]::GW_HWNDNEXT)
        $guard += 1
      }
      $passedText = if ($passed.Count -gt 0) { $passed -join "," } else { "-" }
      Write-Output ("FG {0} {1}" -f $h.ToInt64(), $passedText)
    }
    elseif ($cmd -eq "CHECK") {
      # Cheap, and deliberately so: this runs immediately before the marker is drawn, so it must
      # not add another enumeration's worth of latency to a call that has already spent one.
      $el = Get-Target $arg
      $r = Rect-Of $el.Current.BoundingRectangle
      $fg = ([VaUia]::GetForegroundWindow()).ToInt64()
      Write-Output ("CHECK {0} {1} {2} {3} {4}" -f $fg, $r.x, $r.y, $r.width, $r.height)
    }
    elseif ($cmd -eq "INNER") {
      # M39i (live finding F6): the text and image parts inside ONE control, so the pointer's box
      # can hug the word. The enumerate asks for control elements only, and Notepad's "View" word
      # is a TextBlock that is not one (scripts/hug-recon.ps1: a 45x28 TextBlock inside the 75x48
      # MenuItem, under a Button of the same name). The control is found again by its name and
      # its exact rect; its RAW subtree is walked three levels down, into parts that are not
      # controls of their own (or carry the control's own name, as that inner Button does), so a
      # tab's close button never widens a tab's box. Reads only.
      $q = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[2])) | ConvertFrom-Json
      $el = Get-Target $arg
      $byName = New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, [string]$q.name)
      $match = $null
      foreach ($e in (Find-Retrying $el $byName)) {
        $r = Rect-Of $e.Current.BoundingRectangle
        if ($r.x -eq [int]$q.x -and $r.y -eq [int]$q.y -and $r.width -eq [int]$q.width -and $r.height -eq [int]$q.height) { $match = $e; break }
      }
      if ($null -eq $match) { Write-Output "INNER none"; continue }
      $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
      $box = @{ found = $false; l = 0; t = 0; r = 0; b = 0 }
      $queue = New-Object System.Collections.ArrayList
      [void]$queue.Add(@($match, 0))
      while ($queue.Count -gt 0) {
        $item = $queue[0]; $queue.RemoveAt(0)
        $node = $item[0]; $depth = $item[1]
        if ($depth -ge 3) { continue }
        $child = $walker.GetFirstChild($node)
        while ($null -ne $child) {
          try {
            $c = $child.Current
            $kind = $c.ControlType.ProgrammaticName
            $cr = Rect-Of $c.BoundingRectangle
            if (($kind -eq "ControlType.Text" -or $kind -eq "ControlType.Image") -and $cr.width -gt 0 -and $cr.height -gt 0) {
              if (-not $box.found) { $box.found = $true; $box.l = $cr.x; $box.t = $cr.y; $box.r = $cr.x + $cr.width; $box.b = $cr.y + $cr.height }
              else {
                $box.l = [Math]::Min($box.l, $cr.x); $box.t = [Math]::Min($box.t, $cr.y)
                $box.r = [Math]::Max($box.r, $cr.x + $cr.width); $box.b = [Math]::Max($box.b, $cr.y + $cr.height)
              }
            }
            if ((-not $c.IsControlElement) -or ($c.Name -eq [string]$q.name)) { [void]$queue.Add(@($child, ($depth + 1))) }
          } catch { }
          $child = $walker.GetNextSibling($child)
        }
      }
      if (-not $box.found) { Write-Output "INNER none" }
      else { Write-Output ("INNER {0} {1} {2} {3}" -f $box.l, $box.t, ($box.r - $box.l), ($box.b - $box.t)) }
    }
    elseif ($cmd -eq "PAGETEXT") {
      # M43b: the text of the web page in the snapshotted window. Recon (scripts/page-text-recon.ps1,
      # 2026-12-16, Brave, Chrome and Edge): the page is the RAW-view Document whose parent is the
      # Chrome_RenderWidgetHostHWND pane. It is not a control element until its tree is built, so
      # ENUM's control view never sees it, and every other Document in the window is the browser's
      # own empty panel. TextPattern read it in 1-100 ms. A window nobody had read gave an EMPTY
      # Document first (no size, no TextPattern) and the text by 1 s, so a found page that is not
      # ready is re-read every 200 ms, up to 3 s. No page at all is answered at once. The address
      # is the first Edit outside the page with a non-empty value (its name is English-only, so it
      # is not matched). Reads only; the text is never logged.
      $cap = [int]$parts[2]
      $el = Get-Target $arg
      $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
      $docType = [System.Windows.Automation.ControlType]::Document
      $editType = [System.Windows.Automation.ControlType]::Edit
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $tp = $null
      $address = ""
      while ($true) {
        $page = $null
        $address = ""
        $queue = New-Object System.Collections.Queue
        $queue.Enqueue(@($el, 0))
        $seen = 0
        while ($queue.Count -gt 0 -and $seen -lt 4000) {
          $item = $queue.Dequeue(); $node = $item[0]; $depth = $item[1]
          $child = $null
          try { $child = $walker.GetFirstChild($node) } catch { }
          while ($null -ne $child) {
            $seen++
            $kind = $null
            try { $kind = $child.Current.ControlType } catch { }
            if ($kind -eq $docType) {
              $parentClass = ""
              try { $parentClass = $node.Current.ClassName } catch { }
              if ($parentClass -eq "Chrome_RenderWidgetHostHWND" -and $null -eq $page) { $page = $child }
            }
            else {
              if ($kind -eq $editType -and $address.Length -eq 0) {
                try {
                  $value = $child.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
                  if ($null -ne $value) { $address = [string]$value }
                } catch { }
              }
              if ($depth -lt 16) { $queue.Enqueue(@($child, ($depth + 1))) }
            }
            try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
          }
        }
        if ($null -eq $page) { break }
        $tp = $null
        try {
          $r = $page.Current.BoundingRectangle
          if (-not $r.IsEmpty -and $r.Width -gt 0) { $tp = $page.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern) }
        } catch { $tp = $null }
        if ($null -ne $tp -or $clock.ElapsedMilliseconds -ge 3000) { break }
        Start-Sleep -Milliseconds 200
      }
      $waited = [int]$clock.ElapsedMilliseconds
      if ($null -eq $page) { Write-Output ("PAGETEXT none no-page {0}" -f $waited); continue }
      if ($null -eq $tp) { Write-Output ("PAGETEXT none not-ready {0}" -f $waited); continue }
      $text = $tp.DocumentRange.GetText($cap + 1)
      if ($null -eq $text) { $text = "" }
      $cut = 0
      if ($text.Length -gt $cap) { $text = $text.Substring(0, $cap); $cut = 1 }
      Write-Output ("PAGETEXT {0} {1} {2} {3}" -f $waited, $cut, (To-B64 $text), (To-B64 $address))
    }
    elseif ($cmd -eq "EXPLORERSEL") {
      # M43c: what is selected in the snapshotted window, REPORTED, not judged: core/files/selection.ts
      # decides (a rule in this script could not be tested). For one item, the DISK says whether it is a regular
      # file, its attributes and its size; never the shell's IsFolder (recon: a zip is both) or its Size (0 for
      # a file selected in Home). Reading the attributes does not fetch a cloud-only file; nothing here opens it.
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      if ($null -eq $SHELL_APP) { $SHELL_APP = New-Object -ComObject Shell.Application }
      $cls = [VaFiles]::Cls($h)
      $doc = $null
      $how = ""
      if ($cls -eq "CabinetWClass") {
        $mine = New-Object System.Collections.ArrayList
        foreach ($w in @($SHELL_APP.Windows())) {
          $wh = 0L
          try { $wh = [int64]$w.HWND } catch { }
          if ($wh -eq $h) { [void]$mine.Add($w) }
        }
        if ($mine.Count -eq 1) { $doc = $mine[0].Document; $how = "single-tab" }
        elseif ($mine.Count -gt 1) {
          $tabs = @([VaFiles]::TabWindows($h))
          if ($tabs.Count -gt 0) {
            foreach ($w in $mine) {
              if ([VaFiles]::TabWindow($w) -eq $tabs[0]) { $doc = $w.Document; $how = "tab-top"; break }
            }
          }
        }
        if ($null -eq $doc) { Write-Output "ERR explorer-unreadable"; continue }
      }
      elseif ($cls -eq "Progman" -or $cls -eq "WorkerW") {
        $dh = 0
        $desk = $SHELL_APP.Windows().FindWindowSW(0, $null, 8, [ref]$dh, 1)
        if ($null -ne $desk) { $doc = $desk.Document }
        if ($null -eq $doc) { Write-Output "ERR explorer-unreadable"; continue }
        $how = "desktop"
      }
      else { Write-Output "EXPLORERSEL none not-explorer"; continue }
      $selected = New-Object System.Collections.ArrayList
      foreach ($item in $doc.SelectedItems()) { [void]$selected.Add($item) }
      $path = ""
      $regular = 0
      $attributes = 0
      $bytes = 0
      if ($selected.Count -eq 1) {
        try { $path = [string]$selected[0].Path } catch { }
        if (-not [string]::IsNullOrEmpty($path) -and (Test-Path -LiteralPath $path -PathType Leaf)) {
          $file = Get-Item -LiteralPath $path -Force
          $path = $file.FullName
          $regular = 1
          $attributes = [int64]$file.Attributes
          $bytes = $file.Length
        }
      }
      Write-Output ("EXPLORERSEL seen {0} {1} {2} {3} {4} {5}" -f $how, $selected.Count, (To-B64 $path), $regular, $attributes, $bytes)
    }
    elseif ($cmd -eq "FRONTKIND") {
      # M43c: what kind of window the snapshot is, for the planner's choice of reader. Chrome_WidgetWin_1 is
      # every Chromium and Electron window (VS Code, Slack, this app), so the process decides "browser".
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      $cls = [VaFiles]::Cls($h)
      $kind = "other"
      if ($cls -eq "CabinetWClass") { $kind = "explorer" }
      elseif ($cls -eq "Progman" -or $cls -eq "WorkerW") { $kind = "desktop" }
      elseif ($cls -eq "Chrome_WidgetWin_1") {
        $name = ""
        try { $name = (Get-Process -Id ([VaFiles]::Pid($h))).ProcessName.ToLowerInvariant() } catch { }
        if ($BROWSERS -contains $name) { $kind = "browser" }
      }
      Write-Output ("FRONTKIND {0}" -f $kind)
    }
    elseif ($cmd -eq "FRONTAPP") {
      # M44 F8. What the target's program says about itself, REPORTED: core/screen/frontApp.ts judges the name the
      # planner is told. Never the window's title. A Store app's frame (ApplicationFrameHost) also reports the
      # first window inside it that belongs to another process: the app itself (Calculator's CalculatorApp).
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      $ownPid = [VaTask]::Pid($h)
      $hostedLabel = "- - -"
      $ownName = ""
      try { $ownName = (Get-Process -Id $ownPid).ProcessName } catch { }
      if ($ownName -eq "ApplicationFrameHost") {
        foreach ($child in [VaUia]::Descendants([IntPtr]$h)) {
          $childPid = [VaTask]::Pid($child.ToInt64())
          if ($childPid -ne 0 -and $childPid -ne $ownPid) { $hostedLabel = (Label-Of $childPid); break }
        }
      }
      Write-Output ("FRONTAPP {0} {1}" -f (Label-Of $ownPid), $hostedLabel)
    }
    elseif ($cmd -eq "FILEFACTS") {
      # M43c part 2: a file picked in the open-file dialog. The same facts as EXPLORERSEL, from the disk, in its
      # reply's shape; core/files/selection.ts judges them the same way. Nothing opens the file here.
      $path = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($arg))
      $regular = 0
      $attributes = 0
      $bytes = 0
      if (-not [string]::IsNullOrEmpty($path) -and (Test-Path -LiteralPath $path -PathType Leaf)) {
        $file = Get-Item -LiteralPath $path -Force
        $path = $file.FullName
        $regular = 1
        $attributes = [int64]$file.Attributes
        $bytes = $file.Length
      }
      Write-Output ("EXPLORERSEL seen chosen 1 {0} {1} {2} {3}" -f (To-B64 $path), $regular, $attributes, $bytes)
    }
    elseif ($cmd -eq "TASKENUM") {
      # M44d. A task's read of the window: ENUM's rows, plus each control's actions, states and password flag.
      $el = Get-Target $arg
      $rows = New-Object System.Collections.ArrayList
      foreach ($e in (Find-Cached $el $NARROW)) {
        try { [void]$rows.Add((Task-Row $e)) } catch { }
      }
      $w = $el.Current
      $payload = @{
        windowTitle = $w.Name
        windowClass = $w.ClassName
        windowRect  = (Rect-Of $w.BoundingRectangle)
        elements    = $rows.ToArray()
      }
      Write-Output ("TASKENUM {0}" -f (To-B64 ($payload | ConvertTo-Json -Depth 6 -Compress)))
    }
    elseif ($cmd -eq "TARGETFACTS") {
      # M44d. What Windows says about a window, REPORTED, not judged: core/task/targets.ts decides. Reads no UI
      # Automation tree, so an elevated window (whose tree an ordinary process cannot see) is still described.
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      $procId = [VaTask]::Pid($h)
      $procName = ""
      try { $procName = (Get-Process -Id $procId).ProcessName } catch { }
      Write-Output ("TARGETFACTS {0} {1} {2} {3} {4} {5}" -f $procId, [VaTask]::IntegrityOfPid($procId), $OWN_LEVEL,
        (To-B64 ([VaTask]::Cls($h))), (To-B64 $procName), (To-B64 ([VaTask]::ImageOfPid($procId))))
    }
    elseif ($cmd -eq "TASKFRONT") {
      # M44e. The window in front and its root owner, REPORTED: core/task/follow.ts judges whose it is.
      $fg = ([VaUia]::GetForegroundWindow()).ToInt64()
      $root = 0
      if ($fg -ne 0) { $root = [VaTask]::RootOwner($fg) }
      if ($root -eq 0) { $root = $fg }
      Write-Output ("TASKFRONT {0} {1}" -f $fg, $root)
    }
    elseif ($cmd -eq "TASKWINDOWS") {
      # M45d. The open windows, REPORTED, top first: core/web/tabs.ts and core/task/open.ts judge them. The rect is UI
      # Automation's, the one recon W3 compared with the browser's.
      $rows = New-Object System.Collections.ArrayList
      foreach ($h in [VaTask]::OpenWindows()) {
        try {
          $procId = [VaTask]::Pid($h)
          [void]$rows.Add(@{
            handle = $h; pid = $procId; title = [VaTask]::Title($h); image = [VaTask]::ImageOfPid($procId)
            rect = (Rect-Of $AE::FromHandle([IntPtr]$h).Current.BoundingRectangle)
          })
        } catch { }
      }
      Write-Output ("TASKWINDOWS {0}" -f (To-B64 (@{ windows = $rows.ToArray() } | ConvertTo-Json -Depth 6 -Compress)))
    }
    elseif ($cmd -eq "PAGERECT") {
      # M45d. Where the web page is in a browser's window: the RAW-view Document whose parent is the
      # Chrome_RenderWidgetHostHWND pane (PAGETEXT says how that was found), with the rect recon W2 measured boxes from.
      # A window nobody had read gives it no size at first: asked again for up to 1 s.
      $el = Get-Target $arg
      $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
      $docType = [System.Windows.Automation.ControlType]::Document
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $rect = $null
      while ($true) {
        $page = $null
        $queue = New-Object System.Collections.Queue
        $queue.Enqueue(@($el, 0))
        $seen = 0
        while ($null -eq $page -and $queue.Count -gt 0 -and $seen -lt 4000) {
          $item = $queue.Dequeue(); $node = $item[0]; $depth = $item[1]
          $child = $null
          try { $child = $walker.GetFirstChild($node) } catch { }
          while ($null -ne $child -and $null -eq $page) {
            $seen++
            $kind = $null
            try { $kind = $child.Current.ControlType } catch { }
            if ($kind -eq $docType) {
              try { if ($node.Current.ClassName -eq "Chrome_RenderWidgetHostHWND") { $page = $child } } catch { }
            }
            elseif ($depth -lt 16) { $queue.Enqueue(@($child, ($depth + 1))) }
            try { $child = $walker.GetNextSibling($child) } catch { $child = $null }
          }
        }
        if ($null -ne $page) { try { $rect = Rect-Of $page.Current.BoundingRectangle } catch { } }
        if (($null -ne $rect -and $rect.width -gt 0) -or $clock.ElapsedMilliseconds -ge 1000) { break }
        Start-Sleep -Milliseconds 100
      }
      if ($null -eq $rect -or $rect.width -le 0) { Write-Output "PAGERECT none" }
      else { Write-Output ("PAGERECT {0} {1} {2} {3}" -f $rect.x, $rect.y, $rect.width, $rect.height) }
    }
    elseif ($cmd -eq "FIND") {
      # M44d. Every on-screen control of one type in the window, as TASKENUM reports them, with the window in front
      # and the window's rect: core/task/act.ts judges which (exactly one) is the control, by name, id and rect.
      # The elements are kept for the DOACT that follows. An unknown type finds nothing.
      $script:found = @()
      $script:foundHandle = 0
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      $q = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[2])) | ConvertFrom-Json
      $fg = ([VaUia]::GetForegroundWindow()).ToInt64()
      $el = Get-Target $arg
      $wr = Rect-Of $el.Current.BoundingRectangle
      $rows = New-Object System.Collections.ArrayList
      $field = [System.Windows.Automation.ControlType].GetField([string]$q.controlType)
      if ($null -ne $field) {
        $typeCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $field.GetValue($null))
        if ([string]$q.controlType -eq "Button") { $typeCond = New-Object System.Windows.Automation.OrCondition($typeCond, $OLD_BUTTONS) }
        $items = Find-Cached $el (New-Object System.Windows.Automation.AndCondition($NARROW, $typeCond))
        foreach ($e in $items) {
          $row = $null
          try { $row = Task-Row $e } catch { }
          # A row that could not be read keeps its place (DOACT names elements by place) and matches nothing.
          if ($null -eq $row) { $row = @{ name = ""; controlType = ""; automationId = ""; rect = @{ x = 0; y = 0; width = 0; height = 0 }; enabled = $false; password = $false; actions = @(); states = @{} } }
          [void]$rows.Add($row)
        }
        $script:found = @($items)
        $script:foundHandle = $h
      }
      $payload = @{ windowRect = $wr; found = $rows.ToArray() }
      Write-Output ("FIND {0} {1}" -f $fg, (To-B64 ($payload | ConvertTo-Json -Depth 6 -Compress)))
    }
    elseif ($cmd -eq "DOACT") {
      # M44d. Act on the element FIND reported at this place, once, and only while FIND's window is still in front.
      # The text of a set is never written anywhere but into the control.
      $items = @($script:found)
      $h = $script:foundHandle
      $script:found = @()
      $script:foundHandle = 0
      $script:acted = $null
      $i = [int]$arg
      $q = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[2])) | ConvertFrom-Json
      if ($h -eq 0 -or $i -lt 0 -or $i -ge $items.Count) { Write-Output "DOACT stale"; continue }
      if (([VaUia]::GetForegroundWindow()).ToInt64() -ne $h) { Write-Output "DOACT not-front"; continue }
      $text = ""
      if ($null -ne $q.text) { $text = [string]$q.text }
      $script:acted = $items[$i]
      if ($items[$i].Cached.ControlType -eq [System.Windows.Automation.ControlType]::Pane) {
        # An older dialog's button: it has no pattern, so it is told it was pressed. Every check is made again in PressOld.
        if ([string]$q.action -ne "invoke") { Write-Output "DOACT unsupported"; continue }
        Write-Output ("DOACT {0}" -f [VaTask]::PressOld([int64]$items[$i].Cached.NativeWindowHandle, $h))
        continue
      }
      Write-Output ("DOACT {0}" -f [VaTask]::Run($items[$i], [string]$q.action, [bool]$q.open, $text, 3000))
    }
    elseif ($cmd -eq "WEBLOOK") {
      # M45f. The browser's window as the UI Automation tier sees it (Look-Browser says what is read).
      $top = Get-Target $arg
      $look = Look-Browser $top
      Write-Output ("WEBLOOK {0}" -f (To-B64 ((Look-Payload $top $look) | ConvertTo-Json -Depth 6 -Compress)))
    }
    elseif ($cmd -eq "WEBENUM") {
      # M45f. The page's on-screen controls, if that page (by id) is still one in the window; "WEBENUM gone" if not.
      $q = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[2])) | ConvertFrom-Json
      $top = Get-Target $arg
      $page = Page-Of (Look-Once $top) ([string]$q.page)
      if ($null -eq $page) { Write-Output "WEBENUM gone"; continue }
      # M45g. Every control of the page, those off screen too: core lists those out of view (measured: a row below the
      # fold is marked off screen, with a rectangle below the page's). Slower on a very big page (uia-scroll-recon).
      $read = Web-Rows $page $isControl
      Write-Output ("WEBENUM {0}" -f (To-B64 (@{ frames = @($read.frames); elements = @($read.rows) } | ConvertTo-Json -Depth 7 -Compress)))
    }
    elseif ($cmd -eq "WEBFIND") {
      # M45f. FIND inside the page only, with the look and the frames: core/web/plainPages.ts judges. Kept for DOACT.
      $script:found = @()
      $script:foundHandle = 0
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      $q = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[2])) | ConvertFrom-Json
      $fg = ([VaUia]::GetForegroundWindow()).ToInt64()
      $top = Get-Target $arg
      $look = Look-Once $top
      $page = Page-Of $look ([string]$q.page)
      $payload = @{ windowRect = (Rect-Of $top.Current.BoundingRectangle); found = @(); frames = @(); look = (Look-Payload $top $look) }
      $field = [System.Windows.Automation.ControlType].GetField([string]$q.controlType)
      if ($null -ne $page -and $null -ne $field) {
        $typeCond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $field.GetValue($null))
        # M45g. A scroll looks among the controls off screen too; anything else only among those on screen.
        $among = $NARROW
        if ([bool]$q.all) { $among = $isControl }
        $read = Web-Rows $page (New-Object System.Windows.Automation.AndCondition($among, $typeCond))
        $payload.found = @($read.rows)
        $payload.frames = @($read.frames)
        $script:found = @($read.items)
        $script:foundHandle = $h
      }
      Write-Output ("WEBFIND {0} {1}" -f $fg, (To-B64 ($payload | ConvertTo-Json -Depth 7 -Compress)))
    }
    elseif ($cmd -eq "WEBFOCUS") {
      # M45f. Before keys: where the keyboard is. The page (by id) the focused element is in, the frames between (their
      # addresses, outermost first), the element as a row, and the look. REPORTED; core judges.
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      $fg = ([VaUia]::GetForegroundWindow()).ToInt64()
      $top = Get-Target $arg
      $look = Look-Once $top
      $inside = $false; $password = $true; $pageId = $null; $row = $null
      $frames = New-Object System.Collections.ArrayList
      $focused = $null
      try { $focused = $AE::FocusedElement } catch { }
      if ($null -ne $focused) {
        try { $password = [bool]$focused.Current.IsPassword } catch { $password = $true }
        $docs = New-Object System.Collections.ArrayList
        $node = $focused; $depth = 0
        while ($null -ne $node -and $depth -lt 400) {
          if ([System.Windows.Automation.Automation]::Compare($node, $top)) { $inside = $true; break }
          $parent = $null
          try { $parent = $RAW.GetParent($node) } catch { }
          try {
            if ($node.Current.ControlType -eq $DOC_TYPE) {
              if ($null -ne $parent -and $parent.Current.ClassName -eq "Chrome_RenderWidgetHostHWND") { $pageId = Id-Of $node }
              else { [void]$docs.Insert(0, (Value-Of $node)) }
            }
          } catch { }
          $node = $parent; $depth++
        }
        if ($null -ne $pageId) { foreach ($d in $docs) { [void]$frames.Add($d) } }
        try {
          $row = Task-Row ($focused.GetUpdatedCache($WEB_CACHE))
          $row.value = $null
          $row.frames = @(for ($i = 0; $i -lt $frames.Count; $i++) { $i })
        } catch { $row = $null }
      }
      $payload = @{ foreground = $fg; inside = $inside; password = $password; page = $pageId; frames = @($frames.ToArray()); element = $row; look = (Look-Payload $top $look) }
      Write-Output ("WEBFOCUS {0}" -f (To-B64 ($payload | ConvertTo-Json -Depth 7 -Compress)))
    }
    elseif ($cmd -eq "READBACK") {
      # M45f. What the element DOACT acted on last holds now: read back after a set, never logged.
      $v = $null
      if ($null -ne $script:acted) { $v = Value-Of $script:acted }
      if ($null -eq $v) { Write-Output "READBACK none" } else { Write-Output ("READBACK {0}" -f (To-B64 $v)) }
    }
    elseif ($cmd -eq "FOCUS") {
      # M44d. Before text is typed: the window in front, whether the focused element is inside the given window (one
      # of its descendants, walked up the raw view), and whether it is a password field. REPORTED; core judges.
      $h = [int64]$arg
      if ($h -eq 0) { throw "no target window" }
      $fg = ([VaUia]::GetForegroundWindow()).ToInt64()
      $win = Get-Target $arg
      $inside = 0
      $password = 0
      $row = "-"
      $focused = $null
      try { $focused = $AE::FocusedElement } catch { }
      if ($null -ne $focused) {
        try { if ([bool]$focused.Current.IsPassword) { $password = 1 } } catch { $password = 1 }
        $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
        $node = $focused
        $depth = 0
        while ($null -ne $node -and $depth -lt 64) {
          if ([System.Windows.Automation.Automation]::Compare($node, $win)) { $inside = 1; break }
          try { $node = $walker.GetParent($node) } catch { $node = $null }
          $depth++
        }
        # The element as a row, for the keys that depend on where the keyboard is (docs/keys-plan.md).
        try { $row = To-B64 (Task-Row ($focused.GetUpdatedCache($TASK_CACHE)) | ConvertTo-Json -Depth 5 -Compress) } catch { $row = "-" }
      }
      Write-Output ("FOCUS {0} {1} {2} {3}" -f $fg, $inside, $password, $row)
    }
    else {
      Write-Output ("ERR {0}" -f (To-B64 ("unknown command: " + $cmd)))
    }
  } catch {
    # CLASSIFIED, NOT ECHOED (M16.11). This used to emit the raw exception text, and live testing
    # produced a genuinely useless one straight into the user's face:
    #
    #   Exception calling "FindAll" with "2" argument(s): "Unrecognized error."
    #
    # That is COM noise. It is not this project's "surface the engine's own words" rule — that
    # rule exists where the engine's words HELP (Piper naming a missing voice file); "Unrecognized
    # error" tells a person nothing and reads as a crash. So failures become codes here and the
    # TypeScript side turns them into sentences.
    $m = $_.Exception.Message
    if ($m -match "no target window") { Write-Output "ERR no-target" }
    elseif ($m -match "that window is gone") { Write-Output "ERR window-gone" }
    else { Write-Output "ERR uia-failed" }
  }
}
`;

export interface WindowsElementsOptions {
  // This app's own top-level window handles. Needed because the command bar necessarily HOLDS
  // focus for the whole of a pointAt call, so "is the target still foreground" is always false —
  // the real question is whether focus has moved to a THIRD application.
  ownWindows: () => number[];
  // Of those, the ones a person opens and works in: the Voice Agent window. Focus on one of these
  // means they moved away, as for a third application (stillCurrent.ts, M39 live pass 2).
  userWindows?: () => number[];
  // The window the user was looking at, captured BEFORE the command bar took focus (M16.9).
  // Returning null means "whatever is in the foreground now", which is right only for a caller
  // that has not stolen focus.
  target: () => number | null;
  // M44 F13. The Voice Agent window was in front at the hotkey (core/task/targets.ts `startedInVoiceAgent`). The
  // target skips it (M16.11), so `frontApp` would name the app behind it; it names the Voice Agent instead.
  voiceAgentInFront?: () => boolean;
}

export class WindowsElements implements ElementSurface {
  private child: ChildProcessWithoutNullStreams | null = null;
  private scriptDir: string | null = null;
  private ready: Promise<void> | null = null;
  private buffer = "";
  // The host's replies, in order. A request that times out keeps its place (replyQueue.ts), so
  // its late reply is never handed to the next request.
  private readonly replies = new ReplyQueue();
  private disposed = false;

  constructor(private readonly options: WindowsElementsOptions) {}

  async probe(): Promise<WindowProbe> {
    const line = await this.send(`PROBE ${this.handle()}`, PROBE_TIMEOUT_MS);
    const parts = line.split(" ");
    if (parts[0] !== "PROBE") throw this.hostError(line);
    return {
      count: Number(parts[1] ?? 0),
      windowClass: decode(parts[2] ?? ""),
    };
  }

  // Capture the window the user is looking at, BEFORE this app's bar takes focus (M16.9). The
  // handle is held until the next snapshot; `target` in the options is what M16.9's wiring reads
  // it back through.
  async snapshotForeground(): Promise<number | null> {
    return (await this.snapshotForegroundWithFront()).target;
  }

  // M44 F11. The same snapshot, and the windows on screen passed over to reach it (`passed`), so a task can refuse
  // when the Voice Agent window was among them rather than run in the window behind it.
  async snapshotForegroundWithFront(): Promise<ForegroundSnapshot> {
    // Our own handles go with the request, so the host can refuse to name one of them.
    const own = this.options.ownWindows().filter((h) => Number.isSafeInteger(h) && h !== 0);
    return parseFgLine(await this.send(`FG ${own.length > 0 ? own.join(",") : "0"}`, PROBE_TIMEOUT_MS));
  }

  async verifyTarget(): Promise<TargetCheck> {
    const line = await this.send(`CHECK ${this.handle()}`, PROBE_TIMEOUT_MS);
    const parts = line.split(" ");
    if (parts[0] !== "CHECK") throw this.hostError(line);

    const foreground = Number(parts[1] ?? 0);
    const target = Number(this.options.target() ?? 0);
    const ours = this.options.ownWindows();
    const userOpened = this.options.userWindows?.() ?? [];

    return {
      // Current if focus is on the window we read, or on one of our own windows the call puts in
      // front (the bar, the overlay). Anything else, the Voice Agent window included, means the
      // user has moved away.
      stillCurrent: isStillCurrent({ foreground, target, ours, userOpened }),
      rect: {
        x: Number(parts[2] ?? 0),
        y: Number(parts[3] ?? 0),
        width: Number(parts[4] ?? 0),
        height: Number(parts[5] ?? 0),
      },
    };
  }

  async enumerate(): Promise<WindowElements> {
    const line = await this.send(`ENUM ${this.handle()}`, ENUM_TIMEOUT_MS);
    const parts = line.split(" ");
    if (parts[0] !== "ENUM") throw this.hostError(line);
    return parseWindow(decode(parts[1] ?? ""));
  }

  // Taskbar pointing. Null when there is no taskbar. A failure is thrown as the same refusal
  // class the window read uses; pointAt leaves the taskbar out rather than failing the call.
  async readTaskbar(): Promise<WindowElements | null> {
    const read = await readTaskbarThrough((command) => this.send(command, ENUM_TIMEOUT_MS));
    if (read.taskbar === undefined) {
      console.log("[pointing] taskbar not read");
      throw this.hostError(read.line);
    }
    const { taskbar } = read;
    const how =
      read.fallback === "used"
        ? " (through its content window)"
        : read.fallback === "not needed"
          ? ""
          : ` (its nested windows: ${read.fallback})`;
    console.log(taskbar === null ? "[pointing] no taskbar" : `[pointing] taskbar: ${taskbar.elements.length} controls${how}`);
    return taskbar;
  }

  // M39i (live finding F6). What is inside the chosen control: its text and images, as one rect.
  // Null when there is nothing (or the control is not found again). A host failure is thrown as
  // the usual refusal class; pointAt treats it as nothing inside.
  async readInner(control: InnerQuery): Promise<NativeRect | null> {
    const query = Buffer.from(
      JSON.stringify({ name: control.name, x: control.rect.x, y: control.rect.y, width: control.rect.width, height: control.rect.height }),
      "utf8",
    ).toString("base64");
    const line = await this.send(`INNER ${this.handle()} ${query}`, PROBE_TIMEOUT_MS);
    const inner = parseInnerLine(line);
    if (inner === undefined) throw this.hostError(line);
    return inner;
  }

  // M43b. The page in the window snapshotted at the hotkey. With no snapshot the host would read
  // whatever is in front, and by now that is this app's own bar (an Electron window, so a page the
  // host can read): refused instead, with the no-target sentence.
  async readPage(cap: number): Promise<PageRead> {
    if (this.options.target() === null) throw this.hostError("ERR no-target");
    const line = await this.send(`PAGETEXT ${this.handle()} ${Math.max(1, Math.floor(cap))}`, PAGE_TIMEOUT_MS);
    const page = parsePageLine(line);
    if (page === undefined) throw this.hostError(line);
    return page;
  }

  // M43c. The file selected in the window snapshotted at the hotkey, refused without a snapshot for the
  // same reason as readPage (by now the window in front is this app's own bar).
  async selectedFile(): Promise<FileSelection> {
    if (this.options.target() === null) throw this.hostError("ERR no-target");
    const line = await this.send(`EXPLORERSEL ${this.handle()}`, SELECTION_TIMEOUT_MS);
    const selection = parseExplorerLine(line);
    if (selection === undefined) throw this.hostError(line);
    return selection;
  }

  // M43c. The kind of the snapshotted window; "other" with no snapshot (nothing to choose a reader for).
  async frontKind(): Promise<FrontKind> {
    if (this.options.target() === null) return "other";
    const line = await this.send(`FRONTKIND ${this.handle()}`, PROBE_TIMEOUT_MS);
    const kind = parseFrontKindLine(line);
    if (kind === undefined) throw this.hostError(line);
    return kind;
  }

  // M44 F8. What the snapshotted window's program says about itself; null with no snapshot (no app to name).
  async frontApp(): Promise<FrontAppFacts | null> {
    // F13 (her R.7): with the Voice Agent window in front, the answer named Claude, the window behind it.
    if (this.options.voiceAgentInFront?.() === true) return VOICE_AGENT_FACTS;
    if (this.options.target() === null) return null;
    const line = await this.send(`FRONTAPP ${this.handle()}`, PROBE_TIMEOUT_MS);
    const facts = parseFrontAppLine(line);
    if (facts === undefined) throw this.hostError(line);
    return facts;
  }

  // M43c part 2. A file picked in the open-file dialog: no window, so no snapshot is needed. A reply about any
  // other path, or in any other shape, is refused as unreadable.
  async fileAt(path: string): Promise<FileSelection> {
    const line = await this.send(`FILEFACTS ${Buffer.from(path, "utf8").toString("base64")}`, SELECTION_TIMEOUT_MS);
    const facts = parseSelectionFacts(line);
    if (facts === undefined || facts === "not-explorer" || facts.how !== "chosen") throw this.hostError(line);
    return judgeSelection(facts);
  }

  // --- M44d, "Do it" (core/task/act.ts). Main-only: the task's reader and hands call these, never a tool. ---

  // A task's read of a window: every on-screen control with its actions and states, in one host call.
  async readTaskWindow(handle: number): Promise<TaskWindowRaw> {
    const line = await this.send(`TASKENUM ${handle}`, ENUM_TIMEOUT_MS);
    const parts = line.split(" ");
    if (parts[0] !== "TASKENUM") throw this.hostError(line);
    return parseTaskWindow(decode(parts[1] ?? ""));
  }

  // What Windows says about a window (core/task/targets.ts judges it).
  // M44e. The window in front and its root owner (core/task/follow.ts).
  async taskFront(): Promise<Front> {
    const line = await this.send("TASKFRONT 0", PROBE_TIMEOUT_MS);
    const front = parseTaskFrontLine(line);
    if (front === undefined) throw this.hostError(line);
    return front;
  }

  // M45d. The windows on screen, top first (core/task/open.ts).
  async openWindows(): Promise<OpenWindow[]> {
    const line = await this.send("TASKWINDOWS 0", ACT_TIMEOUT_MS);
    const windows = parseOpenWindowsLine(line);
    if (windows === undefined) throw this.hostError(line);
    return windows;
  }

  // M45d. Where the web page is in a browser's window, or null when it can't be found.
  async pageRect(handle: number): Promise<NativeRect | null> {
    try {
      return parsePageRectLine(await this.send(`PAGERECT ${handle}`, ACT_TIMEOUT_MS));
    } catch {
      return null;
    }
  }

  // M44e. Where a window is now (the host's CHECK), or null when it cannot be read.
  async windowRect(handle: number): Promise<NativeRect | null> {
    try {
      return parseCheckRect(await this.send(`CHECK ${handle}`, PROBE_TIMEOUT_MS));
    } catch {
      return null;
    }
  }

  async targetFacts(handle: number): Promise<TargetFacts> {
    const line = await this.send(`TARGETFACTS ${handle}`, PROBE_TIMEOUT_MS);
    const facts = parseTargetFactsLine(line);
    if (facts === undefined) throw this.hostError(line);
    return facts;
  }

  // Every control of this type in the window, for core's judgeFind. The host keeps them for the DOACT that follows.
  async findForAct(handle: number, controlType: string): Promise<FindReply> {
    const query = Buffer.from(JSON.stringify({ controlType }), "utf8").toString("base64");
    const line = await this.send(`FIND ${handle} ${query}`, ACT_TIMEOUT_MS);
    const reply = parseFindLine(line);
    if (reply === undefined) throw this.hostError(line);
    return reply;
  }

  // Act on the element the last FIND reported at `index`. The text of a set crosses as base64 and is never logged.
  async doAct(index: number, request: HostRequest): Promise<DoActResult> {
    const payload = Buffer.from(
      JSON.stringify({
        action: request.action,
        open: request.action === "expand" ? request.open : false,
        text: request.action === "value" ? request.text : "",
      }),
      "utf8",
    ).toString("base64");
    const line = await this.send(`DOACT ${index} ${payload}`, ACT_TIMEOUT_MS);
    const result = parseDoActLine(line);
    if (result === undefined) throw this.hostError(line);
    return result;
  }

  // --- M45f, a page in a browser without the extension (core/web/plainPages.ts). Main-only, as above. ---

  async webLook(handle: number): Promise<BrowserLook> {
    const line = await this.send(`WEBLOOK ${handle}`, ACT_TIMEOUT_MS);
    const look = parseWebLookLine(line);
    if (look === undefined) throw this.hostError(line);
    return look;
  }

  // That page's on-screen controls, or null when it is no longer one in the window.
  async webRead(handle: number, page: string): Promise<PlainRead | null> {
    const line = await this.send(`WEBENUM ${handle} ${encodeQuery({ page })}`, ENUM_TIMEOUT_MS);
    const read = parseWebEnumLine(line);
    if (read === undefined) throw this.hostError(line);
    return read;
  }

  async webFind(handle: number, query: { controlType: string; page: string; all: boolean }): Promise<PlainFind> {
    const line = await this.send(`WEBFIND ${handle} ${encodeQuery(query)}`, ACT_TIMEOUT_MS);
    const found = parseWebFindLine(line);
    if (found === undefined) throw this.hostError(line);
    return found;
  }

  async webFocus(handle: number, page: string): Promise<PlainFocus> {
    const line = await this.send(`WEBFOCUS ${handle} ${encodeQuery({ page })}`, ACT_TIMEOUT_MS);
    const focus = parseWebFocusLine(line);
    if (focus === undefined) throw this.hostError(line);
    return focus;
  }

  // What the element acted on last holds now. Never logged.
  async readBack(): Promise<string | null> {
    const line = await this.send("READBACK 0", PROBE_TIMEOUT_MS);
    const value = parseReadBackLine(line);
    if (value === undefined) throw this.hostError(line);
    return value;
  }

  // Where the focus is, before text is typed (core's judgeFocus).
  async focusIn(handle: number): Promise<FocusReply> {
    const line = await this.send(`FOCUS ${handle}`, PROBE_TIMEOUT_MS);
    const reply = parseFocusLine(line);
    if (reply === undefined) throw this.hostError(line);
    return reply;
  }

  dispose(): void {
    this.disposed = true;
    this.child?.stdin.end();
    this.child?.kill();
    this.child = null;
    this.ready = null;
    if (this.scriptDir) {
      try {
        rmSync(this.scriptDir, { recursive: true, force: true });
      } catch {
        // A temp file we could not remove is not worth failing shutdown over.
      }
      this.scriptDir = null;
    }
  }

  private handle(): string {
    return String(this.options.target() ?? 0);
  }

  // Every failure the HOST reports becomes an `unreadable` refusal, not a crash. From the user's
  // side "that window is gone" and "this build cannot read windows" want the same thing said:
  // the controls could not be read, click it yourself.
  // Host failures become one of a small vocabulary of sentences. NOTHING THE HOST SAYS IS PASTED
  // INTO THE UI (M16.11): a raw COM message reached a user once — `Exception calling "FindAll"
  // with "2" argument(s): "Unrecognized error."` — which reads as a crash and tells them nothing
  // they can act on. Every other refusal in this milestone is a designed sentence; this one was
  // the exception and should not have been.
  //
  // Unrecognised codes fall through to the same honest sentence rather than being echoed, so a
  // future host change cannot leak engine text by default.
  private hostError(line: string): ElementNotFoundError {
    const code = line.startsWith("ERR ") ? line.slice(4).trim() : "";

    if (code === "no-target") {
      return new ElementNotFoundError(
        "unreadable",
        "I couldn't tell which window you were looking at — click the one you mean and ask again.",
      );
    }
    if (code === "window-gone") {
      return new ElementNotFoundError(
        "unreadable",
        "That window closed while I was reading it — ask me again and I'll look at what's in front now.",
      );
    }
    // M43c. Explorer answered, but no tab or desktop view could be matched to the snapshotted window.
    if (code === "explorer-unreadable") {
      return new ElementNotFoundError("unreadable", "I couldn't read File Explorer just then. Ask me again.");
    }
    return new ElementNotFoundError(
      "unreadable",
      "I couldn't read that window's controls just then. Ask me again — it usually works on a second try.",
    );
  }

  private async send(command: string, timeoutMs: number): Promise<string> {
    await this.ensureStarted();
    const child = this.child;
    if (!child || this.disposed) {
      throw new ElementNotFoundError("unreadable", "The window reader is not running.");
    }

    const reply = this.replies.next(timeoutMs, () => {
      // The command's verb only: an ENUM's handle or FG's list says nothing worth logging.
      console.log(`[pointing] reader: ${command.split(" ")[0]} took over ${timeoutMs} ms`);
      return new ElementNotFoundError("unreadable", "Reading that window's controls took too long.");
    });
    child.stdin.write(`${command}\n`);
    return reply;
  }

  // Lazy: spawned on first use, not at construction, so an install where pointing is configured
  // but never triggered never pays the startup cost or holds a process open for nothing.
  private ensureStarted(): Promise<void> {
    if (this.ready) return this.ready;

    this.ready = new Promise<void>((resolve, reject) => {
      // Written fresh per host, and removed on dispose. A stable path would be shared between
      // two running copies of the app, which is a race for no benefit.
      this.scriptDir = mkdtempSync(join(tmpdir(), "va-uia-"));
      const scriptPath = join(this.scriptDir, "host.ps1");
      writeFileSync(scriptPath, HOST_SCRIPT, "utf8");

      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
        { stdio: "pipe", windowsHide: true },
      );
      this.child = child;

      // The first line the host writes is READY, and it is owed to this wait.
      const greeting = this.replies.next(
        STARTUP_TIMEOUT_MS,
        () => new ElementNotFoundError("unreadable", "The window reader did not start in time."),
      );
      greeting.then(
        (line) => {
          if (line === "READY") resolve();
          else
            reject(
              new ElementNotFoundError(
                "unreadable",
                `The window reader did not start cleanly: ${line}`,
              ),
            );
        },
        reject,
      );

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => this.onData(chunk));
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", () => {
        // Diagnostic only. A real failure surfaces as a rejected request or an ERR line; stderr
        // noise must never take down a live session.
      });
      // A write to a host that has died (at dispose, or mid-use) can fail with EPIPE, and with no
      // listener that error is thrown and takes the app down. The pointer watcher's did, 1 quit in
      // 5 (scripts/pointer-watcher-dispose-recon.ts). Here it was NOT reproduced in 60 cycles
      // (scripts/host-dispose-recon.ts, 2026-12-13): a guard, not a proven fix. The death itself is
      // reported by the exit handler below.
      child.stdin.on("error", () => {});

      child.on("error", (error) => {
        reject(
          new ElementNotFoundError(
            "unreadable",
            `Could not start the window reader: ${error.message}`,
          ),
        );
      });

      // M14's Piper lesson: a warm helper that has died must not leave callers waiting on a line
      // that will never come, and the next call must respawn rather than write into a dead pipe.
      child.on("exit", () => {
        this.replies.failAll(
          new ElementNotFoundError("unreadable", "The window reader stopped unexpectedly."),
        );
        this.child = null;
        this.ready = null;
      });

      // Nothing is written to stdin here. With `-File` the script is already loaded, and stdin
      // belongs entirely to the command protocol — which is the whole point of the change.
    });

    return this.ready;
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let index: number;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, "");
      this.buffer = this.buffer.slice(index + 1);
      if (line.length === 0) continue;
      this.replies.deliver(line);
    }
  }
}

function decode(b64: string): string {
  try {
    return Buffer.from(b64, "base64").toString("utf8");
  } catch {
    return "";
  }
}

// Read the taskbar, and if it reads EMPTY, read it again through its content window (taskbar
// finding 3.2). After Start or Search opens, Shell_TrayWnd's own tree has nothing in it, once for
// 241 s, while its child DesktopWindowContentBridge still reads every button at the same rects
// (scripts/taskbar-watch.ps1, 2026-12-07). Only on empty: the full read is the one measured and
// live-run since the taskbar was added, and it also carries four panes the child does not.
//
// The second read is used only when it HAS elements; otherwise the first, empty read is returned,
// and pointAt says the taskbar can't be read just now. A failed or unexpected second reply is
// treated the same way, so the fallback can only ever add buttons, never break the read.
// `line` is the reply behind an undefined taskbar, for the caller's error. `fallback` says which
// way the second read went, for the console: R.3's first try ended "0 controls" with no way to
// tell a second read that found nothing from one that found an empty window.
export type TrayFallback = "not needed" | "used" | "none" | "empty" | "failed";

export async function readTaskbarThrough(
  ask: (command: string) => Promise<string>,
): Promise<{ taskbar: WindowElements | null | undefined; fallback: TrayFallback; line: string }> {
  const line = await ask("TRAY");
  const taskbar = parseTrayLine(line);
  if (taskbar === undefined || taskbar === null || taskbar.elements.length > 0) {
    return { taskbar, fallback: "not needed", line };
  }
  let content: WindowElements | null | undefined;
  try {
    content = parseTrayLine(await ask("TRAYKID"));
  } catch {
    return { taskbar, fallback: "failed", line };
  }
  if (content === undefined) return { taskbar, fallback: "failed", line };
  if (content === null) return { taskbar, fallback: "none", line };
  if (content.elements.length === 0) return { taskbar, fallback: "empty", line };
  return { taskbar: content, fallback: "used", line };
}

// One TRAY reply: the taskbar, null for "TRAY none", or undefined for anything else (an ERR line,
// or a reply to some other command), which the caller turns into a refusal. Pure, so the three
// shapes are tested from literal lines.
// M39i. The INNER reply: a rect, null for "none", undefined for anything that is not an INNER reply
// (an ERR line). A rect with a non-positive size is "none".
// M43b. The host's PAGETEXT reply, or undefined for anything else (an ERR line, a timeout's late
// reply to another command, a malformed line): the caller then refuses with a host sentence. Split
// on single spaces so an empty text or address keeps its place ("PAGETEXT 12 0  <address>").
export function parsePageLine(line: string): PageRead | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "PAGETEXT") return undefined;
  if (parts[1] === "none") {
    const why = parts[2];
    const waitedMs = Number(parts[3]);
    if ((why !== "no-page" && why !== "not-ready") || parts.length !== 4 || !Number.isInteger(waitedMs) || waitedMs < 0) {
      return undefined;
    }
    return { kind: "none", why, waitedMs };
  }
  if (parts.length < 3 || parts.length > 5) return undefined;
  const waitedMs = Number(parts[1]);
  const cut = parts[2];
  const text = parts[3] ?? "";
  const address = parts[4] ?? "";
  if (!Number.isInteger(waitedMs) || waitedMs < 0 || (cut !== "0" && cut !== "1")) return undefined;
  if (!isBase64(text) || !isBase64(address)) return undefined;
  return { kind: "page", text: decode(text), address: decode(address), truncated: cut === "1", waitedMs };
}

// M43c. The host's EXPLORERSEL reply as what was seen, or undefined for anything else (an ERR line, a late
// reply to another command, a malformed line), which the caller turns into a refusal. Strict: whole numbers,
// base64 for the path (empty when nothing or several were selected, so split on single spaces keeps its
// place), and `how` one of the three the host writes. `parseExplorerLine` then hands it to the judge.
const SELECTION_HOW = ["tab-top", "single-tab", "desktop", "chosen"] as const;
export function parseSelectionFacts(line: string): SelectionFacts | "not-explorer" | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "EXPLORERSEL") return undefined;
  if (parts[1] === "none") return parts[2] === "not-explorer" && parts.length === 3 ? "not-explorer" : undefined;
  if (parts[1] !== "seen" || parts.length !== 8) return undefined;
  const how = SELECTION_HOW.find((way) => way === parts[2]);
  const [count, regular, attributes, bytes] = [parts[3], parts[5], parts[6], parts[7]].map(Number);
  const path = parts[4] ?? "";
  const whole = (n: number | undefined): n is number => n !== undefined && Number.isSafeInteger(n) && n >= 0;
  if (how === undefined || !whole(count) || !whole(attributes) || !whole(bytes) || (regular !== 0 && regular !== 1) || !isBase64(path)) {
    return undefined;
  }
  return { how, count, path: decode(path), regularFile: regular === 1, attributes, bytes };
}

export function parseExplorerLine(line: string): FileSelection | undefined {
  const facts = parseSelectionFacts(line);
  if (facts === undefined) return undefined;
  return facts === "not-explorer" ? { kind: "none", why: "not-explorer" } : judgeSelection(facts);
}

const FRONT_KINDS = ["browser", "explorer", "desktop", "other"] as const;
export function parseFrontKindLine(line: string): FrontKind | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "FRONTKIND" || parts.length !== 2) return undefined;
  return FRONT_KINDS.find((kind) => kind === parts[1]);
}

// M44 F8. "FRONTAPP" and six fields, each base64 or "-" (empty). Anything else is refused as unreadable.
export interface ForegroundSnapshot {
  // The window she is looking at, the app's own skipped; null when none.
  target: number | null;
  // The windows on screen (visible, not minimized) passed over to reach the target, top first: all the app's own.
  // Empty when the window in front was the target, or when not read.
  passed: readonly number[];
}

function handleOrNull(part: string | undefined): number | null {
  if (part === undefined || !/^\d+$/.test(part)) return null;
  const handle = Number(part);
  return Number.isSafeInteger(handle) && handle !== 0 ? handle : null;
}

// The host's "FG <target> <passed>". Anything else is no snapshot at all; a part that is not a handle is dropped.
export function parseFgLine(line: string): ForegroundSnapshot {
  const parts = line.trim().split(" ");
  if (parts[0] !== "FG") return { target: null, passed: [] };
  const passed = (parts[2] ?? "-")
    .split(",")
    .map(handleOrNull)
    .filter((handle): handle is number => handle !== null);
  return { target: handleOrNull(parts[1]), passed };
}

export function parseFrontAppLine(line: string): FrontAppFacts | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "FRONTAPP" || parts.length !== 7) return undefined;
  const fields: string[] = [];
  for (const part of parts.slice(1)) {
    if (part === "-") fields.push("");
    else if (part.length > 0 && isBase64(part)) fields.push(Buffer.from(part, "base64").toString("utf8"));
    else return undefined;
  }
  const [process = "", description = "", product = "", hostedProcess = "", hostedDescription = "", hostedProduct = ""] = fields;
  const hosted =
    hostedProcess === "" && hostedDescription === "" && hostedProduct === ""
      ? null
      : { process: hostedProcess, description: hostedDescription, product: hostedProduct };
  return { own: { process, description, product }, hosted };
}

function isBase64(value: string): boolean {
  return value.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value);
}

export function parseInnerLine(line: string): NativeRect | null | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "INNER") return undefined;
  if (parts[1] === "none") return null;
  const [x, y, width, height] = parts.slice(1, 5).map(Number);
  if ([x, y, width, height].some((v) => v === undefined || !Number.isFinite(v))) return undefined;
  if (width! <= 0 || height! <= 0) return null;
  return { x: x!, y: y!, width: width!, height: height! };
}

export function parseTrayLine(line: string): WindowElements | null | undefined {
  if (line === "TRAY none") return null;
  if (!line.startsWith("TRAY ")) return undefined;
  return parseWindow(decode(line.slice(5).trim()));
}

// THE PARSING IS SEPARATED FROM THE TRANSPORT ON PURPOSE — M13's lesson, applied again. The
// spawn is live-only; this is ordinary branching that decides what the app believes about a
// window, so it is exported and tested against literal payloads rather than waiting for a real
// desktop to produce a malformed one.
export function parseWindow(json: string): WindowElements {
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    throw new ElementNotFoundError(
      "unreadable",
      "I couldn't make sense of what that window reported.",
    );
  }
  if (typeof payload !== "object" || payload === null) {
    throw new ElementNotFoundError(
      "unreadable",
      "I couldn't make sense of what that window reported.",
    );
  }

  const record = payload as Record<string, unknown>;
  return {
    windowTitle: asString(record["windowTitle"]),
    windowClass: asString(record["windowClass"]),
    windowRect: asRect(record["windowRect"]),
    elements: Array.isArray(record["elements"])
      ? record["elements"].map(asElement)
      : [],
  };
}

function asElement(raw: unknown): UiElement {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    controlType: asString(r["controlType"]),
    name: asString(r["name"]),
    rect: asRect(r["rect"]),
    enabled: r["enabled"] !== false,
    offscreen: r["offscreen"] === true,
    focusable: r["focusable"] === true,
    automationId: asString(r["automationId"]),
  };
}

function asRect(raw: unknown): NativeRect {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    x: asNumber(r["x"]),
    y: asNumber(r["y"]),
    width: asNumber(r["width"]),
    height: asNumber(r["height"]),
  };
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

// --- M44d parsers. Pure and exported, so every reply shape is tested from literal lines (M13's lesson, as above). ---

export interface TaskWindowRaw {
  windowTitle: string;
  windowClass: string;
  windowRect: NativeRect;
  elements: TaskElement[];
}

// A list the host wrote as an array; a lone string (PowerShell's JSON can flatten a one-item array) is one item.
function asStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((item): item is string => typeof item === "string");
  return typeof raw === "string" ? [raw] : [];
}

function asStates(raw: unknown): Record<string, string> {
  const states: Record<string, string> = {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return states;
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") states[key] = value;
  return states;
}

// An older Windows dialog's push button (docs/dialogs-plan.md). UI Automation gives it as a Pane that can do nothing; its own
// window's class and kind say what it is. Only 0 and 1 are push buttons: an app's button that draws itself (11) may be a
// tick, and looks no different, so it stays one she clicks.
export function oldButton(row: { controlType: string; actions: readonly string[]; own?: unknown }): boolean {
  if (row.controlType !== "Pane" || row.actions.length > 0) return false;
  const own = (typeof row.own === "object" && row.own !== null ? row.own : {}) as Record<string, unknown>;
  return own["cls"] === "Button" && (own["kind"] === 0 || own["kind"] === 1);
}

function asTaskElement(raw: unknown): TaskElement {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const element = asElement(raw);
  const actions = asStringList(r["actions"]);
  const old = oldButton({ controlType: element.controlType, actions, own: r["own"] });
  return {
    ...element,
    ...(old ? { controlType: "Button" } : {}),
    actions: old ? ["invoke"] : actions,
    states: asStates(r["states"]),
    // A password flag that is not plainly false is true: text is never set or typed into an unknown field.
    password: r["password"] !== false,
  };
}

function rawList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  return typeof raw === "object" && raw !== null ? [raw] : [];
}

export function parseTaskWindow(json: string): TaskWindowRaw {
  const window = parseWindow(json);
  const record = JSON.parse(json) as Record<string, unknown>;
  return { ...window, elements: rawList(record["elements"]).map(asTaskElement) };
}

const WHOLE = /^-?\d+$/;

export function parseTargetFactsLine(line: string): TargetFacts | undefined {
  // NOT trimmed: an executable that cannot be read is the empty string, so the line ENDS in a space and the last
  // field is empty. Trimming dropped it, and every such window read as unreadable (found by this file's test).
  const parts = line.replace(/^\s+/, "").split(" ");
  if (parts[0] !== "TARGETFACTS" || parts.length !== 7) return undefined;
  const [pid, integrity, ownIntegrity] = parts.slice(1, 4);
  if (![pid, integrity, ownIntegrity].every((part) => part !== undefined && WHOLE.test(part))) return undefined;
  const [className, processName, image] = parts.slice(4, 7);
  if (![className, processName, image].every((part) => part !== undefined && isBase64(part))) return undefined;
  return {
    pid: Number(pid),
    integrity: Number(integrity),
    ownIntegrity: Number(ownIntegrity),
    className: decode(className!),
    processName: decode(processName!),
    image: decode(image!),
  };
}

// M44e. "TASKFRONT <window in front> <its root owner>".
export function parseTaskFrontLine(line: string): Front | undefined {
  const match = /^TASKFRONT (\d+) (\d+)$/.exec(line.trim());
  if (match === null) return undefined;
  return { handle: Number(match[1]), rootOwner: Number(match[2]) };
}

// M45d. "TASKWINDOWS <base64 json>". An entry that is not whole is left out.
export function parseOpenWindowsLine(line: string): OpenWindow[] | undefined {
  const match = /^TASKWINDOWS ([A-Za-z0-9+/]+=*)$/.exec(line.trim());
  if (match === null) return undefined;
  const { windows } = JSON.parse(decode(match[1]!)) as { windows?: unknown };
  return rawList(windows).flatMap((raw): OpenWindow[] => {
    const { handle, pid, title, image, rect } = raw as Record<string, unknown>;
    if (typeof handle !== "number" || typeof pid !== "number" || typeof title !== "string") return [];
    return [{ handle, pid, title, image: typeof image === "string" ? image : "", rect: asRect(rect) }];
  });
}

// M45d. "PAGERECT <x> <y> <width> <height>", or null ("PAGERECT none", and any other line).
export function parsePageRectLine(line: string): NativeRect | null {
  const match = /^PAGERECT (-?\d+) (-?\d+) (\d+) (\d+)$/.exec(line.trim());
  if (match === null) return null;
  const [x, y, width, height] = match.slice(1).map(Number) as [number, number, number, number];
  return { x, y, width, height };
}

// M44e. "CHECK <window in front> <x> <y> <width> <height>": the window's rect, or null.
export function parseCheckRect(line: string): NativeRect | null {
  const parts = line.trim().split(" ");
  if (parts[0] !== "CHECK" || parts.length !== 6 || !parts.slice(1).every((part) => WHOLE.test(part))) return null;
  const [x, y, width, height] = parts.slice(2).map(Number) as [number, number, number, number];
  return { x, y, width, height };
}

export function parseFindLine(line: string): FindReply | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "FIND" || parts.length !== 3 || !WHOLE.test(parts[1] ?? "") || !isBase64(parts[2] ?? "")) return undefined;
  let payload: unknown;
  try {
    payload = JSON.parse(decode(parts[2]!));
  } catch {
    return undefined;
  }
  if (typeof payload !== "object" || payload === null) return undefined;
  const record = payload as Record<string, unknown>;
  const found = rawList(record["found"]).map((raw): FoundElement => {
    const element = asTaskElement(raw);
    const readOnly = element.states["readOnly"];
    return {
      name: element.name,
      controlType: element.controlType,
      automationId: element.automationId,
      rect: element.rect,
      enabled: element.enabled,
      password: element.password,
      readOnly: readOnly === "True" ? true : readOnly === "False" ? false : null,
      actions: element.actions,
    };
  });
  return { foreground: Number(parts[1]), windowRect: asRect(record["windowRect"]), found };
}

export type DoActResult = "ok" | "late" | "unsupported" | "disabled" | "none" | "failed" | "stale" | "not-front";
const DOACT_RESULTS: readonly DoActResult[] = ["ok", "late", "unsupported", "disabled", "none", "failed", "stale", "not-front"];

export function parseDoActLine(line: string): DoActResult | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "DOACT" || parts.length !== 2) return undefined;
  return DOACT_RESULTS.find((result) => result === parts[1]);
}

export function parseFocusLine(line: string): FocusReply | undefined {
  const parts = line.trim().split(" ");
  if (parts[0] !== "FOCUS" || parts.length !== 5 || !WHOLE.test(parts[1] ?? "")) return undefined;
  const [inside, password] = [parts[2], parts[3]];
  if ((inside !== "0" && inside !== "1") || (password !== "0" && password !== "1")) return undefined;
  const row = parts[4] === "-" ? undefined : jsonOf(parts[4]!);
  return { foreground: Number(parts[1]), inside: inside === "1", password: password === "1", element: row === undefined ? null : asTaskElement(row) };
}

// --- M45f parsers: a browser's window and its page, for the UI Automation tier (core/web/plain.ts). Pure, as above. ---

function encodeQuery(query: Readonly<Record<string, string | boolean>>): string {
  return Buffer.from(JSON.stringify(query), "utf8").toString("base64");
}

function asObject(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function jsonOf(b64: string): Record<string, unknown> | undefined {
  if (!isBase64(b64)) return undefined;
  try {
    const parsed: unknown = JSON.parse(decode(b64));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

// A frame's address: a string, or null for none (PowerShell writes null, or leaves it out).
function asAddresses(raw: unknown): (string | null)[] {
  return rawListOrStrings(raw).map((entry) => (typeof entry === "string" ? entry : null));
}

// A list that may hold strings and nulls (rawList keeps objects only).
function rawListOrStrings(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  return raw === undefined || raw === null ? [] : [raw];
}

function asPlaces(raw: unknown): number[] {
  return rawListOrStrings(raw).filter((entry): entry is number => typeof entry === "number" && Number.isInteger(entry) && entry >= 0);
}

function asPlainElement(raw: unknown): PlainElement {
  const r = asObject(raw);
  return { ...asTaskElement(raw), value: typeof r["value"] === "string" ? r["value"] : null, frames: asPlaces(r["frames"]) };
}

export function asBrowserLook(raw: unknown): BrowserLook {
  const r = asObject(raw);
  return {
    foreground: asNumber(r["foreground"]),
    windowRect: asRect(r["windowRect"]),
    name: typeof r["name"] === "string" ? r["name"] : null,
    tabs: rawList(r["tabs"]).flatMap((entry) => {
      const tab = asObject(entry);
      return typeof tab["id"] === "string" && tab["id"].length > 0 ? [{ id: tab["id"], selected: tab["selected"] === true }] : [];
    }),
    pages: rawList(r["pages"]).flatMap((entry) => {
      const page = asObject(entry);
      if (typeof page["id"] !== "string" || page["id"].length === 0) return [];
      return [{ id: page["id"], address: typeof page["address"] === "string" ? page["address"] : null, title: asString(page["title"]), rect: asRect(page["rect"]) }];
    }),
    // Anything but a plain false says a dialog may be up: nothing is acted on under one.
    asking: r["asking"] !== false,
  };
}

export function parseWebLookLine(line: string): BrowserLook | undefined {
  const match = /^WEBLOOK (\S+)$/.exec(line.trim());
  const payload = match === null ? undefined : jsonOf(match[1]!);
  return payload === undefined ? undefined : asBrowserLook(payload);
}

export function parseWebEnumLine(line: string): PlainRead | null | undefined {
  const trimmed = line.trim();
  if (trimmed === "WEBENUM gone") return null;
  const match = /^WEBENUM (\S+)$/.exec(trimmed);
  const payload = match === null ? undefined : jsonOf(match[1]!);
  if (payload === undefined) return undefined;
  return { frames: asAddresses(payload["frames"]), elements: rawList(payload["elements"]).map(asPlainElement) };
}

export function parseWebFindLine(line: string): PlainFind | undefined {
  const match = /^WEBFIND (\d+) (\S+)$/.exec(line.trim());
  const payload = match === null ? undefined : jsonOf(match[2]!);
  if (payload === undefined) return undefined;
  const elements = rawList(payload["found"]).map(asPlainElement);
  return {
    foreground: Number(match![1]),
    windowRect: asRect(payload["windowRect"]),
    // judgeFind's own view of each; core/web/plainPages.ts builds the rows it judges from `elements`.
    found: elements.map((element) => {
      const readOnly = element.states["readOnly"];
      return {
        name: element.name, controlType: element.controlType, automationId: element.automationId, rect: element.rect, enabled: element.enabled,
        password: element.password, readOnly: readOnly === "True" ? true : readOnly === "False" ? false : null, actions: element.actions,
      };
    }),
    look: asBrowserLook(payload["look"]),
    frames: asAddresses(payload["frames"]),
    elements,
  };
}

export function parseWebFocusLine(line: string): PlainFocus | undefined {
  const match = /^WEBFOCUS (\S+)$/.exec(line.trim());
  const payload = match === null ? undefined : jsonOf(match[1]!);
  if (payload === undefined) return undefined;
  return {
    foreground: asNumber(payload["foreground"]),
    inside: payload["inside"] === true,
    // A password flag that is not plainly false is true, as for a control.
    password: payload["password"] !== false,
    page: typeof payload["page"] === "string" && payload["page"].length > 0 ? payload["page"] : null,
    frames: asAddresses(payload["frames"]),
    element: payload["element"] === null || payload["element"] === undefined ? null : asPlainElement(payload["element"]),
    look: asBrowserLook(payload["look"]),
  };
}

export function parseReadBackLine(line: string): string | null | undefined {
  const trimmed = line.trim();
  if (trimmed === "READBACK none") return null;
  // An empty field: the line ends after the word, once trimmed.
  const match = /^READBACK ?(\S*)$/.exec(trimmed);
  if (match === null || !isBase64(match[1]!)) return undefined;
  return decode(match[1]!);
}
