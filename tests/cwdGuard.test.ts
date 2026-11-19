import { describe, expect, it } from "vitest";
import { caseOnlyMismatch } from "./cwdGuard.ts";

// M35. vitest.config.ts refuses a working directory only when it is the real path spelled with
// different letter case — the one shape that loaded modules twice. Paths written out by hand.

describe("caseOnlyMismatch", () => {
  it("refuses the lowercase drive letter VS Code's terminal gives", () => {
    expect(caseOnlyMismatch("c:\\Users\\sejal\\voice-agent", "C:\\Users\\sejal\\voice-agent")).toBe(true);
  });

  it("refuses a case difference anywhere in the path, not only the drive", () => {
    expect(caseOnlyMismatch("C:\\users\\Sejal\\Voice-Agent", "C:\\Users\\sejal\\voice-agent")).toBe(true);
  });

  it("lets the real spelling itself through", () => {
    expect(caseOnlyMismatch("C:\\Users\\sejal\\voice-agent", "C:\\Users\\sejal\\voice-agent")).toBe(false);
  });

  it("lets a subst drive through (a different path, not a different spelling)", () => {
    expect(caseOnlyMismatch("S:\\voice-agent", "C:\\Users\\sejal\\voice-agent")).toBe(false);
  });

  it("lets a symlink or junction through, even one whose case also differs", () => {
    expect(caseOnlyMismatch("C:\\work\\voice-agent", "D:\\repos\\voice-agent")).toBe(false);
    expect(caseOnlyMismatch("c:\\work\\voice-agent", "D:\\repos\\voice-agent")).toBe(false);
  });
});
