// M43a. OpenAI's own web search, on the task model, as a `WebSearchSurface`.
//
// The request was shaped by a real run, not the docs (scripts/websearch-recon.ts, 2026-12-16):
// gpt-6.1-terra takes `{ type: "web_search" }` with `store: false`, decides for itself whether to
// search (`tool_choice` left at "auto": "capital of Australia" answered without one, for $0.0003),
// and puts its citations in the text. Reading the reply is `readSearchReply`'s job.
//
// WHAT LEAVES THE PC: the query, and the person's country and time zone, from Windows' own settings
// (Sejal, 2026-12-16), as `user_location` of type "approximate". Without it OpenAI assumes the US.
// Never a city, a region or an address. PRIVACY.md says so.
//
// `store: false`, as on every request this app makes (openai.ts).

import type { SearchCare, WebSearchSurface } from "../types.ts";
import { readSearchReply, type SearchAnswer, type SearchReply } from "./searchResponse.ts";
import { reportUsage, usageFromOpenAI, type OpenAIUsageBlock, type UsageSink } from "./usage.ts";

// What the person's PC says about where they are. Either may be unknown.
export interface SearchLocation {
  // ISO 3166 two-letter code, e.g. "IN".
  country: string | null;
  // IANA time zone, e.g. "Asia/Kolkata".
  timezone: string | null;
}

export interface ApproximateLocation {
  type: "approximate";
  country?: string;
  timezone?: string;
}

const COUNTRY = /^[A-Z]{2}$/;
// "Asia/Kolkata", "America/Argentina/Buenos_Aires", "Etc/GMT+5", "UTC".
const TIMEZONE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

// Only values of the right shape are sent; anything else is left out rather than passed on. With
// neither, no `user_location` is sent at all.
export function approximateLocation(location: SearchLocation): ApproximateLocation | null {
  const country = location.country?.trim().toUpperCase() ?? "";
  const timezone = location.timezone?.trim() ?? "";
  const out: ApproximateLocation = { type: "approximate" };
  if (COUNTRY.test(country)) out.country = country;
  if (timezone.length <= 64 && TIMEZONE.test(timezone)) out.timezone = timezone;
  return out.country === undefined && out.timezone === undefined ? null : out;
}

// The instructions the search answer is written to. Short, because it is shown in the notch and
// spoken: the same length the app's plain answers keep to.
export const SEARCH_SYSTEM = [
  "Answer the question with a web search when it needs current or local facts.",
  "Be brief: one to three sentences, or a short list of at most four items.",
  "Give the facts, not a description of the search.",
].join(" ");

// A careful search's instructions: the same, and one line more. Added after gpt-6-luna said a pharmacy
// branch was "open now" from an area listing (2026-12-16). Careful searches only: on quick ones it made
// luna answer "I can't confirm" to "who won the most recent F1 race", 2 of 2, where it had answered 2 of 3.
export const CAREFUL_SEARCH_SYSTEM = [
  SEARCH_SYSTEM,
  "If the sources don't clearly match what was asked (another branch, another date, another person),",
  "say you can't confirm it, and say what you did find.",
].join(" ");

// A quick search's instructions: the same, and two lines more. M45 R3 (Sejal's re-watch, 2026-12-24): "search the web for
// lofi" came back as "are you looking for music recommendations, a playlist vibe, or…?", with no search made. Nobody can
// answer a question asked there: the next press is a new request. Measured by scripts/websearch-ask-back-recon.ts.
export const QUICK_SEARCH_SYSTEM = [
  SEARCH_SYSTEM,
  "If it is only a word or a topic, search for it, say what it is and give the main facts about its most common meaning.",
  "Never ask the user a question: they can't reply here.",
].join(" ");

// A quick search's settings: measured, not chosen (scripts/websearch-speed-recon.ts, 2026-12-16, 40
// searches). gpt-6-luna at effort none, with less search content and one tool call: median 3.3 s and never
// over 5.5 s, against 7.8 s and up to 9.1 s on the task model. Fixed here, not in Settings.
export const QUICK_SEARCH: SearchRequestFields = { model: "gpt-6-luna", reasoning: { effort: "none" } };

export interface SearchRequestFields {
  model: string;
  reasoning?: { effort: string };
}

// The request body, pure, so a test can hold every field of it. `fields` is the task model's, used for a
// careful search; a quick one uses QUICK_SEARCH and its two measured limits instead.
export function searchRequest(fields: SearchRequestFields, query: string, location: SearchLocation, care: SearchCare = "careful") {
  const where = approximateLocation(location);
  const quick = care === "quick";
  return {
    ...(quick ? QUICK_SEARCH : fields),
    store: false as const,
    max_output_tokens: 4096,
    ...(quick ? { max_tool_calls: 1 } : {}),
    tools: [
      {
        type: "web_search" as const,
        ...(where === null ? {} : { user_location: where }),
        ...(quick ? { search_context_size: "low" as const } : {}),
      },
    ],
    input: [
      { role: "system" as const, content: quick ? QUICK_SEARCH_SYSTEM : CAREFUL_SEARCH_SYSTEM },
      { role: "user" as const, content: query },
    ],
  };
}

export type SearchCall = (body: ReturnType<typeof searchRequest>) => Promise<SearchReply & { usage?: OpenAIUsageBlock | null }>;

export class OpenAIWebSearch implements WebSearchSurface {
  constructor(
    private readonly options: {
      call: SearchCall;
      // The task model's fields, read at each search (a model changed in Settings applies at once).
      fields: () => SearchRequestFields;
      location: () => SearchLocation;
      onUsage?: UsageSink;
    },
  ) {}

  async search(query: string, care: SearchCare): Promise<SearchAnswer> {
    const body = searchRequest(this.options.fields(), query, this.options.location(), care);
    const reply = await this.options.call(body);
    const answer = readSearchReply(reply);
    const usage = usageFromOpenAI("search", body.model, reply.usage);
    reportUsage(this.options.onUsage, usage === null ? null : { ...usage, ...(answer.searches > 0 ? { webSearches: answer.searches } : {}) });
    return answer;
  }
}
