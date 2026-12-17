// M44e-1 recon: can the app give the keyboard focus BACK to the window a task works in? (docs/M44-plan.md, "Since
// approval (M44e's own plan)".)
//
// A task's window must be in front for "Do it" to act (the hands check it before every act and every key). Two
// moments take focus away from it, and in both it is HER input that gives the app the right to take focus
// (Windows' foreground rule: only the app in front, or a program it started, may change which window is in front):
//   - START: she pressed the hotkey, so the island has focus. The task then hides the island.
//   - CONFIRM: a risky step opens the app's confirm window. With her window in front it opens WITHOUT the keyboard
//     (the dry run: 0 of 6). She clicks its button, which gives it focus, and then it closes.
// After each, is her window in front again? Her runs so far (2026-12-17):
//   - run 1: hiding only, UI Automation's SetFocus and SetForegroundWindow from a helper: our HIDDEN window stayed
//     counted as in front, 0 of 18;
//   - run 3: "blur" and "minimize" handed the keyboard to some OTHER app's window (0 of 4); SetForegroundWindow from a
//     helper 1 of 2; "Alt, then SetForegroundWindow" 2 of 2. Part 2 stalled after a blur trial.
// This run measures the two left, in turn, and records what each call answered:
//   - "SetForegroundWindow": the Win32 call from a helper process the app started;
//   - "Alt, then SetForegroundWindow": the known workaround, one Alt press and release through SendInput from the
//     helper, then the call. The Alt is sent ONLY when the window in front is one of this script's own (checked
//     first), so it lands in our hidden window and nowhere else.
// While it waits for her click it says every 5 s what is in front: the window's CLASS (never its title), and whether
// the grey window still exists, is responding and is visible.
//
//   node scripts/ask-recon/run.mjs focus-handback [rounds]      (default 4 rounds: 8 presses and 8 clicks, ~2 min)
//
// YOU press and click. IT SENDS NO CLICKS, and its only key is that one Alt, into its own window. It opens:
//   - "her window": a plain grey form in a SEPARATE process (PowerShell + WinForms), as her app would be;
//   - an island-like window (the real island's options) and a confirm-like window (the confirm window's options,
//     owned by the island);
//   - a jobs-notch-like window (not focusable, shown inactive), present throughout.
// Part 1, START: press Ctrl+Shift+K (or Ctrl+Alt+K, if the terminal says so) when it asks: a hotkey this script
// registers only while it runs.
// The island appears with focus, then goes, and the script reads which window is in front.
// Part 2, CONFIRM: a small "confirm" window appears with a button "Yes". Click "Yes" when the terminal asks. It goes,
// and the script reads which window is in front.
// It prints counts only, never a title, and never ticks a checklist box. With no press or click for 60 s it stops.
import { app, BrowserWindow, globalShortcut, screen } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const log = (line: string): void => console.log(`[recon] ${line}`);
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
// No function key: on her keyboard F9 needs Fn as well (her ask). The first one Windows grants is used.
const HOTKEYS = ["Control+Shift+K", "Control+Alt+K"] as const;
const said = (hotkey: string): string => hotkey.replace("Control", "Ctrl");
const INPUT_WAIT_MS = 60_000;

