// Keeping the app's own windows out of screen captures: the command bar, the status pill and
// the pointing overlay (M36 finding).
//
// MEASURED ON ELECTRON 33 / WINDOWS 11 (scripts/screen-talk-recon.cjs, 2026-12-04):
// `setContentProtection(true)` called BEFORE a window is first shown is SILENTLY LOST. The
// window shows up whole in a `desktopCapturer` frame (96.8% of a magenta probe captured). The
// same call made once the window is on screen works (0.0%). M15's recon set it after showing, so
// it passed; main.ts, PillWindow and PointerOverlay all set it at creation, so for every
// milestone since, none of the three was actually excluded: not from this app's screenshots,
// and not from screen sharing either.
//
// Re-measured on Electron 45 (M42a): set before the first show, it now holds (0.0%). Kept as it is.
//
// So it is set now, and again every time the window is shown. Setting it on a window that
// already has it is harmless.

export interface ProtectableWindow {
  setContentProtection(enable: boolean): void;
  on(event: "show", listener: () => void): unknown;
}

export function keepOutOfCaptures(win: ProtectableWindow): void {
  win.setContentProtection(true);
  win.on("show", () => win.setContentProtection(true));
}
