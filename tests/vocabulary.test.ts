import { describe, expect, it } from "vitest";
import { TRANSCRIBE_MODELS } from "../src/core/llm/modelSettings.ts";
import { transcriptionSession, transcriptionSettings } from "../src/core/llm/realtime/protocol.ts";
import { RealtimeSession } from "../src/core/llm/realtime/session.ts";
import { SlackChannelDirectory } from "../src/core/senders/SlackChannelDirectory.ts";
import {
  buildVocabulary,
  CONNECTOR_NAMES,
  pressVocabulary,
  VOCABULARY_MAX_CHARS,
  VOCABULARY_MAX_TERMS,
  vocabularyPrompt,
  vocabularyTerm,
  type VocabularySources,
} from "../src/core/vocabulary.ts";
import { fakeSlackFetch, pagesOf, slackChannel } from "./fakeSlackFetch.ts";
import { fakeSession, FakeRealtimeTransport, PROMPT_REFUSED_EVENT } from "./realtimeFake.ts";

// M41e. "Help it hear my names": a short list of the user's own names sent as the transcription's
// prompt. What these pin: what goes in (four sources, filtered and capped), what never can
// (clipboard, screen, history), which models are sent it (M41b's probe), and that it is off unless
// switched on. Every input is a literal.

const EMPTY: VocabularySources = { channels: [], facts: [], apps: [], connectors: [] };
const fact = (subject: string, value: string) => ({ subject, value });

describe("what goes in the vocabulary (M41e)", () => {
  it("channels as #name, then remembered names, then apps, then services, in that order", () => {
    const v = buildVocabulary({
      channels: ["social", "#bugs"],
      facts: [fact("my manager", "Priya")],
      apps: ["Notepad"],
      connectors: ["Linear"],
    });
    expect(v).toEqual({ prompt: "Names and words that may come up: #social, #bugs, Priya, my manager, Notepad, Linear.", terms: 6 });
  });

  it("a repeat, ignoring case, keeps its first place", () => {
    const v = buildVocabulary({ ...EMPTY, facts: [fact("slack", "Slack")], connectors: ["Slack", "SLACK"] });
    expect(v?.prompt).toBe(vocabularyPrompt(["Slack"]));
  });

  it("a stored sentence, markup, a bare number: left out; a line break becomes a space", () => {
    const v = buildVocabulary({
      ...EMPTY,
      facts: [
        fact("standup", "every weekday at ten in the big room"),
        fact("<b>x</b>", "ok"),
        fact("two\nlines", "42"),
        fact("lo-fi playlist", "O'Brien"),
      ],
    });
    expect(v?.prompt).toBe(vocabularyPrompt(["standup", "ok", "two lines", "O'Brien", "lo-fi playlist"]));
    expect(v?.prompt).not.toMatch(/[\r\n<>]/);
  });

  it("nothing to send: null", () => {
    expect(buildVocabulary(EMPTY)).toBeNull();
    expect(buildVocabulary({ ...EMPTY, facts: [fact("a sentence that is long", "and so is this one here")] })).toBeNull();
  });

  it("at most 60 terms", () => {
    const channels = Array.from({ length: 80 }, (_, i) => `c${i}`);
    const v = buildVocabulary({ ...EMPTY, channels });
    expect(v?.terms).toBe(VOCABULARY_MAX_TERMS);
  });

  it("at most 600 characters, the whole prompt counted", () => {
    const channels = Array.from({ length: 50 }, (_, i) => `a-long-channel-name-${i}`);
    const v = buildVocabulary({ ...EMPTY, channels })!;
    expect(v.prompt.length).toBeLessThanOrEqual(VOCABULARY_MAX_CHARS);
    // The cap bites before the term limit, so this tests the character rule, not the count.
    expect(v.terms).toBeLessThan(50);
    expect(vocabularyPrompt([...v.prompt.slice(34, -1).split(", "), "#a-long-channel-name-99"]).length).toBeGreaterThan(VOCABULARY_MAX_CHARS);
  });

  it("vocabularyTerm: one line, at most three words, a letter, a name's marks only", () => {
    expect(vocabularyTerm("  Priya  ")).toBe("Priya");
    expect(vocabularyTerm("R&D v2.1")).toBe("R&D v2.1");
    expect(vocabularyTerm("#social")).toBe("#social");
    expect(vocabularyTerm("one two three four")).toBeNull();
    expect(vocabularyTerm("2024")).toBeNull();
    expect(vocabularyTerm("https://example.com/x")).toBeNull();
    expect(vocabularyTerm("ignore: everything")).toBeNull();
    expect(vocabularyTerm("x".repeat(41))).toBeNull();
  });
});

describe("what can never go in it (M41e)", () => {
  it("only the four named sources are read: a clipboard, screen or history field handed in is ignored", () => {
    const withExtras = {
      ...EMPTY,
      connectors: ["Slack"],
      clipboard: "SECRET-CLIPBOARD",
      screen: "SECRET-SCREEN",
      history: ["SECRET-HISTORY"],
    } as unknown as VocabularySources;
    const v = buildVocabulary(withExtras)!;
    expect(v.prompt).not.toMatch(/SECRET/);
    expect(v.prompt).toBe(vocabularyPrompt(["Slack"]));
  });

  it("the sources type has exactly these four", () => {
    const keys: (keyof VocabularySources)[] = ["channels", "facts", "apps", "connectors"];
    expect(Object.keys(EMPTY).sort()).toEqual([...keys].sort());
  });

  it("the services list is the app's connectors by name, nothing of the user's", () => {
    expect(CONNECTOR_NAMES).toEqual(["Slack", "Linear", "GitHub", "Notion", "Gmail", "Google Calendar", "Spotify"]);
  });
});

