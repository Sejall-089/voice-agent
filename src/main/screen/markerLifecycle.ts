import { onCue, RELEASE_FALLBACK_MS, type CueEvent, type CueState } from "../../core/screen/pointingCue.ts";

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
//
// M39f: THE WINDOW IS SHOWN EMPTY, AND DRAWS WHEN IT IS RELEASED. The cursor flies from the notch
// as the voice starts the sentence naming the target (core/screen/pointingCue.ts decides when;
// this only does it). Showing it empty first keeps the fresh-window rule above: what is on screen
// at the show is a page that has painted nothing. scripts/flight-recon.cjs measured the same
// arrangement: nothing drawn before release in 0 of 6 rounds, the previous box never seen. The
// 15 s dismiss starts at the release, so the marker gets its full time on screen once drawn.

export interface MarkerWindow {
  // Load the marker page. May never settle if the window is destroyed first.
  load(params: URLSearchParams): Promise<void>;
  // Show without taking focus, and re-assert topmost. The page draws nothing yet.
  show(): void;
  // Start the flight (M39f). Called at most once per window, after `show`.
  release(): void;
  destroy(): void;
}

export interface MarkerEvents {
  // The marker started drawing, saying why (for the log: a re-watch must be able to tell the
  // fallback from the voice), and when it went (cleared, superseded or dismissed). Main uses
  // these for the island's "Pointing at" dot.
  released?: (why: ReleaseReason) => void;
  gone?: () => void;
  // M39i. Any marker went, drawn or not (cleared, dismissed), except one replaced by the next
  // point(): that one's successor has already told the island where it is. The island unfolds.
  cleared?: () => void;
  // M39 live pass 2 (P7). Released, but not drawn: the window that was read is no longer in front
  // (or the check could not say). The marker goes, as it would by `clear`.
  withdrawn?: (why: ReleaseReason) => void;
}

// M39 live pass 2 (P7). Asked once more at the release, the moment the marker would draw: is the
// window that was read still the one in front? pointAt asks the same just before it answers, but
// the voice reaches the sentence naming the target 2–3 s later, and a person can open the Voice
// Agent window, or switch apps, in between. False, or a check that fails, draws nothing: a marker
// over the wrong window costs more than a missing one (pointAt.ts, M15's asymmetry).
export type StillCurrentCheck = () => Promise<boolean>;

//   result:   the answer was shown and there is no voice;
//   sentence: the voice started the sentence naming the target;
//   ended:    the voice stopped before naming it;
//   fallback: nothing released it in time (pointingCue.ts, RELEASE_FALLBACK_MS);
//   step:     M44c, a walkthrough step's held box, drawn as soon as it is shown.
export type ReleaseReason = "result" | "sentence" | "ended" | "fallback" | "step";

interface Current {
  window: MarkerWindow;
  label: string;
  gone: () => void;
  // Shown and waiting (`pointed` or `answered`), being checked before drawing (`checking`), or
  // drawn (`released`). Null while it loads.
  state: CueState | "checking" | "released" | null;
  // M44c. A walkthrough step's box (`hold=1`): drawn at once, never dismissed by time.
  held: boolean;
}

export class MarkerLifecycle {
  private current: Current | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly open: () => MarkerWindow,
    private readonly dismissAfterMs: number,
    private readonly events: MarkerEvents = {},
    private readonly fallbackMs: number = RELEASE_FALLBACK_MS,
    private readonly stillCurrent: StillCurrentCheck | null = null,
  ) {}

  async point(params: URLSearchParams): Promise<void> {
    // The previous answer goes now, window and all: a new question makes it stale. Not reported
    // as `cleared`: the new marker is already placed (M39i).
    this.clear(false);

    const window = this.open();
    let gone!: () => void;
    const removed = new Promise<"removed">((resolve) => {
      gone = () => resolve("removed");
    });
    const mine: Current = { window, label: params.get("label") ?? "", gone, state: null, held: params.get("hold") === "1" };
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
    mine.state = "pointed";
    // M44c. A walkthrough step's box waits for no voice (a step is shown, not spoken), and is not checked against
    // the window snapshotted at the hotkey: a task follows the window in front, which pointTo checked
    // (`stillInFront`) just before asking for this box. It is drawn now and stays until the step clears it.
    if (mine.held) {
      this.draw(mine, "step");
      return;
    }
    // Never lost to a wait: if nothing releases it, it draws anyway (pointingCue.ts).
    this.armTimer(this.fallbackMs, () => this.release("fallback"));
  }

  // What the marker is waiting on happened (main: an answer shown, a sentence said). Ignored with
  // no marker waiting: one drawn, loading or gone has nothing left to wait for.
  cue(event: CueEvent): void {
    const current = this.current;
    if (current === null || current.state === null || current.state === "checking" || current.state === "released") return;
    const step = onCue(current.state, current.label, event);
    if (step.release) {
      this.release(event.kind === "result" ? "result" : event.text === null ? "ended" : "sentence");
      return;
    }
    current.state = step.state;
    if (step.fallbackMs !== null) this.armTimer(step.fallbackMs, () => this.release("fallback"));
  }

  // Draw it now, once the window that was read is checked to be still in front. Once per marker;
  // the dismiss starts at the draw.
  release(why: ReleaseReason): void {
    const current = this.current;
    if (current === null || current.state === null || current.state === "checking" || current.state === "released") return;
    if (this.stillCurrent === null) {
      this.draw(current, why);
      return;
    }
    current.state = "checking";
    // Nothing else may release or dismiss it while it is checked; a clear() still ends it.
    this.cancelTimer();
    const check = this.stillCurrent;
    void check()
      .catch(() => false)
      .then((still) => {
        // Cleared or replaced while the check ran: that marker is gone already.
        if (this.current !== current) return;
        if (still) {
          this.draw(current, why);
          return;
        }
        this.clear();
        this.events.withdrawn?.(why);
      });
  }

  private draw(current: Current, why: ReleaseReason): void {
    current.state = "released";
    current.window.release();
    this.events.released?.(why);
    // A held box is taken away by its step (her press, the wait's end, Stop), never by time.
    if (!current.held) this.armTimer(this.dismissAfterMs, () => this.clear());
  }

  // Is a marker up and waiting to draw? (For a test, and main's log.)
  isWaiting(): boolean {
    const state = this.current?.state;
    return state === "pointed" || state === "answered";
  }

  clear(report = true): void {
    this.cancelTimer();
    const current = this.current;
    this.current = null;
    if (current === null) return;
    current.window.destroy();
    current.gone();
    if (current.state === "released") this.events.gone?.();
    if (report) this.events.cleared?.();
  }

  private armTimer(ms: number, then: () => void): void {
    this.cancelTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      then();
    }, ms);
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
