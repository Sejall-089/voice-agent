// What one model call cost, and what the session has cost so far.
//
// WHY THIS EXISTS. The bill is almost entirely OUTPUT tokens, and most of those are reasoning
// tokens a reasoning model spends before it emits a tool call a few dozen tokens long. None of
// that is visible from the app: the response's `usage` block was read in exactly one place (the
// truncation message) and otherwise dropped. This records it, per call, with what the call was
// FOR — so "planning costs X, the retry costs Y" is a measurement rather than a guess.
//
// IT CHANGES NO BEHAVIOUR. A client reports usage to a sink after the response has been read;
// the sink's failure is swallowed (`reportUsage`), so a logging bug can never fail a model call.
//
// PRICES ARE NOT IN THIS FILE. They are data — `llm-prices.json`, read by main.ts and parsed by
// `parsePriceTable` — because a price changes without the code changing, and a number hardcoded
// here would go on being printed, confidently, after it stopped being true. A model with no
// entry is reported with its tokens and NO cost, never with a guessed one.

// What a call was for. `complete` is the label of a `complete()` call whose caller did not say.
export type LLMPurpose =
  | "planning"
  | "retry"
  | "summarize"
  | "rewrite"
  | "format"
  | "compose"
  | "compose-note"
  | "point"
  | "complete"
  // M37b. OpenAI Realtime turning the recording into the instruction's words.
  | "transcribe"
  // M41f. Realtime tidying a dictation's words (the cleanup pass).
  | "dictate"
  // M43a. A web search and its answer (core/llm/openaiSearch.ts), on the task model.
  | "search"
  // M43b. Answering a request about the page in front (core/tools/readPage.ts), on the task model.
  | "readPage"
  // M43c. Answering a request about the selected file (core/tools/readFile.ts), on the task model.
  | "readFile"
  // M47 part 2. Answering a request about her inbox (core/tools/readInbox.ts), on the task model.
  | "readInbox"
  // M44b. One round of a task (core/task/engine.ts), on the task model.
  | "task";

// One call's token counts, as the provider reported them.
export interface LLMUsage {
  purpose: LLMPurpose;
  model: string;
  // Every input token, cached ones included.
  promptTokens: number;
  // The part of `promptTokens` served from the provider's prompt cache.
  cachedTokens: number;
  // The part of `outputTokens` spent on hidden reasoning. null when the provider does not say.
  reasoningTokens: number | null;
  // Every billed output token, reasoning included.
  outputTokens: number;
  // M40. Seconds of audio, for a call billed by duration rather than tokens (the transcription
  // models after gpt-4o-mini-transcribe report `{"type":"duration","seconds":N}`). Absent for a
  // call billed by tokens; when present, the token counts are 0 and mean nothing.
  audioSeconds?: number;
  // M42d. Parts of `promptTokens` with a price of their own on some models: a picture's tokens (and
  // the part of them served from the cache), and tokens written to the cache. Absent: none reported.
  imageTokens?: number;
  cachedImageTokens?: number;
  cacheWriteTokens?: number;
  // M43a. Web searches this call was billed for (OpenAI's `tool_usage.web_search.num_requests`), each
  // priced on its own on top of the tokens (llm-prices.json `webSearch`). Absent: none.
  webSearches?: number;
}

export type UsageSink = (usage: LLMUsage) => void;

// USD per one million tokens.
export interface TokenPrice {
  input: number;
  cachedInput: number;
  output: number;
  // M42d. For a model that charges its own rate for pictures, both together; and for one that charges
  // for writing to the prompt cache. Absent: billed as any other input.
  imageInput?: number;
  cachedImageInput?: number;
  cacheWrite?: number;
  // M43a. USD per web search (OpenAI's pricing page: "$10.00 / 1k calls", read 2026-12-16). Absent:
  // a call that searched has no price, rather than being priced as if the search were free.
  webSearch?: number;
}

// M40. USD per minute of audio, for a model billed by duration (OpenAI's model pages).
export interface MinutePrice {
  perMinute: number;
}

export type ModelPrice = TokenPrice | MinutePrice;

export type PriceTable = Readonly<Record<string, ModelPrice>>;

export interface ParsedPriceTable {
  prices: PriceTable;
  // One sentence per entry that could not be used. The rest of the table still loads.
  problems: string[];
}

const isPrice = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

