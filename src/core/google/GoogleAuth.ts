import { googleAuthError } from "../errors.ts";
import type { CalendarAuth, FetchLike } from "../calendar/CalendarAuth.ts";
import type { GoogleCredentials, GoogleServiceId } from "./google.ts";

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

// Refresh this long before the token actually dies. A token that expires mid-request is a
// failure the user sees; a token refreshed a minute early costs one HTTP call nobody notices.
const EXPIRY_SKEW_MS = 60_000;

// If Google does not say how long the token lasts, assume the shortest thing that is still
// useful rather than the longest. Being wrong short means an extra refresh; being wrong long
// means handing out a dead token.
const DEFAULT_LIFETIME_MS = 5 * 60_000;

export interface GoogleAuthOptions {
  // Asked at every request, so that a Disconnect holds at once and signing in again needs no restart (M47 part 2). Null:
  // not signed in. SECRETS: they never appear in a log line, an error message, or a thrown string (spec §10).
  credentials: () => GoogleCredentials | null;
  // Which sign-in it is, for what a failure says. The calendar's when not given.
  service?: GoogleServiceId;
  // Told when Google says this sign-in is over.
  onEnded?: (refreshToken: string) => void;
  // Injected so the token exchange is testable without a network. Defaults to real `fetch`.
  fetchFn?: FetchLike;
  now?: () => number;
}

// The real `CalendarAuth`: exchanges a long-lived refresh token for short-lived access tokens.
//
// The access token is held in MEMORY only, never written anywhere. The refresh token is kept as
// every other key is (core/secrets.ts).
export class GoogleAuth implements CalendarAuth {
  private readonly credentials: () => GoogleCredentials | null;
  private readonly service: GoogleServiceId;
  private readonly onEnded: (refreshToken: string) => void;
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;

  private accessToken: string | null = null;
  private expiresAt = 0;
  // Which sign-in the access token came from. Another one's is never handed out.
  private from: string | null = null;
  // The single in-flight refresh. Two tools in one instruction must not both go and get a
  // token — Google would issue two, and the second would quietly invalidate the first.
  private refreshing: Promise<string> | null = null;

  constructor(options: GoogleAuthOptions) {
    this.credentials = options.credentials;
    this.service = options.service ?? "calendar";
    this.onEnded = options.onEnded ?? (() => undefined);
    this.fetchFn = options.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
    this.now = options.now ?? Date.now;
  }

  async getAccessToken(): Promise<string> {
    // Refuse BEFORE reaching the network. There is nothing to ask Google for, and a request
    // that cannot succeed should not be made — it would only turn a clear "you haven't
    // connected yet" into whatever Google's error happens to say.
    const credentials = this.credentials();
    if (credentials === null) {
      this.invalidate();
      throw googleAuthError("not-connected", this.service);
    }
    if (this.from !== credentials.refreshToken) {
      this.invalidate();
      this.refreshing = null;
      this.from = credentials.refreshToken;
    }

    if (this.accessToken !== null && this.now() < this.expiresAt - EXPIRY_SKEW_MS) {
      return this.accessToken;
    }

    // Everyone who arrives during a refresh waits on the same one.
    if (this.refreshing === null) {
      const refreshing = this.refresh(credentials).finally(() => {
        if (this.refreshing === refreshing) this.refreshing = null;
      });
      this.refreshing = refreshing;
    }

    return this.refreshing;
  }

  invalidate(): void {
    this.accessToken = null;
    this.expiresAt = 0;
  }

  // Strike the two secrets out of text that came from somewhere else. Everything this file
  // writes itself is secret-free by construction; this is for the one message that isn't.
  private redact(text: string, { refreshToken, clientSecret }: GoogleCredentials): string {
    return [refreshToken, clientSecret].reduce((safe, secret) => safe.split(secret).join("[redacted]"), text);
  }

  private async refresh(credentials: GoogleCredentials): Promise<string> {
    let response;
    try {
      response = await this.fetchFn(TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          refresh_token: credentials.refreshToken,
          grant_type: "refresh_token",
        }).toString(),
      });
    } catch (error) {
      // A network failure is a MALFUNCTION, not something the user can fix by reconnecting.
      // Calling this "revoked" would send them through a consent flow to cure a dropped wifi
      // connection — so the cause is kept, because ENOTFOUND and ETIMEDOUT are worth telling
      // apart. It is REDACTED first: this is the one message built out of a string this code
      // did not write, and an HTTP client is entitled to quote the request it failed to send.
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Could not reach Google to refresh ${this.service} access: ${this.redact(message, credentials)}`,
      );
    }

    const body = await response.text();

    if (!response.ok) {
      // `invalid_grant` is Google's answer for a refresh token that no longer works — revoked
      // in the account's security settings, or aged out because the Cloud project is still in
      // "Testing" (those expire after 7 days; docs/google-setup.md). The two are indistinguishable
      // from the response, and the fix is the same, so they share one reason.
      if (errorCode(body) === "invalid_grant") {
        this.onEnded(credentials.refreshToken);
        throw googleAuthError("revoked", this.service);
      }
      // Anything else — a 500, a rate limit, a misconfigured client — is a real failure.
      // Reports the STATUS only: the request body held the client secret and the refresh token.
      throw new Error(`Google refused to refresh ${this.service} access (HTTP ${response.status}).`);
    }

    const token = parseToken(body);
    // She may have signed out, or in as someone else, while Google was answering.
    if (this.from === credentials.refreshToken) {
      this.accessToken = token.accessToken;
      this.expiresAt = this.now() + token.lifetimeMs;
    }
    return token.accessToken;
  }
}

// Google returns `{"error": "invalid_grant", ...}`. Parsed defensively: an unparseable body is
// simply "not invalid_grant", which routes to the generic failure — the safe way round, since
// the alternative would be telling someone to reconnect over a malformed 502.
function errorCode(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed === "object" && parsed !== null && "error" in parsed) {
      const code = (parsed as { error: unknown }).error;
      return typeof code === "string" ? code : null;
    }
  } catch {
    return null;
  }
  return null;
}

function parseToken(body: string): { accessToken: string; lifetimeMs: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error("Google's reply to the calendar token request wasn't readable.");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Google's reply to the calendar token request wasn't readable.");
  }

  const record = parsed as { access_token?: unknown; expires_in?: unknown };
  const accessToken = record.access_token;
  if (typeof accessToken !== "string" || accessToken.length === 0) {
    // A 200 with no token in it. Loud, because silently carrying on would produce an
    // unauthenticated request whose failure looks like something else entirely.
    throw new Error("Google's reply to the calendar token request had no access token in it.");
  }

  const expiresIn = record.expires_in;
  const lifetimeMs =
    typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0
      ? expiresIn * 1000
      : DEFAULT_LIFETIME_MS;

  return { accessToken, lifetimeMs };
}
