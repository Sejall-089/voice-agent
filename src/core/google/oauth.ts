import type { FetchLike } from "../calendar/CalendarAuth.ts";
import type { GoogleClient } from "./google.ts";

// Google's sign-in for a desktop app (M47 part 2, E): https://developers.google.com/identity/protocols/oauth2/native-app
//
// What goes into each request, and what each answer means. Nothing here logs, and nothing it returns holds the text of an
// answer: a refusal's body can quote the request, which has the secret and the code in it.

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

export interface Asked {
  client: GoogleClient;
  scope: string;
  redirectUri: string;
}

export function consentUrl({ client, scope, redirectUri }: Asked, { state, challenge }: { state: string; challenge: string }): string {
  return `${AUTH_ENDPOINT}?${new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    // Both are needed to be given a refresh token at all, and `consent` to be given one again.
    access_type: "offline",
    prompt: "consent",
  }).toString()}`;
}

export type Redirect = { kind: "code"; code: string } | { kind: "refused" } | { kind: "not-ours" };

// What came back to this PC. Any page she has open can send a request here, so without the state it is nothing: not a code,
// and not a refusal either, which would end her sign-in.
export function readRedirect(url: URL, state: string): Redirect {
  if (url.pathname !== "/" || url.searchParams.get("state") !== state) return { kind: "not-ours" };
  const code = url.searchParams.get("code");
  if (code !== null && code !== "") return { kind: "code", code };
  return url.searchParams.has("error") ? { kind: "refused" } : { kind: "not-ours" };
}

export type Exchanged =
  | { ok: true; refreshToken: string }
  // client: Google doesn't know the ID and secret. scope: signed in, without what was asked for.
  | { ok: false; why: "network" | "client" | "scope" | "no-token" | "refused"; status: number | null };

export async function exchangeCode(fetchFn: FetchLike, asked: Asked, { code, verifier }: { code: string; verifier: string }): Promise<Exchanged> {
  const failed = (why: Extract<Exchanged, { ok: false }>["why"], status: number | null = null): Exchanged => ({ ok: false, why, status });
  let response;
  let body: string;
  try {
    response = await post(fetchFn, TOKEN_ENDPOINT, {
      code,
      code_verifier: verifier,
      client_id: asked.client.id,
      client_secret: asked.client.secret,
      redirect_uri: asked.redirectUri,
      grant_type: "authorization_code",
    });
    body = await response.text();
  } catch {
    return failed("network");
  }
  const answer = fieldsOf(body);
  if (!response.ok) return failed(answer["error"] === "invalid_client" || answer["error"] === "unauthorized_client" ? "client" : "refused", response.status);
  const granted = typeof answer["scope"] === "string" ? answer["scope"].split(" ") : [];
  if (!granted.includes(asked.scope)) return failed("scope");
  const refreshToken = answer["refresh_token"];
  return typeof refreshToken === "string" && refreshToken !== "" ? { ok: true, refreshToken } : failed("no-token");
}

// Google then forgets EVERYTHING this person gave the app, whichever token is sent. True: it has, or already had.
export async function tellGoogle(fetchFn: FetchLike, token: string): Promise<boolean> {
  try {
    const response = await post(fetchFn, REVOKE_ENDPOINT, { token });
    return response.ok || (response.status === 400 && fieldsOf(await response.text())["error"] === "invalid_token");
  } catch {
    return false;
  }
}

// In the body, never in the address, which is written down along the way.
const post = (fetchFn: FetchLike, url: string, fields: Record<string, string>) =>
  fetchFn(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

function fieldsOf(body: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
