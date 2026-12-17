# M44a recon: what happens when UI Automation ACTS on a control, and when keys are sent (docs/M44-plan.md).
#
# !! THIS ONE ACTS ON YOUR DESKTOP. RUN IT ONLY WHEN SEJAL ASKS FOR IT. !!
# It invokes, expands, toggles and selects real controls, sets text in a real field, and sends real keys (Escape,
# Ctrl+Z and a few typed characters) through SendInput, in ONE app you choose and bring to the front:
#   -App notepad    an EMPTY, UNTITLED Notepad (it refuses any other: nothing is typed into a file of yours). It opens
#                   the View menu, turns Word wrap over and back (leaving it as found), presses Escape, types
#                   "M44 recon" into the empty document and undoes it with Ctrl+Z, and sets the text with SetValue,
#                   then clears it. Close that Notepad afterwards with "Don't save".
#   -App settings   Windows Settings. It selects another page in the left list and then the one you were on, and
#                   sets "dark" in the search box and clears it. It turns NOTHING on or off: no toggle is touched.
#   -Elevated <hwnd>  (optional, with -App notepad) also tries ONE harmless act (expand View, then Escape) on a Notepad
#                   you started with "Run as administrator", and records how Windows refuses it.
# Without -IAgree it only prints these steps and exits. With it, it counts down 5 s for you to bring the app forward,
# then checks before EVERY act that the window in front is still that app's window, and stops at once if it is not
# (so a stray act can never land in another program). It never ticks a checklist box.
#
# What it records for each act:
#   - which patterns the control offered, and which was used;
#   - whether the call returned, and if not, the exception's TYPE (never its message);
#   - how long the call took, and how long until the window settled: its control count and title unchanged for
#     300 ms, polled every 100 ms, up to 3 s (M44's settle bound comes from these numbers);
#   - whether a menu's items appear in the window's own tree, or in a separate popup window (and its class): the
#     engine reads the window in front each round, and must know where a menu goes;
#   - for typed and set text: whether it arrived, read back as equal or not (the text itself is never printed);
#   - for keys: SendInput's count, and whether the window changed;
#   - failure shapes: a disabled control invoked (if the window has one), and the elevated window.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-act-recon.ps1 -App notepad|settings [-IAgree] [-Elevated <hwnd>]

param([ValidateSet("notepad", "settings")][string]$App = "notepad", [switch]$IAgree, [long]$Elevated = 0)

$ErrorActionPreference = 'Stop'

$STEPS = @{
  notepad = @(
    "1. View menu: expand it (ExpandCollapse, else Invoke); find 'Word wrap' in the window or a popup",
    "2. Word wrap: toggle it (Toggle, else Invoke); open View again and toggle it back; check it is as found",
    "3. Escape through SendInput",
    "4. The empty document: focus it, type 'M44 recon' through SendInput, read back; Ctrl+Z, read back",
    "5. The document: SetValue 'M44 set', read back; SetValue '' (empty), read back",
    "6. A disabled control, if the window has one: Invoke it, record the refusal",
    "7. (with -Elevated) the elevated Notepad: expand View, then Escape; record what Windows does")
  settings = @(
    "1. The left list: select another page (SelectionItem), then the page you were on",
    "2. The search box: SetValue 'dark', read back; then SetValue '' and Escape",
    "   (No toggle, switch or button is touched in Settings.)")
}

