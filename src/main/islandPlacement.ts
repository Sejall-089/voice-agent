import { islandAnchorFor, islandBounds, islandSize, type IslandAnchor } from "../core/island.ts";
import type { Rect } from "../core/jobs/pill.ts";
import { readSize, type Size } from "../core/notch/shape.ts";

// M38a. Where the command bar's window sits and how big it is, handled here rather than in
// main.ts so a test can reach it (CLAUDE.md: anything living in main.ts has no test that could
// fail).
//
// M39b: the page draws a notch and reports the size of everything it draws (commandbar:size), and
// the window is made exactly that size, centred (core/island.ts). During a change the page reports
// the union of the old and new shapes first, waits for this to have applied it (the report is an
// invoke, answered after setBounds), animates, then reports the final shape (core/notch/shape.ts).
// Only the bar's own page may size the bar, and only with finite positive numbers: anything else
// is ignored and the window keeps its size. The last good size is kept, so a display change re-
// places the island at the size it already had.
//
// Nothing here runs on hide: the island recon measured a window resized while hidden putting the
// previous answer back on screen after the next show (core/island.ts).
//
// NOTEPAD-FONT F3: IT MOVES OUT OF THE MARKER'S WAY. While a marker is up its footprint is held,
// and every placement (the pointing answer itself, and each size report after it, since a longer
// answer can grow into the marker) puts the island at the top or the bottom of the work area,
// whichever covers none of it (core/island.ts islandAnchorFor). It goes back to the top only when
// the bar is next shown from hidden: never while it is on screen being read. Since M39b the page
// is told which (`onAnchor`): at the top it draws a notch, at the bottom a floating shape.

export interface IslandWindow {
  setBounds(bounds: Rect): void;
  isDestroyed(): boolean;
  isVisible(): boolean;
}

export class IslandPlacement {
  private size: Size | null = null;
  private anchor: IslandAnchor = "top";
  // What the pointing marker draws, while the island is keeping clear of it (notepad-font F3).
  private footprint: Rect | null = null;

  constructor(
    private readonly window: IslandWindow,
    // The primary display's work area, in DIP, read each time the island is placed.
    private readonly workArea: () => Rect,
    // Told whenever the island changes between the top and the bottom.
    private readonly onAnchor: (anchor: IslandAnchor) => void = () => {},
  ) {}

  // Where the window is created, before the page has measured anything.
  initialBounds(): Rect {
    const area = this.workArea();
    return islandBounds(area, islandSize(null, area));
  }

  // The page's report. Returns whether the window was re-sized.
  onSize(fromBar: boolean, value: unknown): boolean {
    if (!fromBar) return false;
    const size = readSize(value);
    if (size === null) return false;
    this.size = size;
    return this.place();
  }

  // A display changed: the same size and place, on the work area as it is now.
  reposition(): boolean {
    return this.place();
  }

  // Which edge the island is at now.
  currentAnchor(): IslandAnchor {
    return this.anchor;
  }

  // M38 F6, notepad-font F3. Every show of a hidden bar comes through here (WindowsShell
  // showWindow): it opens at the top centre, and whatever marker it kept clear of is forgotten.
  placeForShow(): boolean {
    this.footprint = null;
    this.setAnchor("top");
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

  private setAnchor(anchor: IslandAnchor): void {
    if (anchor === this.anchor) return;
    this.anchor = anchor;
    this.onAnchor(anchor);
  }

  private place(): boolean {
    if (this.window.isDestroyed()) return false;
    const area = this.workArea();
    const size = islandSize(this.size, area);
    if (this.footprint !== null) {
      this.setAnchor(islandAnchorFor(this.footprint, area, size, this.anchor));
    }
    this.window.setBounds(islandBounds(area, size, this.anchor));
    return true;
  }
}
