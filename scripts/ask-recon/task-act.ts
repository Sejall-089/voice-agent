// M44d real-shell check: "Do it"'s hands, end to end, on the REAL pieces, in ONE WINDOW OF ITS OWN:
//   - the UIA host's new commands (WindowsElements: TASKENUM, TARGETFACTS, FIND, DOACT, FOCUS) and their parsers;
//   - the input host's new commands (WindowsInputInjector: TYPETO, COMBO);
//   - the shipped WindowsTaskHands, with core's judgeFind and judgeFocus deciding between them;
//   - core's taskWindow, so the controls acted on are numbered and described exactly as a task's round sees them.
//
//   node scripts/ask-recon/run.mjs task-act
//
// IT ACTS, BUT ONLY ON ITS OWN WINDOW. It opens one page in the middle of the primary display (a button, a checkbox,
// a text field, a password field, a list and two buttons with the same name), brings it to the front, and presses,
// toggles, sets text, types and presses keys there through the real hosts. Every act and every key checks first that
// THIS window is in front: if you click elsewhere while it runs, the step is refused ("not-front") and nothing
// lands in your other window. So please do not touch the mouse or keyboard for the ~15 s it runs. The page itself
// reports what happened to it (a press count, a checkbox's state, a field's LENGTH), so the check reads back
// without printing any text. It never ticks a checklist box: you say what you saw.
//
// The page's controls are ordinary Chromium controls, which UI Automation exposes as Button (Invoke), CheckBox
// (Toggle), Edit (Value) and ComboBox (ExpandCollapse): the same patterns a desktop app's controls offer.
import { app, BrowserWindow, screen } from "electron";
import { WindowsElements } from "../../src/main/uia/WindowsElements.ts";
import { WindowsInputInjector } from "../../src/main/shell/WindowsInputInjector.ts";
import { WindowsTaskHands } from "../../src/main/task/WindowsTaskHands.ts";
import { classifyTarget } from "../../src/core/task/targets.ts";
import { taskWindow } from "../../src/core/task/controls.ts";
import { parseKeys, type KeyCombo } from "../../src/core/task/keys.ts";
import type { TaskControl, TaskWindow } from "../../src/core/task/types.ts";

const log = (line: string): void => console.log(`[recon] ${line}`);
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const PAGE = `<!doctype html><html><head><title>M44d check</title></head>
<body style="margin:0;background:#9aa0a6;font:15px Segoe UI;color:#111;padding:16px">
<div>M44d check. Please don't touch the mouse or keyboard until the terminal says it is done.</div>
<p><button id="press">Check press</button></p>
<p><label><input id="tick" type="checkbox"> Check toggle</label></p>
<p><input id="field" aria-label="Check field" style="width:300px"></p>
<p><input id="secret" type="password" aria-label="Check secret" style="width:300px"></p>
<p><select id="list" aria-label="Check list"><option>One</option><option>Two</option></select></p>
<p><button>Apart</button> <button>Apart</button></p>
<div style="position:relative;height:40px"><button style="position:absolute;left:0;top:0;width:120px;height:32px">Twin</button><button style="position:absolute;left:0;top:0;width:120px;height:32px">Twin</button></div>
<script>
let presses = 0;
document.getElementById("press").addEventListener("click", () => presses++);
window.report = () => ({
  presses,
  ticked: document.getElementById("tick").checked,
  field: document.getElementById("field").value.length,
  secret: document.getElementById("secret").value.length,
});
</script></body></html>`;