// `{ "models": { "<model id>": { "input": n, "cachedInput": n, "output": n } } }`, or, for a
// model billed by duration (M40), `{ "<model id>": { "perMinute": n } }`.
//
// Never throws: a missing or unreadable table means "no costs", not "no app". Anything else in
// the file (a `_note`, a date) is ignored.
export function parsePriceTable(text: string | null): ParsedPriceTable {
  if (text === null) return { prices: {}, problems: ["no price table was found"] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { prices: {}, problems: ["the price table is not valid JSON"] };
  }
  const models =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)["models"]
      : undefined;
  if (typeof models !== "object" || models === null || Array.isArray(models)) {
    return { prices: {}, problems: ['the price table has no "models" object'] };
  }

  const prices: Record<string, ModelPrice> = {};
  const problems: string[] = [];
  for (const [model, entry] of Object.entries(models as Record<string, unknown>)) {
    const fields = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : {};
    const { input, cachedInput, output, perMinute, imageInput, cachedImageInput, cacheWrite, webSearch } = fields;
    const extras = [imageInput, cachedImageInput, cacheWrite, webSearch];
    const tokenFields = [input, cachedInput, output, ...extras].some((value) => value !== undefined);
    // Optional, but a wrong one is a problem, not a price quietly left out.
    const extrasOk =
      extras.every((value) => value === undefined || isPrice(value)) && (imageInput === undefined) === (cachedImageInput === undefined);
    if (!extrasOk) {
      problems.push(`the price for "${model}" needs numeric imageInput and cachedImageInput together, and a numeric cacheWrite and webSearch`);
      continue;
    }
    // An entry with both kinds of price is refused: which one applies would be a guess.
    if (perMinute === undefined && isPrice(input) && isPrice(cachedInput) && isPrice(output)) {
      prices[model] = {
        input,
        cachedInput,
        output,
        ...(isPrice(imageInput) && isPrice(cachedImageInput) ? { imageInput, cachedImageInput } : {}),
        ...(isPrice(cacheWrite) ? { cacheWrite } : {}),
        ...(isPrice(webSearch) ? { webSearch } : {}),
      };
    } else if (!tokenFields && isPrice(perMinute)) {
      prices[model] = { perMinute };
    } else {
      problems.push(`the price for "${model}" needs numeric input, cachedInput and output, or perMinute alone`);
    }
  }
  return { prices, problems };
}

// The estimated cost of one call in USD, or null when the model has no price.
//
// Cached input is billed at its own rate and the rest of the prompt at the input rate.
// Reasoning tokens are already inside `outputTokens` and are NOT added a second time.
//
// M40: a duration-billed call is priced only by a per-minute price, and a token-billed call only
// by a per-token one. A mismatch is "no price", never a guess.
export function estimateCost(usage: LLMUsage, prices: PriceTable): number | null {
  const price = prices[usage.model];
  if (price === undefined) return null;
  if ("perMinute" in price) return usage.audioSeconds === undefined ? null : (usage.audioSeconds / 60) * price.perMinute;
  if (usage.audioSeconds !== undefined) return null;
  // M43a: a call that searched is priced only with a search price; without one, no price at all.
  const searches = usage.webSearches ?? 0;
  if (searches > 0 && price.webSearch === undefined) return null;
  // M42d: every input token is counted once, in exactly one of five places: new or cached, picture or
  // not, and (of the new ones that aren't a picture) written to the cache or not.
  const cached = Math.min(usage.cachedTokens, usage.promptTokens);
  const fresh = usage.promptTokens - cached;
  const cachedImages = Math.min(usage.cachedImageTokens ?? 0, usage.imageTokens ?? 0, cached);
  const freshImages = Math.min((usage.imageTokens ?? 0) - cachedImages, fresh);
  const writes = Math.min(usage.cacheWriteTokens ?? 0, fresh - freshImages);
  return (
    ((fresh - freshImages - writes) * price.input +
      writes * (price.cacheWrite ?? price.input) +
      freshImages * (price.imageInput ?? price.input) +
      (cached - cachedImages) * price.cachedInput +
      cachedImages * (price.cachedImageInput ?? price.cachedInput) +
      usage.outputTokens * price.output) /
      1_000_000 +
    searches * (price.webSearch ?? 0)
  );
}

export interface SessionTotals {
  calls: number;
  promptTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
  outputTokens: number;
  // The sum over the calls that HAD a price.
  costUsd: number;
  // Calls whose model had no price. When this is not zero, `costUsd` is an undercount.
  unpricedCalls: number;
}

