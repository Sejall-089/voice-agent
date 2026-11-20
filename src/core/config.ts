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

// The release defaults (M35, approved 2026-11-19): the OpenAI provider, and gpt-5-mini at low
// effort for planning AND tasks. The task default is provisional until C4's side-by-side.
// Efforts are OpenAI-only — the Anthropic client refuses one (core/llm/modelSettings.ts) — so
// nothing below the provider is defaulted unless the provider resolves to openai.
export const PROVIDER_DEFAULT = "openai";
export const OPENAI_DEFAULTS: Readonly<Record<string, string>> = {
  LLM_PLANNING_MODEL: "gpt-5-mini",
  LLM_PLANNING_REASONING_EFFORT: "low",
  LLM_TASK_MODEL: "gpt-5-mini",
  LLM_TASK_REASONING_EFFORT: "low",
};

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
}

const present = (value: string | undefined): value is string =>
  value !== undefined && value.trim().length > 0;

export function resolveConfig({ packaged, env, stored, defaults = {} }: ResolveInput): Resolved {
  const config: Record<string, string | undefined> = {};
  const source: Record<string, ConfigSource> = {};

  // From source, everything in the environment is carried through as it was — HOTKEY,
  // APPS_EXTRA, WHISPER_*, INPUT_HOST_DEBUG… — so a developer's .env works unchanged. Packaged,
  // none of it is: process.env holds no key there, and nothing reads one from it.
  if (!packaged) {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) continue;
      config[key] = value;
      source[key] = "env";
    }
  }

  for (const [key, value] of Object.entries(stored)) {
    if (!present(value)) continue;
    if (!packaged && present(env[key])) continue; // the .env override wins from source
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

  return { config, source };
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