interface Report {
  presses: number;
  ticked: boolean;
  field: number;
  secret: number;
}

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const win = new BrowserWindow({
    x: Math.round(area.x + area.width / 2 - 320),
    y: Math.round(area.y + area.height / 2 - 220),
    width: 640,
    height: 440,
    show: false,
    autoHideMenuBar: true,
  });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
  win.show();
  win.focus();
  await wait(1500);
  const handleBuffer = win.getNativeWindowHandle();
  const handle = Number(handleBuffer.length >= 8 ? handleBuffer.readBigUInt64LE(0) : BigInt(handleBuffer.readUInt32LE(0)));
  log(`display scale ${display.scaleFactor}`);

  const elements = new WindowsElements({ ownWindows: () => [], target: () => null });
  const injector = new WindowsInputInjector();
  const hands = new WindowsTaskHands(elements, injector);
  const report = (): Promise<Report> => win.webContents.executeJavaScript("window.report()") as Promise<Report>;
  const results: { step: string; got: string; expected: string }[] = [];
  const record = (step: string, got: string, expected: string): void => {
    results.push({ step, got, expected });
    log(`${got === expected ? "PASS" : "FAIL"} ${step}: ${got} (expected ${expected})`);
  };

  try {
    const facts = await elements.targetFacts(handle);
    // Our own window: classifyTarget must say so (the do tools refuse it; this check drives the hands directly).
    record("TARGETFACTS on the check's own window", classifyTarget(facts, process.pid), "own");

    // The round's read, as a task sees it. Chromium builds its tree on the first ask, so read until the controls appear.
    let round: TaskWindow | null = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const raw = await elements.readTaskWindow(handle);
      round = taskWindow({ ...raw, handle, target: "ordinary", app: "check", title: raw.windowTitle });
      if (round.controls.some((control) => control.name === "Check press")) break;
      await wait(300);
    }
    if (round === null) throw new Error("no read");
    log(`TASKENUM: ${round.controls.length} controls kept`);
    const find = (name: string, type: string): TaskControl => {
      const control = round!.controls.find((c) => c.name === name && c.controlType === type);
      if (control === undefined) throw new Error(`the check's control "${name}" (${type}) was not in the read`);
      return control;
    };
    const window = { handle, windowRect: round.windowRect };
    const NOT_ASKED = { confirmed: false, keyboard: null };

    const before = await report();
    record("Invoke a button", await hands.act(window, find("Check press", "Button"), { action: "invoke" }), "ok");
    record("  the page counted the press", String((await report()).presses - before.presses), "1");

    record("Toggle a checkbox", await hands.act(window, find("Check toggle", "CheckBox"), { action: "toggle" }), "ok");
    record("  the page's checkbox is ticked", String((await report()).ticked), "true");

    const field = find("Check field", "Edit");
    record("Set a field's text", await hands.act(window, field, { action: "value", text: "M44d check" }), "ok");
    record("  the field's length", String((await report()).field), "10");

    // A password field IS in the list (its name, marked "password field"; never its contents), so "Show me" can
    // point at it. What matters is that no text ever goes into it: the tools refuse it, and so do the hands.
    const secretControl = round.controls.find((c) => c.name === "Check secret");
    record("A password field in the task's list is marked as one", String(secretControl?.password ?? "missing"), "true");
    const raw = await elements.readTaskWindow(handle);
    const secretElement = raw.elements.find((e) => e.name === "Check secret");
    if (secretElement !== undefined) {
      const secret: TaskControl = {
        number: 99,
        name: secretElement.name,
        controlType: secretElement.controlType,
        position: "middle",
        enabled: secretElement.enabled,
        rect: secretElement.rect,
        automationId: secretElement.automationId,
        actions: ["value"],
        password: secretElement.password,
      };
      record("Set text in a password field", await hands.act(window, secret, { action: "value", text: "x" }), "password");
      record("  the password field's length", String((await report()).secret), "0");
    } else {
      record("The password field read by the host", "missing", "present");
    }

    // Two controls with one name at different places: told apart by where they are, and the one asked for is pressed.
    record("Two controls with one name, apart", await hands.act(window, find("Apart", "Button"), { action: "invoke" }), "ok");
    // Twins: one name, one place (Explorer has these). Never a guess.
    record("Two controls with one name, at one place", await hands.act(window, find("Twin", "Button"), { action: "invoke" }), "several");
    record(
      "The window rect differs from the read's",
      await hands.act({ handle, windowRect: { ...round.windowRect, x: round.windowRect.x + 10 } }, find("Check press", "Button"), { action: "invoke" }),
      "moved",
    );
    record("  no press counted for the refused acts", String((await report()).presses - before.presses), "1");

    // Typing goes where the focus is: focus the field from the page, then type and press keys through SendInput.
    await win.webContents.executeJavaScript(`document.getElementById("field").focus(); true`);
    await wait(200);
    record("Type into the focused field", await hands.typeText(window, " typed"), "ok");
    await wait(300);
    record("  the field's length", String((await report()).field), "16");
    record("Press Ctrl+A", await hands.pressKeys(window, parseKeys("Ctrl+A") as KeyCombo, NOT_ASKED), "ok");
    record("Press Backspace", await hands.pressKeys(window, parseKeys("Backspace") as KeyCombo, NOT_ASKED), "ok");
    await wait(300);
    record("  the field's length", String((await report()).field), "0");

    await win.webContents.executeJavaScript(`document.getElementById("secret").focus(); true`);
    await wait(200);
    record("Type into a focused password field", await hands.typeText(window, "x"), "password");
    record("  the password field's length", String((await report()).secret), "0");

    record("Open a list", await hands.act(window, find("Check list", "ComboBox"), { action: "expand", open: true }), "ok");
    await wait(500);
    record("Press Escape", await hands.pressKeys(window, parseKeys("Escape") as KeyCombo, NOT_ASKED), "ok");

    // A real window of ours BEHIND the check's window (shown without taking focus): nothing is sent to it at all.
    const behind = new BrowserWindow({ x: 0, y: 0, width: 200, height: 120, show: false, focusable: true });
    await behind.loadURL("data:text/html;charset=utf-8,behind");
    behind.showInactive();
    await wait(500);
    const behindBuffer = behind.getNativeWindowHandle();
    const behindHandle = Number(behindBuffer.length >= 8 ? behindBuffer.readBigUInt64LE(0) : BigInt(behindBuffer.readUInt32LE(0)));
    record("Type into a window not in front", await hands.typeText({ ...window, handle: behindHandle }, "x"), "not-front");
    record("Press a key in a window not in front", await hands.pressKeys({ ...window, handle: behindHandle }, parseKeys("Enter") as KeyCombo, NOT_ASKED), "not-front");
    behind.destroy();
  } catch (error) {
    log(`STOPPED: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    const failed = results.filter((r) => r.got !== r.expected);
    log("");
    log(`--- ${results.length - failed.length} of ${results.length} as expected`);
    for (const r of failed) log(`  FAIL ${r.step}: ${r.got} (expected ${r.expected})`);
    elements.dispose();
    injector.dispose();
    win.destroy();
    app.quit();
  }
});
