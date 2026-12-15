import { PLAIN_KEYS, SECRET_KEYS, isSecretKey, type ConfigSource } from "./config.ts";
import type { SettingsStore } from "./settings.ts";

// Settings saved in the app (M35), in the existing `settings` table (core/settings.ts).
//
//   config.<NAME>   a plain value, as written
//   secret.<NAME>   a secret, ENCRYPTED by the injected SecretBox (Electron safeStorage, which is
//                   Windows DPAPI: readable only by this Windows user on this machine), base64
//
// A secret is NEVER stored in plaintext: with no encryption available the save is refused and
// says why, rather than quietly writing the key in the clear. And a secret never travels back
// out — `settingsView` is everything the settings window may be shown, and for a secret that is
// whether one is set and where it came from, never a character of it.

// M42 F5: async, as Electron 45's safeStorage now is (`encryptStringAsync`, `decryptStringAsync`,
// `isAsyncEncryptionAvailable`; the synchronous calls are deprecated). Measured: both write the same
// format and each reads the other's, so nothing saved before needs converting.
export interface SecretBox {
  available(): Promise<boolean>;
  encrypt(plain: string): Promise<string>;
  decrypt(cipher: string): Promise<string>;
}

const plainKey = (name: string): string => `config.${name}`;
const secretKey = (name: string): string => `secret.${name}`;

// The two "Windows refused" sentences (M35, Sejal's B2b addition 1). Each starts with what happened
// to the key, then why, then that nothing changed — shown in the settings window as they are.
export const NO_ENCRYPTION =
  "Your key was not saved: Windows' protected storage isn't available to this app, and I won't " +
  "store a key unencrypted. Nothing was changed.";

export const KEY_NOT_SAVED =
  "Your key was not saved: Windows refused to encrypt it. Nothing was changed. Try again, or " +
  "restart the app and try again.";

export interface StoredSettings {
  values: Record<string, string>;
  // Secrets that were saved but cannot be decrypted now (a different Windows user, a moved
  // profile). Read as unset; named at startup so the user knows to enter them again.
  unreadable: string[];
}

export type SaveResult = { ok: true; saved: string[] } | { ok: false; error: string };

// The saved secrets, decrypted ONCE at start (M42 F5) and kept in step with every save, so the many
// places that resolve the configuration stay synchronous. Nothing new is held in memory by this: the
// resolved configuration has always held every key from the start.
export class SavedSecrets {
  private constructor(
    private readonly store: SettingsStore,
    private readonly box: SecretBox,
    private readonly plain: Map<string, string>,
    private readonly cannotRead: Set<string>,
  ) {}

  static async load(store: SettingsStore, box: SecretBox): Promise<SavedSecrets> {
    const plain = new Map<string, string>();
    const cannotRead = new Set<string>();
    for (const name of SECRET_KEYS) {
      const cipher = store.get(secretKey(name));
      if (cipher === null || cipher.length === 0) continue;
      try {
        const value = await box.decrypt(cipher);
        if (value.trim().length > 0) plain.set(name, value);
      } catch {
        cannotRead.add(name);
      }
    }
    return new SavedSecrets(store, box, plain, cannotRead);
  }

  // A store with no saved secret yet (a first run), held without waiting on the box. A store that has
  // one is refused: that one must be decrypted, by `load`.
  static empty(store: SettingsStore, box: SecretBox): SavedSecrets {
    const saved = SECRET_KEYS.filter((name) => (store.get(secretKey(name)) ?? "").length > 0);
    if (saved.length > 0) throw new Error(`SavedSecrets.empty: the store has saved secrets (${saved.join(", ")}); use load`);
    return new SavedSecrets(store, box, new Map(), new Set());
  }

  values(): Record<string, string> {
    return Object.fromEntries(this.plain);
  }

  get unreadable(): string[] {
    return SECRET_KEYS.filter((name) => this.cannotRead.has(name));
  }

  // `changes`: only the fields the user changed. An empty string clears a value. Unknown keys are
  // refused outright — the settings window cannot write anything this module does not name.
  async save(changes: Readonly<Record<string, string>>): Promise<SaveResult> {
    const names = Object.keys(changes);
    const unknown = names.filter((name) => !isSecretKey(name) && !PLAIN_KEYS.includes(name));
    if (unknown.length > 0) return { ok: false, error: `Not a setting: ${unknown.join(", ")}` };

    const secretsToWrite = names.filter((name) => isSecretKey(name) && changes[name]!.trim() !== "");
    if (secretsToWrite.length > 0 && !(await this.box.available().catch(() => false))) return { ok: false, error: NO_ENCRYPTION };

    // Encrypt everything first, so a failure part-way writes nothing and changes nothing held. Windows
    // can refuse at this point even when it said encryption was available — that is a refusal too,
    // said in a sentence, never an exception the window would show as "error".
    const writes: [string, string][] = [];
    for (const name of names) {
      const value = changes[name]!.trim();
      if (isSecretKey(name)) {
        let cipher = "";
        if (value !== "") {
          try {
            cipher = await this.box.encrypt(value);
          } catch {
            return { ok: false, error: KEY_NOT_SAVED };
          }
        }
        writes.push([secretKey(name), cipher]);
      } else {
        writes.push([plainKey(name), value]);
      }
    }
    for (const [key, value] of writes) this.store.set(key, value);
    // Only once it is written, so what is held never differs from what is stored.
    for (const name of names) {
      if (!isSecretKey(name)) continue;
      const value = changes[name]!.trim();
      if (value === "") this.plain.delete(name);
      else this.plain.set(name, value);
      this.cannotRead.delete(name);
    }
    return { ok: true, saved: names };
  }
}

