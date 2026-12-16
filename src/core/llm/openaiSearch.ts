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

import type { WebSearchSurface } from "../types.ts";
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

export interface SearchRequestFields {
  model: string;
  reasoning?: { effort: string };
}

// The request body, pure, so a test can hold every field of it.
export function searchRequest(fields: SearchRequestFields, query: string, location: SearchLocation) {
  const where = approximateLocation(location);
  return {
    ...fields,
    store: false as const,
    max_output_tokens: 4096,
    tools: [{ type: "web_search" as const, ...(where === null ? {} : { user_location: where }) }],
    input: [
      { role: "system" as const, content: SEARCH_SYSTEM },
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

  async search(query: string): Promise<SearchAnswer> {
    const fields = this.options.fields();
    const reply = await this.options.call(searchRequest(fields, query, this.options.location()));
    const answer = readSearchReply(reply);
    const usage = usageFromOpenAI("search", fields.model, reply.usage);
    reportUsage(this.options.onUsage, usage === null ? null : { ...usage, ...(answer.searches > 0 ? { webSearches: answer.searches } : {}) });
    return answer;
  }
}
