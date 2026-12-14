import { ownKeys, type CredentialSource } from "../../credentials.ts";
import { readRealtimeModel, readTranscribeModel } from "../modelSettings.ts";

// Whether OpenAI Realtime can be the voice on this install (M37b), decided once at startup from
// the resolved config. It needs the OpenAI provider (the planning fallback and the tasks are the
// chat client of that provider) and an OpenAI key. When it cannot, the Voice setting has no effect
// and every press is local; the startup line says why.

export type RealtimeAvailability =
  | { available: true; model: string; transcribeModel: string }
  | { available: false; reason: string };

// The key itself is not part of the answer: each press asks for it (core/credentials.ts, M42e).
export function realtimeAvailability(
  config: Readonly<Record<string, string | undefined>>,
  credentials: CredentialSource = ownKeys(config),
): RealtimeAvailability {
  if ((config["LLM_PROVIDER"] ?? "").trim() !== "openai") {
    return { available: false, reason: "OpenAI Realtime needs LLM_PROVIDER=openai" };
  }
  if (credentials.openai().apiKey.length === 0) return { available: false, reason: "OpenAI Realtime needs an OpenAI key" };
  // Throws on an unknown LLM_REALTIME_MODEL or LLM_TRANSCRIBE_MODEL (M40): the caller stops the
  // app with the reason.
  return { available: true, model: readRealtimeModel(config), transcribeModel: readTranscribeModel(config) };
}

// The startup line. The key is never in it.
export function describeVoice(availability: RealtimeAvailability, mode: "realtime" | "local"): string {
  if (!availability.available) return `voice: on this computer (whisper) — ${availability.reason}`;
  return mode === "realtime"
    ? `voice: OpenAI Realtime (${availability.model}, hears with ${availability.transcribeModel}); whisper if it is unreachable`
    : "voice: on this computer (whisper), as chosen in Settings";
}
