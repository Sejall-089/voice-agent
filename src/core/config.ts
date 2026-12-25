// Where the app's configuration comes from (M35). Pure: no electron, no process.env — main.ts
// hands in what it has and gets one flat, env-shaped record back, which everything downstream
// reads exactly the way it used to read process.env.
//
// THE RULE
//   * Packaged (an installed app): the in-app settings, then the release defaults. `.env` is
//     never consulted — a stranger has none, and a stray one beside the exe must not be read.
//   * From source: a NON-BLANK `.env` value wins, key by key (the developer override), then the
//     settings, then the defaults.
//
// A blank `.env` line never masks a value saved in settings: a copied `.env.example` is full of
// blank lines, and "set to nothing in a file" is not a decision to switch something off. When
// nothing else sets the key, though, the blank IS passed through — two startup warnings
// (`SLACK_WEBHOOK_CHANNEL=` and `SLACK_BOT_TOKEN=` present but blank, M21/M22) exist precisely
// to tell "unset" from "set to nothing by accident", and they must keep seeing the difference.
//
// Keys are the env-var names, so nothing downstream needs translating.

export type Config = Readonly<Record<string, string | undefined>>;
export type ConfigSource = "settings" | "env" | "default";

// Values that are secrets: stored encrypted (core/secrets.ts), never sent to the renderer,
// never logged.
export const SECRET_KEYS: readonly string[] = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "SLACK_BOT_TOKEN",
  "SLACK_WEBHOOK_URL",
  "LINEAR_API_KEY",
  "GITHUB_TOKEN",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REFRESH_TOKEN",
  "GOOGLE_EMAIL_REFRESH_TOKEN",
];

// Plain (non-secret) values the settings window can write.
export const PLAIN_KEYS: readonly string[] = [
  "SLACK_WEBHOOK_CHANNEL",
  "POINTING_ENABLED",
  "LLM_PLANNING_MODEL",
  "LLM_PLANNING_REASONING_EFFORT",
  "LLM_TASK_MODEL",
  "LLM_TASK_REASONING_EFFORT",
  "LINEAR_TEAM",
  "GITHUB_OWNER",
  "GITHUB_REPO",
];

export const SETTABLE_KEYS: readonly string[] = [...SECRET_KEYS, ...PLAIN_KEYS];

export function isSecretKey(key: string): boolean {
  return SECRET_KEYS.includes(key);
}

// The release defaults: the OpenAI provider, and gpt-6.1-terra at low effort for planning AND tasks
// (Sejal, 2026-12-14; gpt-5-mini from M35 until OpenAI shut it down on 2026-12-11).
// Efforts are OpenAI-only — the Anthropic client refuses one (core/llm/modelSettings.ts) — so
// nothing below the provider is defaulted unless the provider resolves to openai.
export const PROVIDER_DEFAULT = "openai";
export const OPENAI_DEFAULTS: Readonly<Record<string, string>> = {
  LLM_PLANNING_MODEL: "gpt-6.1-terra",
  LLM_PLANNING_REASONING_EFFORT: "low",
  LLM_TASK_MODEL: "gpt-6.1-terra",
  LLM_TASK_REASONING_EFFORT: "low",
};

// Values that were good when they were saved and cannot work now: models OpenAI shut down on
// 2026-12-11, and the effort that went with them. Each reads as NOT SET, so the layer below (a
// saved value, then the default) applies. Without this a setting the app itself had offered would
// stop it starting, and the window that could change it would never open. Only exact old values: a
// misspelt model still fails loudly (core/llm/modelSettings.ts).
const RETIRED_MODELS: readonly string[] = ["gpt-5", "gpt-5-mini"];
const RETIRED_EFFORTS: readonly string[] = ["minimal"];
export const RETIRED_VALUES: Readonly<Record<string, readonly string[]>> = {
  LLM_PLANNING_MODEL: RETIRED_MODELS,
  LLM_PLANNING_REASONING_EFFORT: RETIRED_EFFORTS,
  LLM_TASK_MODEL: RETIRED_MODELS,
  LLM_TASK_REASONING_EFFORT: RETIRED_EFFORTS,
};
const isRetired = (key: string, value: string): boolean => (RETIRED_VALUES[key] ?? []).includes(value.trim());

