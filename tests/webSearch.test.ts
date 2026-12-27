import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { webSearchTool, sourcesBySite, speakSearchResult, SEARCH_SAID_NOTHING, SEARCHING } from "../src/core/tools/webSearch.ts";
import { foundOnLine, listSites, mayOpenResultLink, splitSourceLine, type ResultSource } from "../src/core/resultLinks.ts";
import { vouchedSources } from "../src/core/notch/look.ts";
import {
  approximateLocation,
  OpenAIWebSearch,
  QUICK_SEARCH,
  searchRequest,
  SEARCH_SYSTEM,
  QUICK_SEARCH_SYSTEM,
  CAREFUL_SEARCH_SYSTEM,
  type SearchCall,
} from "../src/core/llm/openaiSearch.ts";
import type { SearchReply } from "../src/core/llm/searchResponse.ts";
import { estimateCost, formatUsageLine, parsePriceTable, type LLMUsage } from "../src/core/llm/usage.ts";
import { buildRegistry } from "../src/core/registry.ts";
import { checkNotSetUp } from "../src/core/chain.ts";
import { Planner } from "../src/core/planner.ts";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { UnavailableWebSearch, SEARCH_NOT_SET_UP } from "../src/core/search/UnavailableWebSearch.ts";
import { webSearchFor } from "../src/core/llm/factory.ts";
import { AnthropicLLMClient } from "../src/core/llm/anthropic.ts";
import { OpenAILLMClient } from "../src/core/llm/openai.ts";
import type { SearchCare, ToolDeps, ToolResult, WebSearchSurface } from "../src/core/types.ts";
import { planningResponse } from "../src/core/llm/realtime/protocol.ts";
import type { SearchAnswer } from "../src/core/llm/searchResponse.ts";
import { FakeLLM } from "./FakeLLM.ts";
import OpenAI from "openai";
import { KEY_REJECTED, NO_CREDIT } from "../src/core/errors.ts";

// M43a: the webSearch tool, the links it vouches for, and the search request.

const APPLE = "https://www.apple.com/newsroom/2026/12/ios-27-3/";
const TOMS_1 = "https://www.tomsguide.com/phones/iphone/ios-27-3?utm_source=openai";
const TOMS_2 = "https://www.tomsguide.com/news/live/ios-27-3?utm_source=openai";
const capture = (name: string): SearchReply =>
  JSON.parse(readFileSync(new URL(`./fixtures/websearch/${name}.json`, import.meta.url), "utf8")) as SearchReply;

// A fake search, async like the real one (a network round trip), answering with what it is given.
class FakeSearch implements WebSearchSurface {
  queries: string[] = [];
  cares: SearchCare[] = [];
  constructor(private readonly answer: SearchAnswer | Error) {}
  async search(query: string, care: SearchCare): Promise<SearchAnswer> {
    this.queries.push(query);
    this.cares.push(care);
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (this.answer instanceof Error) throw this.answer;
    return this.answer;
  }
}

// What the handler showed on the status line, and when, beside the search's own queries.
const events: string[] = [];
const depsWith = (search: WebSearchSurface): ToolDeps =>
  ({
    webSearch: {
      search: (query: string, care: SearchCare) => {
        events.push(`search: ${query}`);
        return search.search(query, care);
      },
    },
    shell: {
      executeAction: (action: { kind: string; payload: string }) => {
        events.push(`${action.kind}: ${action.payload}`);
        return Promise.resolve({ ok: true });
      },
    },
  }) as unknown as ToolDeps;
const handle = (input: Record<string, unknown>, search: WebSearchSurface) =>
  webSearchTool.handler(input, depsWith(search)) as Promise<ToolResult>;

