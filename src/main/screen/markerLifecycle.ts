// When the pointing marker's window is made, shown and taken away (taskbar pointing, live finding
// 1.1). No electron here, so tests/markerLifecycle.test.ts can drive it; PointerOverlay supplies
// the real window.
//
// THE BUG THIS FIXES. Sejal, 1.1: "before pointing to volume, the pointer appeared in File menu
// for a milli sec". The marker used to be ONE window for the life of the app: clear() hid it,
// point() loaded the next page into it while hidden, then showed it. A hidden window keeps the
// last picture it painted, and Chromium paints nothing while the window is hidden, so the show
// put the PREVIOUS answer on screen until the new page's first frame arrived.
// scripts/overlay-flash-recon.cjs read the screen and measured it (2026-12-06, 8 rounds each):
//   - as point() did:  the previous marker on screen in 8 of 8, for 30-90 ms after the show;
//   - shown at opacity 0, made opaque two animation frames later: 7 of 8. The frames run at
//     about 30 ms, but the new picture reaches the screen at about 200 ms, so this still
//     uncovers the old one;
//   - the page blanked and painted before hiding: 0 of 8, but it rests on a frame being painted
//     in time, on a PC that was loaded enough in 0.1 to take 9 s over one line of speech;
//   - a NEW WINDOW FOR EVERY ANSWER: 0 of 8, about 35 ms slower to load (195 ms against 160).
// The last is the one here, because it holds by construction: a window that has never painted
// another answer has no other answer to show. clear() destroys the window; nothing is reused.
//
// It is also M16.11's bug (the previous answer drawn) in a third form. The first was a page that
// did not reload, the second was not a page at all but the OS's copy of it.

export interface MarkerWindow {
  // Load the marker page. May never settle if the window is destroyed first.
  load(params: URLSearchParams): Promise<void>;
  // Show without taking focus, and re-assert topmost.
  show(): void;
  destroy(): void;
}

export class MarkerLifecycle {
  private current: { window: MarkerWindow; gone: () => void } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly open: () => MarkerWindow,
    private readonly dismissAfterMs: number,
  ) {}

  async point(params: URLSearchParams): Promise<void> {
    // The previous answer goes now, window and all: a new question makes it stale.
    this.clear();

    const window = this.open();
    let gone!: () => void;
    const removed = new Promise<"removed">((resolve) => {
      gone = () => resolve("removed");
    });
    const mine = { window, gone };
    this.current = mine;

    let outcome: "loaded" | "removed";
    try {
      // Raced against removal: Electron does not promise a load settles once its window is
      // destroyed, and pointAt awaits this.
      outcome = await Promise.race([window.load(params).then(() => "loaded" as const), removed]);
    } catch (error) {
      // Superseded while loading: the failure was the removal's, and nobody is waiting on it.
      if (this.current !== mine) return;
      this.clear();
      throw error;
    }
    if (outcome === "removed" || this.current !== mine) return;

    window.show();
    this.arm();
  }

  clear(): void {
    this.cancelTimer();
    const current = this.current;
    this.current = null;
    if (current === null) return;
    current.window.destroy();
    current.gone();
  }

  private arm(): void {
    this.cancelTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.clear();
    }, this.dismissAfterMs);
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