// One console line per retired value that was passed over, naming what is used instead.
export function retiredNotes({ config, retired }: Pick<Resolved, "config" | "retired">): string[] {
  return retired.map(({ key, value }) => `${key}=${value} is no longer offered by OpenAI; using ${config[key] ?? "the default"}`);
}

export interface ResolveInput {
  packaged: boolean;
  // process.env when running from source (after dotenv); ignored when packaged.
  env: Config;
  // Plain settings, by key; absent = not saved.
  stored: Readonly<Record<string, string>>;
  // M35 (B7). The LOWEST layer: values the app supplies itself — today, the downloaded voice pack's
  // paths (core/speech/voicePack.ts `speechDefaults`). Filled only where nothing above set a
  // non-blank value, so the settings and, from source, a developer's .env always win.
  defaults?: Readonly<Record<string, string>>;
}

export interface Resolved {
  config: Config;
  source: Readonly<Record<string, ConfigSource>>;
  // Saved values passed over because they no longer work (RETIRED_VALUES), for one log line each.
  retired: readonly { key: string; value: string }[];
}

const present = (value: string | undefined): value is string =>
  value !== undefined && value.trim().length > 0;

export function resolveConfig({ packaged, env, stored, defaults = {} }: ResolveInput): Resolved {
  const config: Record<string, string | undefined> = {};
  const source: Record<string, ConfigSource> = {};
  const retired: { key: string; value: string }[] = [];
  const passOver = (key: string, value: string | undefined): boolean => {
    if (value === undefined || !isRetired(key, value)) return false;
    retired.push({ key, value: value.trim() });
    return true;
  };

  // From source, everything in the environment is carried through as it was — HOTKEY,
  // APPS_EXTRA, WHISPER_*, INPUT_HOST_DEBUG… — so a developer's .env works unchanged. Packaged,
  // none of it is: process.env holds no key there, and nothing reads one from it.
  if (!packaged) {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined || passOver(key, value)) continue;
      config[key] = value;
      source[key] = "env";
    }
  }

  for (const [key, value] of Object.entries(stored)) {
    if (!present(value)) continue;
    if (!packaged && present(config[key])) continue; // the .env override wins from source
    if (passOver(key, value)) continue;
    config[key] = value;
    source[key] = "settings";
  }

  if (!present(config["LLM_PROVIDER"])) {
    config["LLM_PROVIDER"] = PROVIDER_DEFAULT;
    source["LLM_PROVIDER"] = "default";
  }
  if (config["LLM_PROVIDER"]?.trim() === "openai") {
    for (const [key, value] of Object.entries(OPENAI_DEFAULTS)) {
      if (present(config[key])) continue;
      config[key] = value;
      source[key] = "default";
    }
  }

  for (const [key, value] of Object.entries(defaults)) {
    if (present(config[key]) || !present(value)) continue;
    config[key] = value;
    source[key] = "default";
  }

  return { config, source, retired };
}

// connectors.json's per-user settings, filled from the config (M35). The committed file names no
// team, owner or repo; a value set in Settings (or .env from source) supplies it. A non-blank
// config value replaces whatever the file says, so the setting a user can see and change is the
// one that applies.
export const CONNECTOR_SETTING_KEYS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  linear: { defaultTeam: "LINEAR_TEAM" },
  github: { owner: "GITHUB_OWNER", repo: "GITHUB_REPO" },
};

export interface ConnectorEntryLike {
  settings: Readonly<Record<string, string>>;
}

export function withConnectorSettings<T extends ConnectorEntryLike>(
  connectors: Readonly<Record<string, T>>,
  config: Config,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [id, entry] of Object.entries(connectors)) {
    const keys = CONNECTOR_SETTING_KEYS[id] ?? {};
    const settings: Record<string, string> = { ...entry.settings };
    for (const [setting, key] of Object.entries(keys)) {
      const value = config[key];
      if (present(value)) settings[setting] = value.trim();
    }
    out[id] = { ...entry, settings };
  }
  return out;
}