// 2026-12-16. The planning model labels a search quick or careful; code picks the model from the label.
describe("quick and careful searches", () => {
  const answer = { text: "Sunny.", sources: [], searches: 1 };

  it("searches quick only when the label is exactly \"quick\"; anything else is careful", async () => {
    const search = new FakeSearch(answer);
    for (const care of ["quick", "careful", undefined, "QUICK", "fast", 1, null, ""]) {
      await handle({ query: "weather", ...(care === undefined ? {} : { care }) }, search);
    }
    expect(search.cares).toEqual(["quick", "careful", "careful", "careful", "careful", "careful", "careful", "careful"]);
  });

  it("offers the label as quick or careful, and doesn't require it (a missing label is not refused)", () => {
    const care = (webSearchTool.inputSchema.properties as Record<string, { enum?: string[] }>)["care"];
    expect(care?.enum).toEqual(["quick", "careful"]);
    expect(webSearchTool.inputSchema.required).toEqual(["query"]);
    expect(webSearchTool.description).toContain("could the user act on the answer");
    expect(webSearchTool.description).toContain("When unsure, \"careful\".");
    // Scores and results are careful (luna named the wrong F1 winner), and no longer listed as quick.
    expect(webSearchTool.description).toContain("Sports scores and results (who won, the score) are \"careful\" too");
    expect(webSearchTool.description).toContain("\"quick\" only when nobody acts on it straight away: weather, news headlines, release dates, general facts.");
  });

  it("the Realtime planning request sends the screenshot with no detail, unless the speed check asks for low", () => {
    const shot = { mime: "image/jpeg" as const, base64: "PIXELS", width: 1, height: 1 };
    const context = { selectedText: null, activeApp: null, activeWindowTitle: null, screen: shot };
    const imageOf = (sent: Record<string, unknown>) =>
      ((sent as { response: { input: { content: Record<string, unknown>[] }[] } }).response.input[0]!.content).find((p) => p["type"] === "input_image");
    expect(imageOf(planningResponse("x", context, [], null, []))).not.toHaveProperty("detail");
    expect(imageOf(planningResponse("x", context, [], null, [], "low"))).toMatchObject({ detail: "low" });
  });

  it("the Realtime planner is offered the same label", () => {
    const sent = planningResponse("weather", { selectedText: null, activeApp: null, activeWindowTitle: null }, [webSearchTool], null, []) as {
      response: { tools: { name: string; parameters: { properties: Record<string, { enum?: string[] }> } }[] };
    };
    const tool = sent.response.tools.find((t) => t.name === "webSearch");
    expect(tool?.parameters.properties["care"]?.enum).toEqual(["quick", "careful"]);
  });

  const where = { country: "IN", timezone: "Asia/Kolkata" };
  const fields = { model: "gpt-6.1-terra", reasoning: { effort: "low" } };

  it("a quick search: gpt-6-luna at effort none, low search context, one tool call", () => {
    expect(QUICK_SEARCH).toEqual({ model: "gpt-6-luna", reasoning: { effort: "none" } });
    expect(searchRequest(fields, "weather in Delhi", where, "quick")).toEqual({
      model: "gpt-6-luna",
      reasoning: { effort: "none" },
      store: false,
      max_output_tokens: 4096,
      max_tool_calls: 1,
      tools: [{ type: "web_search", user_location: { type: "approximate", country: "IN", timezone: "Asia/Kolkata" }, search_context_size: "low" }],
      input: [
        { role: "system", content: QUICK_SEARCH_SYSTEM },
        { role: "user", content: "weather in Delhi" },
      ],
    });
  });

  it("a careful search is the task model's request exactly, with neither limit", () => {
    const careful = searchRequest(fields, "is the pharmacy open", where, "careful");
    expect(careful).toEqual(searchRequest(fields, "is the pharmacy open", where));
    expect(careful).toMatchObject({ model: "gpt-6.1-terra", reasoning: { effort: "low" } });
    expect("max_tool_calls" in careful).toBe(false);
    expect(careful.tools[0]).not.toHaveProperty("search_context_size");
  });

  // On quick searches the line made luna give up on easy questions ("who won the most recent F1 race",
  // "I can't confirm" 2 of 2), so only a careful search carries it.
  it("only a careful search is told to say it can't confirm what the sources don't clearly show", () => {
    const LINE = "If the sources don't clearly match what was asked";
    expect(CAREFUL_SEARCH_SYSTEM).toContain(LINE);
    expect(CAREFUL_SEARCH_SYSTEM).toContain("say you can't confirm it");
    expect(CAREFUL_SEARCH_SYSTEM.startsWith(SEARCH_SYSTEM)).toBe(true);
    expect(SEARCH_SYSTEM).not.toContain("confirm");
    const systemOf = (care: "quick" | "careful") => searchRequest(fields, "q", where, care).input[0]?.content;
    expect(systemOf("careful")).toBe(CAREFUL_SEARCH_SYSTEM);
    expect(systemOf("quick")).toBe(QUICK_SEARCH_SYSTEM);
    expect(QUICK_SEARCH_SYSTEM).not.toContain("confirm");
  });

  // M45 R3: "search the web for lofi" was answered with a question, and no search.
  it("only a quick search is told to answer a bare topic and never ask back", () => {
    expect(QUICK_SEARCH_SYSTEM.startsWith(SEARCH_SYSTEM)).toBe(true);
    expect(QUICK_SEARCH_SYSTEM).toContain("only a word or a topic, search for it");
    expect(QUICK_SEARCH_SYSTEM).toContain("Never ask the user a question");
    expect(CAREFUL_SEARCH_SYSTEM).not.toContain("Never ask");
  });

  it("the surface sends a quick search on luna and reports its usage as luna's", async () => {
    const bodies: { model: string }[] = [];
    const usages: LLMUsage[] = [];
    const search = new OpenAIWebSearch({
      call: async (body) => {
        bodies.push(body);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return capture("weather") as Awaited<ReturnType<SearchCall>>;
      },
      fields: () => fields,
      location: () => where,
      onUsage: (usage) => usages.push(usage),
    });
    await search.search("weather in Delhi", "quick");
    await search.search("is the pharmacy open", "careful");
    expect(bodies.map((b) => b.model)).toEqual(["gpt-6-luna", "gpt-6.1-terra"]);
    expect(usages.map((u) => u.model)).toEqual(["gpt-6-luna", "gpt-6.1-terra"]);
  });

  it("the shipped price table prices a quick search, so it counts toward the monthly limit", () => {
    const shipped = parsePriceTable(readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8"));
    expect(shipped.problems).toEqual([]);
    const quick: LLMUsage = { purpose: "search", model: QUICK_SEARCH.model, promptTokens: 1_000_000, cachedTokens: 0, reasoningTokens: 0, outputTokens: 1_000_000, webSearches: 1 };
    // $0.10 in, $0.50 out, a cent a search: OpenAI's pricing page, 2026-12-16.
    expect(estimateCost(quick, shipped.prices)).toBeCloseTo(0.61, 6);
  });
});

describe("the webSearch tool", () => {
  it("searches the query it was given, trimmed, and nothing else", async () => {
    const search = new FakeSearch({ text: "Canberra.", sources: [], searches: 0 });
    await handle({ query: "  capital of Australia " }, search);
    expect(search.queries).toEqual(["capital of Australia"]);
  });

  it("ends an answer with sources with the found-on line, one entry per site, first cited first", async () => {
    const search = new FakeSearch({
      text: "iOS 27.3 arrived December 14.",
      sources: [
        { url: APPLE, site: "apple.com" },
        { url: TOMS_1, site: "tomsguide.com" },
        { url: TOMS_2, site: "tomsguide.com" },
      ],
      searches: 1,
    });
    const result = await handle({ query: "latest iPhone news" }, search);
    expect(result.text).toBe("iOS 27.3 arrived December 14.\n\nI found this on apple.com and tomsguide.com.");
    expect(result.sources).toEqual([
      { url: APPLE, site: "apple.com" },
      { url: TOMS_1, site: "tomsguide.com" },
    ]);
    // And the notch can find the line again, for exactly these sources.
    expect(splitSourceLine(result.text, result.sources)).toEqual({
      body: "iOS 27.3 arrived December 14.",
      line: "I found this on apple.com and tomsguide.com.",
    });
  });

  it("the whole path from a real capture: the news reply, read and answered", async () => {
    const { readSearchReply } = await import("../src/core/llm/searchResponse.ts");
    const result = await handle({ query: "latest iPhone news" }, new FakeSearch(readSearchReply(capture("news"))));
    expect(result.text).toMatch(/\n\nI found this on apple\.com and tomsguide\.com\.$/);
    expect(result.text).not.toMatch(/https?:/);
    expect(result.sources.map((s) => s.site)).toEqual(["apple.com", "tomsguide.com"]);
  });

  it("an answer with no cited page (the weather feed) has no line and no sources", async () => {
    const result = await handle({ query: "weather in Delhi" }, new FakeSearch({ text: "Sunny, 24°C.", sources: [], searches: 1 }));
    expect(result).toEqual({ text: "Sunny, 24°C.", sources: [] });
  });

  it("an empty answer is said plainly, not shown blank", async () => {
    const result = await handle({ query: "x" }, new FakeSearch({ text: "", sources: [{ url: APPLE, site: "apple.com" }], searches: 1 }));
    expect(result).toEqual({ text: SEARCH_SAID_NOTHING, sources: [] });
  });

  it("refuses an empty query before any search", async () => {
    const search = new FakeSearch({ text: "x", sources: [], searches: 0 });
    await expect(handle({ query: "   " }, search)).rejects.toThrow("nothing to search for");
    await expect(handle({}, search)).rejects.toThrow("nothing to search for");
    expect(search.queries).toEqual([]);
  });

  it("shows 'Searching the web…' on the status line before it searches, and says nothing itself: the planner does", async () => {
    events.length = 0;
    await handle({ query: "weather" }, new FakeSearch({ text: "Sunny.", sources: [], searches: 1 }));
    expect(events).toEqual([`notify: ${SEARCHING}`, "search: weather"]);
  });

  it("is safe, may run in the background, and reads no context", () => {
    expect(webSearchTool.risk).toBe("safe");
    expect(webSearchTool.background).toBe("ok");
    expect(webSearchTool.readsContext).toBe(false);
    expect(webSearchTool.inputSchema.required).toEqual(["query"]);
  });
});

describe("what the voice says (speakSearchResult)", () => {
  // 2026-12-16 live pass: the site isn't said; the chips show it.
  it("a short answer is spoken alone: no found-on line, no offer to read the rest", () => {
    expect(speakSearchResult("**Max Verstappen** won the Abu Dhabi Grand Prix.\n\nI found this on formula1.com.")).toEqual({
      text: "Max Verstappen won the Abu Dhabi Grand Prix.",
      remainder: null,
    });
  });

  it("a long answer keeps its offer, and the line waits in what is held back", async () => {
    const { readSearchReply } = await import("../src/core/llm/searchResponse.ts");
    const result = await handle({ query: "latest iPhone news" }, new FakeSearch(readSearchReply(capture("news"))));
    const spoken = speakSearchResult(result.text);
    expect(spoken.text).toMatch(/Want me to read the rest\?$/);
    expect(spoken.text).not.toContain("I found this on");
    expect(spoken.remainder).not.toContain("I found this on");
  });

  it("never a URL, and an answer without the line is spoken as any result", () => {
    expect(speakSearchResult("Sunny, 24 degrees.")).toEqual({ text: "Sunny, 24 degrees.", remainder: null });
    const spoken = speakSearchResult("A.\n\nI found this on apple.com.");
    expect(spoken.text).not.toMatch(/https?:|\//);
  });
});

describe("the found-on line", () => {
  it("lists one, two and three sites", () => {
    expect(listSites(["a.com"])).toBe("a.com");
    expect(listSites(["a.com", "b.com"])).toBe("a.com and b.com");
    expect(listSites(["a.com", "b.com", "c.com"])).toBe("a.com, b.com and c.com");
    expect(foundOnLine([{ url: APPLE, site: "apple.com" }])).toBe("I found this on apple.com.");
  });

  it("is found only at the end, after a blank line, for exactly these sources", () => {
    const sources = [{ url: APPLE, site: "apple.com" }];
    expect(splitSourceLine("A.\n\nI found this on apple.com.", sources)).toEqual({ body: "A.", line: "I found this on apple.com." });
    expect(splitSourceLine("A. I found this on apple.com.", sources)).toBeNull();
    expect(splitSourceLine("A.\n\nI found this on apple.com.\n\nB.", sources)).toBeNull();
    expect(splitSourceLine("A.\n\nI found this on apple.com.", [])).toBeNull();
    expect(splitSourceLine("A.\n\nI found this on apple.com.", [{ url: APPLE, site: "evil.com" }])).toBeNull();
  });

  it("sourcesBySite keeps the first page of each site", () => {
    expect(sourcesBySite([
      { url: TOMS_1, site: "tomsguide.com" },
      { url: APPLE, site: "apple.com" },
      { url: TOMS_2, site: "tomsguide.com" },
    ]).map((s) => s.url)).toEqual([TOMS_1, APPLE]);
  });
});

describe("which links main opens (mayOpenResultLink)", () => {
  const vouched: ResultSource[] = [{ url: APPLE, site: "apple.com" }];

  it("a vouched page, exactly as vouched", () => {
    expect(mayOpenResultLink(APPLE, vouched)).toBe(true);
  });

  it("not a page the renderer invented, nor a near miss of a vouched one", () => {
    expect(mayOpenResultLink("https://www.apple.com/", vouched)).toBe(false);
    expect(mayOpenResultLink(`${APPLE}#x`, vouched)).toBe(false);
    expect(mayOpenResultLink(APPLE.toUpperCase(), vouched)).toBe(false);
    expect(mayOpenResultLink("https://evil.example/", vouched)).toBe(false);
  });

  it("not a vouched URL that fails the strict shape (main doesn't trust what a search returned either)", () => {
    for (const url of ["http://a.com/x", "https://a.com:444/x", "https://u:p@a.com/x", "javascript:alert(1)"]) {
      expect(mayOpenResultLink(url, [{ url, site: "a.com" }]), url).toBe(false);
    }
  });

  it("the fixed host list still opens, and its look-alikes still don't, with or without sources", () => {
    expect(mayOpenResultLink("https://github.com/a/b/issues/1", [])).toBe(true);
    expect(mayOpenResultLink("https://github.com.evil.com/a", vouched)).toBe(false);
    expect(mayOpenResultLink(42, vouched)).toBe(false);
  });

  it("only an answer's look vouches: every other look, and no look, vouch for nothing", () => {
    expect(vouchedSources({ kind: "answer", sources: vouched })).toEqual(vouched);
    expect(vouchedSources({ kind: "answer" })).toEqual([]);
    expect(vouchedSources({ kind: "error" })).toEqual([]);
    expect(vouchedSources(undefined)).toEqual([]);
  });
});

describe("the search request", () => {
  const fields = { model: "gpt-6.1-terra", reasoning: { effort: "low" } };

  it("sends the query, store:false, the web_search tool with the country and time zone", () => {
    const body = searchRequest(fields, "weather in Delhi", { country: "IN", timezone: "Asia/Kolkata" });
    expect(body).toEqual({
      model: "gpt-6.1-terra",
      reasoning: { effort: "low" },
      store: false,
      max_output_tokens: 4096,
      tools: [{ type: "web_search", user_location: { type: "approximate", country: "IN", timezone: "Asia/Kolkata" } }],
      input: [
        { role: "system", content: CAREFUL_SEARCH_SYSTEM },
        { role: "user", content: "weather in Delhi" },
      ],
    });
  });

  it("never sends a city or region, and leaves out a value of the wrong shape", () => {
    expect(approximateLocation({ country: "in", timezone: "Asia/Kolkata" })).toEqual({ type: "approximate", country: "IN", timezone: "Asia/Kolkata" });
    expect(approximateLocation({ country: "India", timezone: "Asia/Kolkata" })).toEqual({ type: "approximate", timezone: "Asia/Kolkata" });
    expect(approximateLocation({ country: "IN", timezone: "Delhi, near the park" })).toEqual({ type: "approximate", country: "IN" });
    expect(approximateLocation({ country: "IN", timezone: "America/Argentina/Buenos_Aires" })?.timezone).toBe("America/Argentina/Buenos_Aires");
    expect(approximateLocation({ country: null, timezone: null })).toBeNull();
  });

  it("with no location known, sends no user_location at all", () => {
    expect(searchRequest(fields, "q", { country: null, timezone: "" }).tools).toEqual([{ type: "web_search" }]);
  });
});

describe("OpenAIWebSearch", () => {
  const usages: LLMUsage[] = [];
  const surface = (reply: SearchReply) => {
    const bodies: unknown[] = [];
    const call: SearchCall = async (body) => {
      bodies.push(body);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return reply as Awaited<ReturnType<SearchCall>>;
    };
    usages.length = 0;
    const search = new OpenAIWebSearch({
      call,
      fields: () => ({ model: "gpt-6.1-terra", reasoning: { effort: "low" } }),
      location: () => ({ country: "IN", timezone: "Asia/Kolkata" }),
      onUsage: (usage) => usages.push(usage),
    });
    return { search, bodies };
  };

  it("reads the real reply and reports its tokens and its one billed search", async () => {
    const { search, bodies } = surface(capture("news"));
    const answer = await search.search("latest iPhone news", "careful");
    expect(answer.sources.length).toBeGreaterThan(0);
    expect(bodies).toHaveLength(1);
    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ purpose: "search", model: "gpt-6.1-terra", webSearches: 1 });
    expect(usages[0]!.promptTokens).toBeGreaterThan(0);
  });

  it("a reply with no search reports no searches", async () => {
    const { search } = surface(capture("control"));
    await search.search("capital of Australia", "careful");
    expect(usages[0]?.webSearches).toBeUndefined();
  });

  it("a failed reply throws, and reports nothing", async () => {
    const { search } = surface({ status: "failed", error: { code: "server_error" }, output: [] });
    await expect(search.search("q", "careful")).rejects.toThrow();
    expect(usages).toEqual([]);
  });
});

