import { describe, expect, it } from "vitest";
import { resolveConfig } from "../src/core/config.ts";
import {
  INCLUDE_CLIPBOARD,
  NO_ENCRYPTION,
  includeClipboard,
  readStoredSettings,
  saveSettings,
  setIncludeClipboard,
  settingsView,
  type SecretBox,
} from "../src/core/secrets.ts";
import { InMemorySettings } from "../src/core/settings.ts";

// M35. Keys at rest (core/secrets.ts). The fake box is reversible but OBVIOUSLY not the plaintext
// (reversed + a prefix), so "is the plaintext in the store?" is a question it can answer. The real
// safeStorage round trip, and a grep of a real user-data folder, are scripts/settings-recon.cjs.

const SENTINEL = "sk-proj-THIS-MUST-NEVER-BE-STORED-OR-SHOWN";

function box(available = true): SecretBox & { encrypted: number } {
  const b = {
    encrypted: 0,
    available: () => available,
    encrypt: (plain: string) => {
      b.encrypted += 1;
      return `enc:${[...plain].reverse().join("")}`;
    },
    decrypt: (cipher: string) => {
      if (!cipher.startsWith("enc:")) throw new Error("not ours");
      return [...cipher.slice(4)].reverse().join("");
    },
  };
  return b;
}

function rows(store: InMemorySettings): string[] {
  // InMemorySettings keeps a private Map; read every value back through the only door.
  const keys = ["secret.OPENAI_API_KEY", "secret.LINEAR_API_KEY", "config.LINEAR_TEAM", "config.POINTING_ENABLED"];
  return keys.map((key) => store.get(key) ?? "");
}

describe("saveSettings", () => {
  it("stores a secret encrypted — the plaintext is in no row", () => {
    const store = new InMemorySettings();
    const b = box();
    expect(saveSettings(store, b, { OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Engineering" })).toEqual({
      ok: true,
      saved: ["OPENAI_API_KEY", "LINEAR_TEAM"],
    });
    expect(b.encrypted).toBe(1);
    for (const value of rows(store)) expect(value).not.toContain(SENTINEL);
    expect(store.get("secret.OPENAI_API_KEY")).toMatch(/^enc:/);
    expect(store.get("config.LINEAR_TEAM")).toBe("Engineering"); // a plain value is plain
  });

  it("refuses to store a secret when encryption is unavailable — no plaintext fallback, nothing written", () => {
    const store = new InMemorySettings();
    const result = saveSettings(store, box(false), { OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Engineering" });
    expect(result).toEqual({ ok: false, error: NO_ENCRYPTION });
    for (const value of rows(store)) expect(value).toBe("");
  });

  it("still saves plain values with no encryption, and clears a secret with an empty string", () => {
    const store = new InMemorySettings();
    saveSettings(store, box(), { OPENAI_API_KEY: SENTINEL });
    expect(saveSettings(store, box(false), { OPENAI_API_KEY: "", LINEAR_TEAM: "Eng" }).ok).toBe(true);
    expect(store.get("secret.OPENAI_API_KEY")).toBe("");
    expect(readStoredSettings(store, box()).values).toEqual({ LINEAR_TEAM: "Eng" });
  });

  it("refuses a key it does not name, and writes nothing", () => {
    const store = new InMemorySettings();
    expect(saveSettings(store, box(), { LINEAR_TEAM: "x", ELECTRON_RUN_AS_NODE: "1" })).toEqual({
      ok: false,
      error: "Not a setting: ELECTRON_RUN_AS_NODE",
    });
    expect(store.get("config.LINEAR_TEAM")).toBeNull();
  });
});

describe("readStoredSettings", () => {
  it("round-trips through the box", () => {
    const store = new InMemorySettings();
    saveSettings(store, box(), { OPENAI_API_KEY: SENTINEL, POINTING_ENABLED: "1" });
    expect(readStoredSettings(store, box())).toEqual({
      values: { OPENAI_API_KEY: SENTINEL, POINTING_ENABLED: "1" },
      unreadable: [],
    });
  });

  it("reads a secret that will not decrypt as unset, and names it", () => {
    const store = new InMemorySettings();
    store.set("secret.LINEAR_API_KEY", "written-by-another-windows-user");
    expect(readStoredSettings(store, box())).toEqual({ values: {}, unreadable: ["LINEAR_API_KEY"] });
  });
});

describe("settingsView — what the settings window may be shown", () => {
  it("never contains a secret, only whether one is set and where from", () => {
    const { config, source } = resolveConfig({
      packaged: true,
      env: {},
      stored: { OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Engineering" },
    });
    const view = settingsView(config, source);
    expect(JSON.stringify(view)).not.toContain(SENTINEL);
    expect(view["OPENAI_API_KEY"]).toEqual({ secret: true, set: true, source: "settings" });
    expect(view["GITHUB_TOKEN"]).toEqual({ secret: true, set: false, source: null });
    expect(view["LINEAR_TEAM"]).toEqual({ secret: false, value: "Engineering", source: "settings" });
    expect(view["LLM_TASK_MODEL"]).toEqual({ secret: false, value: "gpt-6.1-terra", source: "default" });
  });
});

describe("the clipboard toggle setting", () => {
  it("is ON when never set (a store from before M35 keeps today's behaviour)", () => {
    expect(includeClipboard(new InMemorySettings())).toBe(true);
  });

  it("is off only for exactly '0'", () => {
    const store = new InMemorySettings();
    setIncludeClipboard(store, false);
    expect(store.get(INCLUDE_CLIPBOARD)).toBe("0");
    expect(includeClipboard(store)).toBe(false);
    setIncludeClipboard(store, true);
    expect(includeClipboard(store)).toBe(true);
    store.set(INCLUDE_CLIPBOARD, "garbage");
    expect(includeClipboard(store)).toBe(true);
  });
});
