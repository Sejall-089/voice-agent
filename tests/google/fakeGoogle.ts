import { createHash } from "node:crypto";
import type { FetchLike } from "../../src/core/calendar/CalendarAuth.ts";

// A stand-in for Google's sign-in, with rules of its own, written from Google's page for desktop apps
// (developers.google.com/identity/protocols/oauth2/native-app) and not from the app's code. Everything takes a moment, as
// it does there.

export const CALENDAR = "https://www.googleapis.com/auth/calendar.events";
export const GMAIL = "https://www.googleapis.com/auth/gmail.readonly";

// What the person does on Google's page. `full` and `unverified-blocked` end there: Google never sends the browser back.
export type Person = "allow" | "deny" | "close" | "full" | "unticks";

interface Code {
  client: string;
  redirect: string;
  challenge: string;
  scope: string;
  granted: string;
  used: boolean;
}

export class FakeGoogle {
  person: Person = "allow";
  offline = false;
  // Answers the exchange with this instead.
  broken: { status: number; body: string } | null = null;
  leaveOutRefreshToken = false;
  // How long Google takes to answer an exchange.
  wait = 1;
  readonly asked: URL[] = [];
  readonly requests: { url: string; body: URLSearchParams }[] = [];
  // Access tokens, and what each may do.
  readonly access = new Map<string, string>();
  readonly live = new Map<string, { client: string; scope: string }>();
  private readonly codes = new Map<string, Code>();
  private issued = 0;

  private readonly clients: Record<string, string>;

  // Not a parameter property: scripts/google-check.mjs runs this file under node as it is, which has none.
  constructor(clients: Record<string, string>) {
    this.clients = clients;
  }

  // What the browser does with the address it is given: the address it is sent back to, or null when it isn't.
  consent(address: string): string | null {
    const url = new URL(address);
    this.asked.push(url);
    const q = url.searchParams;
    const redirect = q.get("redirect_uri") ?? "";
    const wellMade =
      url.origin + url.pathname === "https://accounts.google.com/o/oauth2/v2/auth" &&
      q.get("client_id")! in this.clients &&
      q.get("response_type") === "code" &&
      /^http:\/\/127\.0\.0\.1:\d+$/.test(redirect) &&
      q.get("code_challenge_method") === "S256" &&
      /^[A-Za-z0-9_-]{43}$/.test(q.get("code_challenge") ?? "");
    if (!wellMade || this.person === "close" || this.person === "full") return null;
    const back = new URL(redirect);
    back.searchParams.set("state", q.get("state") ?? "");
    if (this.person === "deny") {
      back.searchParams.set("error", "access_denied");
      return back.href;
    }
    const code = `4/0code-${(this.issued += 1)}`;
    const scope = q.get("scope") ?? "";
    this.codes.set(code, {
      client: q.get("client_id")!,
      redirect,
      challenge: q.get("code_challenge")!,
      scope,
      granted: this.person === "unticks" ? "openid" : scope,
      used: false,
    });
    back.searchParams.set("code", code);
    back.searchParams.set("scope", scope);
    return back.href;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const body = new URLSearchParams(init.body);
    this.requests.push({ url, body });
    await new Promise((resolve) => setTimeout(resolve, this.wait));
    if (this.offline) throw new TypeError("fetch failed");
    if (url === "https://oauth2.googleapis.com/revoke") return this.revoke(body.get("token") ?? "");
    if (url !== "https://oauth2.googleapis.com/token") throw new Error(`unknown address ${url}`);
    if (this.broken !== null) return answer(this.broken.status, this.broken.body);
    const client = body.get("client_id") ?? "";
    if (this.clients[client] === undefined || this.clients[client] !== body.get("client_secret")) return refused(401, "invalid_client");
    if (body.get("grant_type") === "refresh_token") {
      const signedIn = this.live.get(body.get("refresh_token") ?? "");
      // Ended, or made with another client.
      if (signedIn === undefined || signedIn.client !== client) return refused(400, "invalid_grant");
      const token = `ya29.access-${(this.issued += 1)}`;
      this.access.set(token, signedIn.scope);
      return answer(200, JSON.stringify({ access_token: token, expires_in: 3599, scope: signedIn.scope, token_type: "Bearer" }));
    }
    const code = this.codes.get(body.get("code") ?? "");
    const verified = createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url");
    if (
      code === undefined ||
      code.used ||
      body.get("grant_type") !== "authorization_code" ||
      code.client !== client ||
      code.redirect !== body.get("redirect_uri") ||
      code.challenge !== verified
    ) {
      return refused(400, "invalid_grant");
    }
    code.used = true;
    const refresh = `1//refresh-${(this.issued += 1)}`;
    this.live.set(refresh, { client, scope: code.granted });
    return answer(
      200,
      JSON.stringify({
        access_token: "ya29.access",
        expires_in: 3599,
        ...(this.leaveOutRefreshToken ? {} : { refresh_token: refresh }),
        scope: code.granted,
        token_type: "Bearer",
      }),
    );
  };

  // One token sent back ends every sign-in of the same project.
  private revoke(token: string) {
    const gone = this.live.get(token);
    if (gone === undefined) return refused(400, "invalid_token");
    for (const [other, { client }] of this.live) if (client === gone.client) this.live.delete(other);
    return answer(200, "{}");
  }
}

const answer = (status: number, body: string) => ({ ok: status < 400, status, text: () => Promise.resolve(body) });
// Google's refusals say what was wrong in words; the words here have the kind of thing that must never be repeated.
const refused = (status: number, error: string) =>
  answer(status, JSON.stringify({ error, error_description: "SENTINEL: the request was code=4/0code client_secret=GOCSPX-x" }));
