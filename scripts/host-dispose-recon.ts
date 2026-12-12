// DOES QUITTING A HELPER TAKE THE APP DOWN? The app's own persistent PowerShell hosts, started
// with one read-only request and then disposed, CYCLES times in one process. A write to a host
// that has just been killed can fail with EPIPE; with no stdin error listener that error is thrown
// and ends the process. scripts/pointer-watcher-dispose-recon.ts reproduced it for the pointer
// watcher (1 run in 5); this does the same for the other two.
//
//   --host input   WindowsInputInjector: getForegroundWindow() (reads the foreground window's
//                  title), then dispose (QUIT, then kill). It TYPES NOTHING and presses no key.
//   --host uia     WindowsElements: snapshotForeground() (reads the foreground window's handle),
//                  then dispose (end stdin, then kill). It clicks nothing.
//
//   --inflight     after the first read, start a second one and dispose WITHOUT waiting for it:
//                  two writes in flight at the kill, as the pointer watcher's STOP then QUIT were
//                  when it crashed. The second read's rejection is expected and caught.
//
//   npx vite-node scripts/host-dispose-recon.ts --host input|uia [--cycles 10] [--inflight]
//
// Prints one line per cycle and "survived N cycles" at the end. A crash ends the process before
// that line, with the error.
import { WindowsInputInjector } from "../src/main/shell/WindowsInputInjector.ts";
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] ?? fallback);
}

const host = arg("host", "input");
const cycles = Number(arg("cycles", "10"));
const inflight = process.argv.includes("--inflight");
if (host !== "input" && host !== "uia") {
  console.log("--host must be input or uia");
  process.exit(2);
}

for (let i = 1; i <= cycles; i += 1) {
  if (host === "input") {
    const injector = new WindowsInputInjector();
    await injector.getForegroundWindow();
    if (inflight) void injector.getForegroundWindow().catch(() => undefined);
    injector.dispose();
  } else {
    const elements = new WindowsElements({ ownWindows: () => [], target: () => null });
    await elements.snapshotForeground();
    if (inflight) void elements.snapshotForeground().catch(() => undefined);
    elements.dispose();
  }
  // Long enough for a failed write's error to be raised before the next cycle.
  await new Promise((resolve) => setTimeout(resolve, 300));
  console.log(`cycle ${i}: disposed, still running`);
}
console.log(`survived ${cycles} cycles`);
