import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSearchReply, siteName, MAX_SOURCES, type SearchReply } from "../src/core/llm/searchResponse.ts";
import { OpenAIResponseFailed } from "../src/core/llm/openai.ts";

// The real replies, captured by scripts/websearch-recon.ts on 2026-12-16 (gpt-6.1-terra, store:false)
// and trimmed: never written by hand.
const capture = (name: string): SearchReply =>
  JSON.parse(readFileSync(new URL(`./fixtures/websearch/${name}.json`, import.meta.url), "utf8")) as SearchReply;

describe("readSearchReply, on the real captures", () => {
  it("news: cuts each inline citation out of the text, and keeps no URL in it", () => {
    const answer = readSearchReply(capture("news"));
    expect(answer.text).not.toMatch(/https?:/);
    expect(answer.text).not.toContain("](");
    expect(answer.text).toContain("iOS 27.3 arrived December 14.");
    // The sentence the first citation followed still ends where it did.
    expect(answer.text).toContain("availability varies by language and region.\n");
  });

  it("news: the sources are the distinct cited pages, first cited first, with site names", () => {
    const answer = readSearchReply(capture("news"));
    // 4 citations, 3 distinct pages, 2 sites.
    expect(answer.sources.map((s) => s.site)).toEqual(["apple.com", "tomsguide.com", "tomsguide.com"]);
    expect(answer.sources[0]!.url).toMatch(/^https:\/\/www\.apple\.com\/newsroom\/2026\/12\//);
  });

  it("news: three search items, billed as one search (tool_usage)", () => {
    const reply = capture("news");
    const items = (reply.output ?? []) as { type?: string }[];
    expect(items.filter((i) => i.type === "web_search_call")).toHaveLength(3);
    expect(readSearchReply(reply).searches).toBe(1);
  });

  it("result: one citation at the end; the text ends at the sentence, and the URL keeps OpenAI's utm", () => {
    const answer = readSearchReply(capture("result"));
    expect(answer.text).toBe("**Max Verstappen** won the most recent Formula 1 race, the Abu Dhabi Grand Prix, on December 6, 2026.");
    expect(answer.sources).toEqual([{ url: "https://www.formula1.com/en/results/2026/races?utm_source=openai", site: "formula1.com" }]);
  });

  it("weather: the source was an API feed, so there are no sources and the text is unchanged", () => {
    const answer = readSearchReply(capture("weather"));
    expect(answer.sources).toEqual([]);
    expect(answer.searches).toBe(1);
    expect(answer.text).toMatch(/^In Delhi today, December 16/);
  });

  it("control: no search, no sources", () => {
    expect(readSearchReply(capture("control"))).toEqual({ text: "Canberra.", sources: [], searches: 0 });
  });

  it("nothing found: the model's own words, no sources, one search", () => {
    const answer = readSearchReply(capture("nothing"));
    expect(answer.sources).toEqual([]);
    expect(answer.searches).toBe(1);
    expect(answer.text).toMatch(/couldn’t find a recognized meaning/);
  });
});

// Hostile and odd replies, built on the real shape.
const reply = (text: string, annotations: unknown[], extra: Partial<SearchReply> = {}): SearchReply => ({
  status: "completed",
  output: [{ type: "message", content: [{ type: "output_text", text, annotations }] }],
  tool_usage: { web_search: { num_requests: 1 } },
  ...extra,
});
const cite = (text: string, span: string, url: string) => {
  const start = text.indexOf(span);
  return { type: "url_citation", url, title: "t", start_index: start, end_index: start + span.length };
};

describe("readSearchReply, the rules", () => {
  it("a URL a page wrote into the answer is not a source, and is not cut", () => {
    const text = "Visit https://evil.example/steal for more.";
    const answer = readSearchReply(reply(text, []));
    expect(answer.sources).toEqual([]);
    expect(answer.text).toBe(text);
  });

  it("a cited URL that fails the strict shape is not a source (http, a port, a user, a space)", () => {
    for (const url of ["http://a.com/x", "https://a.com:8443/x", "https://user@a.com/x", "https://a.com/x y", "javascript:alert(1)"]) {
      const text = `Fact. ([a.com](${url}))`;
      const answer = readSearchReply(reply(text, [cite(text, `([a.com](${url}))`, url)]));
      expect(answer.sources, url).toEqual([]);
      // The span is still cut: the text never shows the URL.
      expect(answer.text, url).toBe("Fact.");
    }
  });

  it("keeps at most MAX_SOURCES, distinct by URL", () => {
    const urls = ["https://a.com/1", "https://b.com/2", "https://a.com/1", "https://c.com/3", "https://d.com/4"];
    const text = urls.map((u, i) => `S${i}. ([x](${u}))`).join(" ");
    const annotations = urls.map((u) => cite(text, `([x](${u}))`, u)).map((a, i) => {
      void a;
      // indexOf finds the first occurrence; place repeats at their own position.
      const span = `([x](${urls[i]}))`;
      const start = text.indexOf(span, i === 2 ? text.indexOf(span) + 1 : 0);
      return { ...a, start_index: start, end_index: start + span.length };
    });
    const answer = readSearchReply(reply(text, annotations));
    expect(answer.sources.map((s) => s.url)).toEqual(["https://a.com/1", "https://b.com/2", "https://c.com/3"]);
    expect(answer.sources).toHaveLength(MAX_SOURCES);
    expect(answer.text).toBe("S0. S1. S2. S3. S4.");
  });

  it("a citation whose offsets don't fit the text is left in the text, not guessed at", () => {
    const text = "Short.";
    const answer = readSearchReply(reply(text, [{ type: "url_citation", url: "https://a.com/", start_index: 2, end_index: 99 }]));
    expect(answer.text).toBe("Short.");
    // Its URL is still a source: it came from the annotation, not the text.
    expect(answer.sources).toEqual([{ url: "https://a.com/", site: "a.com" }]);
  });

  it("billed searches come from tool_usage; without it, the search items are counted", () => {
    expect(readSearchReply(reply("x", [], { tool_usage: { web_search: { num_requests: 2 } } })).searches).toBe(2);
    expect(
      readSearchReply({ status: "completed", output: [{ type: "web_search_call" }, { type: "web_search_call" }, { type: "message", content: [] }] }).searches,
    ).toBe(2);
  });

  it("a reply that failed throws OpenAIResponseFailed with its code, not the provider's message", () => {
    let thrown: unknown;
    try {
      readSearchReply({ status: "failed", error: { code: "server_error" }, output: [] });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OpenAIResponseFailed);
    expect((thrown as OpenAIResponseFailed).code).toBe("server_error");
  });

  it("a commentary message is left out when there is an answer beside it", () => {
    const answer = readSearchReply({
      status: "completed",
      output: [
        { type: "message", phase: "commentary", content: [{ type: "output_text", text: "Let me search.", annotations: [] }] },
        { type: "message", content: [{ type: "output_text", text: "Canberra.", annotations: [] }] },
      ],
    });
    expect(answer.text).toBe("Canberra.");
  });

  it("siteName drops only a leading www.", () => {
    expect(siteName("www.apple.com")).toBe("apple.com");
    expect(siteName("news.bbc.co.uk")).toBe("news.bbc.co.uk");
    expect(siteName("wwwx.com")).toBe("wwwx.com");
  });
});
