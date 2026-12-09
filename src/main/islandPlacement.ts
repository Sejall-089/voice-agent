import { coversMarker, islandBounds, islandSize, markerRelative } from "../core/island.ts";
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
// M39i (live finding F5): THE ISLAND STAYS AT THE TOP, AND FOLDS. Notepad-font F3 moved it to the
// bottom of the work area while it would cover the pointing marker, and F5 saw it go there with no
// log line: the move was decided again on every resize, and an answer that grew after the marker
// was placed moved it silently. Now:
//   - before a marker is drawn, the page is told where it is, relative to the island's own origin
//     (`onMarker`, core/island.ts markerRelative), and folds to one row whenever a size it is
//     about to take would cover it, BEFORE taking it (no grow-then-shrink);
//   - each size the page reports says whether it is folded, and every change is logged here
//     (`onFold`), whichever report caused it: the re-watch's proof that the path ran;
//   - when the marker goes, the page is told (null), and unfolds.
// The window itself is always at the top centre.

export interface IslandWindow {
  setBounds(bounds: Rect): void;
  isDestroyed(): boolean;
  isVisible(): boolean;
}

export interface IslandEvents {
  // Where the marker is, relative to the island's top-centre origin; null when it has gone.
  onMarker?: (marker: Rect | null) => void;
  // The page folded (true) or unfolded (false). `covers`: whether the size it reported still
  // covers the marker (a fold that cannot clear it, the known limit: a target right under the
  // notch).
  onFold?: (folded: boolean, covers: boolean) => void;
}

export class IslandPlacement {
  private size: Size | null = null;
  // What the pointing marker draws, relative to the island's origin, while one is up.
  private marker: Rect | null = null;
  private folded = false;

  constructor(
    private readonly window: IslandWindow,
    // The primary display's work area, in DIP, read each time the island is placed.
    private readonly workArea: () => Rect,
    private readonly events: IslandEvents = {},
  ) {}

  // Where the window is created, before the page has measured anything.
  initialBounds(): Rect {
    const area = this.workArea();
    return islandBounds(area, islandSize(null, area));
  }

  // The page's report. Returns whether the window was re-sized. M39i: `folded` rides along with
  // the size (anything but `true` is not folded).
  onSize(fromBar: boolean, value: unknown): boolean {
    if (!fromBar) return false;
    const size = readSize(value);
    if (size === null) return false;
    this.size = size;
    const folded = typeof value === "object" && value !== null && (value as { folded?: unknown }).folded === true;
    if (folded !== this.folded) {
      this.folded = folded;
      this.events.onFold?.(folded, this.marker !== null && coversMarker(this.marker, size));
    }
    return this.place();
  }

  // A display changed: the same size and place, on the work area as it is now.
  reposition(): boolean {
    return this.place();
  }

  // Is the page folded, as its last report said?
  isFolded(): boolean {
    return this.folded;
  }

  // M38 F6. Every show of a hidden bar comes through here (WindowsShell showWindow): it opens at
  // the top centre. A marker it kept clear of is forgotten; the page resets itself on show.
  placeForShow(): boolean {
    this.marker = null;
    return this.place();
  }

  // M39i. A marker is about to be drawn over `footprint` (screen DIP). The page is told where it
  // is, and folds if it would cover it. A hidden island is not told: its page is reset at the
  // next show anyway. Returns whether the page was told, and whether the island covers the marker
  // at its present size (for main's log line).
  avoid(footprint: Rect): { told: boolean; covers: boolean } {
    if (this.window.isDestroyed() || !this.window.isVisible()) return { told: false, covers: false };
    const area = this.workArea();
    this.marker = markerRelative(footprint, area);
    this.events.onMarker?.(this.marker);
    const size = islandSize(this.size, area);
    return { told: true, covers: coversMarker(this.marker, size) };
  }

  // M39i. The marker has gone (dismissed, cleared, or replaced by none): the page may unfold.
  markerGone(): void {
    if (this.marker === null) return;
    this.marker = null;
    if (!this.window.isDestroyed()) this.events.onMarker?.(null);
  }

  private place(): boolean {
    if (this.window.isDestroyed()) return false;
    const area = this.workArea();
    this.window.setBounds(islandBounds(area, islandSize(this.size, area)));
    return true;
  }
}
