# M43c recon, part 1: which file is selected in File Explorer (docs/M43-plan.md, M43c).
#
# READ-ONLY. It asks Windows' Shell which Explorer windows are open and what is selected in them. It opens no
# file, reads no file's contents, sends no keys, moves no mouse, clicks nothing and changes no window.
#
# PRIVATE BY DEFAULT: it prints no file name, folder name, window title or full path. For each selected item it
# prints its extension, size, what kind of place it is in (a local drive, OneDrive, a network share, inside a
# zip, a shell-only place such as "This PC"), whether it is a folder or a shortcut, whether it exists on disk as
# a regular file, and whether it is cloud-only (OneDrive "files on demand": reading it would download it).
# -ShowNames also prints the names, for a folder you are happy to show.
#
# What it measures:
#   - Shell.Application.Windows(): how long the list takes, and each Explorer window's handle.
#   - TABS (Windows 11): every tab of one Explorer window is its own entry in that list, all with the SAME window
#     handle. Which one is the tab in front? Two ways are tried and printed side by side:
#       a. the tab's own window, asked from the tab through IShellBrowser.GetWindow (a ShellTabWindowClass
#          window), and whether that window is visible: only the tab in front should be;
#       b. whether the tab's folder name matches the start of the window title (ambiguous when two tabs show
#          folders with the same name);
#       c. (added after her first runs, 2026-12-16: with two tabs, BOTH tab windows said visible, so (a) cannot
#          tell) the tab windows' stacking order: the ShellTabWindowClass children of the Explorer window, top
#          first. The tab in front is expected to be the top one, so it is FindWindowEx's first match. Each tab's
#          place in that order and its size are printed.
#   - the DESKTOP: it is not in that list. It is asked for separately (FindWindowSW, SWC_DESKTOP).
#   - the selection: how many items, and for each the facts above, with the time SelectedItems() took.
#
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/explorer-selection-recon.ps1 [-Wait <s>] [-ShowNames]
#   -Wait <s>  waits, then reads only the window in front, as the app's hotkey would. Bring Explorer (or the
#              desktop) forward and select something within that time. This is the run that counts.
#   Without -Wait it lists every Explorer window and the desktop.

