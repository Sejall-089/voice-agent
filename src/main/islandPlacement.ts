import {
  ISLAND_MARGIN,
  islandAnchorFor,
  islandBounds,
  islandSize,
  readIslandHeight,
  type IslandAnchor,
} from "../core/island.ts";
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
//
// NOTEPAD-FONT F3: IT MOVES OUT OF THE MARKER'S WAY. Live, "point to View" drew the marker on top
// of the island, which sat over Notepad's View menu. While a marker is up its footprint is held,
// and every placement (the pointing answer itself, and each height report after it, since a
// longer answer can grow into the marker) puts the island at the top or the bottom of the work
// area, whichever covers none of it (core/island.ts islandAnchorFor). It goes back to the top
// only when the bar is next shown from hidden: never while it is on screen being read.

export interface IslandWindow {
  setBounds(bounds: Rect): void;
  isDestroyed(): boolean;
  isVisible(): boolean;
}

export class IslandPlacement {
  private height: number | null = null;
  private anchor: IslandAnchor = "top";
  // What the pointing marker draws, while the island is keeping clear of it (notepad-font F3).
  private footprint: Rect | null = null;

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

  // A display changed: the same height and place, on the work area as it is now.
  reposition(): boolean {
    return this.place();
  }

  // M38 F6, notepad-font F3. Every show of a hidden bar comes through here (WindowsShell
  // showWindow): it opens at the top centre, and whatever marker it kept clear of is forgotten.
  placeForShow(): boolean {
    this.footprint = null;
    this.anchor = "top";
    return this.place();
  }

  // Notepad-font F3. A marker is about to be drawn over `footprint` (screen DIP). A hidden island
  // is left alone: a hidden window resized or moved can show its old picture at the next show
  // (core/island.ts), and that show places it anyway. Returns where the island now is, or null
  // when it was left alone, so main can log which way it went (the re-watch's proof the path ran).
  avoid(footprint: Rect): IslandAnchor | null {
    if (this.window.isDestroyed() || !this.window.isVisible()) return null;
    this.footprint = footprint;
    return this.place() ? this.anchor : null;
  }

  private place(): boolean {
    if (this.window.isDestroyed()) return false;
    const area = this.workArea();
    const size = islandSize(this.height, area);
    if (this.footprint !== null) {
      this.anchor = islandAnchorFor(this.footprint, area, size, this.anchor);
    }
    this.window.setBounds(islandBounds(area, size, ISLAND_MARGIN, this.anchor));
    return true;
  }
}