""
"uia-act-recon: -App $App. The steps:"
$STEPS[$App] | ForEach-Object { "  $_" }
if (-not $IAgree) {
  ""
  "Nothing was done. This ACTS on the app above; run it with -IAgree only when Sejal has asked for it."
  exit 0
}

Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class ActRecon {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();

  public const uint INPUT_KEYBOARD = 1, KEYEVENTF_UNICODE = 0x0004, KEYEVENTF_KEYUP = 0x0002;
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public KEYBDINPUT ki; public int pad1; public int pad2; }
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);

  static INPUT Key(ushort vk, ushort scan, uint flags) { var i = new INPUT(); i.type = INPUT_KEYBOARD; i.ki.wVk = vk; i.ki.wScan = scan; i.ki.dwFlags = flags; return i; }
  // A combination in ONE SendInput: the modifiers down, the key down and up, the modifiers up in reverse.
  public static uint Combo(ushort[] modifiers, ushort vk) {
    var list = new List<INPUT>();
    foreach (var m in modifiers) list.Add(Key(m, 0, 0));
    list.Add(Key(vk, 0, 0)); list.Add(Key(vk, 0, KEYEVENTF_KEYUP));
    for (int i = modifiers.Length - 1; i >= 0; i--) list.Add(Key(modifiers[i], 0, KEYEVENTF_KEYUP));
    return SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
  }
  // Text as KEYEVENTF_UNICODE, one character at a time with a pause (WindowsInputInjector's 40 ms).
  public static uint Type(string text) {
    uint sent = 0;
    foreach (char c in text) {
      var pair = new INPUT[] { Key(0, c, KEYEVENTF_UNICODE), Key(0, c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP) };
      sent += SendInput(2, pair, Marshal.SizeOf(typeof(INPUT)));
      System.Threading.Thread.Sleep(40);
    }
    return sent;
  }
  public static List<long> TopLevel() {
    var all = new List<long>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) all.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
  public static List<long> Children(long parent) {
    var all = new List<long>();
    EnumChildWindows(new IntPtr(parent), (h, l) => { all.Add(h.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
  public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
  public static string Text(long h) { var s = new StringBuilder(512); GetWindowText(new IntPtr(h), s, 512); return s.ToString(); }
  public static uint Pid(long h) { uint p; GetWindowThreadProcessId(new IntPtr(h), out p); return p; }
}
'@
[void][ActRecon]::SetProcessDpiAwarenessContext([IntPtr](-4))
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$DESC = [System.Windows.Automation.TreeScope]::Descendants
$isControl = New-Object System.Windows.Automation.PropertyCondition($AE::IsControlElementProperty, $true)
$onScreen = New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)
$NARROW = New-Object System.Windows.Automation.AndCondition($isControl, $onScreen)
$Invoke = [System.Windows.Automation.InvokePattern]
$Toggle = [System.Windows.Automation.TogglePattern]
$Expand = [System.Windows.Automation.ExpandCollapsePattern]
$Select = [System.Windows.Automation.SelectionItemPattern]
$Value = [System.Windows.Automation.ValuePattern]
$TextP = [System.Windows.Automation.TextPattern]
$VK_ESCAPE = [uint16]0x1B; $VK_CONTROL = [uint16]0x11; $VK_Z = [uint16]0x5A

function Ms($sw) { return [int]$sw.Elapsed.TotalMilliseconds }
function Process-Name([long]$h) { try { return (Get-Process -Id ([ActRecon]::Pid($h))).ProcessName } catch { return "(unknown)" } }

# Is this window the app named? Settings is a Store app: its frame is ApplicationFrameHost's, its content SystemSettings'.
function Is-App([long]$h) {
  if ($h -eq 0) { return $false }
  $proc = Process-Name $h
  if ($App -eq "notepad") { return $proc -eq "notepad" }
  if ($proc -eq "SystemSettings") { return $true }
  if ($proc -ne "ApplicationFrameHost") { return $false }
  foreach ($kid in [ActRecon]::Children($h)) { if ([ActRecon]::Cls($kid) -eq "Windows.UI.Core.CoreWindow" -and (Process-Name $kid) -eq "SystemSettings") { return $true } }
  return $false
}

# THE GUARD, before every act: the window in front must still be the app's (its main window, or one of its own popups).
function Guard([string]$what) {
  $fg = [ActRecon]::GetForegroundWindow().ToInt64()
  $samePid = ($fg -ne 0) -and ([ActRecon]::Pid($fg) -eq [ActRecon]::Pid($script:target))
  if (-not ($fg -eq $script:target -or $samePid -or (Is-App $fg))) {
    "STOPPED before '$what': the window in front is no longer $App ($(Process-Name $fg), class $([ActRecon]::Cls($fg))). Nothing more was done."
    exit 3
  }
}

function Find-One($root, [string]$name, $type) {
  $conds = @($NARROW, (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $type)))
  if ($name -ne "") { $conds += New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $name) }
  return @($root.FindAll($DESC, (New-Object System.Windows.Automation.AndCondition($conds))))
}