param([int]$Wait = 0, [switch]$ShowNames)

Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
[ComImport, Guid("6d5140c1-7436-11ce-8034-00aa006009fa"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IReconServiceProvider { [PreserveSig] int QueryService(ref Guid sid, ref Guid iid, out IntPtr obj); }
[ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IReconShellBrowser { [PreserveSig] int GetWindow(out IntPtr hwnd); [PreserveSig] int ContextSensitiveHelp(bool enter); }
public static class ExplorerRecon {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  // The ShellTabWindowClass children of an Explorer window, in stacking order, top first (FindWindowEx walks
  // children in z-order).
  public static long[] TabWindows(long top) {
    var list = new System.Collections.Generic.List<long>(); IntPtr after = IntPtr.Zero;
    for (int i = 0; i < 64; i++) { after = FindWindowEx(new IntPtr(top), after, "ShellTabWindowClass", null); if (after == IntPtr.Zero) break; list.Add(after.ToInt64()); }
    return list.ToArray();
  }
  public static string Size(long h) { RECT r; if (!GetWindowRect(new IntPtr(h), out r)) return "?"; return (r.R - r.L) + "x" + (r.B - r.T); }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static long Foreground() { return GetForegroundWindow().ToInt64(); }
  public static string Cls(long h) { var s = new StringBuilder(256); GetClassName(new IntPtr(h), s, 256); return s.ToString(); }
  public static string Title(long h) { var s = new StringBuilder(512); GetWindowText(new IntPtr(h), s, 512); return s.ToString(); }
  public static bool Visible(long h) { return IsWindowVisible(new IntPtr(h)); }
  public static long Root(long h) { return GetAncestor(new IntPtr(h), 2).ToInt64(); }
  // The tab's own window, from the tab: -1 not a service provider, -2 no shell browser, -3 GetWindow failed.
  public static long TabWindow(object window) {
    var sp = window as IReconServiceProvider; if (sp == null) return -1;
    Guid sid = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"); Guid iid = new Guid("000214E2-0000-0000-C000-000000000046");
    IntPtr p; int hr = sp.QueryService(ref sid, ref iid, out p); if (hr != 0 || p == IntPtr.Zero) return -2;
    try { var sb = (IReconShellBrowser)Marshal.GetObjectForIUnknown(p); IntPtr h; if (sb.GetWindow(out h) != 0) return -3; return h.ToInt64(); }
    finally { Marshal.Release(p); }
  }
}
"@

function Ms($sw) { return [int]$sw.Elapsed.TotalMilliseconds }

function Place-Of([string]$path) {
  if ([string]::IsNullOrEmpty($path)) { return "no path" }
  if ($path.StartsWith("::")) { return "shell-only place" }
  if ($path -match '\.(zip|7z|cab)\\') { return "inside an archive" }
  if ($path.StartsWith("\\")) { return "network share" }
  $od = @($env:OneDrive, $env:OneDriveConsumer, $env:OneDriveCommercial) | Where-Object { $_ }
  foreach ($o in $od) { if ($path.StartsWith($o, [StringComparison]::OrdinalIgnoreCase)) { return "OneDrive" } }
  if ($path -match '^[A-Za-z]:\\') { return "local drive $($path.Substring(0, 2))" }
  return "other"
}

function Describe-Item($item, [int]$n) {
  $path = ""; try { $path = [string]$item.Path } catch { }
  $isFolder = $false; try { $isFolder = [bool]$item.IsFolder } catch { }
  $isLink = $false; try { $isLink = [bool]$item.IsLink } catch { }
  $isFs = $false; try { $isFs = [bool]$item.IsFileSystem } catch { }
  $size = -1; try { $size = [long]$item.Size } catch { }
  $ext = ""; try { $ext = [IO.Path]::GetExtension($path).ToLowerInvariant() } catch { }
  $onDisk = $false; try { $onDisk = Test-Path -LiteralPath $path -PathType Leaf } catch { }
  $cloud = "-"
  if ($onDisk) {
    try {
      $attr = [int](Get-Item -LiteralPath $path -Force).Attributes
      # Offline 0x1000, RecallOnOpen 0x40000, RecallOnDataAccess 0x400000: reading it would fetch it from the cloud.
      $cloud = if (($attr -band 0x441000) -ne 0) { "CLOUD-ONLY (0x{0:X})" -f $attr } else { "on this PC" }
    } catch { $cloud = "attributes unreadable" }
  }
  $line = "    item $n : ext '$ext', $size bytes, $(Place-Of $path), folder=$isFolder, shortcut=$isLink, filesystem=$isFs, regular file on disk=$onDisk, $cloud"
  if ($ShowNames) { $line += ", name '$([string]$item.Name)'" }
  Write-Output $line
}

function Describe-Selection($doc, [string]$label) {
  if ($null -eq $doc) { Write-Output "  $label : no Document"; return }
  $where = "?"
  try { $where = Place-Of ([string]$doc.Folder.Self.Path) } catch { $where = "folder unreadable" }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $sel = $null; $err = $null
  try { $sel = $doc.SelectedItems() } catch { $err = $_.Exception.Message }
  $t = Ms $sw
  if ($null -ne $err) { Write-Output "  $label : SelectedItems() FAILED after $t ms ($err)"; return }
  $count = 0; try { $count = [int]$sel.Count } catch { }
  Write-Output "  $label : folder is a $where; $count selected; SelectedItems() $t ms"
  $i = 0
  foreach ($item in $sel) { $i++; if ($i -gt 5) { Write-Output "    (and $($count - 5) more)"; break }; Describe-Item $item $i }
  $focused = $null; try { $focused = $doc.FocusedItem } catch { }
  if ($count -eq 0 -and $null -ne $focused) { Write-Output "    nothing selected, but an item has focus (not selected: the app must not read it)" }
}

function Read-Desktop($shell) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $h = 0; $desk = $null; $err = $null
  try { $desk = $shell.Windows().FindWindowSW(0, $null, 8, [ref]$h, 1) } catch { $err = $_.Exception.Message }
  $t = Ms $sw
  if ($null -ne $err -or $null -eq $desk) { Write-Output "DESKTOP: FindWindowSW failed after $t ms ($err)"; return }
  Write-Output "DESKTOP: found in $t ms, window $h ($([ExplorerRecon]::Cls([long]$h)))"
  $doc = $null; try { $doc = $desk.Document } catch { }
  Describe-Selection $doc "desktop"
}

if ($Wait -gt 0) {
  Write-Output "Waiting $Wait s: bring Explorer or the desktop forward and select something..."
  Start-Sleep -Seconds $Wait
}
$fg = [ExplorerRecon]::Foreground()
$fgRoot = [ExplorerRecon]::Root($fg)
Write-Output ("Foreground window {0} ({1})" -f $fgRoot, [ExplorerRecon]::Cls($fgRoot))

$sw = [Diagnostics.Stopwatch]::StartNew()
$shell = New-Object -ComObject Shell.Application
$tCreate = Ms $sw
$sw.Restart()
$windows = @($shell.Windows())
$tList = Ms $sw
Write-Output "Shell.Application $tCreate ms; Windows() listed $($windows.Count) entries in $tList ms"

$title = [ExplorerRecon]::Title($fgRoot)
$byWindow = @{}
foreach ($w in $windows) {
  $sw.Restart()
  $h = 0L; try { $h = [long]$w.HWND } catch { }
  $tH = Ms $sw
  $name = ""; try { $name = [string]$w.FullName } catch { }
  if ($name -notmatch 'explorer\.exe$') { continue }
  $sw.Restart()
  $tab = [ExplorerRecon]::TabWindow($w)
  $tTab = Ms $sw
  $loc = ""; try { $loc = [string]$w.LocationName } catch { }
  $tabVisible = if ($tab -gt 0) { [ExplorerRecon]::Visible($tab) } else { $false }
  $tabClass = if ($tab -gt 0) { [ExplorerRecon]::Cls($tab) } else { "-" }
  $titleMatch = $loc -ne "" -and [ExplorerRecon]::Title($h).StartsWith($loc)
  if (-not $byWindow.ContainsKey($h)) { $byWindow[$h] = New-Object System.Collections.ArrayList }
  [void]$byWindow[$h].Add([pscustomobject]@{ W = $w; Tab = $tab; TabClass = $tabClass; TabVisible = $tabVisible; TitleMatch = $titleMatch; HMs = $tH; TabMs = $tTab })
}

$targets = if ($Wait -gt 0) { @($byWindow.Keys | Where-Object { $_ -eq $fgRoot }) } else { @($byWindow.Keys) }
foreach ($h in $targets) {
  $tabs = $byWindow[$h]
  $order = @([ExplorerRecon]::TabWindows([long]$h))
  Write-Output ""
  Write-Output ("EXPLORER window {0} ({1}), {2} tab(s), in front={3}" -f $h, [ExplorerRecon]::Cls($h), $tabs.Count, ($h -eq $fgRoot))
  Write-Output ("  tab windows, top first: {0}" -f (($order | ForEach-Object { "$_ ($([ExplorerRecon]::Size($_)))" }) -join ", "))
  $k = 0
  foreach ($t in $tabs) {
    $k++
    $place = [array]::IndexOf($order, [long]$t.Tab)
    Write-Output ("  tab {0}: HWND read {1} ms; own window {2} ({3}) visible={4}, read {5} ms; folder name matches title={6}; place in stacking order={7}{8}" -f $k, $t.HMs, $t.Tab, $t.TabClass, $t.TabVisible, $t.TabMs, $t.TitleMatch, ($place + 1), $(if ($place -eq 0) { " (TOP)" } else { "" }))
    $doc = $null; try { $doc = $t.W.Document } catch { }
    Describe-Selection $doc "tab $k"
  }
  $visible = @($tabs | Where-Object { $_.TabVisible }).Count
  $matched = @($tabs | Where-Object { $_.TitleMatch }).Count
  $topTab = @($tabs | Where-Object { $order.Count -gt 0 -and [long]$_.Tab -eq $order[0] }).Count
  Write-Output "  => tabs with a visible own window: $visible; tabs whose folder name matches the title: $matched; tabs on top of the stacking order: $topTab (exactly 1 is what the app needs)"
}

if ($Wait -gt 0) {
  $cls = [ExplorerRecon]::Cls($fgRoot)
  if ($targets.Count -eq 0) {
    if ($cls -eq "Progman" -or $cls -eq "WorkerW") { Read-Desktop $shell }
    else { Write-Output ""; Write-Output "The window in front is not Explorer or the desktop ($cls): the app would say so." }
  }
} else {
  Write-Output ""
  Read-Desktop $shell
}
