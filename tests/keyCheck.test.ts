import { describe, expect, it } from "vitest";
import {
  OPENAI_OK,
  SLACK_OK,
  checkOpenAiKey,
  openAiCheckSentence,
  slackCheckSentence,
} from "../src/core/keyCheck.ts";
import type { DirectoryFailure } from "../src/core/types.ts";

// M35. What the settings window's Test buttons say (core/keyCheck.ts). The failures are the REAL
// ones, not shapes written to match the code (CLAUDE.md, M16.7): an unreachable host is Node's own
// fetch failing, a timeout is the DOMException AbortSignal.timeout() really aborts with, and the
// answers are real Response objects.

const KEY = "sk-proj-KEYCHECK-SENTINEL";

describe("checkOpenAiKey — the request and its failures", () => {
  it("lists models with the key as a bearer header, and nothing else", async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    const result = await checkOpenAiKey(KEY, (url, init) => {
      seen.push({ url: String(url), init });
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    expect(result).toEqual({ kind: "status", status: 200, code: null });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://api.openai.com/v1/models");
    expect(seen[0]?.init?.method).toBe("GET");
    expect(seen[0]?.init?.headers).toEqual({ Authorization: `Bearer ${KEY}` });
  });

  // What OpenAI really sent on an empty account (2026-12-16): code credit_balance_exhausted, type
  // insufficient_quota. Kept as the one no-credit code, so the sentence and the verdict read it.
  it("an empty account is no credit, by its real code or by its type", async () => {
    for (const error of [
      { message: "m", code: "credit_balance_exhausted", type: "insufficient_quota" },
      { message: "m", code: "credit_balance_exhausted" },
      { message: "m", code: null, type: "insufficient_quota" },
    ]) {
      const check = await checkOpenAiKey(KEY, () => Promise.resolve(new Response(JSON.stringify({ error }), { status: 429 })));
      expect(check).toEqual({ kind: "status", status: 429, code: "insufficient_quota" });
      expect(openAiCheckSentence(check)).toBe("The key works, but the OpenAI account has no credit left.");
    }
    const limited = { error: { message: "m", code: "rate_limit_exceeded", type: "requests" } };
    const check = await checkOpenAiKey(KEY, () => Promise.resolve(new Response(JSON.stringify(limited), { status: 429 })));
    expect(check).toEqual({ kind: "status", status: 429, code: "rate_limit_exceeded" });
  });

  it("reads OpenAI's error code from a refusal", async () => {
    const body = JSON.stringify({ error: { message: "You exceeded your current quota", code: "insufficient_quota" } });
    expect(await checkOpenAiKey(KEY, () => Promise.resolve(new Response(body, { status: 429 })))).toEqual({
      kind: "status",
      status: 429,
      code: "insufficient_quota",
    });
    expect(await checkOpenAiKey(KEY, () => Promise.resolve(new Response("<html>", { status: 502 })))).toEqual({
      kind: "status",
      status: 502,
      code: null,
    });
  });

  it("an unreachable host — the real fetch's own failure — is 'network'", async () => {
    // Port 1 on loopback refuses at once: Node's fetch throws its real TypeError("fetch failed").
    const realFailure = () => globalThis.fetch("http://127.0.0.1:1/");
    let thrown: unknown;
    await realFailure().catch((error: unknown) => (thrown = error));
    expect(thrown).toBeInstanceOf(TypeError); // the precondition: this IS the real shape
    expect(await checkOpenAiKey(KEY, realFailure)).toEqual({ kind: "network" });
  });

  it("running out of time — the real AbortSignal.timeout() reason — is 'timeout'", async () => {
    const hang: typeof globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const result = await checkOpenAiKey(KEY, hang, 20);
    expect(result).toEqual({ kind: "timeout" });
  });
});

describe("openAiCheckSentence", () => {
  const status = (s: number, code: string | null = null) => openAiCheckSentence({ kind: "status", status: s, code });

  it.each([
    [200, null, OPENAI_OK],
    [401, null, "OpenAI rejected that key. Check it was copied whole."],
    [403, null, "OpenAI accepted the key but refused it access. Check the key's project and permissions."],
    [429, "insufficient_quota", "The key works, but the OpenAI account has no credit left."],
    [429, "rate_limit_exceeded", "The key works; OpenAI is limiting requests right now. Try again in a minute."],
    [503, null, "OpenAI had a problem answering. Try again in a minute."],
    [418, null, "OpenAI answered with an unexpected status (418)."],
  ])("%i %s", (s, code, sentence) => {
    expect(status(s, code)).toBe(sentence);
  });

  it("network and timeout", () => {
    expect(openAiCheckSentence({ kind: "network" })).toBe("I couldn't reach OpenAI. Check your internet connection.");
    expect(openAiCheckSentence({ kind: "timeout" })).toBe("OpenAI didn't answer in time. Try again.");
  });
});

describe("slackCheckSentence", () => {
  it("Slack answering at all — found or not found — proves the token", () => {
    expect(slackCheckSentence({ ok: false, reason: "not_found", suggestions: [] })).toBe(SLACK_OK);
    expect(slackCheckSentence({ ok: true, channel: { id: "C1", name: "general" } as never })).toBe(SLACK_OK);
  });

  const failures: [DirectoryFailure, RegExp][] = [
    ["no_token", /Paste a bot token first/],
    ["auth", /Slack rejected that token/],
    ["network", /couldn't reach Slack/],
    ["timeout", /didn't answer in time/],
    ["rate_limited", /limiting requests/],
    ["slack_error", /channels:read and groups:read/],
    ["bad_response", /couldn't read Slack's answer/],
    ["ambiguous", /^Slack accepted the token\.$/],
  ];

  it.each(failures)("%s", (failure, pattern) => {
    expect(slackCheckSentence({ ok: false, reason: "unavailable", failure })).toMatch(pattern);
  });

  it("covers every DirectoryFailure the directory can return", () => {
    // Literal list from core/types.ts — a new failure added there must get a sentence here.
    expect(failures.map(([failure]) => failure).sort()).toEqual(
      ["ambiguous", "auth", "bad_response", "network", "no_token", "rate_limited", "slack_error", "timeout"],
    );
  });
});
