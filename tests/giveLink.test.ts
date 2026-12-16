import { describe, expect, it } from "vitest";
import { UnresolvedReferenceError, UserFixableError } from "../src/core/errors.ts";
import { linkLine, mayOpenResultLink, splitSourceLine, type ResultSource } from "../src/core/resultLinks.ts";
import {
  giveLinkText,
  giveLinkTool,
  noLinkKnown,
  ONLY_SITE_ADDRESSES,
  siteAddress,
  speakLinkResult,
} from "../src/core/tools/giveLink.ts";
import type { ToolDeps, ToolResult } from "../src/core/types.ts";

// M43a follow-up (F3, Sejal's live pass 2026-12-16): "give me the link for YouTube" answered with the
// URL as plain text, which nothing could click. giveLink shows a site's own address as a chip, and
// opens nothing. Her two decisions are the rule: chip only, and site addresses only.

// The handler takes no dependencies it could open anything with; an empty object proves it uses none.
const NO_DEPS = {} as ToolDeps;
const give = (input: Record<string, unknown>) => giveLinkTool.handler(input, NO_DEPS) as Promise<ToolResult>;

describe("giveLink: which addresses may become a chip", () => {
  it.each([
    ["youtube.com", "https://youtube.com/", "youtube.com"],
    ["https://youtube.com", "https://youtube.com/", "youtube.com"],
    ["https://www.youtube.com/", "https://www.youtube.com/", "youtube.com"],
    ["https://mail.google.com", "https://mail.google.com/", "mail.google.com"],
    // A site the model wrote as http is given as https, the only scheme a chip may carry.
    ["http://youtube.com", "https://youtube.com/", "youtube.com"],
  ])("%s gives one chip, %s, shown as %s", (given, url, site) => {
    expect(siteAddress(given)).toEqual({ url, site });
  });

  it.each([
    ["a page inside the site", "https://youtube.com/feed"],
    ["a page and a query", "https://youtube.com/watch?v=dQw4w9WgXcQ"],
    ["a query", "https://youtube.com/?q=cats"],
    ["an empty query", "https://youtube.com/?"],
    ["a fragment", "https://youtube.com/#top"],
    ["an empty fragment", "https://youtube.com/#"],
    ["a port", "https://youtube.com:8443"],
    ["a user", "https://me@youtube.com"],
    ["a user and password", "https://me:pw@youtube.com"],
  ])("refuses %s: %s", (_why, given) => {
    expect(siteAddress(given)).toBeNull();
  });

  it.each([
    ["javascript:", "javascript:alert(1)"],
    ["another scheme", "ftp://youtube.com"],
    ["a space", "https://you tube.com"],
    ["nothing", ""],
    ["a name, not an address", "my dashboard"],
  ])("is no address at all: %s", (_why, given) => {
    expect(siteAddress(given)).toBeNull();
  });
});

describe("giveLink: the handler", () => {
  it("shows the sentence and the link line, and vouches for exactly that one page", async () => {
    const result = await give({ target: "YouTube", url: "https://youtube.com" });
    expect(result).toEqual({
      text: "Here's the link for YouTube.\n\nLink: youtube.com.",
      sources: [{ url: "https://youtube.com/", site: "youtube.com" }],
    });
    // Main opens the chip's page, and nothing else on that host.
    expect(mayOpenResultLink("https://youtube.com/", result.sources)).toBe(true);
    expect(mayOpenResultLink("https://youtube.com/watch?v=1", result.sources)).toBe(false);
  });

  it("a target that is itself an address, with no url, is given", async () => {
    const result = await give({ target: "flipkart.com" });
    expect(result.sources).toEqual([{ url: "https://flipkart.com/", site: "flipkart.com" }]);
  });

  it("a personal reference with no url: the teach-me sentence, as a reference it doesn't know", async () => {
    const failure = await give({ target: "my dashboard", url: "" }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UnresolvedReferenceError);
    expect((failure as Error).message).toBe("I don't know the link for my dashboard. Teach me with: remember my dashboard is <the URL>.");
    expect(noLinkKnown("  ")).toBe("I don't know the link for that. Teach me with: remember that is <the URL>.");
  });

  it.each([
    "https://youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com:8443",
    "https://me@youtube.com",
    "https://youtube.com/#top",
  ])("an address that is not a site's own (%s): the site-addresses sentence, no chip", async (url) => {
    const failure = await give({ target: "YouTube", url }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UserFixableError);
    expect(failure).not.toBeInstanceOf(UnresolvedReferenceError);
    expect((failure as Error).message).toBe(ONLY_SITE_ADDRESSES);
  });

  it("javascript: is no address: the teach-me sentence, never a chip", async () => {
    const failure = await give({ target: "YouTube", url: "javascript:alert(1)" }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UnresolvedReferenceError);
  });

  it("is safe and may run in the background; it declares no context read", () => {
    expect(giveLinkTool.risk).toBe("safe");
    expect(giveLinkTool.background).toBe("ok");
    expect(giveLinkTool.readsContext).toBeUndefined();
  });

  it("its description sends a request FOR a link here, and opening and specific pages elsewhere", () => {
    expect(giveLinkTool.description).toContain("ask FOR a link, URL or web address");
    expect(giveLinkTool.description).toContain("It never opens anything: to open a site, use openTarget.");
    expect(giveLinkTool.description).toContain("For a specific page (a product page, an article), use webSearch instead.");
  });
});

describe("giveLink: what is said", () => {
  it("says the sentence only, never the address or the site", () => {
    const text = giveLinkText("YouTube", { url: "https://youtube.com/", site: "youtube.com" });
    const spoken = speakLinkResult(text);
    expect(spoken).toEqual({ text: "Here's the link for YouTube.", remainder: null });
    expect(spoken.text).not.toContain("youtube.com");
    expect(spoken.text).not.toContain("https");
    expect(giveLinkTool.speakResult?.(text, {}, NO_DEPS)).toEqual(spoken);
  });
});

describe("the link line is drawn as the chip, only for exactly its sources", () => {
  const YT: ResultSource = { url: "https://youtube.com/", site: "youtube.com" };

  it("linkLine names the site", () => {
    expect(linkLine([YT])).toBe("Link: youtube.com.");
  });

  it("splitSourceLine finds the link line and the found-on line", () => {
    expect(splitSourceLine("Here's the link for YouTube.\n\nLink: youtube.com.", [YT])).toEqual({
      body: "Here's the link for YouTube.",
      line: "Link: youtube.com.",
    });
    expect(splitSourceLine("A.\n\nI found this on youtube.com.", [YT])).toEqual({ body: "A.", line: "I found this on youtube.com." });
  });

  it("a link line naming another host, or with no sources, is not drawn as a chip", () => {
    expect(splitSourceLine("Here's the link.\n\nLink: evil.com.", [YT])).toBeNull();
    expect(splitSourceLine("Here's the link.\n\nLink: youtube.com.", [])).toBeNull();
    expect(splitSourceLine("Here's the link.\n\nLink: youtube.com.", [{ url: YT.url, site: "evil.com" }])).toBeNull();
    expect(splitSourceLine("Here's the link. Link: youtube.com.", [YT])).toBeNull();
  });
});
