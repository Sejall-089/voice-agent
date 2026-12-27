import type { CalendarAuth } from "../calendar/CalendarAuth.ts";
import { googleAuthError, UserFixableError } from "../errors.ts";
import type { GoogleServiceId } from "./google.ts";

// One request to one of Google's APIs, and what a refusal of it means (M13; for email too since M47 part 2).

const NAMES: Readonly<Record<GoogleServiceId, { service: string; api: string }>> = {
  calendar: { service: "Google Calendar", api: "Google Calendar API" },
  email: { service: "Gmail", api: "Gmail API" },
};

// Google answered, and said no in a way nothing here knows better. Its message has a status and one of Google's own
// constants, never the body: that can hold her events and emails.
export class GoogleRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface GoogleApiOptions {
  service: GoogleServiceId;
  base: string;
  auth: CalendarAuth;
  fetchFn: typeof globalThis.fetch;
}

export class GoogleApi {
  constructor(private readonly options: GoogleApiOptions) {}

  // `again`: the second try, after Google turned an access token down.
  async request<T>(method: string, path: string, body?: unknown, again = false): Promise<T> {
    const { service, base, auth, fetchFn } = this.options;
    const token = await auth.getAccessToken();

    let response: Response;
    try {
      response = await fetchFn(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error(`Could not reach ${NAMES[service].service}: the request did not get an answer.`);
    }

    if (response.status === 401) {
      // The token was accepted when we got it and is being refused now, so nothing was done. Drop it and ask for a fresh
      // one, once: if the sign-in itself is over, that is where Google says so, and the Accounts page then offers to sign
      // in again. Refused a second time, it is told in the one word that fits: expired.
      auth.invalidate();
      if (!again) return await this.request<T>(method, path, body, true);
      throw googleAuthError("expired", service);
    }
    if (!response.ok) throw classify(service, response.status, await response.text());
    return (await response.json()) as T;
  }
}

// A 403 is not one thing, and treating it as one was M13's second live bug. Google returns
// 403 for a missing scope, for an API nobody enabled, and for a rate limit — three problems
// with three different fixes, of which only one is anything like "your access was revoked".
// Reading them all as a revocation sent the user to reconnect, which for two of the three
// could not possibly have helped.
function classify(id: GoogleServiceId, status: number, body: string): Error {
  const { service, api } = NAMES[id];
  const reason = googleErrorReason(body);
  if (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded" || status === 429) {
    // Transient. Nothing to fix, nothing to reconnect — just too fast. Google counts by the minute (for Gmail, about 4 readings
    // of 20 emails).
    return new Error(`${service} is rate-limiting this app — try again in a minute.`);
  }
  if (status === 403) {
    if (reason === "insufficientPermissions" || reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT") {
      return googleAuthError("insufficient-scope", id);
    }
    if (reason === "accessNotConfigured" || reason === "SERVICE_DISABLED") {
      // Not user-fixable by reconnecting, and not a malfunction either — it is a setup step
      // that was missed, so it says which one.
      return new UserFixableError(
        `The ${api} isn't enabled for your Cloud project — enable it at ` +
          "https://console.cloud.google.com (APIs & Services → Library), then try again.",
      );
    }
    if (reason === "domainPolicy") return new UserFixableError(`Whoever runs your Google account doesn't let apps use ${service}.`);
    // An unrecognised 403. The reason CODE is safe to include (it is a Google constant, not
    // user content) and is the single most useful thing for working out what happened.
    return new GoogleRefusal(403, `${service} refused the request (HTTP 403${reason === null ? "" : `, ${reason}`}).`);
  }
  return new GoogleRefusal(status, `${service} refused the request (HTTP ${status}).`);
}

// The `reason` out of Google's standard error envelope. Defensive: an unparseable body simply
// has no reason, which routes to the generic message rather than a confidently wrong one.
function googleErrorReason(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    const error = (parsed as { error?: unknown }).error;
    if (typeof error !== "object" || error === null) return null;

    const errors = (error as { errors?: unknown }).errors;
    if (Array.isArray(errors) && errors.length > 0) {
      const first = (errors[0] as { reason?: unknown }).reason;
      if (typeof first === "string") return first;
    }

    // Newer-style envelope: the reason lives under `details` instead.
    const details = (error as { details?: unknown }).details;
    if (Array.isArray(details)) {
      for (const detail of details) {
        const reason = (detail as { reason?: unknown }).reason;
        if (typeof reason === "string") return reason;
      }
    }
  } catch {
    return null;
  }
  return null;
}