export interface RecordedUsage {
  usage: LLMUsage;
  costUsd: number | null;
  session: SessionTotals;
}

// The running total for one app run. Nothing is persisted: a restart starts from zero.
export class UsageTracker {
  private readonly prices: PriceTable;
  private totals: SessionTotals = {
    calls: 0,
    promptTokens: 0,
    cachedTokens: 0,
    reasoningTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    unpricedCalls: 0,
  };

  constructor(prices: PriceTable) {
    this.prices = prices;
  }

  record(usage: LLMUsage): RecordedUsage {
    const costUsd = estimateCost(usage, this.prices);
    this.totals = {
      calls: this.totals.calls + 1,
      promptTokens: this.totals.promptTokens + usage.promptTokens,
      cachedTokens: this.totals.cachedTokens + usage.cachedTokens,
      reasoningTokens: this.totals.reasoningTokens + (usage.reasoningTokens ?? 0),
      outputTokens: this.totals.outputTokens + usage.outputTokens,
      costUsd: this.totals.costUsd + (costUsd ?? 0),
      unpricedCalls: this.totals.unpricedCalls + (costUsd === null ? 1 : 0),
    };
    return { usage, costUsd, session: this.session() };
  }

  session(): SessionTotals {
    return { ...this.totals };
  }
}

const usd = (amount: number): string => `$${amount.toFixed(4)}`;

const part = (name: string, tokens: number | undefined): string => (tokens === undefined || tokens === 0 ? "" : `, ${name} ${tokens}`);

// One log line for one call. Token counts and a model name only — never a prompt, a reply or a
// key.
export function formatUsageLine({ usage, costUsd, session }: RecordedUsage): string {
  const sessionCost =
    usd(session.costUsd) + (session.unpricedCalls > 0 ? ` + ${session.unpricedCalls} unpriced` : "");
  const counts =
    usage.audioSeconds !== undefined
      ? `audio ${usage.audioSeconds} s, `
      : `prompt ${usage.promptTokens} (cached ${usage.cachedTokens}${part("pictures", usage.imageTokens)}${part("cache writes", usage.cacheWriteTokens)}), ` +
        (usage.webSearches ? `searches ${usage.webSearches}, ` : "") +
        `output ${usage.outputTokens} (reasoning ${usage.reasoningTokens ?? "n/a"}), `;
  return (
    `${usage.purpose} ${usage.model}: ${counts}` +
    `est ${costUsd === null ? "no price for this model" : usd(costUsd)}` +
    ` | session: ${session.calls} ${session.calls === 1 ? "call" : "calls"}, ` +
    `output ${session.outputTokens}, est ${sessionCost}`
  );
}

// The sink the running app uses: one line per call, through whatever `log` is given. Lives here
// rather than in main.ts so that it has a test (CLAUDE.md: nothing in main.ts can have one).
// A problem with the price table is said once, at the start, and the calls are still logged.
// M42d: `onCost` is told each call's estimated cost (null: no price) for the month's total.
export function createUsageLog(
  priceText: string | null,
  log: (line: string) => void,
  onCost?: (costUsd: number | null) => void,
): UsageSink {
  const { prices, problems } = parsePriceTable(priceText);
  for (const problem of problems) log(`usage: ${problem} (llm-prices.json) — costs may be missing`);
  const tracker = new UsageTracker(prices);
  return (usage) => {
    const recorded = tracker.record(usage);
    onCost?.(recorded.costUsd);
    log(formatUsageLine(recorded));
  };
}

// Hand one call's usage to the sink. A throwing sink is swallowed: the model has already
// answered, and losing a log line must not lose the answer.
export function reportUsage(sink: UsageSink | undefined, usage: LLMUsage | null): void {
  if (sink === undefined || usage === null) return;
  try {
    sink(usage);
  } catch {
    // Deliberately nothing — see above.
  }
}

// --- Reading each provider's own usage block -------------------------------------------------
//
// Typed structurally, not against the SDKs, so this file imports neither. Every field is
// optional because every field can be absent: a response with no usage block reports nothing
// (null) rather than a row of zeros that would read as "this call was free".

export interface OpenAIUsageBlock {
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } | null;
  output_tokens_details?: { reasoning_tokens?: number } | null;
}

