import { describe, expect, it } from "vitest";
import { overlayParams, overlayPlacement } from "../src/core/screen/markerPlacement.ts";
import type { PointerTarget, ScreenRect } from "../src/core/types.ts";

// THE STALE-BY-ONE BUG, as a property that can fail (M16.11).
//
// Found by hand, and it is the worst bug this milestone produced: every NEW question drew the
// PREVIOUS question's marker, and only repeating a question verbatim produced the right one.
// Dangerous in a way "always wrong" is not — a first answer looks authoritative, and nothing on
// screen suggests it is stale.
//
// The cause was that the marker's position travelled in the URL HASH, and a hash-only change is
// a same-document navigation: Chromium never reloads, so overlay.html's script — which reads its
// position once, at load — never re-ran.
//
// WHY NOTHING CAUGHT IT. The bug lived entirely in the difference between two URLs, and nothing
// in the suite could see a URL. It also could not be caught by reading the app's own logs, which
// is how M16.11's earlier checks were verified: the planner computed the RIGHT answer and logged
// it correctly every time. The failure was purely in what got rendered. That is the lesson worth
// keeping — a log line proves what the app DECIDED, never what the user SAW.
//
// `overlayParams` exists so the two properties that were violated are assertable here, with no
// electron and no desktop.

const rect = (x: number, y: number, width: number, height: number): ScreenRect =>
  ({ x, y, width, height }) as ScreenRect;

const target = (r: ScreenRect, label = "File"): PointerTarget => ({ rect: r, label });

const ORIGIN = { x: 0, y: 0 };

describe("overlayParams", () => {
  it("makes coordinates relative to the display the window sits on", () => {
    // The overlay window covers one display, so the page needs window-relative numbers. A
    // second monitor at DIP x=1280 must not push the marker 1280px off its own window.
    const params = overlayParams(target(rect(1400, 90, 60, 30)), { x: 1280, y: 0 }, 1);
    expect(params.get("x")).toBe("120");
    expect(params.get("y")).toBe("90");
    expect(params.get("w")).toBe("60");
    expect(params.get("h")).toBe("30");
  });

  it("carries the label", () => {
    expect(overlayParams(target(rect(1, 2, 3, 4), "Advice.txt"), ORIGIN, 1).get("label")).toBe(
      "Advice.txt",
    );
  });

  // THE REGRESSION TEST. Two calls must never produce the same query string — not even when the
  // question, the rect and the label are all identical — because an identical URL is what let
  // Chromium skip the reload.
  it("never produces the same query string twice, even for an identical marker", () => {
    const same = target(rect(3, 33, 41, 32), "File");
    const first = overlayParams(same, ORIGIN, 1).toString();
    const second = overlayParams(same, ORIGIN, 2).toString();

    expect(first).not.toBe(second);
  });

  it("differs across the exact alternating sequence that reproduced the bug", () => {
    // "where is the File menu" -> "point at the Advice.txt tab" -> repeat -> back to File.
    // Under the old hash-based scheme, calls 2, 3 and 5 rendered the previous answer.
    const file = target(rect(3, 33, 41, 32), "File");
    const tab = target(rect(303, 1, 80, 32), "Advice.txt. Unmodified.");

    const urls = [file, tab, tab, file, file].map((t, index) =>
      overlayParams(t, ORIGIN, index + 1).toString(),
    );

    expect(new Set(urls).size).toBe(urls.length);
  });

  it("puts the nonce in the parameters, so it reaches the URL at all", () => {
    // A nonce computed and then dropped would leave the bug in place while looking fixed.
    expect(overlayParams(target(rect(1, 2, 3, 4)), ORIGIN, 7).get("n")).toBe("7");
  });

  // M39f. Where the flight starts and how the marker is drawn, in the same window frame as the
  // target: a start left in screen DIP on a second display would fly in from off its window.
  it("carries the flight's start window-relative, like the target", () => {
    const params = overlayParams(target(rect(1400, 90, 60, 30)), { x: 1280, y: 0 }, 1, { x: 2240, y: 52 });
    expect(params.get("sx")).toBe("960");
    expect(params.get("sy")).toBe("52");
  });

  it("says how to draw it: a taskbar button, or a window's control by default", () => {
    expect(overlayParams({ rect: rect(1137, 672, 24, 48), label: "Volume", surface: "taskbar" }, ORIGIN, 1).get("mode")).toBe("taskbar");
    expect(overlayParams(target(rect(3, 33, 41, 32)), ORIGIN, 1).get("mode")).toBe("window");
  });
});

