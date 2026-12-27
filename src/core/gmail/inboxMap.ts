import type { InboxEmail } from "../types.ts";

// What Gmail's API sends, turned into what the app reads (M47 part 2, F). Pure. Every email here was written by somebody
// else, so nothing in one is trusted to be well made.

export const MAX_EMAILS = 20;
export const MAX_EMAIL_CHARS = 2_000;

interface Part {
  mimeType?: unknown;
  filename?: unknown;
  body?: { data?: unknown };
  parts?: unknown;
}
export interface GmailMessage {
  internalDate?: unknown;
  snippet?: unknown;
  payload?: Part & { headers?: unknown };
}

export interface InboxQuery {
  unread: boolean;
  // Milliseconds.
  since: number | null;
  from: string | null;
}

// A name or an address as Gmail can search for it, or null when nothing is left of it. Nothing that Gmail reads as an
// operator gets through, so it can only ever narrow the search.
export function senderWords(from: string): string | null {
  const words = from.replace(/[^\p{L}\p{N}@._+' -]/gu, " ").replace(/\s+/g, " ").trim();
  return words === "" ? null : words;
}

// What the list is asked for. The inbox and unread go by Gmail's labels, which nothing in the search words can undo.
export function listParams({ unread, since, from }: InboxQuery): URLSearchParams {
  const params = new URLSearchParams({ maxResults: String(MAX_EMAILS) });
  params.append("labelIds", "INBOX");
  if (unread) params.append("labelIds", "UNREAD");
  const search = [...(since === null ? [] : [`after:${Math.floor(since / 1000)}`]), ...(from === null ? [] : [`from:"${from}"`])];
  if (search.length > 0) params.set("q", search.join(" "));
  return params;
}

export function toInboxEmail(message: GmailMessage): InboxEmail {
  const headers = Array.isArray(message.payload?.headers) ? (message.payload.headers as { name?: unknown; value?: unknown }[]) : [];
  const header = (name: string): string => {
    const found = headers.find((each) => typeof each?.name === "string" && each.name.toLowerCase() === name)?.value;
    return typeof found === "string" ? tidy(found) : "";
  };
  // When it reached her: the first Received line, which Google's own server writes. `internalDate` is the date its SENDER wrote, up to
  // 15 hours out in her inbox (scripts/gmail-recon.ts, 2026-12-27), so it is only for an email with no such line.
  const arrived = Date.parse(header("received").split(";").at(-1)!.trim());
  const received = Number.isFinite(arrived) ? arrived : Number(message.internalDate);
  const body = tidy(withoutLinks(bodyOf(message.payload) || (typeof message.snippet === "string" ? decodeEntities(message.snippet) : "")));
  return {
    from: header("from"),
    subject: withoutLinks(header("subject")),
    received: Number.isFinite(received) && received > 0 ? received : null,
    body: body.slice(0, MAX_EMAIL_CHARS),
    cut: body.length > MAX_EMAIL_CHARS,
  };
}

// The email's own words: its plain text, else its page with the tags taken out. An attached file, or an email attached to
// this one, is not it.
function bodyOf(payload: Part | undefined): string {
  let plain = "";
  let html = "";
  const walk = (part: Part, depth: number): void => {
    if (depth > 10 || typeof part !== "object" || part === null) return;
    if (typeof part.filename === "string" && part.filename !== "") return;
    const type = typeof part.mimeType === "string" ? part.mimeType.toLowerCase() : "";
    if (type.startsWith("message/")) return;
    if (type === "text/plain") plain += `${decodeBody(part.body?.data)}\n`;
    else if (type === "text/html") html += `${decodeBody(part.body?.data)}\n`;
    if (Array.isArray(part.parts)) for (const child of part.parts as Part[]) walk(child, depth + 1);
  };
  if (payload !== undefined) walk(payload, 0);
  return plain.trim() !== "" ? plain : textOfHtml(html);
}

// Gmail's base64: "-" and "_" for "+" and "/", and no padding.
function decodeBody(data: unknown): string {
  if (typeof data !== "string") return "";
  try {
    const bytes = Uint8Array.from(atob(data.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

export function textOfHtml(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(style|script|head|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(text);
}

const ENTITIES: Readonly<Record<string, string>> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? all;
    const code = dec !== undefined ? Number(dec) : parseInt(hex ?? "", 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : " ";
  });
}

// Characters nobody sees, which newsletters pad themselves with, and which can hide words from the person.
const UNSEEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;

const tidy = (text: string): string =>
  text
    .replace(UNSEEN, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// AN EMAIL'S LINK IS NEVER ONE SHE CAN PRESS. What is left says where it went, so she can still tell what it was. Used on
// what the model is given and again on what it answers.
export function withoutLinks(text: string): string {
  return text.replace(/\[([^\]\n]*)\]\(\s*((?:https?:\/\/|www\.)[^\s)]+)[^)]*\)/gi, "$1 $2").replace(/(?:\bhttps?:\/\/|\bwww\.)[^\s<>"'`)\]}]+/gi, (link) => {
    try {
      const { hostname } = new URL(/^www\./i.test(link) ? `https://${link}` : link);
      return `(link: ${hostname.replace(/^www\./, "")})`;
    } catch {
      return "(link)";
    }
  });
}
