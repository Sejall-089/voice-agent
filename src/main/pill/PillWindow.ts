import { islandOutline } from "../../core/island.ts";
import { jobsNotchSize, jobsNotchWindow } from "../../core/jobs/pill.ts";
import { keepOutOfCaptures } from "../contentProtection.ts";
import type { PillView, Rect } from "../../core/jobs/pill.ts";

// The jobs notch's window (M23's status pill; at the top centre, as a compact notch, since M39d).
//
// NO ELECTRON IMPORT. The window is made by a factory main.ts passes in, so everything this
// file decides — which options the window is created with, that it is only ever shown
// inactive, that it is excluded from capture, where it is put — is asserted in a test against
// a fake window, instead of living in main.ts where nothing can check it (CLAUDE.md).
//
// EVERY OPTION BELOW IS LOAD-BEARING, the same way the pointing overlay's are:
//
//   focusable: false + showInactive()
//       The pill appears while the user is typing, dictating, or working in another app. It
//       must never take the keyboard from any of them. Measured (scripts/pill-click-recon.cjs):
//       a real click on a window built this way reaches its page, and neither the window nor
//       this process takes focus or the foreground.
//   setContentProtection(true)
//       It lists the user's own instructions. Excluded from screen capture and screen
//       sharing, as the command bar and the overlay are.
//   alwaysOnTop, skipTaskbar, frameless, transparent, not resizable or movable
//       A status light, not an application window.
//
// UNLIKE THE OVERLAY IT TAKES CLICKS — there is no setIgnoreMouseEvents here — because it is
// where a waiting job is answered from. What a click can ask for is decided in
// PillController, and none of it is an approval.
export const PILL_WINDOW_OPTIONS = {
  show: false,
  frame: false,
  transparent: true,
  resizable: false,
  movable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  focusable: false,
  skipTaskbar: true,
  hasShadow: false,
  alwaysOnTop: true,
} as const;

export type PillWindowOptions = typeof PILL_WINDOW_OPTIONS;

// Just enough of a BrowserWindow to be a pill.
export interface PillBrowserWindow {
  setContentProtection(enable: boolean): void;
  // M36: content protection is re-applied on every show (src/main/contentProtection.ts).
  on(event: "show", listener: () => void): unknown;
  setBounds(bounds: Rect): void;
  // M41 F2. The part of the window that is drawn and takes clicks, relative to its own corner.
  setShape(rects: Rect[]): void;
  showInactive(): void;
  hide(): void;
  isVisible(): boolean;
  isDestroyed(): boolean;
  destroy(): void;
  webContents: { send(channel: string, ...args: unknown[]): void };
}

export interface PillWindowDeps<W extends PillBrowserWindow> {
  create: (options: PillWindowOptions) => W;
  // Load the pill's page into a new window. Resolves when it can receive a view.
  load: (window: W) => Promise<void>;
  // The work area (DIP) of the display the jobs notch lives on, read each time it is placed — a
  // taskbar can move and a resolution can change while the app runs. The island uses the same
  // one, so the two are centred on each other (M39a change 4).
  workArea: () => Rect;
  // M39e. Called after the window is shown: main puts an open confirm back in front of it (owned
  // by the island, the confirm is still covered by a jobs notch shown after it, 3 of 9 points
  // clear, scripts/own-confirm-recon.cjs).
  afterShow?: () => void;
}

export class PillWindow<W extends PillBrowserWindow = PillBrowserWindow> {
  private win: W | null = null;
  private loaded = false;
  private latest: PillView | null = null;

  constructor(private readonly deps: PillWindowDeps<W>) {}

  // Draw this view. `hidden` takes the window off the screen; anything else places it,
  // sends the view and shows it WITHOUT activating it.
  render(view: PillView): void {
    this.latest = view;
    if (view.mode === "hidden") {
      if (this.win !== null && !this.win.isDestroyed() && this.win.isVisible()) this.win.hide();
      return;
    }
    const win = this.ensure();
    this.place(win, view);
    // Before the page has loaded there is nobody to receive it; `ensure` sends the latest
    // view once it has. Showing an empty frame in the meantime would be a flash of nothing.
    if (!this.loaded) return;
    win.webContents.send("pill:view", view);
    if (!win.isVisible()) {
      win.showInactive();
      this.deps.afterShow?.();
    }
  }

  // The jobs notch's window, or null when there is none.
  window(): W | null {
    return this.win !== null && !this.win.isDestroyed() ? this.win : null;
  }

  // M41 F2. What is drawn, on the screen (DIP), or null while nothing is. The window itself is
  // wider than this and the rest of it is not there, so "is the pointer on the jobs notch" and
  // "was that press outside it" are asked of this, never of the window's bounds.
  drawnBounds(): Rect | null {
    const win = this.window();
    if (win === null || !win.isVisible() || this.latest === null || this.latest.mode === "hidden") return null;
    const { window, outline } = this.where(this.latest);
    return { ...outline, x: window.x + outline.x, y: window.y + outline.y };
  }

  // M42b. Its page crashed and is being brought back (recovery/PageGuard.ts): until it has loaded there
  // is nobody to draw a view, so none is sent. Then the latest one is, as after the first load.
  pageGone(): void {
    this.loaded = false;
  }

  pageBack(): void {
    this.loaded = true;
    if (this.latest !== null) this.render(this.latest);
  }

  // The display changed under it: put it back at the top centre.
  reposition(): void {
    const win = this.window();
    if (win === null || this.latest === null || this.latest.mode === "hidden") return;
    this.place(win, this.latest);
  }

  dispose(): void {
    if (this.win !== null && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
    this.loaded = false;
  }

  // The window, then the outline around what the page draws in it.
  private place(win: W, view: PillView): void {
    const { window, outline } = this.where(view);
    win.setBounds(window);
    win.setShape([outline]);
  }

  private where(view: PillView): { window: Rect; outline: Rect } {
    const size = jobsNotchSize(view);
    const window = jobsNotchWindow(this.deps.workArea(), size);
    return { window, outline: islandOutline(window, size) };
  }

  private ensure(): W {
    if (this.win !== null && !this.win.isDestroyed()) return this.win;
    const win = this.deps.create(PILL_WINDOW_OPTIONS);
    // Now AND on every show: set only before the first show, Electron 33 loses it (M36).
    keepOutOfCaptures(win);
    this.win = win;
    this.loaded = false;
    void this.deps.load(win).then(
      () => {
        if (this.win !== win || win.isDestroyed()) return;
        this.loaded = true;
        // Whatever the view is NOW — it may have changed, or gone to hidden, while loading.
        if (this.latest !== null) this.render(this.latest);
      },
      () => {
        // A page that will not load leaves no pill. Jobs are unaffected; they do not depend
        // on being drawn.
      },
    );
    return win;
  }
}