// Plain settings as they are in the store now, and the secrets as `SavedSecrets` holds them.
export function readStoredSettings(store: SettingsStore, secrets: SavedSecrets): StoredSettings {
  const values: Record<string, string> = {};
  for (const name of PLAIN_KEYS) {
    const value = store.get(plainKey(name));
    if (value !== null && value.trim().length > 0) values[name] = value;
  }
  return { values: { ...values, ...secrets.values() }, unreadable: secrets.unreadable };
}

// The privacy toggle (M35): include the clipboard's text in requests. DEFAULT ON — absent means
// on, so a store from before this setting existed keeps today's behaviour. Only "0" turns it off.
export const INCLUDE_CLIPBOARD = "privacy.includeClipboard";

export function includeClipboard(store: SettingsStore): boolean {
  return store.get(INCLUDE_CLIPBOARD) !== "0";
}

export function setIncludeClipboard(store: SettingsStore, on: boolean): void {
  store.set(INCLUDE_CLIPBOARD, on ? "1" : "0");
}

// M36. "Let it see my screen when I ask": a screenshot of the display the pointer is on is taken
// at the hotkey and sent with the instruction. DEFAULT ON, the same way the clipboard toggle is
// (absent means on; only "0" turns it off). Off means NO capture is started at all, not one that
// is taken and then thrown away.
export const SEE_SCREEN = "privacy.seeScreen";

export function seeScreen(store: SettingsStore): boolean {
  return store.get(SEE_SCREEN) !== "0";
}

export function setSeeScreen(store: SettingsStore, on: boolean): void {
  store.set(SEE_SCREEN, on ? "1" : "0");
}

// M37b. Who hears the bar and plans: "realtime" (OpenAI Realtime: the recording goes to OpenAI)
// or "local" (whisper and the chat model, as before M37). DEFAULT REALTIME — Sejal's decision,
// 2026-12-05 — so absent means realtime; only "local" turns it off. Read at every press, so a
// change applies to the next one. Realtime still needs OpenAI and a key (llm/realtime/
// availability.ts); without them every press is local whatever this says.
export const VOICE_MODE = "voice.mode";
export type VoiceMode = "realtime" | "local";

export function voiceMode(store: SettingsStore): VoiceMode {
  return store.get(VOICE_MODE) === "local" ? "local" : "realtime";
}

export function setVoiceMode(store: SettingsStore, mode: VoiceMode): void {
  store.set(VOICE_MODE, mode);
}

// M41c. "Send while I speak": with OpenAI Realtime hearing, the recording streams to OpenAI as it
// is spoken, instead of all at Enter. DEFAULT ON — Sejal's decision, 2026-12-10 — so absent means
// on; only "0" turns it off. Read at every press. With it off, the recording goes at Enter (M37b).
export const SEND_WHILE_SPEAKING = "voice.sendWhileSpeaking";

export function sendWhileSpeaking(store: SettingsStore): boolean {
  return store.get(SEND_WHILE_SPEAKING) !== "0";
}

export function setSendWhileSpeaking(store: SettingsStore, on: boolean): void {
  store.set(SEND_WHILE_SPEAKING, on ? "1" : "0");
}

// M41f. "Private dictation": dictation (Ctrl+M) is heard by whisper on this PC, as before M41f.
// Off by default (Sejal, 2026-12-10: dictation is OpenAI plus a cleanup pass). Only "1" turns it
// on, so a missing or unreadable value sends dictation the way the setting's page says it goes.
export const PRIVATE_DICTATION = "voice.privateDictation";

export function privateDictation(store: SettingsStore): boolean {
  return store.get(PRIVATE_DICTATION) === "1";
}

export function setPrivateDictation(store: SettingsStore, on: boolean): void {
  store.set(PRIVATE_DICTATION, on ? "1" : "0");
}

// M41f, after its eval. "Tidy what I dictate": the words OpenAI heard go back once more to take out
// "um" and fix punctuation, and are typed only if core/dictationCleanup.ts accepts the result. OFF
// by default (Sejal, 2026-12-10): the eval found it safe but slow for its gain (median 1.25 s
// added, 13 of 30 used changed anything). Only "1" turns it on.
export const TIDY_DICTATION = "voice.tidyDictation";

export function tidyDictation(store: SettingsStore): boolean {
  return store.get(TIDY_DICTATION) === "1";
}

export function setTidyDictation(store: SettingsStore, on: boolean): void {
  store.set(TIDY_DICTATION, on ? "1" : "0");
}

// M41e. "Help it hear my names": the vocabulary (core/vocabulary.ts) goes with each recording as
// the transcription's prompt. OFF by default until her voice test shows it helps (docs/M41-plan.md:
// "it stays only if her voice test shows it helps"). Only "1" turns it on.
export const HEAR_MY_NAMES = "voice.hearMyNames";

export function hearMyNames(store: SettingsStore): boolean {
  return store.get(HEAR_MY_NAMES) === "1";
}

export function setHearMyNames(store: SettingsStore, on: boolean): void {
  store.set(HEAR_MY_NAMES, on ? "1" : "0");
}

// What the settings window is shown. Plain values as they are; secrets as presence only.
export type FieldView =
  | { secret: false; value: string; source: ConfigSource | null }
  | { secret: true; set: boolean; source: ConfigSource | null };

export function settingsView(
  config: Readonly<Record<string, string | undefined>>,
  source: Readonly<Record<string, ConfigSource>>,
): Record<string, FieldView> {
  const view: Record<string, FieldView> = {};
  for (const name of SECRET_KEYS) {
    const value = config[name];
    view[name] = {
      secret: true,
      set: value !== undefined && value.trim().length > 0,
      source: source[name] ?? null,
    };
  }
  for (const name of PLAIN_KEYS) {
    view[name] = { secret: false, value: config[name] ?? "", source: source[name] ?? null };
  }
  return view;
}
