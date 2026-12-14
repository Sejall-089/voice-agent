import type { LLMPurpose } from "./usage.ts";

// Which model, at which reasoning effort, answers each kind of call — chosen in .env, with
// TODAY'S VALUES AS THE DEFAULTS, so nothing changes unless a variable is set.
//
// WHY TWO GROUPS AND NOT ONE PER PURPOSE. The calls split cleanly by what they are: PLANNING
// (`planning`, and the multi-call `retry`, which is the same decision asked again) picks tools and
// writes plans; TASK calls (`summarize`, `rewrite`, `format`, `compose`, `compose-note`, `point`,
// and an unlabelled `complete`) produce text, or pick one entry from a list, inside a tool that
// has already been chosen. A cheaper setting is a reasonable experiment for one group and not the
// other, and two knobs are enough to run it.
//
//   LLM_PLANNING_MODEL             planning + retry      default: the provider's model
//   LLM_PLANNING_REASONING_EFFORT  planning + retry      default: not sent (the API's default)
//   LLM_TASK_MODEL                 every complete() call default: the provider's model
//   LLM_TASK_REASONING_EFFORT      every complete() call default: not sent
//
// The output caps are NOT here: chooseTool keeps 8192 and complete keeps 4096 whatever is set.
//
// UNKNOWN VALUES FAIL LOUDLY, AT STARTUP. A misspelt model would otherwise be found by the first
// instruction, as an API error in the bar; a misspelt effort could be silently ignored. Both lists
// are closed on purpose — a model is added here when it has been measured, not when it exists.
// A blank value (`LLM_TASK_MODEL=`) means "not set", the way every other optional .env key does.

//
// 2026-12-14: gpt-5 and gpt-5-mini left the list (OpenAI shut them down on 2026-12-11) and
// gpt-6.1-terra, Sejal's choice, replaced both. `minimal` left with them: gpt-6.1-terra refuses it
// and offers `none`. A setting saved before then is turned into the default by core/config.ts.

export type ReasoningEffort = "none" | "low" | "medium" | "high";
// Exported for the settings window (M35), which offers exactly this list and nothing else.
export const EFFORTS: readonly ReasoningEffort[] = ["none", "low", "medium", "high"];

export interface CallSettings {
  model: string;
  // null: the request carries no effort field, and the API's own default applies.
  reasoningEffort: ReasoningEffort | null;
}

export interface ModelSettings {
  planning: CallSettings;
  task: CallSettings;
}

export interface ProviderModels {
  // The model every call has used so far; the default for both groups.
  defaultModel: string;
  // The models that may be selected. Includes the default.
  known: readonly string[];
  // Whether this provider's client can send a reasoning effort at all.
  effort: boolean;
}

export const PROVIDER_MODELS: Readonly<Record<"openai" | "anthropic", ProviderModels>> = {
  openai: { defaultModel: "gpt-6.1-terra", known: ["gpt-6.1-terra"], effort: true },
  // The Anthropic client requests no extended thinking, so there is no effort to set.
  anthropic: { defaultModel: "claude-sonnet-4-6", known: ["claude-sonnet-4-6"], effort: false },
};

export const PLANNING_PURPOSES: readonly LLMPurpose[] = ["planning", "retry"];

export function settingsFor(settings: ModelSettings, purpose: LLMPurpose): CallSettings {
  return PLANNING_PURPOSES.includes(purpose) ? settings.planning : settings.task;
}

export function defaultModelSettings(provider: "openai" | "anthropic"): ModelSettings {
  const model = PROVIDER_MODELS[provider].defaultModel;
  return { planning: { model, reasoningEffort: null }, task: { model, reasoningEffort: null } };
}

type Env = Readonly<Record<string, string | undefined>>;

const value = (env: Env, key: string): string | null => {
  const raw = env[key];
  return raw === undefined || raw.trim() === "" ? null : raw.trim();
};

// Throws, naming the variable and what it may be, on any value it does not know.
export function readModelSettings(provider: "openai" | "anthropic", env: Env): ModelSettings {
  const models = PROVIDER_MODELS[provider];
  const group = (prefix: "LLM_PLANNING" | "LLM_TASK"): CallSettings => {
    const modelKey = `${prefix}_MODEL`;
    const effortKey = `${prefix}_REASONING_EFFORT`;
    const model = value(env, modelKey) ?? models.defaultModel;
    if (!models.known.includes(model)) {
      throw new Error(
        `${modelKey}=${model} is not a model this app knows for LLM_PROVIDER=${provider}. ` +
          `Use one of: ${models.known.join(", ")} — or leave it unset for ${models.defaultModel}.`,
      );
    }
    const effort = value(env, effortKey);
    if (effort === null) return { model, reasoningEffort: null };
    if (!models.effort) {
      throw new Error(
        `${effortKey} is set, but LLM_PROVIDER=${provider} takes no reasoning effort. Leave it unset.`,
      );
    }
    if (!(EFFORTS as readonly string[]).includes(effort)) {
      throw new Error(
        `${effortKey}=${effort} is not a reasoning effort. Use one of: ${EFFORTS.join(", ")} — ` +
          `or leave it unset for the API's default.`,
      );
    }
    return { model, reasoningEffort: effort as ReasoningEffort };
  };
  return { planning: group("LLM_PLANNING"), task: group("LLM_TASK") };
}

