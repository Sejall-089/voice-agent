import { describe, expect, it } from "vitest";
import { isStillCurrent } from "../src/main/uia/stillCurrent.ts";

// M39 live pass 2 (Sejal, 2026-12-10). She asked to be pointed at Claude's microphone and opened
// the Voice Agent window while it thought; the marker was drawn over the Voice Agent window,
// where Claude's button had been. The window was the app's own, so the check let it through.

const CLAUDE = 66506;
const ISLAND = 1001;
const OVERLAY = 1002;
const VOICE_AGENT = 1003;
const BRAVE = 263672;
const ours = [ISLAND, OVERLAY, VOICE_AGENT];

describe("is the window that was read still in front, before the marker is drawn", () => {
  it("the window that was read is in front: current", () => {
    expect(isStillCurrent({ foreground: CLAUDE, target: CLAUDE, ours, userOpened: [VOICE_AGENT] })).toBe(true);
  });

  it("the bar or the overlay holds focus, as the call itself puts them there: current", () => {
    expect(isStillCurrent({ foreground: ISLAND, target: CLAUDE, ours, userOpened: [VOICE_AGENT] })).toBe(true);
    expect(isStillCurrent({ foreground: OVERLAY, target: CLAUDE, ours, userOpened: [VOICE_AGENT] })).toBe(true);
  });

  it("the Voice Agent window is in front: moved away, though the window is the app's own", () => {
    // The precondition the old rule passed on: it IS one of ours.
    expect(ours).toContain(VOICE_AGENT);
    expect(isStillCurrent({ foreground: VOICE_AGENT, target: CLAUDE, ours, userOpened: [VOICE_AGENT] })).toBe(false);
  });

  it("a third application is in front: moved away", () => {
    expect(isStillCurrent({ foreground: BRAVE, target: CLAUDE, ours, userOpened: [VOICE_AGENT] })).toBe(false);
  });

  it("with the Voice Agent window closed, nothing changes for the bar", () => {
    expect(isStillCurrent({ foreground: ISLAND, target: CLAUDE, ours: [ISLAND, OVERLAY], userOpened: [] })).toBe(true);
  });
});
