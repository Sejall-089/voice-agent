import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkerLifecycle, type MarkerWindow, type ReleaseReason } from "../src/main/screen/markerLifecycle.ts";

// THE PREVIOUS MARKER FLASHED BEFORE THE NEW ONE (taskbar pointing, live finding 1.1).
//
// Sejal: "before pointing to volume, the pointer appeared in File menu for a milli sec". The File
// marker was 0.1's answer. scripts/overlay-flash-recon.cjs read the screen itself and reproduced
// it 8 rounds of 8: a hidden window keeps the last picture it painted, the next page is loaded
// while it is hidden (where nothing paints), and showing it puts the OLD picture on screen for
// 30-90 ms until the new page's first frame arrives (about 200 ms).
//
// THE FAKE WINDOW BELOW DOES WHAT THE RECON MEASURED, written from the measurement and not from
// the code under test:
//   - a window paints only while it is shown;
//   - hiding keeps the picture; showing puts that picture on screen at once, and the loaded page
//     replaces it a little later;
//   - a destroyed window shows nothing, and a load that is still going when it is destroyed may
//     never settle (Electron does not promise it does);
//   - M39f: the loaded page paints an EMPTY picture ("") until it is released, and the marker
//     only after (scripts/flight-recon.cjs: nothing drawn before release in 0 of 6).
// Loads take time (CLAUDE.md, M16.9: a fake synchronous where the real thing is async cannot test
// ordering).

class FakeWindow implements MarkerWindow {
  shown = false;
  destroyed = false;
  painted: string | null = null;
  loaded: string | null = null;
  // The picture on screen at the moment of each show: what the user saw first.
  readonly firstSeen: (string | null)[] = [];
  releases = 0;
  private pendingLoad: (() => void) | null = null;

  // What the loaded page draws: nothing until it is released, then its marker.
  private get page(): string | null {
    if (this.loaded === null) return null;
    return this.releases > 0 ? this.loaded : "";
  }

  constructor(private readonly loadMs: number) {}

  load(params: URLSearchParams): Promise<void> {
    return new Promise((resolve) => {
      const finish = (): void => {
        this.pendingLoad = null;
        if (this.destroyed) return; // never settles: the worst Electron may do
        this.loaded = params.get("label");
        if (this.shown) this.painted = this.page;
        resolve();
      };
      this.pendingLoad = finish;
      setTimeout(finish, this.loadMs);
    });
  }

  show(): void {
    if (this.destroyed) throw new Error("Object has been destroyed");
    this.shown = true;
    this.firstSeen.push(this.painted);
    // The loaded page's first frame arrives later than the show.
    setTimeout(() => {
      if (this.shown && !this.destroyed) this.painted = this.page;
    }, 50);
  }

  release(): void {
    if (this.destroyed) return;
    this.releases += 1;
    if (this.shown) this.painted = this.page;
  }

  destroy(): void {
    this.destroyed = true;
    this.shown = false;
    this.painted = null;
  }

  get loading(): boolean {
    return this.pendingLoad !== null;
  }
}

const params = (label: string): URLSearchParams => new URLSearchParams({ label });

