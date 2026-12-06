import { islandBounds, islandSize, readIslandHeight } from "../core/island.ts";
import type { Rect } from "../core/jobs/pill.ts";

// M38a. Where the command bar's window sits and how tall it is, handled here rather than in
// main.ts so a test can reach it (CLAUDE.md: anything living in main.ts has no test that could
// fail).
//
// The page measures its own card and reports the height it needs (commandbar:height). Only the
// bar's own page may size the bar, and only with a finite positive number: anything else is
// ignored and the window keeps its size. The last good height is kept, so a display change (a
// resolution or scale change, the taskbar moved) re-places the island at the size it already had.
//
// Nothing here runs on hide: the island recon measured a window resized while hidden putting the
// previous answer back on screen after the next show (core/island.ts).

export interface IslandWindow {
  setBounds(bounds: Rect): void;
  isDestroyed(): boolean;
}

export class IslandPlacement {
  private height: number | null = null;

  constructor(
    private readonly window: IslandWindow,
    // The primary display's work area, in DIP, read each time the island is placed.
    private readonly workArea: () => Rect,
  ) {}

  // Where the window is created, before the page has measured anything.
  initialBounds(): Rect {
    const area = this.workArea();
    return islandBounds(area, islandSize(null, area));
  }

  // The page's report. Returns whether the window was re-sized.
  onHeight(fromBar: boolean, value: unknown): boolean {
    if (!fromBar) return false;
    const height = readIslandHeight(value);
    if (height === null) return false;
    this.height = height;
    return this.place();
  }

  // A display changed: the same height, placed on the work area as it is now.
  reposition(): boolean {
    return this.place();
  }

  private place(): boolean {
    if (this.window.isDestroyed()) return false;
    const area = this.workArea();
    this.window.setBounds(islandBounds(area, islandSize(this.height, area)));
    return true;
  }
}