function Patterns-Of($el) {
  $have = @()
  foreach ($p in @(@("invoke", $AE::IsInvokePatternAvailableProperty), @("toggle", $AE::IsTogglePatternAvailableProperty),
                   @("expand", $AE::IsExpandCollapsePatternAvailableProperty), @("select", $AE::IsSelectionItemPatternAvailableProperty),
                   @("value", $AE::IsValuePatternAvailableProperty), @("text", $AE::IsTextPatternAvailableProperty))) {
    try { if ([bool]$el.GetCurrentPropertyValue($p[1])) { $have += $p[0] } } catch { }
  }
  return $have
}

# Settled: the window's control count and title unchanged for 300 ms (3 polls), up to 3 s.
function Settle([long]$h) {
  $root = $AE::FromHandle([IntPtr]$h)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $last = $null; $same = 0; $count = -1
  while ($sw.ElapsedMilliseconds -lt 3000) {
    try { $count = $root.FindAll($DESC, $NARROW).Count; $title = [ActRecon]::Text($h) } catch { $count = -1; $title = "" }
    $now = "$count|$title"
    if ($now -eq $last) { $same++; if ($same -ge 3) { break } } else { $same = 0; $last = $now }
    Start-Sleep -Milliseconds 100
  }
  return @{ ms = (Ms $sw); count = $count; settled = ($same -ge 3) }
}

function Front-Now {
  $fg = [ActRecon]::GetForegroundWindow().ToInt64()
  if ($fg -eq $script:target) { return "the same window" }
  return "another window: $(Process-Name $fg), class $([ActRecon]::Cls($fg))"
}

# One act, timed, with its outcome and the settle after it.
function Act([string]$what, [scriptblock]$call) {
  Guard $what
  $before = ($AE::FromHandle([IntPtr]$script:target)).FindAll($DESC, $NARROW).Count
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $outcome = "returned"
  try { $result = & $call; if ($null -ne $result -and "$result" -ne "") { $outcome = "returned $result" } }
  catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; $outcome = "THREW $($e.GetType().FullName) (0x{0:X8})" -f $e.HResult }
  $callMs = Ms $sw
  $s = Settle $script:target
  "  {0}: {1} in {2} ms; {3} after {4} ms ({5} -> {6} controls); in front: {7}" -f $what, $outcome, $callMs, $(if ($s.settled) { "settled" } else { "NOT settled" }), $s.ms, $before, $s.count, (Front-Now)
}

# Where did a name appear: the window's own tree, or a popup window of the same process?
function Where-Is([string]$name) {
  $inMain = @(Find-One ($AE::FromHandle([IntPtr]$script:target)) $name $CT::MenuItem)
  if ($inMain.Count -gt 0) { return @{ where = "the window's own tree"; el = $inMain[0]; count = $inMain.Count } }
  $targetPid = [ActRecon]::Pid($script:target)
  foreach ($h in [ActRecon]::TopLevel()) {
    if ($h -eq $script:target -or [ActRecon]::Pid($h) -ne $targetPid) { continue }
    $hits = @(Find-One ($AE::FromHandle([IntPtr]$h)) $name $CT::MenuItem)
    if ($hits.Count -gt 0) { return @{ where = "a popup window, class $([ActRecon]::Cls($h))"; el = $hits[0]; count = $hits.Count } }
  }
  # Win11 menus can also be popups owned by another process (the XAML island host): search every window.
  foreach ($h in [ActRecon]::TopLevel()) {
    if ($h -eq $script:target) { continue }
    try { $hits = @(Find-One ($AE::FromHandle([IntPtr]$h)) $name $CT::MenuItem) } catch { continue }
    if ($hits.Count -gt 0) { return @{ where = "a window of ANOTHER process ($(Process-Name $h)), class $([ActRecon]::Cls($h))"; el = $hits[0]; count = $hits.Count } }
  }
  return @{ where = "nowhere"; el = $null; count = 0 }
}

