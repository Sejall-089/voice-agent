// M44c real-shell check: one "Show me" step, end to end, on the REAL pieces:
//   - the shipped `pointTo` handler (src/core/tools/task/pointTo.ts), the code a walkthrough step runs;
//   - the real marker window and page (WindowsScreen -> PointerOverlay -> renderer/overlay.html), drawing a HELD box
//     (no 15 s dismiss, drawn at once);
//   - the shipped WindowsPointerWatcher, shared through SharedPointerPresses (what the jobs notch now uses too), and
//     the core PressWaiter that judges her press in DIP with 1 px of slack.
// The control's rect starts in NATIVE pixels, as UI Automation reports it, and pointTo converts it to DIP itself
// (`displayForNative` + `toScreenRect`), so the conversion the app runs is the one checked.
//
//   npm run build            (once: the marker page, out/renderer/overlay.html)
//   node scripts/ask-recon/run.mjs task-step
//
// IT SENDS NO KEYS AND MOVES NO MOUSE. It opens one grey window of its own in the middle of the primary display with
// three "buttons" drawn on it, and the app's marker over them, one step at a time. YOU click. Nothing else is read:
// the watcher reports mouse buttons and the pointer only. It never ticks a checklist box: you say what you saw.
//
//   Step 1 (held, and presses outside ignored): the box on "Button A" stays up. Wait until the grey window's
//          counter passes 20 s (past the ordinary marker's 15 s), click OUTSIDE the box twice, then INSIDE it once.
//   Step 2 (another box): the box moves to "Button B". Click inside it.
//   Step 3 (Stop): the box is on "Button C". Do NOT click. After 10 s the script stops the step, as the jobs notch's
//          x does, and the box must go.
// Each step has 2 minutes, after which it ends as the app would ("no press").
import { app, BrowserWindow, screen } from "electron";
import { WindowsPointerWatcher } from "../../src/main/shell/WindowsPointerWatcher.ts";
import { SharedPointerPresses } from "../../src/main/shell/sharedPresses.ts";
import { WindowsScreen } from "../../src/main/screen/WindowsScreen.ts";
import { PressWaiter, type PressPoint } from "../../src/core/task/press.ts";
import { TaskClock } from "../../src/core/task/bounds.ts";
import { pointToTool } from "../../src/core/tools/task/pointTo.ts";
import type { StepEnd, TaskStepDeps } from "../../src/core/task/engine.ts";
import type { TaskControl } from "../../src/core/task/types.ts";
import { NO_HANDS } from "../../src/core/task/act.ts";
import type { ToolDeps } from "../../src/core/types.ts";

const log = (line: string): void => console.log(`[recon] ${line}`);

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const BUTTONS: { name: string; at: Rect }[] = [
  { name: "Button A", at: { x: 60, y: 120, width: 140, height: 44 } },
  { name: "Button B", at: { x: 420, y: 120, width: 140, height: 44 } },
  { name: "Button C", at: { x: 240, y: 280, width: 140, height: 44 } },
];

function page(): string {
  const buttons = BUTTONS.map(
    (b) =>
      `<div style="position:absolute;left:${b.at.x}px;top:${b.at.y}px;width:${b.at.width}px;height:${b.at.height}px;` +
      `background:#e8eaed;border:1px solid #5f6368;border-radius:6px;display:flex;align-items:center;justify-content:center">${b.name}</div>`,
  ).join("");
  return `<!doctype html><html><body style="margin:0;background:#9aa0a6;font:15px Segoe UI;color:#111;height:100vh;position:relative">
<div style="padding:12px">M44c check. <span id="t">0</span> s. Follow the terminal.</div>${buttons}
<script>const s=Date.now();setInterval(()=>{document.getElementById("t").textContent=Math.floor((Date.now()-s)/1000)},250);
document.addEventListener("mousedown", e => console.log("CLICK " + e.screenX + " " + e.screenY));</script>
</body></html>`;
}

