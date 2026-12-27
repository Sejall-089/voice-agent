import type { CalendarAuth } from "../../src/core/calendar/CalendarAuth.ts";

// A stand-in for Gmail's API, with rules of its own, written from Google's pages for `users.messages` and its errors
// (developers.google.com/workspace/gmail/api) and not from the app's code. Every answer takes a moment, and the first asked for
// is the last to come.

export interface Mail {
  id: string;
  from: string;
  subject: string;
  // When it arrived, in milliseconds. What Gmail lists by, and what `after` goes by.
  at: number;
  // The date its sender wrote on it, when that is another. Gmail gives this one as `internalDate`.
  written?: number;
  // Labels beside INBOX.
  labels?: string[];
  inbox?: boolean;
  // What the email is made of. Text alone is a plain email.
  text?: string;
  payload?: unknown;
  snippet?: string;
}

export const encoded = (text: string): string => Buffer.from(text, "utf8").toString("base64url");
export const part = (mimeType: string, text: string, more: object = {}) => ({ mimeType, filename: "", headers: [], body: { size: text.length, data: encoded(text) }, ...more });
export const refusal = (code: number, reason: string, message: string): { status: number; body: string } => ({
  status: code,
  body: JSON.stringify({ error: { code, message, errors: [{ message, domain: "global", reason }] } }),
});

// "Sun, 27 Dec 2026 01:20:03 -0800 (PST)", as Google writes it.
const pacific = (at: number): string => `${new Date(at - 8 * 3_600_000).toUTCString().replace("GMT", "-0800")} (PST)`;

export class FakeGmail {
  mails: Mail[] = [];
  // Listed, and deleted before it is read.
  readonly gone = new Set<string>();
  // Listed, and then Gmail fails to give it.
  readonly failing = new Set<string>();
  // Answers everything with this instead.
  broken: { status: number; body: string } | null = null;
  offline = false;
  readonly asked: { method: string; url: URL }[] = [];
  // Whether an access token is one Google gave for email.
  accepts: (token: string) => boolean = (token) => token === "ya29.email";
  mostAtOnce = 0;
  invalidated = 0;
  private open = 0;

  readonly auth: CalendarAuth = {
    getAccessToken: () => Promise.resolve("ya29.email"),
    invalidate: () => void (this.invalidated += 1),
  };

  readonly fetch = (async (address: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(address);
    const method = init?.method ?? "GET";
    this.asked.push({ method, url });
    this.open += 1;
    this.mostAtOnce = Math.max(this.mostAtOnce, this.open);
    await new Promise((resolve) => setTimeout(resolve, Math.max(1, 12 - (this.asked.length % 10))));
    this.open -= 1;
    if (this.offline) throw new TypeError("fetch failed");
    const answer = this.answer(method, url, new Headers(init?.headers).get("authorization"));
    return new Response(answer.body, { status: answer.status });
  }) as typeof globalThis.fetch;

  private answer(method: string, url: URL, authorization: string | null): { status: number; body: string } {
    if (this.broken !== null) return this.broken;
    if (!this.accepts(authorization?.replace("Bearer ", "") ?? "")) return refusal(401, "authError", "Invalid Credentials");
    // `gmail.readonly` allows nothing else.
    if (method !== "GET") return refusal(403, "insufficientPermissions", "Insufficient Permission");
    const path = /^\/gmail\/v1\/users\/me\/messages(?:\/([^/]+))?$/.exec(url.pathname);
    if (url.host !== "gmail.googleapis.com" || path === null) return refusal(404, "notFound", "Not Found");
    if (path[1] !== undefined) return this.one(decodeURIComponent(path[1]), url.searchParams.get("format") ?? "full");
    const labels = url.searchParams.getAll("labelIds");
    const wanted = this.terms(url.searchParams.get("q") ?? "");
    const found = this.mails
      .filter((mail) => labels.every((label) => this.labelsOf(mail).includes(label)) && wanted.every((term) => term(mail)))
      .sort((a, b) => b.at - a.at);
    const most = Math.min(Number(url.searchParams.get("maxResults") ?? 100), 500);
    // No `messages` at all when nothing was found.
    if (found.length === 0) return { status: 200, body: JSON.stringify({ resultSizeEstimate: 0 }) };
    return {
      status: 200,
      body: JSON.stringify({
        // The last to arrive first, as in her inbox (scripts/gmail-recon.ts, 2026-12-27).
        messages: found.slice(0, most).map(({ id }) => ({ id, threadId: id })),
        ...(found.length > most ? { nextPageToken: "0987" } : {}),
        resultSizeEstimate: found.length,
      }),
    };
  }

  private labelsOf = (mail: Mail): string[] => [...(mail.inbox === false ? [] : ["INBOX"]), ...(mail.labels ?? [])];

  // The search words, all of which must hold. A word it doesn't know is looked for in the email, as Gmail does.
  private terms(q: string): ((mail: Mail) => boolean)[] {
    return [...q.matchAll(/(\w+):"([^"]*)"|(\w+):(\S+)|"([^"]*)"|(\S+)/g)].map((found) => {
      const key = found[1] ?? found[3];
      const value = found[2] ?? found[4] ?? found[5] ?? found[6] ?? "";
      if (key === "after") return (mail) => mail.at / 1000 > Number(value);
      const words = value.toLowerCase().split(/\s+/);
      const inText = (text: string): boolean => {
        const all = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
        return words.join(" ").split(/[^\p{L}\p{N}]+/u).every((word) => all.includes(word));
      };
      if (key === "from") return (mail) => inText(mail.from);
      return (mail) => inText(`${mail.subject} ${mail.text ?? ""}`);
    });
  }

  private one(id: string, format: string): { status: number; body: string } {
    const mail = this.mails.find((each) => each.id === id);
    if (mail === undefined || this.gone.has(id)) return refusal(404, "notFound", "Requested entity was not found.");
    if (this.failing.has(id)) return refusal(500, "backendError", "Backend Error");
    const sent = mail.written ?? mail.at;
    // The newest Received line is on top: Google's own. Those under it were there before.
    const headers = [
      { name: "Delivered-To", value: "her@example.com" },
      { name: "Received", value: `by 2002:a05:6a10:1 with SMTP id x1csp1; ${pacific(mail.at)}` },
      { name: "Received", value: `from mail.example.com (mail.example.com. [192.0.2.1]) by mx.google.com; ${pacific(sent)}` },
      { name: "Date", value: new Date(sent).toUTCString() },
      { name: "From", value: mail.from }, { name: "SUBJECT", value: mail.subject },
    ];
    const payload = { ...((mail.payload as object | undefined) ?? part("text/plain", mail.text ?? "")), headers };
    return {
      status: 200,
      body: JSON.stringify({
        id, threadId: id, labelIds: this.labelsOf(mail), snippet: mail.snippet ?? "", internalDate: String(mail.written ?? mail.at),
        ...(format === "full" ? { payload } : {}),
      }),
    };
  }
}
