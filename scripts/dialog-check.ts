// docs/dialogs-plan.md: can a task press an older Windows dialog's buttons, and does it ask before the ones that matter?
// The app's own host (TASKENUM, FIND, DOACT, FOCUS) and the real core, on windows this script opens itself.
//
//   node node_modules/vite-node/vite-node.mjs scripts/dialog-check.ts
//
// It opens a small window, a message box and a Save window on a temporary folder, and presses buttons in those only: every
// press is refused by the app unless that very window is in front. No key, no mouse, no model. It must keep the front for
// about 20 s, so don't click elsewhere. What a press did is read from what the windows wrote down and from the file, never
// from the app's own answer.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActOutcome } from "../src/core/task/act.ts";
import { appRiskOf } from "../src/core/task/appRisk.ts";
import { taskWindow } from "../src/core/task/controls.ts";
import type { TaskControl, TaskWindow } from "../src/core/task/types.ts";
import { WindowsTaskHands } from "../src/main/task/WindowsTaskHands.ts";
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";

const WINDOWS = String.raw`
param([string]$dir, [string]$said)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Windows.Forms;
public class OldForm : Form {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(int ex, string cls, string text, int style, int x, int y, int w, int h, IntPtr parent, IntPtr id, IntPtr inst, IntPtr p);
  [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr h);
  public string Said;
  public bool Side;
  IntPtr first;
  protected override bool ShowWithoutActivation { get { return Side; } }
  void Put(string text, int kind, int id, int y, bool enabled) {
    IntPtr h = CreateWindowEx(0, "BUTTON", text, 0x50010000 | kind | (enabled ? 0 : 0x08000000), 20, y, 200, 32, Handle, new IntPtr(id), IntPtr.Zero, IntPtr.Zero);
    if (first == IntPtr.Zero) first = h;
  }
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); if (Side) { Put("Next door", 0, 105, 20, true); return; } Put("Place order", 0, 101, 20, true); Put("Greyed out", 0, 102, 60, false); Put("Old tick", 3, 103, 100, true); Put("Leave", 1, 104, 140, true); }
  protected override void OnShown(EventArgs e) { base.OnShown(e); if (Side) return; SetFocus(first); var side = new OldForm { Said = Said, Side = true, Text = "Voice Agent check, side", Width = 300, Height = 120, StartPosition = FormStartPosition.Manual, Left = Right + 10, Top = Top }; side.Show(this); }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x0111) { int id = m.WParam.ToInt32() & 0xFFFF; if (id > 100 && id < 106) { File.AppendAllText(Said, "pressed " + id + "\n"); if (id == 104) { BeginInvoke(new Action(Close)); } } }
    base.WndProc(ref m);
  }
}
'@
$t = New-Object Windows.Forms.Timer; $t.Interval = 60000; $t.Add_Tick({ [Environment]::Exit(0) }); $t.Start()
$f = New-Object OldForm; $f.Said = $said; $f.Text = 'Voice Agent check'; $f.Width = 300; $f.Height = 260; $f.TopMost = $true
[void]$f.ShowDialog()
$o = New-Object Windows.Forms.Form; $o.Text = 'Voice Agent check, owner'; $o.TopMost = $true
$o.Add_Shown({
  $r = [Windows.Forms.MessageBox]::Show($o, 'Is this the check?', 'Voice Agent check, box', 'YesNoCancel'); [IO.File]::AppendAllText($said, "box $r" + [char]10)
  $s = New-Object Windows.Forms.SaveFileDialog; $s.InitialDirectory = $dir; $s.Title = 'Voice Agent check, save'; $s.FileName = 'there.txt'
  $s.Add_FileOk({ [IO.File]::WriteAllText($s.FileName, 'new') })
  $r = $s.ShowDialog($o); [IO.File]::AppendAllText($said, "save $r" + [char]10); $o.Close() })
[Windows.Forms.Application]::Run($o)
`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(what: string, ok: boolean, detail = ""): void {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail === "" ? "" : `: ${detail}`}`);
}

const folder = mkdtempSync(join(tmpdir(), "va-dialog-check-"));
const dir = join(folder, "files");
const said = join(folder, "said.txt");
mkdirSync(dir);
writeFileSync(join(dir, "there.txt"), "old");
writeFileSync(join(folder, "windows.ps1"), WINDOWS);
const heard = (): string[] => (existsSync(said) ? readFileSync(said, "utf8").split("\n").filter((line) => line !== "") : []);
const kept = (): string => readFileSync(join(dir, "there.txt"), "utf8");

const elements = new WindowsElements({ target: () => null });
const typist = { typeInto: () => Promise.reject(new Error("no typing here")), pressCombo: () => Promise.reject(new Error("no keys here")) };
const hands = new WindowsTaskHands(elements, typist);
const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", join(folder, "windows.ps1"), dir, said], { stdio: "ignore" });

// The window in front, once it is one of this script's and holds the control named. Any other window is never read.
async function until(name: string): Promise<TaskWindow | null> {
  for (let look = 0; look < 40; look += 1) {
    const { handle } = await elements.taskFront();
    const facts = handle === 0 ? null : await elements.targetFacts(handle).catch(() => null);
    if (facts?.pid === child.pid) {
      const raw = await elements.readTaskWindow(handle);
      const window = taskWindow({ handle, target: "app", app: "check", title: raw.windowTitle, windowRect: raw.windowRect, elements: raw.elements });
      if (window.controls.some((control) => control.name === name)) return window;
    }
    await sleep(250);
  }
  return null;
}
const named = (window: TaskWindow, name: string): TaskControl | undefined => window.controls.find((control) => control.name === name);
const press = (window: TaskWindow, control: TaskControl): Promise<ActOutcome> =>
  hands.act({ handle: window.handle, windowRect: window.windowRect }, control, { action: "invoke" });

// Is the button there, does it ask, and does pressing it do what it says?
async function pressed(window: TaskWindow | null, name: string, asks: boolean, what: string, done: () => boolean): Promise<void> {
  const control = window === null ? undefined : named(window, name);
  if (window === null || control === undefined) return check(`${what}: "${name}" is there`, false, "not found, or another window was in front");
  check(`${what}: "${name}" is a button a task can press`, control.controlType === "Button" && control.actions.includes("invoke"));
  check(`${what}: "${name}" ${asks ? "asks first" : "doesn't ask"}`, (appRiskOf(control, "invoke") !== null) === asks);
  const outcome = await press(window, control);
  for (let wait = 0; wait < 30 && !done(); wait += 1) await sleep(100);
  check(`${what}: pressing it did it`, outcome === "ok" && done(), outcome);
}

try {
  const plain = await until("Place order");
  if (plain !== null) {
    const tick = named(plain, "Old tick");
    check("an old tick is left for her to click", tick === undefined || tick.actions.length === 0);
    const grey = named(plain, "Greyed out");
    check("a greyed-out button is refused", grey !== undefined && !grey.enabled && (await press(plain, grey)) === "disabled");
    const at = await hands.keyboardAt({ handle: plain.handle, windowRect: plain.windowRect });
    check("with the keyboard on Place order, Enter would ask", at?.kind === "Button" && at.does === "risky", `${at?.kind} ${at?.does}`);
    const order = named(plain, "Place order")!;
    check("a press meant for another window presses nothing", (await press({ ...plain, handle: plain.handle + 1 }, order)) !== "ok");
    // The host's own last checks, with core's in front of them left out.
    const straight = async (name: string, action: "invoke" | "scroll"): Promise<string> => {
      const { found } = await elements.findForAct(plain.handle, "Button");
      const index = found.findIndex((element) => element.name === name);
      return index === -1 ? "not found" : await elements.doAct(index, { action });
    };
    check("the host itself: a greyed-out button is refused", (await straight("Greyed out", "invoke")) === "disabled");
    check("the host itself: an old tick is refused", (await straight("Old tick", "invoke")) === "unsupported");
    check("the host itself: a button is only ever pressed", (await straight("Place order", "scroll")) === "unsupported");
    const beside = await straight("Next door", "invoke");
    check("the host itself: a button in a second window, not in front, is refused", beside === "not-front", beside);
    await sleep(300);
    check("nothing had been pressed so far", heard().length === 0, heard().join(", "));
  }
  await pressed(plain, "Place order", true, "an app's window", () => heard().includes("pressed 101"));
  await pressed(plain, "Leave", false, "an app's window", () => heard().includes("pressed 104"));
  if (plain !== null) check("a window that is gone presses nothing", (await press(plain, named(plain, "Leave")!)) !== "ok");

  const box = await until("No");
  check("a message box: Yes asks first", box !== null && named(box, "Yes") !== undefined && appRiskOf(named(box, "Yes")!, "invoke") !== null);
  await pressed(box, "No", true, "a message box", () => heard().includes("box No"));

  await pressed(await until("Save"), "Save", false, "the Save window", () => true);
  await pressed(await until("Yes").then((window) => (window !== null && named(window, "No") !== undefined ? window : null)), "No", true, "Replace it?", () => true);
  const again = await until("Save");
  check("after No, the file is as it was", again !== null && kept() === "old");
  await pressed(again, "Save", false, "the Save window again", () => true);
  await pressed(await until("Yes"), "Yes", true, "Replace it?", () => heard().includes("save OK"));
  check("after Yes, it is replaced", kept() === "new");
  check("each window heard only its own press, once", heard().join(", ") === "pressed 101, pressed 104, box No, save OK", heard().join(", "));
} finally {
  elements.dispose();
  child.kill();
  await sleep(500);
  rmSync(folder, { recursive: true, force: true });
}
console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
