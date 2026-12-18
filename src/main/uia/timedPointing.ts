// Where pointing spends its time (taskbar pointing, live finding 1.2).
//
// 1.2 answered right and took 41.3 s, planning 1.9 of it, and no log line said where the other
// 39 went. The candidates: the window read (core/screen/pointing.ts: a settle loop of probes and
// enumerates, each enumerate allowed ENUM_TIMEOUT_MS = 20 s), the taskbar read, the chooser's
// model call, and the re-checks after it. These wrappers sit between the planner and the real
// reader and chooser and log one line per call:
//
//   [pointing] probe 95 ms (412 elements)
//   [pointing] enumerate 18400 ms (380 elements)
//   [pointing] taskbar read 120 ms (33 elements)
//   [pointing] chooser 2100 ms (45 candidates)
//   [pointing] check 40 ms
//
// The settle loop's own waits (350 ms each) show as the gaps between probes.
//
// DURATIONS AND COUNTS ONLY. No control name, window title or error message: a failure is logged
// by its refusal or reason code, because a chooser failure's message can carry an API error, and
// one of those quotes the key (CLAUDE.md, M37b). The error itself is rethrown untouched, the same
// object, so every caller's `instanceof` and refusal checks see what they always saw.
//
// Applied in main.ts to what the PLANNER is given; main's own pre-warm probe and focus snapshot
// use the reader directly and are not timed here. The clock is injected (M25).

import type { Clock } from "../../core/timing.ts";
import { extensionOf } from "../../core/fileName.ts";
import { frontAppName } from "../../core/screen/frontApp.ts";
import type { ElementChooser, ElementSurface, FileSelection } from "../../core/types.ts";
import { ChooserError, ElementNotFoundError } from "../../core/errors.ts";

type Log = (line: string) => void;

// M43c. The extension, the size and how the window was read; never the file's name or folder.
function describeSelection(f: FileSelection): string {
  return f.kind === "file" ? `${extensionOf(f.path) || "no extension"}, ${f.bytes} bytes, ${f.how}` : `none: ${f.why}`;
}

export function timedElements(inner: ElementSurface, now: Clock, log: Log): ElementSurface {
  return {
    probe: () => timed(now, log, "probe", () => inner.probe(), (p) => `${p.count} elements, ${p.windowClass || "no class"}`),
    enumerate: () => timed(now, log, "enumerate", () => inner.enumerate(), (w) => `${w.elements.length} elements`),
    readTaskbar: () =>
      timed(now, log, "taskbar read", () => inner.readTaskbar(), (w) => (w === null ? "none" : `${w.elements.length} elements`)),
    verifyTarget: () => timed(now, log, "check", () => inner.verifyTarget(), () => null),
    // M39i. The size of what was found inside, never its name.
    readInner: (control) =>
      timed(now, log, "inner read", () => inner.readInner(control), (r) =>
        r === null ? `nothing inside the ${control.rect.width}x${control.rect.height} control` : `${r.width}x${r.height} inside ${control.rect.width}x${control.rect.height}`,
      ),
    // M43b. A count and the wait, never the text or the address.
    readPage: (cap) =>
      timed(now, log, "page read", () => inner.readPage(cap), (p) =>
        p.kind === "page"
          ? `${p.text.length} characters${p.truncated ? ", cut at the cap" : ""}, waited ${p.waitedMs} ms`
          : `no page: ${p.why}, waited ${p.waitedMs} ms`,
      ),
    // M43c. The extension, the size and which way the window was read; never the name or the folder.
    selectedFile: () => timed(now, log, "file selection", () => inner.selectedFile(), describeSelection),
    // M43c part 2: the file picked in the open-file dialog, logged the same way (never its name).
    fileAt: (path: string) => timed(now, log, "chosen file", () => inner.fileAt(path), describeSelection),
    frontKind: () => timed(now, log, "window kind", () => inner.frontKind(), (k) => k),
    // M44 F8: whether the app's name will be told, never the name.
    frontApp: () => timed(now, log, "app in front", () => inner.frontApp(), (facts) => (frontAppName(facts) === null ? "none" : "named")),
  };
}

export function timedChooser(inner: ElementChooser, now: Clock, log: Log): ElementChooser {
  return {
    // Every argument forwarded, in order (M36: a wrapper once dropped the screenshot).
    choose: (candidates, target, windowTitle, screen, asked, taskbarUnreadable) =>
      timed(
        now,
        log,
        "chooser",
        () => inner.choose(candidates, target, windowTitle, screen, asked, taskbarUnreadable),
        () => `${candidates.length} candidates`,
      ),
  };
}

async function timed<T>(
  now: Clock,
  log: Log,
  stage: string,
  call: () => Promise<T>,
  count: (value: T) => string | null,
): Promise<T> {
  const started = now();
  try {
    const value = await call();
    const counted = count(value);
    log(`[pointing] ${stage} ${elapsed(now, started)} ms${counted === null ? "" : ` (${counted})`}`);
    return value;
  } catch (error) {
    log(`[pointing] ${stage} failed after ${elapsed(now, started)} ms (${code(error)})`);
    throw error;
  }
}

function elapsed(now: Clock, started: number): number {
  return Math.max(0, Math.round(now() - started));
}

// The failure's code, never its message.
function code(error: unknown): string {
  if (error instanceof ElementNotFoundError) return error.refusal;
  if (error instanceof ChooserError) return error.reason;
  return error instanceof Error ? error.name : "unknown";
}
