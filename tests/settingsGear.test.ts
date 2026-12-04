import { describe, expect, it } from "vitest";
import { onSettingsGear, type SettingsGearShell } from "../src/main/settingsGear.ts";
import type { VoiceState } from "../src/main/shell/VoiceShell.ts";

// M36 fix (Sejal's live H5). The bar's gear opened Settings while the bar was listening, and the
// pinned recording bar stayed on top of Settings with the microphone live. The handler now ends
// the bar's own capture FIRST, then opens Settings. Both real calls are synchronous
// (WindowsShell.hide, SettingsWindow.open), so the order of the calls here is the real order.

function harness(state: VoiceState) {
  const calls: string[] = [];
  const lines: string[] = [];
  let current = state;
  const shell: SettingsGearShell = {
    leaveCaptureForSettings: () => {
      calls.push("leave");
      if (current === "idle") return null;
      const ended = current;
      current = "idle";
      return ended;
    },
  };
  const press = (fromBar: boolean): void =>
    onSettingsGear({ fromBar, shell, openSettings: () => calls.push("open"), log: (line) => lines.push(line) });
  return { calls, lines, press };
}

describe("the settings gear", () => {
  it("from the bar while listening: ends the capture, THEN opens Settings, and says so once", () => {
    const h = harness("recording");
    h.press(true);
    expect(h.calls).toEqual(["leave", "open"]);
    expect(h.lines).toEqual(["[main] settings gear ended the recording capture"]);
  });

  it("from the bar with held audio (stopped): the same, naming the state", () => {
    const h = harness("stopped");
    h.press(true);
    expect(h.calls).toEqual(["leave", "open"]);
    expect(h.lines).toEqual(["[main] settings gear ended the stopped capture"]);
  });

  it("from the bar while idle: Settings opens, nothing logged", () => {
    const h = harness("idle");
    h.press(true);
    expect(h.calls).toEqual(["leave", "open"]);
    expect(h.lines).toEqual([]);
  });

  it("not from the bar: nothing at all, not even while listening", () => {
    const h = harness("recording");
    h.press(false);
    expect(h.calls).toEqual([]);
    expect(h.lines).toEqual([]);
  });
});