app.whenReady().then(async () => {
  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const windowRect: Rect = {
    x: Math.round(area.x + area.width / 2 - 320),
    y: Math.round(area.y + area.height / 2 - 200),
    width: 640,
    height: 400,
  };
  log(`display scale ${display.scaleFactor}`);
  const beneath = new BrowserWindow({ ...windowRect, frame: false, resizable: false, show: false, skipTaskbar: true });
  let clicks = 0;
  beneath.webContents.on("console-message", (_event, _level, message) => {
    if (/^CLICK /.test(message)) clicks += 1;
  });
  await beneath.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page())}`);
  beneath.show();

  const shared = new SharedPointerPresses(new WindowsPointerWatcher());
  const feed = shared.feed();
  // Every press the shared watcher sees, for the log: inside the current box or not is the waiter's business.
  const seen: PressPoint[] = [];
  const unwatch = shared.subscribe((point) => seen.push(point));
  const started = Date.now();
  await feed.ready();
  log(`watcher ready in ${Date.now() - started} ms`);

  const shell = new WindowsScreen({ log: (line) => log(line.replace(/^\[main\] /, "")) });
  const presses = new PressWaiter(feed);
  const overlaysUp = (): number => BrowserWindow.getAllWindows().filter((w) => w !== beneath && w.isVisible()).length;

  const results: string[] = [];
  for (const [index, button] of BUTTONS.entries()) {
    const step = index + 1;
    // The control as UI Automation would report it: NATIVE pixels.
    const dip = { x: windowRect.x + button.at.x, y: windowRect.y + button.at.y, width: button.at.width, height: button.at.height };
    const native = screen.dipToScreenRect(null, dip);
    const control: TaskControl = {
      number: step,
      name: button.name,
      controlType: "Button",
      position: "middle",
      enabled: true,
      rect: native,
      automationId: "",
      actions: ["invoke"],
      password: false,
    };
    const stop = new AbortController();
    let ended: StepEnd | null = null;
    const task: TaskStepDeps = {
      control,
      window: { handle: 0, target: "ordinary", windowRect: native, app: "recon", title: "recon", controls: [control] },
      mode: "show",
      clock: new TaskClock(() => Date.now()),
      index: step,
      signal: stop.signal,
      presses,
      stillInFront: () => Promise.resolve(true),
      end: (why) => {
        ended = why;
      },
      // M44d's: a walkthrough step acts on nothing.
      hands: NO_HANDS,
      handedToHer: () => {},
    };
    const deps = { screen: shell, task } as unknown as ToolDeps;
    const pressesBefore = seen.length;
    const clicksBefore = clicks;
    log("");
    log(
      step === 1
        ? `Step 1: the box is on "${button.name}". Wait until the grey window's counter passes 20 s, click OUTSIDE the box twice, then INSIDE it once.`
        : step === 2
          ? `Step 2: the box is on "${button.name}". Click inside it.`
          : `Step 3: the box is on "${button.name}". Do NOT click. In 10 s the script stops the step; the box must go.`,
    );
    log(`  native rect ${JSON.stringify(native)}, DIP ${JSON.stringify(dip)}`);
    let stopTimer: ReturnType<typeof setTimeout> | null = null;
    if (step === 3) stopTimer = setTimeout(() => stop.abort(), 10_000);
    let at20: number | null = null;
    const check20 = step === 1 ? setTimeout(() => (at20 = overlaysUp()), 20_000) : null;
    const t0 = Date.now();
    const result = await pointToTool.handler({ number: step }, deps);
    if (stopTimer !== null) clearTimeout(stopTimer);
    if (check20 !== null) clearTimeout(check20);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const pressesNow = seen.slice(pressesBefore);
    log(
      `  ended after ${Math.round((Date.now() - t0) / 100) / 10} s: "${result}"; end ${ended ?? "none"}; ` +
        `presses seen ${pressesNow.length}, clicks that reached the window beneath ${clicks - clicksBefore}; ` +
        `marker windows still on screen after the step: ${overlaysUp()}`,
    );
    if (step === 1) log(`  marker windows on screen at 20 s: ${at20 ?? "the step ended before 20 s"}`);
    results.push(`step ${step}: ${result} (end ${ended ?? "none"})`);
  }

  log("");
  log("--- summary");
  for (const line of results) log(`  ${line}`);
  log("  expected: step 1 and 2 \"She clicked it.\" (end none), step 1 held at 20 s (1 marker window) and not ended by the");
  log("  two outside presses; step 3 ended \"stopped\"; no marker window left after any step; every press reached the window beneath.");
  unwatch();
  shared.dispose();
  beneath.destroy();
  app.quit();
});
