// A picture of the screen, taken when the instruction hotkey is pressed (M36, "screen talk").
//
// THIS REVERSES M16.10's "no screenshot is taken", on purpose and with Sejal's approval
// (2026-12-04, spec.md §2): to answer "what's this error?" the model has to see the screen. What
// did NOT change is where pointing positions come from. A screenshot helps the model understand
// what the user is asking about; the marker's rectangle still comes from Windows' list of
// controls, never from the model reading pixels (M15's measured failure: ~208 px off).
//
// The picture lives in memory for one instruction and goes to the model with it. It is never
// written to disk, never put in a job record, and never logged: logs get its byte count at most.

export interface Screenshot {
  mime: "image/jpeg" | "image/png";
  // The encoded image, base64, with no `data:` prefix.
  base64: string;
  // Its pixel size after downscaling.
  width: number;
  height: number;
}

// The longest edge sent to the model. Large enough to read ordinary UI text on a 1080p or 1440p
// display, small enough to keep the request near 100–250 KB (measured by scripts/screen-recon.mjs).
export const SCREENSHOT_LONG_EDGE = 1280;

// How long a capture may take before the instruction goes ahead without one. The recon measured
// ~230–300 ms; this only bounds a capture that has hung.
export const SCREENSHOT_TIMEOUT_MS = 1500;

// The size to ask for: the display's own size scaled so its longer edge is at most `longEdge`,
// aspect ratio kept, never scaled UP, and never below 1 px on either side. A display that reports
// nonsense (zero, negative, not a number) gets null, and nothing is captured.
export function fitLongEdge(
  width: number,
  height: number,
  longEdge: number = SCREENSHOT_LONG_EDGE,
): { width: number; height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const scale = Math.min(1, longEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// Roughly how many bytes the base64 decodes to: what the logs say instead of the picture.
export function screenshotBytes(shot: Screenshot | null | undefined): number {
  if (!shot) return 0;
  const padding = shot.base64.endsWith("==") ? 2 : shot.base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((shot.base64.length * 3) / 4) - padding);
}

// A capture worth sending: something encoded, of a real size. Anything else is treated as no
// capture at all, so a broken grab can never send the model an empty image.
export function isUsableScreenshot(shot: Screenshot | null | undefined): shot is Screenshot {
  return (
    shot !== null &&
    shot !== undefined &&
    (shot.mime === "image/jpeg" || shot.mime === "image/png") &&
    typeof shot.base64 === "string" &&
    shot.base64.length > 0 &&
    shot.width > 0 &&
    shot.height > 0
  );
}

// Holds the ONE capture started at the hotkey until the instruction it belongs to takes it.
//
// Started before the bar opens and awaited only when the instruction is planned, so it costs the
// user no time: the bar, pill and overlay set `setContentProtection(true)`, which keeps them out
// of the frame even when they are already on screen (re-measured on Electron 33, M36 recon).
//
// `take()` EMPTIES the slot. A capture belongs to the press that started it; the next
// instruction must never be planned against an older picture. A new press replaces whatever was
// waiting, and a capture that fails, throws or takes longer than the bound becomes null.
export class ScreenshotSlot {
  private pending: Promise<Screenshot | null> | null = null;

  constructor(private readonly timeoutMs: number = SCREENSHOT_TIMEOUT_MS) {}

  begin(capture: () => Promise<Screenshot | null>): void {
    this.pending = bounded(capture, this.timeoutMs);
  }

  // Drop whatever is waiting, unused.
  clear(): void {
    this.pending = null;
  }

  take(): Promise<Screenshot | null> {
    const pending = this.pending;
    this.pending = null;
    return pending ?? Promise.resolve(null);
  }
}

function bounded(
  capture: () => Promise<Screenshot | null>,
  timeoutMs: number,
): Promise<Screenshot | null> {
  return new Promise<Screenshot | null>((resolve) => {
    let settled = false;
    const finish = (shot: Screenshot | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(isUsableScreenshot(shot) ? shot : null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    let started: Promise<Screenshot | null>;
    try {
      started = capture();
    } catch {
      finish(null);
      return;
    }
    started.then(finish, () => finish(null));
  });
}

// What the hotkey's `beginScreenCapture()` does, in one place both shells share: with the
// setting off, drop anything waiting and capture NOTHING (the capture function is never called);
// with it on, start one. The setting is read at the press, so switching it applies at once.
export function startScreenshot(
  slot: ScreenshotSlot,
  enabled: () => boolean,
  capture: () => Promise<Screenshot | null>,
): void {
  if (!enabled()) {
    slot.clear();
    return;
  }
  slot.begin(capture);
}

// Which of `desktopCapturer`'s screens is the display wanted. Joined on `display_id`, which the
// recon showed matches `screen.getAllDisplays()[].id` on Electron 33. A lone screen with no id is
// taken (nothing else it could be); with several and no match, NONE: a picture of the wrong
// monitor would have the model answer about something the user is not looking at.
export function pickScreenSource<T extends { display_id: string }>(
  sources: readonly T[],
  displayId: number | string,
): T | null {
  const match = sources.find((s) => s.display_id !== "" && String(s.display_id) === String(displayId));
  if (match) return match;
  if (sources.length === 1 && sources[0]!.display_id === "") return sources[0]!;
  return null;
}
