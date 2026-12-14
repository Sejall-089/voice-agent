import { describe, expect, it } from "vitest";
import { readSetupStep, saveSetupStep, setupStep } from "../src/core/firstSetup.ts";
import { openAiKeyVerdict } from "../src/core/keyCheck.ts";
import { InMemorySettings } from "../src/core/settings.ts";

// M42c. Which step of the guided setup the window opens on.
const at = (stored: string | null, noKey: boolean) => {
  const store = new InMemorySettings();
  if (stored !== null) store.set("setup.step", stored);
  return setupStep(store, noKey);
};

describe("the guided setup's step", () => {
  it("a new person starts at the key; someone who already had one is never shown it", () => {
    expect(at(null, true)).toBe("key");
    expect(at(null, false)).toBeNull();
  });

  it("carries on where it was after the restart, and goes back to the key when there is none", () => {
    expect(at("microphone", false)).toBe("microphone");
    expect(at("privacy", false)).toBe("privacy");
    expect(at("microphone", true)).toBe("key");
  });

  it("finished or skipped, it stays away, key or no key", () => {
    expect(at("done", false)).toBeNull();
    expect(at("done", true)).toBeNull();
  });

  it("opened again with no key, which was then added in Accounts: on to the microphone", () => {
    expect(at("key", true)).toBe("key");
    expect(at("key", false)).toBe("microphone");
  });

  it("a value some other version wrote is no step", () => {
    expect(at("wizard-7", false)).toBeNull();
    expect(readSetupStep("wizard-7")).toBeNull();
    expect(readSetupStep(3)).toBeNull();
    expect(readSetupStep("done")).toBe("done");
    const store = new InMemorySettings();
    saveSetupStep(store, "try");
    expect(setupStep(store, false)).toBe("try");
  });
});

describe("whether the setup may save a key", () => {
  const status = (code: number, reason: string | null = null) => openAiKeyVerdict({ kind: "status", status: code, code: reason });
  it("works, can't work, or couldn't tell", () => {
    expect(status(200)).toBe("works");
    expect(status(429, "rate_limit_exceeded")).toBe("works");
    expect(status(401, "invalid_api_key")).toBe("rejected");
    // The key is right and the account is empty: it would fail at the first instruction.
    expect(status(429, "insufficient_quota")).toBe("unsure");
    // A key limited to some of the API may be refused the list of models and still work.
    expect(status(403)).toBe("unsure");
    expect(status(500)).toBe("unsure");
    expect(openAiKeyVerdict({ kind: "network" })).toBe("unsure");
    expect(openAiKeyVerdict({ kind: "timeout" })).toBe("unsure");
  });
});