describe("the pointing marker's window (taskbar finding 1.1)", () => {
  let windows: FakeWindow[];
  let lifecycle: MarkerLifecycle;
  let events: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    windows = [];
    events = [];
    lifecycle = new MarkerLifecycle(
      () => {
        const win = new FakeWindow(20);
        windows.push(win);
        return win;
      },
      15_000,
      {
        released: (why: ReleaseReason) => events.push(`released: ${why}`),
        gone: () => events.push("gone"),
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function point(label: string): Promise<void> {
    const done = lifecycle.point(params(label));
    await vi.advanceTimersByTimeAsync(100);
    await done;
  }

  // The answer shown with no voice: the marker draws now (M39f).
  function release(): void {
    lifecycle.cue({ kind: "result", willSpeak: false });
  }

  it("never shows a previous answer's picture: each answer is shown in a window that has painted nothing", async () => {
    await point("File");
    lifecycle.clear();
    await vi.advanceTimersByTimeAsync(2_000);
    await point("Volume");

    const seenFirst = windows.flatMap((w) => w.firstSeen);
    expect(seenFirst).toHaveLength(2);
    // Under the old lifecycle (hide, reload, show) the second entry is "File": the recon's flash.
    expect(seenFirst).toEqual([null, null]);
  });

  it("the same holds when a new answer arrives while the last one is still on screen", async () => {
    await point("File");
    await point("Volume");
    expect(windows.flatMap((w) => w.firstSeen)).toEqual([null, null]);
    expect(windows[0]!.destroyed).toBe(true);
    expect(windows[1]!.shown).toBe(true);
  });

  it("the new answer is what ends up on screen", async () => {
    await point("File");
    lifecycle.clear();
    await point("Volume");
    release();
    const last = windows.at(-1)!;
    expect(last.shown).toBe(true);
    expect(last.painted).toBe("Volume");
  });

  it("clearing removes the window, so no picture of it survives", async () => {
    await point("File");
    lifecycle.clear();
    expect(windows[0]!.destroyed).toBe(true);
    expect(windows[0]!.painted).toBeNull();
  });

  it("a marker cleared while its page is still loading is never shown, and point() still returns", async () => {
    const done = lifecycle.point(params("File"));
    await vi.advanceTimersByTimeAsync(5);
    expect(windows[0]!.loading).toBe(true);
    lifecycle.clear();
    await vi.advanceTimersByTimeAsync(100);
    // The fake's load never settles once destroyed; point() must not wait on it.
    await expect(done).resolves.toBeUndefined();
    expect(windows[0]!.firstSeen).toEqual([]);
  });

  it("a second answer arriving mid-load replaces the first, which is never shown", async () => {
    const first = lifecycle.point(params("File"));
    await vi.advanceTimersByTimeAsync(5);
    const second = lifecycle.point(params("Volume"));
    await vi.advanceTimersByTimeAsync(100);
    await expect(first).resolves.toBeUndefined();
    await second;
    release();
    expect(windows[0]!.firstSeen).toEqual([]);
    expect(windows[1]!.firstSeen).toEqual([null]);
    expect(windows[1]!.painted).toBe("Volume");
  });

  it("disappears on its own after the dismiss time", async () => {
    await point("File");
    release();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(windows[0]!.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(windows[0]!.destroyed).toBe(true);
  });

  it("an earlier answer's dismiss timer does not take down a later answer early", async () => {
    await point("File");
    release();
    await vi.advanceTimersByTimeAsync(10_000);
    await point("Volume");
    release();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(windows[1]!.destroyed).toBe(false);
  });

  // Found by the mutation pass: with clear() not cancelling the timer, the test above still
  // passed, because the next marker's own timer replaces it once that marker is SHOWN. The gap is
  // while it LOADS: a cleared marker's timer firing then took the new one down before it appeared.
  it("a cleared marker's dismiss timer cannot take down the next one while it loads", async () => {
    await point("File");
    release();
    await vi.advanceTimersByTimeAsync(10_000);
    lifecycle.clear();
    // File was released at 100 ms, so its 15 s would be up at 15,100. The next answer starts
    // loading at 15,090, and its 20 ms load spans that moment.
    await vi.advanceTimersByTimeAsync(4_990);
    await point("Volume");
    expect(windows[1]!.destroyed).toBe(false);
    expect(windows[1]!.firstSeen).toEqual([null]);
  });

  it("a load that fails on its own is reported, and its window is not left behind", async () => {
    const failing = new MarkerLifecycle(() => {
      const win = new FakeWindow(20);
      win.load = () => Promise.reject(new Error("ERR_FILE_NOT_FOUND"));
      windows.push(win);
      return win;
    }, 15_000);
    await expect(failing.point(params("File"))).rejects.toThrow("ERR_FILE_NOT_FOUND");
    expect(windows[0]!.destroyed).toBe(true);
  });
  // --- M39f: shown empty, drawn when released -------------------------------------------------

  it("is shown EMPTY: nothing of the answer is drawn until it is released", async () => {
    await point("Volume");
    const win = windows[0]!;
    expect(win.shown).toBe(true);
    expect(win.firstSeen).toEqual([null]);
    expect(win.painted).toBe("");
    expect(win.releases).toBe(0);
    expect(lifecycle.isWaiting()).toBe(true);
    release();
    expect(win.painted).toBe("Volume");
    expect(events).toEqual(["released: result"]);
  });

  it("with a voice: drawn when the sentence naming it starts, not at the answer or an earlier sentence", async () => {
    await point("View");
    lifecycle.cue({ kind: "result", willSpeak: true });
    lifecycle.cue({ kind: "caption", text: "Open the menu bar first.", clipMs: 1_000 });
    await vi.advanceTimersByTimeAsync(3_500);
    expect(windows[0]!.releases).toBe(0);
    lifecycle.cue({ kind: "caption", text: 'Pointing at "View" — top left of Notepad.', clipMs: 2_000 });
    expect(windows[0]!.releases).toBe(1);
    expect(events).toEqual(["released: sentence"]);
  });

  it("a sentence before the answer is shown is not about it: still waiting", async () => {
    await point("View");
    lifecycle.cue({ kind: "caption", text: 'Pointing at "View" — said for an earlier answer.', clipMs: 900 });
    lifecycle.cue({ kind: "caption", text: null, clipMs: null });
    expect(windows[0]!.releases).toBe(0);
    expect(lifecycle.isWaiting()).toBe(true);
  });

  it("the voice ending before it names the target: drawn then", async () => {
    await point("View");
    lifecycle.cue({ kind: "result", willSpeak: true });
    lifecycle.cue({ kind: "caption", text: null, clipMs: null });
    expect(events).toEqual(["released: ended"]);
  });

  it("NEVER LOST: with nothing to release it, the fallback draws it 3 s after it is shown", async () => {
    // Shown at 20 ms (its load); `point` returns at 100 ms. Due at 3,020 ms.
    await point("View");
    await vi.advanceTimersByTimeAsync(2_919);
    expect(windows[0]!.releases).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(windows[0]!.releases).toBe(1);
    expect(events).toEqual(["released: fallback"]);
  });

  it("the fallback restarts at the answer, and again after each sentence that does not name it (its clip, then 3 s)", async () => {
    await point("View");
    await vi.advanceTimersByTimeAsync(2_000);
    lifecycle.cue({ kind: "result", willSpeak: true });
    await vi.advanceTimersByTimeAsync(2_500);
    lifecycle.cue({ kind: "caption", text: "Fonts are in a menu.", clipMs: 2_000 });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(windows[0]!.releases).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(events).toEqual(["released: fallback"]);
  });

  it("the 15 s dismiss starts at the release, not at the show", async () => {
    await point("View");
    await vi.advanceTimersByTimeAsync(2_000);
    release();
    // Counted from the show, it would have gone by now.
    await vi.advanceTimersByTimeAsync(14_999);
    expect(windows[0]!.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(windows[0]!.destroyed).toBe(true);
    expect(events).toEqual(["released: result", "gone"]);
  });

  it("released once: a later cue, or the fallback's time passing, draws nothing twice", async () => {
    await point("View");
    release();
    lifecycle.cue({ kind: "caption", text: 'Pointing at "View".', clipMs: 900 });
    release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(windows[0]!.releases).toBe(1);
    expect(events).toEqual(["released: result"]);
  });

  // Found by the mutation pass: with release()'s own guard removed, the test above still passed,
  // because every route it took went through cue(), which has a guard of its own. release() is
  // public, so its once-only rule is pinned on it directly.
  it("release() itself draws once, however often it is called", async () => {
    await point("View");
    lifecycle.release("result");
    lifecycle.release("fallback");
    expect(windows[0]!.releases).toBe(1);
    expect(events).toEqual(["released: result"]);
  });

  it("cleared before it is released: never drawn, and the island is not told it went", async () => {
    await point("View");
    lifecycle.clear();
    await vi.advanceTimersByTimeAsync(5_000);
    release();
    expect(windows[0]!.releases).toBe(0);
    expect(events).toEqual([]);
  });

  it("a cue while the window is still loading waits for nothing: the marker is not yet up", async () => {
    const done = lifecycle.point(params("View"));
    await vi.advanceTimersByTimeAsync(5);
    release();
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(windows[0]!.releases).toBe(0);
    expect(lifecycle.isWaiting()).toBe(true);
  });
});

// M39i (F5). The island folds to one row while a marker is up and unfolds when it goes: it is
// told by `cleared`, for any marker that went (drawn or not), but NOT for one replaced by the next
// point(), whose own position the island has already been told.
describe("the island is told when the marker goes (M39i)", () => {
  let cleared: number;
  let lifecycle: MarkerLifecycle;

  beforeEach(() => {
    vi.useFakeTimers();
    cleared = 0;
    lifecycle = new MarkerLifecycle(() => new FakeWindow(20), 15_000, { cleared: () => (cleared += 1) });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function point(label: string): Promise<void> {
    const done = lifecycle.point(params(label));
    await vi.advanceTimersByTimeAsync(100);
    await done;
  }

  it("cleared by hand: told once", async () => {
    await point("File");
    lifecycle.clear();
    lifecycle.clear();
    expect(cleared).toBe(1);
  });

  it("dismissed after its time: told", async () => {
    await point("File");
    lifecycle.cue({ kind: "result", willSpeak: false });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(cleared).toBe(1);
  });

  it("cleared before it was ever drawn: still told (the island may have folded for it)", async () => {
    await point("File");
    lifecycle.clear();
    expect(cleared).toBe(1);
  });

  it("replaced by the next answer's marker: not told; the next one's going is", async () => {
    await point("File");
    await point("View");
    expect(cleared).toBe(0);
    lifecycle.clear();
    expect(cleared).toBe(1);
  });

  it("nothing up: clearing tells nothing", () => {
    lifecycle.clear();
    expect(cleared).toBe(0);
  });
});

// M39 live pass 2, P7 (Sejal, 2026-12-10). pointAt checks the window it read is still in front
// just before it answers, but the marker draws when the voice reaches the sentence naming the
// target, 2–3 s later. Opening the Voice Agent window in between drew the marker over it. Now the
// release asks again. The check is async with its own delay, as the real one is (a PowerShell
// round trip): CLAUDE.md, M16.9.
describe("the marker asks again, at the release, whether the window it read is still in front", () => {
  let windows: FakeWindow[];
  let events: string[];
  let inFront: boolean | "fails";

  beforeEach(() => {
    vi.useFakeTimers();
    windows = [];
    events = [];
    inFront = true;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function make(): MarkerLifecycle {
    return new MarkerLifecycle(
      () => {
        const win = new FakeWindow(20);
        windows.push(win);
        return win;
      },
      15_000,
      {
        released: (why: ReleaseReason) => events.push(`released: ${why}`),
        gone: () => events.push("gone"),
        cleared: () => events.push("cleared"),
        withdrawn: (why: ReleaseReason) => events.push(`withdrawn: ${why}`),
      },
      undefined,
      () =>
        new Promise<boolean>((resolve, reject) => {
          // Read when the check RUNS, not when it was asked for: the user may move meanwhile.
          setTimeout(() => (inFront === "fails" ? reject(new Error("ERR uia-failed")) : resolve(inFront)), 40);
        }),
    );
  }

  async function pointAndRelease(lifecycle: MarkerLifecycle): Promise<void> {
    const done = lifecycle.point(params("Press and hold to record"));
    await vi.advanceTimersByTimeAsync(100);
    await done;
    lifecycle.cue({ kind: "result", willSpeak: false });
  }

  it("still in front: draws after the check, not before it", async () => {
    const lifecycle = make();
    await pointAndRelease(lifecycle);
    expect(windows[0]!.releases).toBe(0); // the check has not answered yet
    await vi.advanceTimersByTimeAsync(100);
    expect(windows[0]!.releases).toBe(1);
    expect(events).toEqual(["released: result"]);
  });

  it("moved away (the Voice Agent window opened) before the release: nothing is drawn, the marker goes", async () => {
    const lifecycle = make();
    await pointAndRelease(lifecycle);
    inFront = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(windows[0]!.releases).toBe(0);
    expect(windows[0]!.destroyed).toBe(true);
    expect(events).toEqual(["cleared", "withdrawn: result"]);
  });

  it("a check that fails draws nothing either", async () => {
    const lifecycle = make();
    inFront = "fails";
    await pointAndRelease(lifecycle);
    await vi.advanceTimersByTimeAsync(100);
    expect(windows[0]!.releases).toBe(0);
    expect(events).toEqual(["cleared", "withdrawn: result"]);
  });

  it("a second release while the first is checked is ignored: one check, one draw", async () => {
    const lifecycle = make();
    await pointAndRelease(lifecycle);
    lifecycle.release("fallback");
    lifecycle.cue({ kind: "result", willSpeak: false });
    await vi.advanceTimersByTimeAsync(100);
    expect(windows[0]!.releases).toBe(1);
    expect(events).toEqual(["released: result"]);
  });

  it("a new question while the check runs: the old answer neither draws nor reports", async () => {
    const lifecycle = make();
    await pointAndRelease(lifecycle);
    const next = lifecycle.point(params("File"));
    await vi.advanceTimersByTimeAsync(100);
    await next;
    expect(windows[0]!.destroyed).toBe(true);
    expect(windows[0]!.releases).toBe(0);
    expect(events).not.toContain("withdrawn: result");
    expect(events).not.toContain("released: result");
  });

  it("drawn after the check, it is still dismissed 15 s after the draw", async () => {
    const lifecycle = make();
    await pointAndRelease(lifecycle);
    await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(14_800);
    expect(windows[0]!.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(windows[0]!.destroyed).toBe(true);
  });
});

// M44c. A walkthrough step's box ("Show me"): `hold=1`. Drawn as soon as it is shown (a step is shown, not
// spoken, so no voice will cue it), never checked against the hotkey's window (pointTo checked the task's window
// just before), and never dismissed by time: her press, the 2-minute wait or Stop takes it away (`clear`).
describe("a walkthrough step's held box (M44c)", () => {
  let windows: FakeWindow[];
  let events: string[];
  let checks: number;

  beforeEach(() => {
    vi.useFakeTimers();
    windows = [];
    events = [];
    checks = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function make(): MarkerLifecycle {
    return new MarkerLifecycle(
      () => {
        const win = new FakeWindow(20);
        windows.push(win);
        return win;
      },
      15_000,
      {
        released: (why: ReleaseReason) => events.push(`released: ${why}`),
        cleared: () => events.push("cleared"),
        withdrawn: (why: ReleaseReason) => events.push(`withdrawn: ${why}`),
      },
      undefined,
      () => {
        checks += 1;
        return Promise.resolve(false);
      },
    );
  }

  const held = (label: string): URLSearchParams => new URLSearchParams({ label, hold: "1" });

  it("is drawn as soon as it is shown, with no cue and no check against the hotkey's window", async () => {
    const lifecycle = make();
    const done = lifecycle.point(held("Step 1: View"));
    await vi.advanceTimersByTimeAsync(100);
    await done;
    expect(windows[0]!.releases).toBe(1);
    expect(windows[0]!.painted).toBe("Step 1: View");
    expect(events).toEqual(["released: step"]);
    expect(checks).toBe(0);
  });

  it("stays up past the 15 s dismiss and the 3 s fallback, until it is cleared", async () => {
    const lifecycle = make();
    const done = lifecycle.point(held("Step 1: View"));
    await vi.advanceTimersByTimeAsync(100);
    await done;
    await vi.advanceTimersByTimeAsync(119_000);
    expect(windows[0]!.destroyed).toBe(false);
    expect(windows[0]!.releases).toBe(1);
    lifecycle.clear();
    expect(windows[0]!.destroyed).toBe(true);
    expect(events).toEqual(["released: step", "cleared"]);
  });

  it("an ordinary answer after it is dismissed by time as before", async () => {
    const lifecycle = make();
    const first = lifecycle.point(held("Step 1: View"));
    await vi.advanceTimersByTimeAsync(100);
    await first;
    const second = lifecycle.point(params("File"));
    await vi.advanceTimersByTimeAsync(100);
    await second;
    lifecycle.cue({ kind: "result", willSpeak: false });
    await vi.advanceTimersByTimeAsync(100);
    // Not held: checked at the release, and the check said no.
    expect(checks).toBe(1);
    expect(events).toContain("withdrawn: result");
  });
});