// OpenAI's Responses API: `input_tokens` already includes the cached ones, and `output_tokens`
// already includes the reasoning ones. `cache_write_tokens` (part of `input_tokens`) has its own,
// higher price on gpt-6.1-terra: llm-prices.json cacheWrite.
const someTokens = <K extends "imageTokens" | "cachedImageTokens" | "cacheWriteTokens">(
  key: K,
  tokens: number | undefined,
): Partial<Record<K, number>> => (tokens === undefined || tokens === 0 ? {} : ({ [key]: tokens } as Partial<Record<K, number>>));

export function usageFromOpenAI(
  purpose: LLMPurpose,
  model: string,
  usage: OpenAIUsageBlock | null | undefined,
): LLMUsage | null {
  if (usage === null || usage === undefined) return null;
  if (usage.input_tokens === undefined || usage.output_tokens === undefined) return null;
  return {
    purpose,
    model,
    promptTokens: usage.input_tokens,
    cachedTokens: usage.input_tokens_details?.cached_tokens ?? 0,
    reasoningTokens: usage.output_tokens_details?.reasoning_tokens ?? null,
    outputTokens: usage.output_tokens,
    ...someTokens("cacheWriteTokens", usage.input_tokens_details?.cache_write_tokens),
  };
}

export interface AnthropicUsageBlock {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

// Anthropic: `input_tokens` EXCLUDES cache reads and cache writes, so the three are added to
// get the whole prompt. Reasoning is not reported separately (and no thinking is requested).
// A cache WRITE is billed above the input rate; the app requests no caching today, so it is
// counted as plain input here rather than given a price column nothing would exercise.
export function usageFromAnthropic(
  purpose: LLMPurpose,
  model: string,
  usage: AnthropicUsageBlock | null | undefined,
): LLMUsage | null {
  if (usage === null || usage === undefined) return null;
  if (usage.input_tokens === undefined || usage.output_tokens === undefined) return null;
  const cached = usage.cache_read_input_tokens ?? 0;
  return {
    purpose,
    model,
    promptTokens: usage.input_tokens + cached + (usage.cache_creation_input_tokens ?? 0),
    cachedTokens: cached,
    reasoningTokens: null,
    outputTokens: usage.output_tokens,
  };
}

// OpenAI Realtime (M37b), from `response.done`'s `usage` or a transcription's. `input_tokens`
// already includes the cached ones (and any image and audio tokens), `output_tokens` the
// reasoning ones — the same arithmetic as the chat API, under different names. M42d: a picture's
// tokens are read apart, because they have their own price (llm-prices.json imageInput). Audio tokens
// are not: the app never sends the model audio to answer, only to transcribe, which is billed apart.
//
// M40b: the transcription models after gpt-4o-mini-transcribe report no tokens at all, only
// `{"type":"duration","seconds":N}` (whole seconds, measured 2 to 15). Before M40 that read as
// "no usage" and the transcription silently left the log.
export interface RealtimeUsageBlock {
  type?: string;
  seconds?: number;
  input_tokens?: number;
  output_tokens?: number;
  // A transcription's token usage also splits text and audio (recorded, M37a); not read.
  input_token_details?: {
    cached_tokens?: number;
    text_tokens?: number;
    audio_tokens?: number;
    image_tokens?: number;
    cached_tokens_details?: { image_tokens?: number } | null;
  } | null;
  output_token_details?: { reasoning_tokens?: number } | null;
}

export function usageFromRealtime(
  purpose: LLMPurpose,
  model: string,
  usage: RealtimeUsageBlock | null | undefined,
): LLMUsage | null {
  if (usage === null || usage === undefined) return null;
  if (usage.type === "duration") {
    if (typeof usage.seconds !== "number" || !Number.isFinite(usage.seconds) || usage.seconds < 0) return null;
    return { purpose, model, promptTokens: 0, cachedTokens: 0, reasoningTokens: null, outputTokens: 0, audioSeconds: usage.seconds };
  }
  if (usage.input_tokens === undefined || usage.output_tokens === undefined) return null;
  return {
    purpose,
    model,
    promptTokens: usage.input_tokens,
    cachedTokens: usage.input_token_details?.cached_tokens ?? 0,
    reasoningTokens: usage.output_token_details?.reasoning_tokens ?? null,
    outputTokens: usage.output_tokens,
    ...someTokens("imageTokens", usage.input_token_details?.image_tokens),
    ...someTokens("cachedImageTokens", usage.input_token_details?.cached_tokens_details?.image_tokens),
  };
}
