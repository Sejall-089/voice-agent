// Where the OpenAI key and address come from (M42e). One place, read by the chat client
// (core/llm/openai.ts) and by each Realtime socket (main/realtime/RealtimeConnection.ts).
//
// Today the key is the person's own and the address is always OpenAI's. It is ASKED FOR at every
// request and every press, never kept, so a hosted source (M50) can hand back its own address and a
// token that changes while the app runs, and no client has to know.
//
// The address is never read from the environment. OpenAI's own library reads OPENAI_BASE_URL by
// itself when it is given none, and a PC that has one set for another program would have sent the
// key, the clipboard and the screenshot there.

export interface OpenAICredentials {
  // "" when there is none.
  readonly apiKey: string;
  // With no slash at the end: "https://api.openai.com/v1".
  readonly baseURL: string;
}

export interface CredentialSource {
  openai(): OpenAICredentials;
}

export const OPENAI_BASE_URL = "https://api.openai.com/v1";

// The person's own key, from the settings this install resolved (core/config.ts).
export function ownKeys(config: Readonly<Record<string, string | undefined>>): CredentialSource {
  return { openai: () => ownKey(config["OPENAI_API_KEY"]) };
}

export function ownKey(key: string | undefined): OpenAICredentials {
  return { apiKey: (key ?? "").trim(), baseURL: OPENAI_BASE_URL };
}

// The Realtime socket's address on the same host. The key is never part of it.
export function realtimeUrl(baseURL: string, model: string): string {
  return `${baseURL.replace(/^http/, "ws")}/realtime?model=${encodeURIComponent(model)}`;
}
