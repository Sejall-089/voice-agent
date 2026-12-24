import { describe, expect, it } from "vitest";
import { readReopenTarget, rememberReopen, REOPEN_AFTER_RESTART, takeReopen } from "../src/core/reopenAfterRestart.ts";
import { InMemorySettings } from "../src/core/settings.ts";

// M42 live finding F3: after "Restart now", the window opens again where it was, once.

describe("readReopenTarget: a known page, and a known card or none", () => {
  it("takes every page of the window, with or without a card", () => {
    for (const page of ["history", "routines", "accounts", "voice-privacy", "your-data", "status"]) {
      expect(readReopenTarget({ page })).toEqual({ page, card: null });
    }
    expect(readReopenTarget({ page: "voice-privacy", card: "voice" })).toEqual({ page: "voice-privacy", card: "voice" });
    expect(readReopenTarget({ page: "accounts", card: "chrome" })).toEqual({ page: "accounts", card: "chrome" });
  });

  it("refuses anything else", () => {
    for (const value of [null, undefined, "status", 3, {}, { page: "settings" }, { page: "status", card: "<img>" }, { page: "status", card: 1 }, { page: "toString" }]) {
      expect(readReopenTarget(value)).toBeNull();
    }
  });
});

describe("rememberReopen and takeReopen", () => {
  it("once: read, then forgotten", () => {
    const store = new InMemorySettings();
    rememberReopen(store, { page: "voice-privacy", card: "voice" });
    expect(takeReopen(store)).toEqual({ page: "voice-privacy", card: "voice" });
    expect(takeReopen(store)).toBeNull();
  });

  it("remembers nothing it would refuse", () => {
    const store = new InMemorySettings();
    rememberReopen(store, { page: "nowhere" });
    expect(store.get(REOPEN_AFTER_RESTART)).toBeNull();
    expect(takeReopen(store)).toBeNull();
  });

  it("forgets a stored value that doesn't read back, and opens nothing", () => {
    for (const raw of ["{not json", JSON.stringify({ page: "nowhere" }), "null"]) {
      const store = new InMemorySettings();
      store.set(REOPEN_AFTER_RESTART, raw);
      expect(takeReopen(store)).toBeNull();
      expect(store.get(REOPEN_AFTER_RESTART)).toBe("");
    }
  });
});
