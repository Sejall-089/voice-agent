// M43a. What a web search answered, read from OpenAI's Responses API reply.
//
// Written from a real capture (scripts/websearch-recon.ts, 2026-12-16; tests/fixtures/websearch/),
// not from the docs. What the capture showed, and what each rule below is for:
//
//   - The answer's text carries its own citations, as Markdown links: "… Safari features.
//     ([apple.com](https://www.apple.com/newsroom/…))". Each `url_citation` annotation's start and
//     end cover exactly that span. The span is CUT from the text, both shown and spoken, so no URL a
//     web page could have written ever reaches the result as text. The sources come from the
//     annotations alone.
//   - Not every source is a page: the weather came from `{ type: "api", name: "oai-weather" }`, with
//     no URL and no citation. That answer has no sources, and says nothing about where it was found.
//   - A search can be several `web_search_call` items (a search, then `open_page`s) billed as ONE
//     request: `tool_usage.web_search.num_requests` is what was billed, and what spend counts.
//   - The rest of the reply's shape (status, failure) is read as `readReply` reads it: a reply that
//     didn't finish throws `OpenAIResponseFailed` with a code, never the provider's message.
//
// Pure, and the only reader of a search reply's shape.

import { strictHttpsUrl, type ResultSource } from "../resultLinks.ts";
import { OpenAIResponseFailed } from "./openai.ts";

// At most this many sources are kept, the first cited first.
export const MAX_SOURCES = 3;

export interface SearchAnswer {
  // The answer with its inline citations cut out. Empty when the model said nothing.
  text: string;
  // The pages it cited, distinct, in the order first cited, at most MAX_SOURCES.
  sources: ResultSource[];
  // Searches billed for this reply.
  searches: number;
}

interface Annotation {
  type?: unknown;
  url?: unknown;
  start_index?: unknown;
  end_index?: unknown;
}

interface Part {
  type?: unknown;
  text?: unknown;
  annotations?: unknown;
}

interface Item {
  type?: unknown;
  phase?: unknown;
  content?: unknown;
}

export interface SearchReply {
  status?: string | null;
  error?: { code?: string | null } | null;
  output?: readonly unknown[];
  tool_usage?: { web_search?: { num_requests?: number | null } | null } | null;
}

export function readSearchReply(reply: SearchReply): SearchAnswer {
  const status = reply.status ?? null;
  // "incomplete" still has text worth showing; anything else is a failure.
  if (status !== "completed" && status !== "incomplete") {
    throw new OpenAIResponseFailed(reply.error?.code ?? status ?? "unknown");
  }
  const items = (reply.output ?? []) as Item[];
  const messages = items.filter((item) => item.type === "message");
  // As `readReply`: a `commentary` message is the model talking on the way to its answer.
  const answers = messages.some((m) => m.phase !== "commentary") ? messages.filter((m) => m.phase !== "commentary") : messages;

  const texts: string[] = [];
  const sources: ResultSource[] = [];
  for (const message of answers) {
    const parts = Array.isArray(message.content) ? (message.content as Part[]) : [];
    for (const part of parts) {
      if (part.type !== "output_text" || typeof part.text !== "string") continue;
      const annotations = Array.isArray(part.annotations) ? (part.annotations as Annotation[]) : [];
      const citations = annotations.filter((a) => a.type === "url_citation");
      texts.push(withoutSpans(part.text, citations));
      for (const citation of citations) {
        const url = strictHttpsUrl(citation.url);
        if (url === null || typeof citation.url !== "string") continue;
        if (sources.some((source) => source.url === citation.url)) continue;
        sources.push({ url: citation.url, site: siteName(url.hostname) });
      }
    }
  }

  const billed = reply.tool_usage?.web_search?.num_requests;
  const searches =
    typeof billed === "number" && Number.isInteger(billed) && billed >= 0
      ? billed
      : items.filter((item) => item.type === "web_search_call").length;

  return { text: tidy(texts.join("")), sources: sources.slice(0, MAX_SOURCES), searches };
}

// The host as a person reads it: "www.apple.com" is "apple.com".
export function siteName(hostname: string): string {
  return hostname.startsWith("www.") ? hostname.slice(4) : hostname;
}

// The text with each citation's span removed. A span with offsets that don't fit the text is left
// alone rather than guessed at; the text it holds is then shown as written, and its URL is still not
// a link (core/resultLinks.ts links only the fixed hosts in text).
function withoutSpans(text: string, citations: readonly Annotation[]): string {
  const spans = citations
    .map((c) => ({ start: c.start_index, end: c.end_index }))
    .filter(
      (s): s is { start: number; end: number } =>
        Number.isInteger(s.start) && Number.isInteger(s.end) && (s.start as number) >= 0 && (s.start as number) <= (s.end as number) && (s.end as number) <= text.length,
    )
    .sort((a, b) => b.start - a.start);
  let out = text;
  let lowest = text.length + 1;
  for (const span of spans) {
    // Overlapping spans: only the first (from the end) of an overlap is cut.
    if (span.end > lowest) continue;
    out = out.slice(0, span.start) + out.slice(span.end);
    lowest = span.start;
  }
  return out;
}

// What cutting leaves behind: a space before the full stop that followed the citation, a line that
// ended in one, a run of spaces.
function tidy(text: string): string {
  return text
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
