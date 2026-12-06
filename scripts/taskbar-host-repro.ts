// Taskbar pointing, live finding 0.1 — READ-ONLY reproduction through the real UIA host.
//
// Sejal's 0.1 ("where's the file menu?" in Notepad) answered "I can't point inside this window
// yet" with "[pointing] taskbar not read" in the terminal: the window read AND the taskbar read
// failed. This drives the real `WindowsElements` host the way pointAt does (probe, enumerate,
// readTaskbar) against Notepad's window, and prints every raw line the host answers. It clicks
// nothing, presses nothing and moves no focus.
//
//   npx vite-node scripts/taskbar-host-repro.ts
import { execFileSync } from "node:child_process";
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";

const hwnd = Number(
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      "(Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).MainWindowHandle.ToInt64()",
    ],
    { encoding: "utf8" },
  ).trim() || "0",
);
console.log(`notepad hwnd: ${hwnd}`);

const reader = new WindowsElements({ ownWindows: () => [], target: () => (hwnd === 0 ? null : hwnd) });
// Every raw reply, as the host wrote it (shortened).
const proto = reader as unknown as { send: (c: string, t: number) => Promise<string> };
const send = proto.send.bind(reader);
proto.send = async (command: string, timeout: number) => {
  const line = await send(command, timeout);
  console.log(`  ${command.padEnd(12)} -> ${line.slice(0, 90)}${line.length > 90 ? "…" : ""}`);
  return line;
};

const step = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
  try {
    const value = await fn();
    const summary =
      value === null
        ? "null"
        : typeof value === "object" && value !== null && "elements" in value
          ? `${(value as { elements: unknown[] }).elements.length} elements`
          : JSON.stringify(value);
    console.log(`${label}: ok, ${summary}`);
  } catch (error) {
    console.log(`${label}: THREW ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  }
};

for (let round = 1; round <= 2; round++) {
  console.log(`--- round ${round}`);
  await step("probe", () => reader.probe());
  await step("enumerate", () => reader.enumerate());
  await step("readTaskbar", () => reader.readTaskbar());
  await step("probe again", () => reader.probe());
}
reader.dispose();
