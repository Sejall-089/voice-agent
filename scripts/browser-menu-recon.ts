// M44 F12. Where does a browser's own menu live when it is open: in the window a task reads, or in a popup window of
// its own that the task never reads? Read-only: no keys, no clicks, no window opened. Through the app's REAL host
// (WindowsElements: TASKFRONT, TASKENUM, TARGETFACTS), plus one PowerShell listing of the visible top-level windows
// of the same process.
//
// PRIVATE: it prints no window title, no control name, no address, no handle. Only window classes, which window is in
// front, and how many controls of each type each window holds.
//
// Run:  npx vite-node scripts/browser-menu-recon.ts [--wait 8]
//   Start it, then within the wait: click the browser, open its main menu (the button at the top right), and leave
//   the menu open until the script prints. Run it once more with the menu closed, for comparison.
import { execFileSync } from "node:child_process";
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { taskWindow } from "../src/core/task/controls.ts";
import type { TaskElement } from "../src/core/task/types.ts";

const argv = process.argv.slice(2);
const at = argv.indexOf("--wait");
const WAIT = at === -1 ? 8 : Number(argv[at + 1] ?? 8);

// The visible top-level windows of one process, in Z-order: handle, class, root owner. Handles stay inside this script.
const LIST = `
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text; using System.Collections.Generic;
public static class VaList {
  public delegate bool Cb(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Cb cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static List<string> Of(uint pid) {
    var rows = new List<string>();
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h)) {
        var c = new StringBuilder(256); GetClassName(h, c, 256);
        rows.Add(h.ToInt64() + " " + GetAncestor(h, 3).ToInt64() + " " + c.ToString());
      }
      return true;
    }, IntPtr.Zero);
    return rows;
  }
}
"@
[VaList]::Of([uint32]$args[0]) | ForEach-Object { $_ }
`;

function windowsOf(pid: number): { handle: number; rootOwner: number; className: string }[] {
  const out = execFileSync("powershell", ["-NoProfile", "-Command", `& { ${LIST} } ${pid}`], { encoding: "utf8" });
  return out
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [h, r, ...c] = line.trim().split(" ");
      return { handle: Number(h), rootOwner: Number(r), className: c.join(" ") };
    });
}

function counts(types: string[]): string {
  const by = new Map<string, number>();
  for (const t of types) by.set(t, (by.get(t) ?? 0) + 1);
  const keep = ["MenuItem", "Menu", "Button", "Edit", "ListItem", "Text"];
  const shown = keep.map((t) => `${t} ${by.get(t) ?? 0}`).join(", ");
  return `${types.length} controls (${shown})`;
}

// What the task's own list (core/task/controls.ts, the list the model is shown) keeps of the menu's items, and why
// the rest went. Names are read only to say whether an item called "Settings" is among them: never printed.
function menuItems(elements: readonly TaskElement[], windowRect: { x: number; y: number; width: number; height: number }): string {
  const items = elements.filter((e) => e.controlType === "MenuItem");
  if (items.length === 0) return "no menu items read";
  const kept = taskWindow({ handle: 1, target: "ordinary", app: "Browser", title: "", windowRect, elements }).controls.filter(
    (c) => c.controlType === "MenuItem",
  );
  const why = { noName: 0, offscreen: 0, noSize: 0, outsideWindow: 0 };
  for (const e of items) {
    const { x, y, width, height } = e.rect;
    if (e.name.trim().length === 0) why.noName += 1;
    else if (e.offscreen) why.offscreen += 1;
    else if (!(width > 0 && height > 0)) why.noSize += 1;
    else if (x + width < windowRect.x || x > windowRect.x + windowRect.width || y + height < windowRect.y || y > windowRect.y + windowRect.height)
      why.outsideWindow += 1;
  }
  const all = taskWindow({ handle: 1, target: "ordinary", app: "Browser", title: "", windowRect, elements }).controls;
  const can = new Map<string, number>();
  for (const c of kept) {
    const key = c.actions.length === 0 ? "nothing" : c.actions.join("+");
    can.set(key, (can.get(key) ?? 0) + 1);
  }
  const canText = [...can.entries()].map(([k, n]) => `${k} ${n}`).join(", ") || "-";
  const firstAt = all.findIndex((c) => c.controlType === "MenuItem");
  const settingsRead = items.some((e) => e.name.trim().toLowerCase() === "settings");
  const settingsKept = kept.some((c) => c.name.trim().toLowerCase() === "settings");
  const settingsActions = kept.find((c) => c.name.trim().toLowerCase() === "settings")?.actions.join("+") ?? "-";
  return (
    `menu items read ${items.length}, kept for the model ${kept.length}; of those dropped: no name ${why.noName}, ` +
    `offscreen ${why.offscreen}, no size ${why.noSize}, outside the window ${why.outsideWindow}, other (dedup or too large) ` +
    `${items.length - kept.length - why.noName - why.offscreen - why.noSize - why.outsideWindow}. ` +
    `Kept items can: ${canText}. The model's whole list: ${all.length} controls, the first menu item at number ` +
    `${firstAt === -1 ? "-" : firstAt + 1}. A "Settings" item: read ${settingsRead ? "yes" : "no"}, kept ${settingsKept ? "yes" : "no"}, can ${settingsActions}.`
  );
}

const reader = new WindowsElements({ target: () => null, ownWindows: () => [] });
try {
  console.log(`Waiting ${WAIT} s: click the browser and open its main menu now, and leave it open.`);
  await new Promise((resolve) => setTimeout(resolve, WAIT * 1000));
  const front = await reader.taskFront();
  const facts = await reader.targetFacts(front.handle);
  console.log(`In front: class ${facts.className}, process ${facts.processName}; ` + `its root owner is ${front.rootOwner === front.handle ? "itself" : "another window"}.`);
  const windows = windowsOf(facts.pid);
  console.log(`That process has ${windows.length} visible top-level window(s), in Z-order:`);
  let n = 0;
  for (const w of windows) {
    n += 1;
    const role = [
      w.handle === front.handle ? "IN FRONT" : "",
      w.handle === front.rootOwner ? "the front's root owner" : "",
      w.rootOwner === front.rootOwner ? "same root owner as the front" : "another root owner",
    ]
      .filter((s) => s.length > 0)
      .join("; ");
    let read: string;
    try {
      const raw = await reader.readTaskWindow(w.handle);
      read = counts(raw.elements.map((e) => e.controlType));
      read += `\n       ${menuItems(raw.elements, raw.windowRect)}`;
    } catch (error) {
      read = `not readable (${(error as Error).name})`;
    }
    console.log(`  ${n}. class ${w.className} [${role}]: ${read}`);
  }
  console.log("A task reads the window in front, or its root owner's window when one of ours is in front (core/task/follow.ts).");
} finally {
  reader.dispose();
  process.exit(0);
}