function Doc-Text($doc) {
  try { return $doc.GetCurrentPattern($TextP::Pattern).DocumentRange.GetText(10000) } catch { }
  try { return $doc.GetCurrentPattern($Value::Pattern).Current.Value } catch { }
  return $null
}

""
"Bring $App to the front. Starting in 5 s."
Start-Sleep -Seconds 5
$script:target = [ActRecon]::GetForegroundWindow().ToInt64()
if (-not (Is-App $script:target)) { "STOPPED: the window in front is $(Process-Name $script:target), not $App. Nothing was done."; exit 3 }
$root = $AE::FromHandle([IntPtr]$script:target)
"=== $App, hwnd $($script:target), class $([ActRecon]::Cls($script:target))"
# Her R5.3 (2026-12-17) stopped at "View found 0", most likely because the ELEVATED Notepad was in front at the start:
# this script, run as an ordinary user, cannot see inside it. Steps 1 to 6 need the ordinary one in front.
if ($Elevated -ne 0 -and $script:target -eq $Elevated) { "STOPPED: the elevated Notepad is in front. Bring the ORDINARY Untitled Notepad forward first; the script asks for the elevated one at step 7. Nothing was done."; exit 3 }

if ($App -eq "notepad") {
  # Untitled only (English title): nothing is ever typed into a file of hers.
  if (-not ([ActRecon]::Text($script:target)).StartsWith("Untitled")) { "STOPPED: this Notepad is not an empty Untitled one. Open a new, empty Notepad and run again. Nothing was done."; exit 3 }

  # 1. The View menu.
  $view = @(Find-One $root "View" $CT::MenuItem)
  "  View menu items found: $($view.Count); patterns: $(if ($view.Count) { (Patterns-Of $view[0]) -join '+' })"
  if ($view.Count -ne 1) { "STOPPED: expected exactly one 'View' MenuItem."; exit 3 }
  $viewPats = Patterns-Of $view[0]
  if ($viewPats -contains "expand") { Act "1. expand View (ExpandCollapse)" { $view[0].GetCurrentPattern($Expand::Pattern).Expand() } }
  else { Act "1. open View (Invoke)" { $view[0].GetCurrentPattern($Invoke::Pattern).Invoke() } }
  $ww = Where-Is "Word wrap"
  "  'Word wrap' found in $($ww.where) ($($ww.count)); patterns: $(if ($ww.el) { (Patterns-Of $ww.el) -join '+' })"

  # 2. Word wrap over and back.
  if ($null -ne $ww.el) {
    $wwPats = Patterns-Of $ww.el
    $initial = $null
    if ($wwPats -contains "toggle") { $initial = "$($ww.el.GetCurrentPattern($Toggle::Pattern).Current.ToggleState)" }
    "  Word wrap state before: $(if ($initial) { $initial } else { '(no Toggle pattern)' })"
    if ($wwPats -contains "toggle") { Act "2a. toggle Word wrap" { $ww.el.GetCurrentPattern($Toggle::Pattern).Toggle() } }
    else { Act "2a. invoke Word wrap" { $ww.el.GetCurrentPattern($Invoke::Pattern).Invoke() } }
    # Back again: open View once more and find the item afresh (the old element may be gone with its menu).
    $view = @(Find-One $root "View" $CT::MenuItem)
    if ($view.Count -eq 1) {
      if ((Patterns-Of $view[0]) -contains "expand") { Act "2b. expand View again" { $view[0].GetCurrentPattern($Expand::Pattern).Expand() } }
      else { Act "2b. open View again" { $view[0].GetCurrentPattern($Invoke::Pattern).Invoke() } }
      $ww2 = Where-Is "Word wrap"
      if ($null -ne $ww2.el) {
        if ((Patterns-Of $ww2.el) -contains "toggle") {
          $mid = "$($ww2.el.GetCurrentPattern($Toggle::Pattern).Current.ToggleState)"
          "  Word wrap state after the first toggle: $mid"
          Act "2c. toggle Word wrap back" { $ww2.el.GetCurrentPattern($Toggle::Pattern).Toggle() }
        } else { Act "2c. invoke Word wrap back" { $ww2.el.GetCurrentPattern($Invoke::Pattern).Invoke() } }
      }
    }
  }

  # 3. Escape.
  Act "3. Escape (SendInput)" { "count $([ActRecon]::Combo([uint16[]]@(), $VK_ESCAPE))" }

  # 4 and 5. The document.
  $docs = @(Find-One $root "" $CT::Document)
  "  Document controls: $($docs.Count); patterns: $(if ($docs.Count) { (Patterns-Of $docs[0]) -join '+' })"
  if ($docs.Count -ge 1) {
    $doc = $docs[0]
    $start = Doc-Text $doc
    "  the document is empty before: $(if ($null -eq $start) { '(cannot be read back)' } else { [string]::IsNullOrEmpty($start.Trim()) })"
    if ($null -ne $start -and $start.Trim().Length -eq 0) {
      Act "4a. focus the document (SetFocus)" { $doc.SetFocus() }
      Act "4b. type 'M44 recon' (SendInput)" { "count $([ActRecon]::Type('M44 recon'))" }
      "  read back equal to what was typed: $((Doc-Text $doc).Trim() -eq 'M44 recon')"
      Act "4c. Ctrl+Z (SendInput)" { "count $([ActRecon]::Combo([uint16[]]@($VK_CONTROL), $VK_Z))" }
      "  empty again after Ctrl+Z: $([string]::IsNullOrEmpty((Doc-Text $doc).Trim()))"
      if ((Patterns-Of $doc) -contains "value") {
        Act "5a. SetValue 'M44 set'" { $doc.GetCurrentPattern($Value::Pattern).SetValue("M44 set") }
        "  read back equal: $((Doc-Text $doc).Trim() -eq 'M44 set')"
        Act "5b. SetValue '' (empty)" { $doc.GetCurrentPattern($Value::Pattern).SetValue("") }
        "  empty again: $([string]::IsNullOrEmpty((Doc-Text $doc).Trim()))"
      } else { "  5. skipped: the document has no Value pattern" }
    } else { "  4 and 5 skipped: the document is not empty or cannot be read back (nothing is typed into text that is there)." }
  }

  # 6. A disabled control, if any.
  $disabled = @($root.FindAll($DESC, $NARROW) | Where-Object { -not $_.Current.IsEnabled -and ((Patterns-Of $_) -contains "invoke") } | Select-Object -First 1)
  if ($disabled.Count -eq 1) {
    "  a disabled control: $($disabled[0].Current.ControlType.ProgrammaticName) '$($disabled[0].Current.Name)'"
    # Checked again in the call itself: a control that has become enabled since is NOT invoked.
    Act "6. invoke the disabled control" {
      if ($disabled[0].Current.IsEnabled) { "skipped: it is enabled now" } else { $disabled[0].GetCurrentPattern($Invoke::Pattern).Invoke() }
    }
  } else { "  6. skipped: no disabled control with Invoke on screen" }

  # 7. The elevated Notepad.
  if ($Elevated -ne 0) {
    if ((Process-Name $Elevated) -ne "notepad") { "  7. skipped: hwnd $Elevated is not a Notepad" }
    else {
      $eroot = $AE::FromHandle([IntPtr]$Elevated)
      $ev = @()
      try { $ev = @(Find-One $eroot "View" $CT::MenuItem) } catch { "  7. reading the elevated window THREW $($_.Exception.GetType().FullName)" }
      "  7. elevated Notepad: View found $($ev.Count); patterns: $(if ($ev.Count) { (Patterns-Of $ev[0]) -join '+' })"
      if ($ev.Count -eq 1) {
        $script:target = $Elevated
        "  (bring the ELEVATED Notepad to the front: 5 s)"; Start-Sleep -Seconds 5
        Act "7a. expand View in the elevated Notepad" { $ev[0].GetCurrentPattern($Expand::Pattern).Expand() }
        Act "7b. Escape into the elevated Notepad (SendInput)" { "count $([ActRecon]::Combo([uint16[]]@(), $VK_ESCAPE))" }
      }
    }
  }
}

