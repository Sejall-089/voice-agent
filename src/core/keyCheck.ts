import { OPENAI_BASE_URL } from "./credentials.ts";
import { isNoCredit } from "./errors.ts";
import type { ChannelLookup } from "./types.ts";

// What the settings window's Test buttons say (M35). Classification only, so every branch has a
// test that can fail (CLAUDE.md: "only a live run can prove it" excuses request shaping, not the
// half that decides what a person is told). The requests themselves are in main.
//
// Fixed sentences. Nothing a server said, and never the key, is put in one.

export type OpenAiCheck =
  | { kind: "status"; status: number; code: string | null }
  | { kind: "network" }
  | { kind: "timeout" };

export const OPENAI_OK = "OpenAI accepted the key.";

// The request: list models, which costs no tokens. `fetchFn` is injected so a test hands in the
// failures the real `fetch` produces — a TypeError("fetch failed") for an unreachable host, and the
// DOMException named "TimeoutError" that AbortSignal.timeout() aborts with — not invented ones.
export async function checkOpenAiKey(
  key: string,
  fetchFn: typeof globalThis.fetch,
  timeoutMs = 10_000,
): Promise<OpenAiCheck> {
  let response: Response;
  try {
    response = await fetchFn(`${OPENAI_BASE_URL}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    return name === "TimeoutError" || name === "AbortError" ? { kind: "timeout" } : { kind: "network" };
  }
  let code: string | null = null;
  if (!response.ok) {
    try {
      const body = (await response.json()) as { error?: { code?: unknown; type?: unknown } };
      code = typeof body.error?.code === "string" ? body.error.code : null;
      // Out of credit is told by the type too (core/errors.ts isNoCredit); kept as its one code.
      if (isNoCredit(code, body.error?.type)) code = "insufficient_quota";
    } catch {
      code = null;
    }
  }
  return { kind: "status", status: response.status, code };
}

// M42c. Whether the guided setup may save this key without asking. "rejected": it can't work. "unsure":
// OpenAI wasn't reached, or a key limited to some of its API was refused its list of models, which says
// nothing about the ones this app uses; the person may save it anyway.
export function openAiKeyVerdict(check: OpenAiCheck): "works" | "rejected" | "unsure" {
  if (check.kind !== "status") return "unsure";
  if (check.status >= 200 && check.status < 300) return "works";
  if (check.status === 429 && check.code !== "insufficient_quota") return "works";
  return check.status === 401 ? "rejected" : "unsure";
}

export function openAiCheckSentence(check: OpenAiCheck): string {
  if (check.kind === "network") return "I couldn't reach OpenAI. Check your internet connection.";
  if (check.kind === "timeout") return "OpenAI didn't answer in time. Try again.";
  const { status, code } = check;
  if (status >= 200 && status < 300) return OPENAI_OK;
  if (status === 401) return "OpenAI rejected that key. Check it was copied whole.";
  if (status === 403) return "OpenAI accepted the key but refused it access. Check the key's project and permissions.";
  if (status === 429) {
    return code === "insufficient_quota"
      ? "The key works, but the OpenAI account has no credit left."
      : "The key works; OpenAI is limiting requests right now. Try again in a minute.";
  }
  if (status >= 500) return "OpenAI had a problem answering. Try again in a minute.";
  return `OpenAI answered with an unexpected status (${status}).`;
}

// Slack: the bot-mode channel directory is asked for a channel that does not exist. Slack
// answering "no such channel" is the proof the token works — the same request the app makes
// before every send, read-only.
export const SLACK_OK = "Slack accepted the token.";

export function slackCheckSentence(lookup: ChannelLookup): string {
  if (lookup.ok || lookup.reason === "not_found") return SLACK_OK;
  switch (lookup.failure) {
    case "no_token":
      return "Paste a bot token first.";
    case "auth":
      return "Slack rejected that token.";
    case "network":
      return "I couldn't reach Slack. Check your internet connection.";
    case "timeout":
      return "Slack didn't answer in time. Try again.";
    case "rate_limited":
      return "Slack is limiting requests right now. Try again in a minute.";
    case "slack_error":
      return "Slack refused the check. Make sure the bot has the channels:read and groups:read scopes.";
    case "bad_response":
      return "I couldn't read Slack's answer. Try again.";
    case "ambiguous":
      return SLACK_OK; // Slack answered with a list; the token works
  }
}

// A webhook can only be tested by posting to it, which the Test button never does.
export const WEBHOOK_UNTESTED =
  "A webhook can only be tested by posting a message. Save it, then ask the app to send something.";

export function connectorOkSentence(label: string): string {
  return `${label} accepted the key.`;
}
