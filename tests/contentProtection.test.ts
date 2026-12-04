import { describe, expect, it } from "vitest";
import { keepOutOfCaptures } from "../src/main/contentProtection.ts";

// M36. On Electron 33 content protection set before a window's first show is lost; set after a
// show it holds (scripts/screen-talk-recon.cjs measures both on real windows). The helper must
// therefore set it again on EVERY show, not just once.

function fakeWindow() {
  const calls: string[] = [];
  const listeners: (() => void)[] = [];
  return {
    calls,
    setContentProtection: (enable: boolean) => void calls.push(`protect(${enable})`),
    on: (_event: "show", listener: () => void) => void listeners.push(listener),
    show: () => {
      calls.push("show");
      for (const listener of listeners) listener();
    },
  };
}

describe("keepOutOfCaptures", () => {
  it("sets protection at once, and again after each show", () => {
    const win = fakeWindow();
    keepOutOfCaptures(win);
    win.show();
    win.show();
    expect(win.calls).toEqual(["protect(true)", "show", "protect(true)", "show", "protect(true)"]);
  });
});
