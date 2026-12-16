import { UnresolvedReferenceError, UserFixableError } from "../errors.ts";
import { linkLine, strictHttpsUrl, type ResultSource } from "../resultLinks.ts";
import { toSpokenResult, type SpokenText } from "../speech.ts";
import type { Tool, ToolInput, ToolResult } from "../types.ts";
import { asUrl } from "./openTarget.ts";

// M43a follow-up (F3 and F5, Sejal's live pass 2026-12-16): "give me the link for YouTube".
//
// Before this tool the app had no way to GIVE a link. Typed, the model answered in words with the URL
// as plain text, which is never clickable (core/resultLinks.ts: a URL in a result's text could have
// been planted by a page or an email). Spoken, the Realtime model chose `openTarget` and opened it.
//
// WHAT IT VOUCHES FOR. A link the MODEL named, so the code decides what may become a chip, and her
// two decisions (2026-12-16) are the rule:
//   - chip only: it shows the link and never opens anything, and never touches the clipboard;
//   - site addresses only: the path is empty or "/", with no query and no fragment, and it passes the
//     strict https shape (no user or password, no port, nothing a parser forgives). A specific page is
//     searched for instead (`webSearch`), so its link comes from a page the search cited.
// The chip shows the full host, so a made-up host reads as exactly what it is.
//
// `safe`, `background: "ok"`: it reads nothing and changes nothing. No `readsContext`: absent means it
// reads nothing the user points at.

// A request with no address the model knows: a personal reference ("my dashboard"), or nothing.
export function noLinkKnown(target: string): string {
  const name = target.trim().length > 0 ? target.trim() : "that";
  return `I don't know the link for ${name}. Teach me with: remember ${name} is <the URL>.`;
}

// An address that is not a site's own: a page, a query, a fragment, or not a web address at all.
export const ONLY_SITE_ADDRESSES = "I can only give a site's own address. Ask me to search for that page.";

// The site address the model named, as the one link this result vouches for. Null when it is not one.
export function siteAddress(value: unknown): ResultSource | null {
  const parsed = asUrl(value);
  if (parsed === null) return null;
  // A site the model wrote as http:// is given as https://, the only scheme a chip may carry.
  const normalized = parsed.replace(/^http:\/\//i, "https://");
  const url = strictHttpsUrl(normalized);
  if (url === null) return null;
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") return null;
  // `URL` keeps a trailing "?" or "#" with nothing after it out of `search` and `hash`.
  if (normalized.includes("?") || normalized.includes("#")) return null;
  return { url: url.toString(), site: url.hostname.replace(/^www\./, "") };
}

// What is shown: one sentence, then the link line the notch draws as the chip.
export function giveLinkText(target: string, source: ResultSource): string {
  return `Here's the link for ${target.trim()}.\n\n${linkLine([source])}`;
}

// What is said: the sentence only. Never the address (the chip shows it; F2's rule for search).
export function speakLinkResult(result: string): SpokenText {
  const at = result.indexOf("\n\n");
  return toSpokenResult(at < 0 ? result : result.slice(0, at));
}

export const giveLinkTool: Tool = {
  name: "giveLink",
  description:
    "Give the user a site's link, shown as a link they can click. Use this when they ask FOR a link, " +
    "URL or web address ('give me the link for YouTube', 'YouTube link', 'what's the URL for Gmail', " +
    "'what's Flipkart's website'). It never opens anything: to open a site, use openTarget. Pass " +
    "`target` as the name the user used, verbatim, and `url` as the site's own address (e.g. " +
    "'https://youtube.com', 'https://mail.google.com'), never a page inside it. For a specific page " +
    "(a product page, an article), use webSearch instead. For a personal or private reference ('my " +
    "dashboard'), leave `url` empty.",
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", description: "The site as the user named it, verbatim (e.g. 'youtube')." },
      url: {
        type: "string",
        description: "The site's own address (e.g. 'https://youtube.com'). Leave empty for personal references.",
      },
    },
    required: ["target"],
  },
  risk: "safe",
  background: "ok",
  planPhrase: "give a link",
  speakResult: (result) => speakLinkResult(result),
  handler: async (input: ToolInput): Promise<ToolResult> => {
    const target = typeof input["target"] === "string" ? input["target"] : "";
    const url = input["url"];
    const given = typeof url === "string" && url.trim().length > 0 ? url : target;
    // Nothing that looks like an address at all: the "teach me" sentence, as openTarget says it.
    if (asUrl(given) === null) throw new UnresolvedReferenceError(noLinkKnown(target));
    const source = siteAddress(given);
    if (source === null) throw new UserFixableError(ONLY_SITE_ADDRESSES);
    return { text: giveLinkText(target.trim().length > 0 ? target : source.site, source), sources: [source] };
  },
};