describe("what a search costs (usage.ts)", () => {
  const { prices } = parsePriceTable(JSON.stringify({ models: { "gpt-6.1-terra": { input: 1, cachedInput: 0.05, output: 5, webSearch: 0.01 } } }));
  const usage = (webSearches?: number): LLMUsage => ({
    purpose: "search",
    model: "gpt-6.1-terra",
    promptTokens: 1_000_000,
    cachedTokens: 0,
    reasoningTokens: 0,
    outputTokens: 0,
    ...(webSearches === undefined ? {} : { webSearches }),
  });

  it("adds each billed search on top of the tokens", () => {
    expect(estimateCost(usage(), prices)).toBeCloseTo(1, 6);
    expect(estimateCost(usage(1), prices)).toBeCloseTo(1.01, 6);
    expect(estimateCost(usage(3), prices)).toBeCloseTo(1.03, 6);
  });

  it("a call that searched has no price when the model has no search price, never a free search", () => {
    const { prices: noSearch } = parsePriceTable(JSON.stringify({ models: { "gpt-6.1-terra": { input: 1, cachedInput: 0.05, output: 5 } } }));
    expect(estimateCost(usage(1), noSearch)).toBeNull();
    expect(estimateCost(usage(), noSearch)).toBeCloseTo(1, 6);
  });

  it("a search price that isn't a number is a problem with the table, and is not used", () => {
    const { prices: bad, problems } = parsePriceTable(JSON.stringify({ models: { "gpt-6.1-terra": { input: 1, cachedInput: 0.05, output: 5, webSearch: "0.01" } } }));
    expect(problems.length).toBe(1);
    expect(bad["gpt-6.1-terra"]).toBeUndefined();
  });

  it("the shipped price table prices a search on the task model at a cent", () => {
    const shipped = parsePriceTable(readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8"));
    expect(shipped.problems).toEqual([]);
    expect((shipped.prices["gpt-6.1-terra"] as { webSearch?: number } | undefined)?.webSearch).toBe(0.01);
  });

  it("the log line says how many searches, and still no text", () => {
    const line = formatUsageLine({ usage: usage(2), costUsd: 1.02, session: { calls: 1, promptTokens: 1, cachedTokens: 0, reasoningTokens: 0, outputTokens: 0, costUsd: 1.02, unpricedCalls: 0 } });
    expect(line).toContain("searches 2, ");
    expect(formatUsageLine({ usage: usage(), costUsd: 1, session: { calls: 1, promptTokens: 1, cachedTokens: 0, reasoningTokens: 0, outputTokens: 0, costUsd: 1, unpricedCalls: 0 } })).not.toContain("searches");
  });
});

describe("where webSearch is offered", () => {
  it("as itself with a search, as a not-set-up stub without one, and not at all when not asked", () => {
    const named = (tools: ReturnType<typeof buildRegistry>) => tools.filter((t) => t.name === "webSearch");
    expect(named(buildRegistry({ gmail: false, webSearch: true }))[0]?.notSetUp).toBeUndefined();
    const stub = named(buildRegistry({ gmail: false, webSearch: false }));
    expect(stub).toHaveLength(1);
    expect(stub[0]?.notSetUp).toBe(SEARCH_NOT_SET_UP);
    expect(checkNotSetUp([{ tool: "webSearch", arguments: { query: "x" }, describe: "" }], stub).ok).toBe(false);
    expect(named(buildRegistry({ gmail: false }))).toEqual([]);
  });

  it("the app has a search with OpenAI, and none with another provider", () => {
    const where = () => ({ country: "IN", timezone: "Asia/Kolkata" });
    expect(webSearchFor(new OpenAILLMClient("k"), where)).toBeInstanceOf(OpenAIWebSearch);
    expect(webSearchFor(new AnthropicLLMClient("k"), where)).toBeNull();
  });

  it("the default surface refuses, with the sentence", async () => {
    await expect(new UnavailableWebSearch().search()).rejects.toThrow(SEARCH_NOT_SET_UP);
  });
});

describe("webSearch through the planner", () => {
  function run(search: WebSearchSurface) {
    const shell = new MockShell({ context: { selectedText: "my clipboard notes", activeApp: null, activeWindowTitle: null } });
    const log = new InMemoryActionLog();
    const u = undefined;
    const planner = new Planner(
      new FakeLLM({ kind: "tool", name: "webSearch", input: { query: "latest iPhone news" } }),
      shell,
      buildRegistry({ gmail: false, webSearch: true }),
      new NoopMemoryResolver(),
      log,
      u, u, u, u, u, u, u, u, u, u, u, u, u, u, u, u,
      search,
    );
    return { planner, shell, log };
  }

  it("shows the answer with its sources in the look, and logs and returns the text alone", async () => {
    const sources = [{ url: APPLE, site: "apple.com" }];
    const { planner, shell, log } = run(new FakeSearch({ text: "iOS 27.3 is out.", sources, searches: 1 }));
    const outcome = await planner.run("latest iPhone news");
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe("iOS 27.3 is out.\n\nI found this on apple.com.");
    expect(shell.results).toEqual([outcome.result]);
    expect(shell.looks).toEqual([{ kind: "answer", sources }]);
    expect(log.getLast()?.tool).toBe("webSearch");
    expect(log.getLast()?.result).toBe(outcome.result);
  });

  // It says what it is doing since the 50-task test's fixes (part D): 9.6 s of silence before.
  it("says it is searching, then only the answer, not where it was found, and offers nothing more; the line stays on screen", async () => {
    const sources = [{ url: APPLE, site: "apple.com" }];
    const { planner, shell } = run(new FakeSearch({ text: "iOS 27.3 is out.", sources, searches: 1 }));
    const outcome = await planner.run("latest iPhone news");
    expect(shell.spoken).toEqual(["Searching the web.", "iOS 27.3 is out."]);
    expect(outcome.result).toBe("iOS 27.3 is out.\n\nI found this on apple.com.");
  });

  it("an answer without sources gets the plain answer look", async () => {
    const { planner, shell } = run(new FakeSearch({ text: "Sunny.", sources: [], searches: 1 }));
    await planner.run("weather");
    expect(shell.looks[0]).toEqual({ kind: "answer" });
  });

  // An empty account found by the search itself, after planning worked. The two shapes OpenAI really sent on
  // an empty account (2026-12-16): a plain request's RateLimitError, a streamed one's status-less APIError.
  const SAID = "You exceeded your current quota, quoting sk-proj-****WXYZ";
  it.each([
    ["a plain request", OpenAI.APIError.generate(429, { error: { message: SAID, code: "credit_balance_exhausted", type: "insufficient_quota" } }, undefined, new Headers())],
    ["a streamed one", new OpenAI.APIError(undefined, { message: SAID, code: "credit_balance_exhausted", type: "insufficient_quota" }, undefined, new Headers())],
  ])("no credit, from %s: the fixed sentence, refused, and OpenAI's words nowhere", async (_, error) => {
    const { planner, shell, log } = run(new FakeSearch(error));
    const outcome = await planner.run("latest iPhone news");
    expect(outcome).toMatchObject({ status: "refused", result: NO_CREDIT });
    expect(shell.results).toEqual([NO_CREDIT]);
    expect(shell.spoken.join(" ")).not.toContain("quota");
    expect(log.getLast()).toMatchObject({ status: "refused", result: NO_CREDIT });
    expect(JSON.stringify(log.getLast())).not.toContain("sk-proj");
  });

  it("a rejected key found by the search says so too", async () => {
    const error = OpenAI.APIError.generate(401, { error: { message: SAID, code: "invalid_api_key" } }, undefined, new Headers());
    const { planner, shell } = run(new FakeSearch(error));
    expect((await planner.run("latest iPhone news")).status).toBe("refused");
    expect(shell.results).toEqual([KEY_REJECTED]);
  });

  it("a search that fails is an error, and nothing is vouched for", async () => {
    const { planner, shell } = run(new FakeSearch(new Error("The search didn't answer.")));
    const outcome = await planner.run("latest iPhone news");
    expect(outcome.status).toBe("error");
    expect(vouchedSources(shell.looks.at(-1))).toEqual([]);
  });
});
