import { describe, expect, it } from "vitest";
import { resolveConfig } from "../src/core/config.ts";
import {
  INCLUDE_CLIPBOARD,
  KEY_NOT_SAVED,
  NO_ENCRYPTION,
  SavedSecrets,
  includeClipboard,
  readStoredSettings,
  setIncludeClipboard,
  settingsView,
  type SecretBox,
} from "../src/core/secrets.ts";
import { InMemorySettings } from "../src/core/settings.ts";

// M35. Keys at rest (core/secrets.ts). The fake box is reversible but OBVIOUSLY not the plaintext
// (reversed + a prefix), so "is the plaintext in the store?" is a question it can answer. The real
// safeStorage round trip, and a grep of a real user-data folder, are scripts/settings-recon.cjs.
//
// M42 F5: the box is ASYNC, as Electron 45's is, with a delay of its own (a fake that answers at once
// cannot test ordering), and it fails with the real error's text and type (a plain Error).

const SENTINEL = "sk-proj-THIS-MUST-NEVER-BE-STORED-OR-SHOWN";
const later = <T>(value: () => T): Promise<T> => new Promise((resolve, reject) => setTimeout(() => {
  try {
    resolve(value());
  } catch (error) {
    reject(error);
  }
}, 2));

function box(options: { available?: boolean; refuseAt?: number } = {}): SecretBox & { encrypted: number } {
  const b = {
    encrypted: 0,
    available: () => later(() => options.available ?? true),
    encrypt: (plain: string) =>
      later(() => {
        b.encrypted += 1;
        if (options.refuseAt === b.encrypted) throw new Error("Error while encrypting the text provided to safeStorage.encryptStringAsync.");
        return `enc:${[...plain].reverse().join("")}`;
      }),
    decrypt: (cipher: string) =>
      later(() => {
        if (!cipher.startsWith("enc:")) throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.");
        return [...cipher.slice(4)].reverse().join("");
      }),
  };
  return b;
}

function rows(store: InMemorySettings): string[] {
  // InMemorySettings keeps a private Map; read every value back through the only door.
  const keys = ["secret.OPENAI_API_KEY", "secret.LINEAR_API_KEY", "config.LINEAR_TEAM", "config.POINTING_ENABLED"];
  return keys.map((key) => store.get(key) ?? "");
}

const loaded = (store: InMemorySettings, b: SecretBox = box()) => SavedSecrets.load(store, b);

describe("SavedSecrets.save", () => {
  it("stores a secret encrypted — the plaintext is in no row", async () => {
    const store = new InMemorySettings();
    const b = box();
    expect(await (await loaded(store, b)).save({ OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Engineering" })).toEqual({
      ok: true,
      saved: ["OPENAI_API_KEY", "LINEAR_TEAM"],
    });
    expect(b.encrypted).toBe(1);
    for (const value of rows(store)) expect(value).not.toContain(SENTINEL);
    expect(store.get("secret.OPENAI_API_KEY")).toMatch(/^enc:/);
    expect(store.get("config.LINEAR_TEAM")).toBe("Engineering"); // a plain value is plain
  });

  it("refuses to store a secret when encryption is unavailable — no plaintext fallback, nothing written", async () => {
    const store = new InMemorySettings();
    const secrets = await loaded(store, box({ available: false }));
    expect(await secrets.save({ OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Engineering" })).toEqual({ ok: false, error: NO_ENCRYPTION });
    for (const value of rows(store)) expect(value).toBe("");
    expect(secrets.values()).toEqual({});
  });

  it("still saves plain values with no encryption, and clears a secret with an empty string", async () => {
    const store = new InMemorySettings();
    await (await loaded(store)).save({ OPENAI_API_KEY: SENTINEL });
    const unavailable = await loaded(store, box({ available: false }));
    expect((await unavailable.save({ OPENAI_API_KEY: "", LINEAR_TEAM: "Eng" })).ok).toBe(true);
    expect(store.get("secret.OPENAI_API_KEY")).toBe("");
    expect(readStoredSettings(store, unavailable).values).toEqual({ LINEAR_TEAM: "Eng" });
    expect(readStoredSettings(store, await loaded(store)).values).toEqual({ LINEAR_TEAM: "Eng" });
  });

  it("refuses a key it does not name, and writes nothing", async () => {
    const store = new InMemorySettings();
    expect(await (await loaded(store)).save({ LINEAR_TEAM: "x", ELECTRON_RUN_AS_NODE: "1" })).toEqual({
      ok: false,
      error: "Not a setting: ELECTRON_RUN_AS_NODE",
    });
    expect(store.get("config.LINEAR_TEAM")).toBeNull();
  });

  // M42 F5: everything is encrypted before anything is written, and what is held follows the write.
  it("Windows refusing the second key: nothing written, nothing held changes, and it says so", async () => {
    const store = new InMemorySettings();
    const first = await loaded(store);
    await first.save({ OPENAI_API_KEY: "sk-old" });
    const secrets = await loaded(store, box({ refuseAt: 2 }));
    const before = rows(store);
    expect(await secrets.save({ OPENAI_API_KEY: SENTINEL, LINEAR_API_KEY: "lin_new", LINEAR_TEAM: "Eng" })).toEqual({ ok: false, error: KEY_NOT_SAVED });
    expect(rows(store)).toEqual(before);
    expect(secrets.values()).toEqual({ OPENAI_API_KEY: "sk-old" });
  });

  it("a key saved is what the next read sees, with no reload; a cleared one is gone", async () => {
    const store = new InMemorySettings();
    const secrets = await loaded(store);
    await secrets.save({ OPENAI_API_KEY: SENTINEL, POINTING_ENABLED: "1" });
    expect(readStoredSettings(store, secrets).values).toEqual({ OPENAI_API_KEY: SENTINEL, POINTING_ENABLED: "1" });
    await secrets.save({ OPENAI_API_KEY: "" });
    expect(readStoredSettings(store, secrets).values).toEqual({ POINTING_ENABLED: "1" });
  });

  it("a plain setting changed in the store is read from the store, not from anything held", async () => {
    const store = new InMemorySettings();
    const secrets = await loaded(store);
    await secrets.save({ LINEAR_TEAM: "Eng" });
    store.set("config.LINEAR_TEAM", "Design");
    expect(readStoredSettings(store, secrets).values).toEqual({ LINEAR_TEAM: "Design" });
  });
});

describe("SavedSecrets.load and readStoredSettings", () => {
  it("round-trips through the box", async () => {
    const store = new InMemorySettings();
    await (await loaded(store)).save({ OPENAI_API_KEY: SENTINEL, POINTING_ENABLED: "1" });
    expect(readStoredSettings(store, await loaded(store))).toEqual({
      values: { OPENAI_API_KEY: SENTINEL, POINTING_ENABLED: "1" },
      unreadable: [],
    });
  });

  it("reads a secret that will not decrypt as unset, and names it", async () => {
    const store = new InMemorySettings();
    store.set("secret.LINEAR_API_KEY", "written-by-another-windows-user");
    expect(readStoredSettings(store, await loaded(store))).toEqual({ values: {}, unreadable: ["LINEAR_API_KEY"] });
  });

  it("an unreadable key saved again is readable, and no longer named", async () => {
    const store = new InMemorySettings();
    store.set("secret.LINEAR_API_KEY", "written-by-another-windows-user");
    const secrets = await loaded(store);
    await secrets.save({ LINEAR_API_KEY: "lin_new" });
    expect(readStoredSettings(store, secrets)).toEqual({ values: { LINEAR_API_KEY: "lin_new" }, unreadable: [] });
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