if ($App -eq "settings") {
  # 1. The left list: another page, then back.
  $items = @($root.FindAll($DESC, $NARROW) | Where-Object { $_.Current.ControlType -eq $CT::ListItem -and ((Patterns-Of $_) -contains "select") })
  $selected = @($items | Where-Object { $_.GetCurrentPattern($Select::Pattern).Current.IsSelected })
  "  list items with SelectionItem: $($items.Count); selected: $($selected.Count) ($(if ($selected.Count) { $selected[0].Current.Name }))"
  $other = @($items | Where-Object { -not $_.GetCurrentPattern($Select::Pattern).Current.IsSelected } | Select-Object -First 1)
  if ($other.Count -eq 1 -and $selected.Count -eq 1) {
    $back = $selected[0].Current.Name
    "  selecting '$($other[0].Current.Name)', then '$back' again"
    Act "1a. select another page" { $other[0].GetCurrentPattern($Select::Pattern).Select() }
    $again = @(Find-One $root $back $CT::ListItem)
    if ($again.Count -eq 1) { Act "1b. select the page you were on" { $again[0].GetCurrentPattern($Select::Pattern).Select() } }
    else { "  1b. could not find '$back' again exactly once ($($again.Count)): select it yourself" }
  } else { "  1. skipped: no selected item and another to compare with" }

  # 2. The search box.
  $search = @($root.FindAll($DESC, $NARROW) | Where-Object { $_.Current.ControlType -eq $CT::Edit -and $_.Current.Name -match "[Ss]earch" })
  "  search boxes found: $($search.Count); patterns: $(if ($search.Count) { (Patterns-Of $search[0]) -join '+' })"
  if ($search.Count -ge 1 -and ((Patterns-Of $search[0]) -contains "value")) {
    $box = $search[0]
    "  read-only: $($box.GetCurrentPattern($Value::Pattern).Current.IsReadOnly)"
    Act "2a. SetValue 'dark'" { $box.GetCurrentPattern($Value::Pattern).SetValue("dark") }
    "  read back equal: $($box.GetCurrentPattern($Value::Pattern).Current.Value -eq 'dark')"
    $popups = @([ActRecon]::TopLevel() | Where-Object { $_ -ne $script:target -and (Is-App $_ -or [ActRecon]::Pid($_) -eq [ActRecon]::Pid($script:target)) })
    "  other windows of Settings now open (suggestions): $($popups.Count)"
    Act "2b. SetValue '' (empty)" { $box.GetCurrentPattern($Value::Pattern).SetValue("") }
    Act "2c. Escape (SendInput)" { "count $([ActRecon]::Combo([uint16[]]@(), $VK_ESCAPE))" }
  } else { "  2. skipped: no search box with a Value pattern" }
}

""
"Done. Nothing more was acted on."