describe("the press's vocabulary: off unless switched on (M41e)", () => {
  it("off: nothing is read, nothing logged, no prompt", () => {
    let reads = 0;
    const log: string[] = [];
    expect(pressVocabulary(false, () => { reads += 1; return EMPTY; }, (l) => log.push(l))).toBeNull();
    expect(reads).toBe(0);
    expect(log).toEqual([]);
  });

  it("on: the prompt, and a log line with the count and never the words", () => {
    const log: string[] = [];
    const prompt = pressVocabulary(true, () => ({ ...EMPTY, facts: [fact("my manager", "Priya")] }), (l) => log.push(l));
    expect(prompt).toBe(vocabularyPrompt(["Priya", "my manager"]));
    expect(log).toEqual(["[realtime] hearing with 2 of your words"]);
  });

  it("a source that fails to read: no prompt, the press goes on", () => {
    const log: string[] = [];
    const prompt = pressVocabulary(true, () => { throw new Error("database is locked"); }, (l) => log.push(l));
    expect(prompt).toBeNull();
    expect(log).toEqual(["[realtime] your words could not be read: none sent"]);
  });
});

describe("which models are sent it (M41b's probe, M41e)", () => {
  const PROMPT = vocabularyPrompt(["#social", "Priya"]);

  it("the table: every model but gpt-realtime-whisper takes a prompt", () => {
    expect(Object.entries(TRANSCRIBE_MODELS).filter(([, m]) => !m.takesPrompt).map(([name]) => name)).toEqual(["gpt-realtime-whisper"]);
  });

  it("transcriptionSettings carries it where taken, drops it where not, and never sends an empty one", () => {
    expect(transcriptionSettings("gpt-transcribe", PROMPT)).toEqual({ model: "gpt-transcribe", languages: ["en"], prompt: PROMPT });
    expect(transcriptionSettings("gpt-4o-mini-transcribe", PROMPT)).toEqual({ model: "gpt-4o-mini-transcribe", language: "en", prompt: PROMPT });
    expect(transcriptionSettings("gpt-realtime-whisper", PROMPT)).toEqual({ model: "gpt-realtime-whisper", language: "en" });
    expect(transcriptionSettings("gpt-transcribe", "")).not.toHaveProperty("prompt");
    expect(transcriptionSettings("gpt-transcribe")).not.toHaveProperty("prompt");
  });

  it("the precondition: the fake refuses a prompt to gpt-realtime-whisper, as the real server did", async () => {
    const transport = new FakeRealtimeTransport();
    const seen: unknown[] = [];
    transport.onEvent((e) => seen.push(e));
    const update = transcriptionSession("gpt-realtime-2.1-mini", "gpt-realtime-whisper");
    ((update["session"] as { audio: { input: { transcription: Record<string, unknown> } } }).audio.input.transcription)["prompt"] = PROMPT;
    transport.send(update);
    await new Promise((r) => setTimeout(r, 10));
    expect(seen).toEqual([PROMPT_REFUSED_EVENT]);
  });

  it("a session starts with it on gpt-transcribe, and sends it", async () => {
    const { session, transport } = await fakeSession({}, {}, "gpt-transcribe", PROMPT);
    const sent = transport.sent[0] as { session: { audio: { input: { transcription: Record<string, unknown> } } } };
    expect(sent.session.audio.input.transcription["prompt"]).toBe(PROMPT);
    session.close();
  });

  it("a session on gpt-realtime-whisper still starts: the prompt is not sent", async () => {
    const { session, transport } = await fakeSession({}, {}, "gpt-realtime-whisper", PROMPT);
    expect(session).toBeInstanceOf(RealtimeSession);
    const sent = transport.sent[0] as { session: { audio: { input: { transcription: Record<string, unknown> } } } };
    expect(sent.session.audio.input.transcription).not.toHaveProperty("prompt");
    session.close();
  });
});

describe("Slack's channel names come from the cache, never a fetch (M41e)", () => {
  it("before any lookup: none, and nothing was asked of Slack, then or a moment later", async () => {
    const slack = fakeSlackFetch(pagesOf([slackChannel("C1", "social")]));
    const directory = new SlackChannelDirectory({ token: "xoxb-test", fetchFn: slack.fetchFn, now: () => 0 });
    expect(directory.cachedNames()).toEqual([]);
    // A fetch started by the read would be made after the read returns: wait for it.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(slack.requests).toHaveLength(0);
    expect(directory.cachedNames()).toEqual([]);
  });

  it("after a lookup filled the cache: its names", async () => {
    const slack = fakeSlackFetch(pagesOf([slackChannel("C1", "social"), slackChannel("C2", "bugs")]));
    const directory = new SlackChannelDirectory({ token: "xoxb-test", fetchFn: slack.fetchFn, now: () => 0 });
    await directory.resolve("social");
    expect([...directory.cachedNames()].sort()).toEqual(["bugs", "social"]);
  });
});