// One startup line, so what is in effect is never a guess.
export function describeModelSettings(settings: ModelSettings): string {
  const one = ({ model, reasoningEffort }: CallSettings): string =>
    `${model} (reasoning effort: ${reasoningEffort ?? "API default"})`;
  return `models: planning ${one(settings.planning)}; tasks ${one(settings.task)}`;
}

// M37b. The OpenAI Realtime model that plans a spoken or typed instruction when Realtime is the
// voice. gpt-realtime-2.1-mini by default: M37a measured it at 17/18 and 15/15 right, the
// screenshot read, about 1 cent a turn; gpt-realtime-2 was no faster at about 4x the price.
// LLM_REALTIME_MODEL is read from .env when running from source; a value it does not know stops
// the app at startup, as the other model settings do.
export const REALTIME_MODELS: readonly string[] = ["gpt-realtime-2.1-mini", "gpt-realtime-2"];
export const REALTIME_DEFAULT_MODEL = "gpt-realtime-2.1-mini";

// M40. The model that turns the recording into words on the Realtime session. OpenAI shuts
// gpt-4o-mini-transcribe down on 2027-02-26. M40b measured the replacements in the app's own
// session (spec.md §9 M40): every model heard all 95 clips in English, and gpt-transcribe was the
// fastest replacement (about 0.8 s to the words) at the lowest price, so it is the default (Sejal,
// 2026-12-10). gpt-4o-mini-transcribe stays as a rollback until its shutdown; remove it then.
//
// THE LANGUAGE FIELD IS PER MODEL, decided here and never guessed (M40b's free recon):
//   - the new models take `languages: ["en"]`, their documented field. They also accept the old
//     `language` today and convert it, but the app does not rest on that;
//   - the older models refuse `languages` (`invalid_parameter`);
//   - every model refuses both fields together.
// A model is added here when it has been measured, not when it exists.
//
// TAKES A PROMPT (M41b's free probe, 2026-12-10): gpt-transcribe, gpt-live-transcribe and the 4o
// models echoed `transcription.prompt` back; gpt-realtime-whisper refused it (`invalid_value`, param
// `session.audio.input.transcription.prompt`). M41e's vocabulary goes only where it is taken.
export interface TranscribeModel {
  languageField: "languages" | "language";
  takesPrompt: boolean;
}
export const TRANSCRIBE_MODELS: Readonly<Record<string, TranscribeModel>> = {
  "gpt-transcribe": { languageField: "languages", takesPrompt: true },
  "gpt-live-transcribe": { languageField: "languages", takesPrompt: true },
  "gpt-realtime-whisper": { languageField: "language", takesPrompt: false },
  "gpt-4o-mini-transcribe": { languageField: "language", takesPrompt: true },
};
export const TRANSCRIBE_DEFAULT_MODEL = "gpt-transcribe";

export function readTranscribeModel(env: Env): string {
  const model = value(env, "LLM_TRANSCRIBE_MODEL") ?? TRANSCRIBE_DEFAULT_MODEL;
  if (!Object.hasOwn(TRANSCRIBE_MODELS, model)) {
    throw new Error(
      `LLM_TRANSCRIBE_MODEL=${model} is not a transcription model this app knows. ` +
        `Use one of: ${Object.keys(TRANSCRIBE_MODELS).join(", ")} — or leave it unset for ${TRANSCRIBE_DEFAULT_MODEL}.`,
    );
  }
  return model;
}

export function readRealtimeModel(env: Env): string {
  const model = value(env, "LLM_REALTIME_MODEL") ?? REALTIME_DEFAULT_MODEL;
  if (!REALTIME_MODELS.includes(model)) {
    throw new Error(
      `LLM_REALTIME_MODEL=${model} is not a Realtime model this app knows. ` +
        `Use one of: ${REALTIME_MODELS.join(", ")} — or leave it unset for ${REALTIME_DEFAULT_MODEL}.`,
    );
  }
  return model;
}