const HELPER = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Fh {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  public static void AltTap() { keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); }
}
'@
[Console]::Out.WriteLine("READY")
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq "QUIT") { break }
  $p = $line.Split(' ')
  try {
    switch ($p[0]) {
      "FG" { [Console]::Out.WriteLine("FG " + [Fh]::GetForegroundWindow().ToInt64()) }
      "UIAFOCUS" {
        [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$p[1]).SetFocus()
        [Console]::Out.WriteLine("UIAFOCUS ok")
      }
      "SETFG" { [Console]::Out.WriteLine("SETFG " + [int][Fh]::SetForegroundWindow([IntPtr][int64]$p[1])) }
      "FGINFO" {
        # The window in front's CLASS (never its title), and whether her window still exists and is responding.
        $fg = [Fh]::GetForegroundWindow()
        $cls = New-Object System.Text.StringBuilder 256
        [void][Fh]::GetClassName($fg, $cls, 256)
        $h = [IntPtr][int64]$p[1]
        [Console]::Out.WriteLine("FGINFO " + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($cls.ToString())) + " " + [int][Fh]::IsWindow($h) + " " + [int][Fh]::IsHungAppWindow($h) + " " + [int][Fh]::IsWindowVisible($h))
      }
      "ALTFG" {
        # Only when the window in front is one of the script's own (the handles after the target, comma-separated).
        $fg = [Fh]::GetForegroundWindow().ToInt64()
        $ours = $p[2].Split(',') | ForEach-Object { [int64]$_ }
        if ($ours -notcontains $fg) { [Console]::Out.WriteLine("ALTFG not-ours"); continue }
        [Fh]::AltTap()
        [Console]::Out.WriteLine("ALTFG " + [int][Fh]::SetForegroundWindow([IntPtr][int64]$p[1]))
      }
      default { [Console]::Out.WriteLine("ERR unknown") }
    }
  } catch { [Console]::Out.WriteLine("ERR " + $_.Exception.GetType().Name) }
}
`;

const FORM = String.raw`
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.Form
$f.Text = "M44e check: her window"
$f.BackColor = [System.Drawing.Color]::Gray
$f.Width = 420
$f.Height = 260
$f.StartPosition = "Manual"
$f.Left = [int]$args[0]
$f.Top = [int]$args[1]
$f.Add_Shown({ $f.Activate(); [Console]::Out.WriteLine("HWND " + $f.Handle.ToInt64()) })
[System.Windows.Forms.Application]::Run($f)
`;

// One line in, one line out, in order.
class Lines {
  private buffer = "";
  private readonly waiting: ((line: string) => void)[] = [];
  private readonly ready: string[] = [];
  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let index: number;
      while ((index = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, index).trim();
        this.buffer = this.buffer.slice(index + 1);
        if (line.length === 0) continue;
        const next = this.waiting.shift();
        if (next !== undefined) next(line);
        else this.ready.push(line);
      }
    });
  }
  next(timeoutMs = 10_000): Promise<string> {
    const queued = this.ready.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const waiter = (line: string): void => {
        clearTimeout(timer);
        resolve(line);
      };
      // A waiter that times out leaves the queue, so a late reply can never be handed to the NEXT request (which
      // would shift every reply after it by one: the stall in her second run looked like that).
      const timer = setTimeout(() => {
        const index = this.waiting.indexOf(waiter);
        if (index >= 0) this.waiting.splice(index, 1);
        reject(new Error("no reply"));
      }, timeoutMs);
      this.waiting.push(waiter);
    });
  }
  async ask(command: string): Promise<string> {
    this.child.stdin.write(`${command}\n`);
    return await this.next();
  }
}

function startPowerShell(script: string, name: string, args: string[] = []): ChildProcessWithoutNullStreams {
  const path = join(tmpdir(), `m44e-${name}.ps1`);
  writeFileSync(path, script, "utf8");
  return spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path, ...args], {
    windowsHide: true,
  });
}

const handleOf = (win: BrowserWindow): number => {
  const buffer = win.getNativeWindowHandle();
  return Number(buffer.length >= 8 ? buffer.readBigUInt64LE(0) : BigInt(buffer.readUInt32LE(0)));
};

// Her third run ruled out "blur" and "minimize": each handed the keyboard to some OTHER app's window (0 of 4),
// worse than nothing. Left: the call alone (1 of 2) and Alt then the call (2 of 2), measured further here.
type Method = "SetForegroundWindow" | "Alt, then SetForegroundWindow";
const METHODS: readonly Method[] = ["SetForegroundWindow", "Alt, then SetForegroundWindow"];

// Resolves on the next call of `fire`, or rejects after `ms`.
function nextEvent(ms: number): { promise: Promise<void>; fire: () => void } {
  let fire: () => void = () => {};
  const promise = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`nothing in ${ms / 1000} s`)), ms);
    fire = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  return { promise, fire };
}

app.whenReady().then(async () => {
  const rounds = Math.max(1, Number(process.argv.find((arg) => /^\d+$/.test(arg)) ?? "4"));
  const area = screen.getPrimaryDisplay().workArea;
  const helperChild = startPowerShell(HELPER, "helper");
  const helper = new Lines(helperChild);
  const formChild = startPowerShell(FORM, "form", [String(Math.round(area.x + area.width / 2 - 210)), String(Math.round(area.y + area.height / 2 - 130))]);
  const form = new Lines(formChild);
  const children = [helperChild, formChild];

  try {
    if ((await helper.next(20_000)) !== "READY") throw new Error("the helper did not start");
    const her = Number((await form.next(20_000)).split(" ")[1]);
    if (!Number.isSafeInteger(her) || her === 0) throw new Error("her window did not start");

    const island = new BrowserWindow({
      x: Math.round(area.x + area.width / 2 - 200),
      y: area.y,
      width: 400,
      height: 64,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
    });
    await island.loadURL("data:text/html;charset=utf-8,<body style='margin:0;background:%23222;color:%23fff;font:14px Segoe UI;padding:8px'>island</body>");
    const confirm = new BrowserWindow({
      parent: island,
      x: Math.round(area.x + area.width / 2 - 210),
      y: Math.round(area.y + area.height / 2 + 150),
      show: false,
      frame: false,
      transparent: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: true,
      skipTaskbar: true,
      alwaysOnTop: true,
      width: 420,
      height: 120,
    });
    await confirm.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          `<body style="font:15px Segoe UI;padding:12px">M44e check: confirm. <button id="yes" style="font-size:15px">Yes</button>` +
            `<script>document.getElementById("yes").addEventListener("click", () => console.log("YES"));</script></body>`,
        ),
    );
    let onYes: () => void = () => {};
    confirm.webContents.on("console-message", (_event, _level, message) => {
      if (message === "YES") onYes();
    });
    const notch = new BrowserWindow({
      x: Math.round(area.x + area.width / 2 + 220),
      y: area.y,
      width: 200,
      height: 40,
      show: false,
      frame: false,
      transparent: true,
      focusable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
    });
    await notch.loadURL("data:text/html;charset=utf-8,<body style='margin:0;background:%23333'></body>");
    notch.showInactive();

    const names = new Map<number, string>([
      [her, "her window"],
      [handleOf(island), "island"],
      [handleOf(confirm), "confirm"],
      [handleOf(notch), "notch"],
    ]);
    const foreground = async (): Promise<string> => {
      const handle = Number((await helper.ask("FG")).split(" ")[1] ?? 0);
      return names.get(handle) ?? (handle === 0 ? "nothing" : "another window");
    };
    const ourHandles = [island, confirm, notch].map(handleOf).join(",");
    // Our window goes, the way `method` says, and the script reads which window is in front 400 ms later. What the
    // call answered is kept for the summary ("SETFG 0" means Windows refused it).
    const answers = new Map<string, number>();
    const handBack = async (win: BrowserWindow, method: Method): Promise<string> => {
      win.hide();
      const answer = await helper.ask(method === "SetForegroundWindow" ? `SETFG ${her}` : `ALTFG ${her} ${ourHandles}`);
      answers.set(`${method}: ${answer}`, (answers.get(`${method}: ${answer}`) ?? 0) + 1);
      await wait(400);
      return await foreground();
    };

    let onHotkey: () => void = () => {};
    const granted = HOTKEYS.find((combo) => globalShortcut.register(combo, () => onHotkey()));
    if (granted === undefined) throw new Error(`${HOTKEYS.map(said).join(" and ")} are both taken by other apps`);
    const HOTKEY = said(granted);

    const tally = new Map<string, { valid: number; after: number; afters: Map<string, number> }>();
    const record = (key: string, valid: boolean, after: string | null): void => {
      const row = tally.get(key) ?? { valid: 0, after: 0, afters: new Map<string, number>() };
      tally.set(key, row);
      if (!valid || after === null) return;
      row.valid += 1;
      if (after === "her window") row.after += 1;
      else row.afters.set(after, (row.afters.get(after) ?? 0) + 1);
    };

    log("");
    log(`Part 1, START: ${rounds * METHODS.length} times, click the grey window once, then press ${HOTKEY}.`);
    for (let round = 0; round < rounds; round++) {
      for (const method of METHODS) {
        const press = nextEvent(INPUT_WAIT_MS);
        onHotkey = press.fire;
        log(`  ${round * METHODS.length + METHODS.indexOf(method) + 1}: click the grey window, then press ${HOTKEY}`);
        await press.promise;
        // As the app does at the hotkey: the island shown and focused.
        if (island.isMinimized()) island.restore();
        island.show();
        island.focus();
        await wait(300);
        const valid = (await foreground()) === "island";
        const after = valid ? await handBack(island, method) : null;
        if (!valid) island.hide();
        record(`start / ${method}`, valid, after);
        log(`     ${method}: ${valid ? `in front after: ${after}` : "not valid (the island did not get focus)"}`);
      }
    }
    onHotkey = () => {};

    log("");
    log(`Part 2, CONFIRM: ${rounds * METHODS.length} times, click the grey window, then "Yes" in the small confirm window.`);
    let confirmFocusedByItself = 0;
    let confirmsShown = 0;
    for (let round = 0; round < rounds; round++) {
      for (const method of METHODS) {
        // Her window in front, as during a task: she clicks it first (the hand-back of the trial before may have
        // failed, and nothing here may move focus without her).
        log(`  ${round * METHODS.length + METHODS.indexOf(method) + 1}: click the grey window`);
        // One read at a time (never two in flight), and every 5 s it says what IS in front, so a stall names itself.
        const started = Date.now();
        let lastSaid = started;
        let seen = await foreground();
        while (seen !== "her window") {
          if (Date.now() - started > INPUT_WAIT_MS) throw new Error(`no click on the grey window in 60 s (in front: ${seen})`);
          if (Date.now() - lastSaid >= 5000) {
            const [, cls = "", exists = "?", hung = "?", visible = "?"] = (await helper.ask(`FGINFO ${her}`)).split(" ");
            const className = Buffer.from(cls, "base64").toString("utf8");
            log(`     (waiting; in front now: ${seen}, class "${className}"; grey window exists ${exists}, not responding ${hung}, visible ${visible})`);
            lastSaid = Date.now();
          }
          await wait(250);
          seen = await foreground();
        }
        await wait(300);
        const click = nextEvent(INPUT_WAIT_MS);
        onYes = click.fire;
        if (confirm.isMinimized()) confirm.restore();
        confirm.show();
        confirm.focus();
        await wait(300);
        confirmsShown += 1;
        if ((await foreground()) === "confirm") confirmFocusedByItself += 1;
        log(`     then click "Yes"`);
        await click.promise;
        await wait(150);
        const valid = (await foreground()) === "confirm";
        const after = valid ? await handBack(confirm, method) : null;
        if (!valid) confirm.hide();
        record(`confirm / ${method}`, valid, after);
        log(`     ${method}: ${valid ? `in front after: ${after}` : "not valid (the confirm did not have focus after the click)"}`);
      }
    }

    log("");
    log("--- results (her window in front after is what a task needs; only trials that began with ours focused count)");
    for (const [key, row] of tally) {
      const others = [...row.afters].map(([name, n]) => `${name} ${n}`);
      log(`  ${key}: her window in front after ${row.after} of ${row.valid} valid` + (others.length > 0 ? ` (otherwise: ${others.join(", ")})` : ""));
    }
    log(`  the confirm window took the keyboard by itself, with her window in front: ${confirmFocusedByItself} of ${confirmsShown}`);
    for (const [key, n] of answers) log(`  answered ${key}: ${n}`);
    island.destroy();
    confirm.destroy();
    notch.destroy();
  } catch (error) {
    log(`STOPPED: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    globalShortcut.unregisterAll();
    helperChild.stdin.write("QUIT\n");
    for (const child of children) child.kill();
    app.quit();
  }
});
