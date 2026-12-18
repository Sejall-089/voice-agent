import type { LLMClient, WebSearchSurface } from "../types.ts";
import type { SearchLocation } from "./openaiSearch.ts";
import { ownKeys, type CredentialSource } from "../credentials.ts";
import { AnthropicLLMClient } from "./anthropic.ts";
import { readModelSettings, type ModelSettings } from "./modelSettings.ts";
import { OpenAILLMClient } from "./openai.ts";
import type { UsageSink } from "./usage.ts";
import type { TaskModel } from "../task/types.ts";

// The provider is an explicit choice, never inferred from which API key happens to be
// present — set LLM_PROVIDER in .env. Missing/unrecognized values fail loudly at
// startup; a missing API key for the CHOSEN provider still fails the same way the
// clients already do (lazily, inside getClient(), on first actual use).
//
// The model and reasoning effort per kind of call come from .env too (core/llm/modelSettings.ts),
// read HERE so that an unknown value fails at startup with the provider, not on the first call.
// With none of those variables set, the settings are exactly what every call has always sent.
// M43a. The web search this run has: OpenAI's, through the same client as every other call, or none
// (another provider). Here rather than in main.ts, so it has a test.
export function webSearchFor(llm: LLMClient, location: () => SearchLocation): WebSearchSurface | null {
  return llm instanceof OpenAILLMClient ? llm.webSearch(location) : null;
}

// M44e. The model a task's rounds go to: the OpenAI chat client (the Responses API), or none with another
// provider. A task is never planned round by round on the per-press Realtime client.
export function taskModelFor(llm: LLMClient): TaskModel | null {
  return llm instanceof OpenAILLMClient ? llm : null;
}

export function createLLMClient(
  provider: string | undefined = process.env["LLM_PROVIDER"],
  // Told what each call used (core/llm/usage.ts). Absent: nothing is recorded.
  onUsage?: UsageSink,
  env: Readonly<Record<string, string | undefined>> = process.env,
  // M42e. The OpenAI key and address. Absent: the person's own key, from `env`.
  credentials: CredentialSource = ownKeys(env),
): LLMClient {
  // The key comes from `env` too (M35): in the installed app that is the resolved config
  // (core/config.ts). `?? ""`, NOT the bare value: `undefined` would trigger the clients'
  // `process.env` default and quietly pick up a key from the Windows environment that the
  // installed app's settings never named. "" reads as "no key" and says so.
  if (provider === "anthropic") {
    return new AnthropicLLMClient(env["ANTHROPIC_API_KEY"] ?? "", onUsage, readModelSettings("anthropic", env));
  }
  if (provider === "openai") {
    return new OpenAILLMClient(credentials, onUsage, readModelSettings("openai", env));
  }

  throw new Error(
    `LLM_PROVIDER must be set to "anthropic" or "openai" in your .env file (got: ${
      provider ?? "unset"
    }).`,
  );
}

// What createLLMClient would use, for the startup line and the eval gate's estimate. Throws on
// the same values createLLMClient throws on.
export function modelSettingsFor(
  provider: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ModelSettings | null {
  if (provider === "anthropic" || provider === "openai") return readModelSettings(provider, env);
  return null;
}