// THE MARKER WINDOW MUST NOT BE THE DISPLAY'S SIZE (taskbar pointing, live finding R.1).
//
// A window exactly the size of the display is taken by Windows for a full-screen app, and Do Not
// Disturb comes on. Its "Notifications" button then moves every tray icon left 42 px, after the
// taskbar was read, so the box for "Volume Speakers" was drawn on the battery (1.1 and R.1, both
// in Sejal's photos). scripts/overlay-tray-recon.cjs measured it: display-sized, the tray moved;
// one DIP shorter, starting one DIP lower, it did not. The bottom edge stays the display's, so
// the window still reaches the taskbar.
describe("overlayPlacement (finding R.1)", () => {
  const PRIMARY = { x: 0, y: 0, width: 1280, height: 720 };
  const SECOND = { x: 1280, y: -200, width: 1920, height: 1080 };

  it.each([
    ["the primary display", PRIMARY],
    ["a second display, above and to the right", SECOND],
  ])("on %s the window is never exactly the display", (_name, display) => {
    const { bounds } = overlayPlacement(target(rect(display.x + 10, display.y + 10, 5, 5)), display, 1);
    expect(bounds).not.toEqual(display);
    // One DIP off the top, and nothing else: same left, width and bottom edge.
    expect(bounds).toEqual({ x: display.x, y: display.y + 1, width: display.width, height: display.height - 1 });
    expect(bounds.y + bounds.height).toBe(display.y + display.height);
  });

  it("places the marker relative to the WINDOW, which starts one DIP below the display", () => {
    // Volume on her taskbar: native 1705,1008 36x72 at 1.5x is DIP 1137,672 24x48.
    const { params } = overlayPlacement(target(rect(1137, 672, 24, 48), "Volume Speakers"), PRIMARY, 1);
    expect(params.get("x")).toBe("1137");
    expect(params.get("y")).toBe("671");
    expect(params.get("w")).toBe("24");
    expect(params.get("h")).toBe("48");
  });

  it("does the same on a second display", () => {
    const { params } = overlayPlacement(target(rect(1400, -110, 60, 30)), SECOND, 1);
    expect(params.get("x")).toBe("120");
    expect(params.get("y")).toBe("89");
  });

  it("with no island to fly from, the flight starts at the top centre of the display, window-relative", () => {
    // The window starts one DIP below the display; the top centre is 8 DIP into the display.
    const { params } = overlayPlacement(target(rect(1400, -110, 60, 30)), SECOND, 1);
    expect(params.get("sx")).toBe(String(1920 / 2));
    expect(params.get("sy")).toBe("7");
    const { params: fromIsland } = overlayPlacement(target(rect(100, 100, 10, 10)), PRIMARY, 1, { x: 640, y: 52 });
    expect(fromIsland.get("sx")).toBe("640");
    expect(fromIsland.get("sy")).toBe("51");
  });

  it("the taskbar strip is inside the window", () => {
    // DIP 672..720 on the primary display: the whole taskbar, which the marker must cover.
    const { bounds } = overlayPlacement(target(rect(1137, 672, 24, 48)), PRIMARY, 1);
    expect(bounds.y).toBeLessThanOrEqual(672);
    expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(720);
  });
});

describe("a walkthrough step's box (M44c)", () => {
  it("carries hold=1 to the marker's lifecycle, and an ordinary answer does not", () => {
    const held = overlayParams({ rect: rect(187, 117, 50, 32), label: "Step 1: View", hold: true }, ORIGIN, 1);
    expect(held.get("hold")).toBe("1");
    expect(held.get("label")).toBe("Step 1: View");
    expect(overlayParams(target(rect(187, 117, 50, 32)), ORIGIN, 2).has("hold")).toBe(false);
  });
});
