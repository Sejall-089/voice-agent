// Which URLs in a result may be opened by clicking them — the ONE rule, and the one list.
//
// A result is text, and not all of it is ours: an issue title or an email body is written by
// whoever filed the issue or sent the email, and reaches the result bar unchanged (spec §5b,
// "tool results are data"). So "make URLs clickable" cannot mean "make every URL clickable" —
// that would let anyone who can get text in front of the user put a link to anything in this
// app's own window.
//
// It means: the links THIS APP hands back, to the two services it files issues in. A URL is a
// link only when ALL of these hold, and each one closes a specific door:
//
//   - the string is the URL and nothing else: it starts with a lowercase `https://` and has no
//     whitespace, control character or backslash anywhere (so a parser's leniency about
//     "https:\\host" or an embedded newline is never what decides)
//   - the scheme is https — not http, and nothing that is not a web page at all
//     (javascript:, file:, data:, an app protocol)
//   - the hostname is EXACTLY one in the list — `github.com.evil.com` and `gist.github.com` are
//     different hosts, and `evil.com/github.com` is a path
//   - there is no username or password — `https://github.com@evil.com` goes to evil.com
//   - there is no explicit port
//
// USED TWICE, ON PURPOSE. The renderer asks it what to DRAW as a link; main asks it again
// before OPENING anything (WindowsShell.openResultLink). The renderer is the process that
// displays other people's text, so main does not take its word for what is safe.
//
// No imports and no platform APIs beyond `URL`, which the browser and node both have: this
// file is loaded by the renderer, the main process and the tests alike.

export const RESULT_LINK_HOSTS: readonly string[] = ["github.com", "linear.app"];

// The whole string, shaped like an https URL, with nothing a URL parser might quietly forgive.
const STRICT_HTTPS = /^https:\/\/[^\s\\\u0000-\u001f\u007f]+$/;

export function isAllowedResultLink(value: unknown): value is string {
  const url = strictHttpsUrl(value);
  return url !== null && RESULT_LINK_HOSTS.includes(url.hostname);
}

// M43a. The same shape, on ANY host: the check for a link a tool vouches for (a search's citation,
// core/llm/searchResponse.ts), which comes from structured data rather than from text. Every rule
// above except the host list: https, the whole string, no user or password, no port. Returns the
// parsed URL, or null.
export function strictHttpsUrl(value: unknown): URL | null {
  if (typeof value !== "string" || !STRICT_HTTPS.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === "https:" && url.username === "" && url.password === "" && url.port === "" ? url : null;
}

// M43a. A link a tool vouches for: where it goes, and the site name shown for it. `url` has passed
// `strictHttpsUrl`; `site` is its host without a leading "www.".
export interface ResultSource {
  url: string;
  site: string;
}

// M43a. May this vouched link be opened? Checked by main against the sources of the result it is
// showing, never against what the renderer says: the URL must be one of them exactly, and still pass
// the strict shape.
export function isVouchedLink(value: unknown, sources: readonly ResultSource[]): value is string {
  return strictHttpsUrl(value) !== null && sources.some((source) => source.url === value);
}

// M43a. What main opens from the notch: a link on the fixed host list, or one of the pages the result
// on screen vouched for. Nothing else, whatever the renderer sends.
export function mayOpenResultLink(value: unknown, vouched: readonly ResultSource[]): value is string {
  return isAllowedResultLink(value) || isVouchedLink(value, vouched);
}

// M43a. The line that ends a search answer with sources: "I found this on apple.com and
// tomsguide.com." Written by the webSearch tool, and found again by the notch (exactly this line, at
// the end, for exactly these sources), which draws each site name in it as a link to its page.
export const FOUND_ON = "I found this on ";

// "a", "a and b", "a, b and c".
export function listSites(sites: readonly string[]): string {
  if (sites.length <= 1) return sites[0] ?? "";
  return `${sites.slice(0, -1).join(", ")} and ${sites[sites.length - 1]}`;
}

export function foundOnLine(sources: readonly ResultSource[]): string {
  return `${FOUND_ON}${listSites(sources.map((source) => source.site))}.`;
}

// M43a follow-up. The line that ends a given link (the giveLink tool): "Link: youtube.com." Drawn as
// the chip, like the found-on line.
export const LINK_LINE = "Link: ";

export function linkLine(sources: readonly ResultSource[]): string {
  return `${LINK_LINE}${listSites(sources.map((source) => source.site))}.`;
}

// Splits a result into its body and its source line, when the result ends with the found-on line or
// the link line for exactly these sources, after a blank line. Otherwise null: the result is drawn as
// it is, with no site linked.
export function splitSourceLine(text: string, sources: readonly ResultSource[]): { body: string; line: string } | null {
  if (sources.length === 0) return null;
  for (const line of [foundOnLine(sources), linkLine(sources)]) {
    const tail = `\n\n${line}`;
    if (text.endsWith(tail)) return { body: text.slice(0, -tail.length), line };
  }
  return null;
}

export type ResultPart = { kind: "text"; text: string } | { kind: "link"; url: string };

// One run of non-space characters starting at "https://". Judged WHOLE: an allowed URL that is
// only the tail of another one ("https://evil.com/?to=https://github.com/…") is part of a
// candidate whose host is evil.com, and is never looked at on its own.
const CANDIDATE = /https:\/\/[^\s<>"'`]+/g;

// Punctuation that ends a sentence rather than a URL. A closing bracket is dropped only when
// the candidate has no opening one for it — "(see https://…/x)" loses its ")", a wiki page
// called "Page_(draft)" keeps it.
function trimTrailing(candidate: string): string {
  let url = candidate;
  for (;;) {
    const last = url.slice(-1);
    const unbalanced = (open: string, close: string): boolean =>
      last === close && url.split(close).length > url.split(open).length;
    if (/[.,;:!?]/.test(last) || unbalanced("(", ")") || unbalanced("[", "]") || unbalanced("{", "}")) {
      url = url.slice(0, -1);
    } else {
      return url;
    }
  }
}

// A result, cut into the text to show as text and the URLs to show as links. LOSSLESS: the
// pieces, joined, are the original string — nothing is dropped, reordered or rewritten, and a
// URL that is not allowed simply stays inside the text around it.
export function splitResultLinks(text: string): ResultPart[] {
  const parts: ResultPart[] = [];
  let cursor = 0;

  for (const match of text.matchAll(CANDIDATE)) {
    const url = trimTrailing(match[0]);
    if (!isAllowedResultLink(url)) continue;

    if (match.index > cursor) parts.push({ kind: "text", text: text.slice(cursor, match.index) });
    parts.push({ kind: "link", url });
    cursor = match.index + url.length;
  }

  if (cursor < text.length) parts.push({ kind: "text", text: text.slice(cursor) });
  return parts;
}
