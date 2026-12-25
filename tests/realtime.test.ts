import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeError } from "../src/core/errors.ts";
import { choiceFromRealtime, type RealtimeResponse } from "../src/core/llm/realtime/parseResponse.ts";
import { RealtimePlanningClient } from "../src/core/llm/realtime/RealtimePlanningClient.ts";
import { RealtimePress, RealtimeSlot } from "../src/core/llm/realtime/press.ts";
import { TRANSCRIBE_MODELS } from "../src/core/llm/modelSettings.ts";
import { APPEND_CHUNK_SAMPLES, REALTIME_CLOSING, audioEvents, transcriptionSession, transcriptionSettings } from "../src/core/llm/realtime/protocol.ts";
import {
  LOCAL_VOICE_MISSING,
  REALTIME_NOT_ENGLISH,
  REALTIME_NOT_ENGLISH_NO_WHISPER,
  REALTIME_NOT_USED,
  REALTIME_SENT_FAILED,
  RealtimeTranscriber,
} from "../src/core/llm/realtime/RealtimeTranscriber.ts";
import { readPcm16Wav, resampleLinear, wavToRealtimePcm } from "../src/core/llm/realtime/resample.ts";
import { RealtimeSession } from "../src/core/llm/realtime/session.ts";
import { CHOOSE_SYSTEM, renderRequest } from "../src/core/llm/prompt.ts";
import { PLAN_TOOL_NAME } from "../src/core/llm/plan.ts";
import type { LLMUsage } from "../src/core/llm/usage.ts";
import type { ActionLogEntry, AudioClip, CapturedContext, LLMClient, ToolChoice, ToolSchema, Transcriber } from "../src/core/types.ts";
import {
  cancelledResponseDone,
  completedFor,
  fakePress,
  fakeSession,
  FakeRealtimeTransport,
  recorded,
  responseOf,
  transcribeShape,
  withOutput,
} from "./realtimeFake.ts";

// M37b: OpenAI Realtime as the planning model and the bar's transcriber. Everything here runs
// against recordings of the real API (tests/fixtures/realtime/), replayed by an async fake.

// --- A WAV, written out by hand: never produced by the code under test (CLAUDE.md M14). --------

function wav(rate: number, channels: number, samples: number[], bits = 16, format = 1): Uint8Array {
  const data = samples.length * 2;
  const bytes = new Uint8Array(44 + data);
  const view = new DataView(bytes.buffer);
  const put = (at: number, text: string): void => {
    for (let i = 0; i < 4; i += 1) bytes[at + i] = text.charCodeAt(i);
  };
  put(0, "RIFF");
  view.setUint32(4, 36 + data, true);
  put(8, "WAVE");
  put(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, bits, true);
  put(36, "data");
  view.setUint32(40, data, true);
  samples.forEach((value, i) => view.setInt16(44 + i * 2, value, true));
  return bytes;
}

const clip = (bytes: Uint8Array): AudioClip => ({ wav: bytes, durationMs: 1200 });
const SPEECH = wav(16_000, 1, [0, 300, 600, 900]);

const NO_CONTEXT: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: null };
const SEND_TOOL: ToolSchema = {
  name: "sendMessage",
  description: "Send a message to a Slack channel.",
  inputSchema: { type: "object", properties: { channel: { type: "string" }, notes: { type: "string" } }, required: [] },
};

// A chat client that records what reaches it. Async, as the real one is.
class RecordingChat implements LLMClient {
  public chooseCalls: string[] = [];
  public completeCalls: string[] = [];
  async chooseTool(instruction: string): Promise<ToolChoice> {
    await Promise.resolve();
    this.chooseCalls.push(instruction);
    return { kind: "none", text: "from the chat model" };
  }
  async complete(_system: string, user: string): Promise<string> {
    await Promise.resolve();
    this.completeCalls.push(user);
    return "completed by the chat model";
  }
}

class RecordingWhisper implements Transcriber {
  public calls = 0;
  async transcribe(): Promise<string> {
    await Promise.resolve();
    this.calls += 1;
    return "heard by whisper";
  }
}

describe("the recording, read and resampled for Realtime", () => {
  it("reads 16-bit mono PCM out of a WAV", () => {
    expect(readPcm16Wav(SPEECH)).toEqual({ rate: 16_000, channels: 1, samples: new Int16Array([0, 300, 600, 900]) });
  });

  it("upsamples 16 kHz to 24 kHz by straight lines between samples", () => {
    // 4 samples at 16 kHz are 6 at 24 kHz, at positions 0, 2/3, 4/3, 2, 8/3, 10/3.
    expect(Array.from(resampleLinear(new Int16Array([0, 300, 600, 900]), 16_000, 24_000))).toEqual([0, 200, 400, 600, 800, 900]);
    expect(Array.from(wavToRealtimePcm(SPEECH))).toEqual([0, 200, 400, 600, 800, 900]);
  });

  it("averages two channels into one", () => {
    const stereo = wav(24_000, 2, [100, 300, -200, -400]);
    expect(Array.from(wavToRealtimePcm(stereo))).toEqual([200, -300]);
  });

  it("refuses what is not 16-bit PCM WAV", () => {
    expect(() => wavToRealtimePcm(new Uint8Array([1, 2, 3]))).toThrow();
    expect(() => wavToRealtimePcm(wav(16_000, 1, [0, 1], 8))).toThrow();
    expect(() => wavToRealtimePcm(wav(16_000, 1, [0, 1], 16, 3))).toThrow();
  });

  it("sends a long recording in pieces, then one commit", () => {
    const events = audioEvents(new Int16Array(APPEND_CHUNK_SAMPLES * 2 + 5));
    expect(events.map((e) => e["type"])).toEqual([
      "input_audio_buffer.append",
      "input_audio_buffer.append",
      "input_audio_buffer.append",
      "input_audio_buffer.commit",
    ]);
    expect(Buffer.from(String(events[2]!["audio"]), "base64").byteLength).toBe(10);
  });
});

describe("what a Realtime response means (recorded responses)", () => {
  it("a call that came with words: the call, and the words are DROPPED", () => {
    const response = responseOf(recorded("rewrite")) as RealtimeResponse;
    // The precondition that makes this test mean something: the recording really has both.
    const types = (response.output ?? []).map((item) => item.type);
    expect(types).toEqual(["message", "function_call"]);
    expect(JSON.stringify(response.output![0])).toContain("formal tone");

    const choice = choiceFromRealtime(response);
    expect(choice).toEqual({ kind: "tool", name: "rewrite", input: { tone: "formal" } });
    expect(JSON.stringify(choice)).not.toContain("formal tone while");
  });

  it("the Slack send: the call alone", () => {
    expect(choiceFromRealtime(responseOf(recorded("send")) as RealtimeResponse)).toMatchObject({ kind: "tool", name: "sendMessage" });
  });

  it("an answer in words, with no call, is the answer", () => {
    expect(choiceFromRealtime(responseOf(recorded("fact")) as RealtimeResponse)).toEqual({
      kind: "none",
      text: "The capital of France is Paris.",
    });
  });

  it("two calls are refused as two, the way the chat client's are", () => {
    const response: RealtimeResponse = {
      status: "completed",
      output: [
        { type: "function_call", name: "summarize", arguments: "{" },
        { type: "function_call", name: "sendMessage", arguments: "{}" },
      ],
    };
    expect(choiceFromRealtime(response)).toEqual({ kind: "multiple", tools: ["summarize", "sendMessage"] });
  });

  it("a plan call is read as a plan; an unreadable one says so", () => {
    const steps = { steps: [{ tool: "readEmail", arguments: {}, describe: "Read the email" }] };
    const plan = choiceFromRealtime({ status: "completed", output: [{ type: "function_call", name: PLAN_TOOL_NAME, arguments: JSON.stringify(steps) }] });
    expect(plan).toMatchObject({ kind: "plan", steps: [{ tool: "readEmail" }] });
    const broken = choiceFromRealtime({ status: "completed", output: [{ type: "function_call", name: PLAN_TOOL_NAME, arguments: "{not json" }] });
    expect(broken.kind).toBe("none");
  });

  it("an ordinary call with broken arguments throws, as the chat client always has", () => {
    expect(() => choiceFromRealtime({ status: "completed", output: [{ type: "function_call", name: "sendMessage", arguments: "{not json" }] })).toThrow(SyntaxError);
  });

  it("a response that ran out is `incomplete`, even with a call in it", () => {
    const choice = choiceFromRealtime({
      status: "incomplete",
      status_details: { type: "incomplete", reason: "max_output_tokens" },
      output: [{ type: "function_call", name: "sendMessage", arguments: "{}" }],
    });
    expect(choice).toEqual({ kind: "incomplete", reason: "the realtime model stopped before it finished choosing (max_output_tokens)" });
  });

  it("a cancelled response (recorded) throws, with its reason as the code", () => {
    const response = cancelledResponseDone()["response"] as RealtimeResponse;
    expect(response.status).toBe("cancelled");
    try {
      choiceFromRealtime(response);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RealtimeError);
      expect(error).toMatchObject({ phase: "plan", code: "client_cancelled" });
    }
  });

  it("a failed or unknown status throws too: never read as an answer", () => {
    expect(() => choiceFromRealtime({ status: "failed", output: [{ type: "message", content: [{ type: "output_text", text: "Sent!" }] }] })).toThrow(RealtimeError);
    expect(() => choiceFromRealtime({ output: [] })).toThrow(RealtimeError);
  });
});

describe("a Realtime session", () => {
  it("is set up to transcribe and NOTHING else: no instructions, no tools, nothing of the user's", async () => {
    const { transport } = await fakeSession();
    expect(transport.sentTypes()).toEqual(["session.update"]);
    const session = transport.sent[0]!["session"] as Record<string, unknown>;
    expect(Object.keys(session).sort()).toEqual(["audio", "model", "output_modalities", "type"]);
    expect(JSON.stringify(session)).not.toMatch(/instructions|tools/);
  });

  it("a wrong key (recorded: the socket opens, then an error and a close) fails while connecting, and the key never appears", async () => {
    const transport = new FakeRealtimeTransport({ connect: "bad_key" });
    try {
      await RealtimeSession.start(() => Promise.resolve(transport), "gpt-realtime-2.1-mini", "gpt-transcribe");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RealtimeError);
      expect(error).toMatchObject({ phase: "connect", code: "invalid_api_key" });
      expect(String((error as Error).message)).not.toMatch(/sk-|api key provided/i);
    }
    expect(transport.closed).toBe(true);
  });

  it("a socket that will not open fails while connecting", async () => {
    await expect(RealtimeSession.start(() => Promise.reject(new Error("ECONNREFUSED")), "m", "gpt-transcribe")).rejects.toMatchObject({ phase: "connect", code: "unreachable" });
  });

  it("transcribes: the audio, a commit, and the words back", async () => {
    const { session, transport } = await fakeSession({ transcript: "what's this error?" });
    const { text, usage } = await session.transcribe(new Int16Array([1, 2, 3]));
    expect(text).toBe("what's this error?");
    // gpt-transcribe, the default since M40, reports seconds of audio, not tokens (M40b).
    expect(usage).toEqual({ type: "duration", seconds: 2 });
    expect(transport.sentTypes()).toEqual(["session.update", "input_audio_buffer.append", "input_audio_buffer.commit"]);
  });

  it("with the rollback model, the usage is tokens, as M37a recorded it (M40)", async () => {
    const { session } = await fakeSession({ transcript: "what's this error?" }, {}, "gpt-4o-mini-transcribe");
    const { usage } = await session.transcribe(new Int16Array([1, 2, 3]));
    expect(usage).toMatchObject({ type: "tokens", input_tokens: expect.any(Number), output_tokens: expect.any(Number) });
  });

  it("a failed transcription is a `transcribe` failure with its code", async () => {
    const { session } = await fakeSession({ transcript: "fail" });
    await expect(session.transcribe(new Int16Array([1]))).rejects.toMatchObject({ phase: "transcribe", code: "audio_unintelligible" });
  });

  it("waits for the response to finish, then hands it back", async () => {
    const { session } = await fakeSession({ responses: [recorded("send").events] });
    const response = await session.respond({ type: "response.create", response: {} });
    expect(response.status).toBe("completed");
    expect(response.output?.map((o) => o.type)).toEqual(["function_call"]);
  });

  it("a response that never finishes times out, and the session is finished with", async () => {
    const { session } = await fakeSession({ responses: ["silent", recorded("fact").events] }, { planMs: 20 });
    await expect(session.respond({ type: "response.create" })).rejects.toMatchObject({ phase: "plan", code: "timeout" });
    // A late answer to the first request must never be taken as the second's.
    await expect(session.respond({ type: "response.create" })).rejects.toMatchObject({ phase: "plan", code: "timeout" });
  });

  it("a socket that closes mid-response fails it", async () => {
    const { session } = await fakeSession({ responses: ["close"] });
    await expect(session.respond({ type: "response.create" })).rejects.toMatchObject({ phase: "plan", code: "closed_1006" });
  });
});

// M40. Which language field each transcription model is sent. Checked against what the REAL
// server answered (tests/fixtures/realtime/transcribe-shapes.json, recorded by
// scripts/transcribe-models-recon.ts), never against the table it comes from: a test that compared
// transcriptionSettings with TRANSCRIBE_MODELS would only prove the code agrees with itself.
describe("the transcription settings each model is sent (M40)", () => {
  it("every model the app knows is sent a shape the real server ACCEPTED, with the language in it", () => {
    expect(Object.keys(TRANSCRIBE_MODELS).length).toBeGreaterThan(0);
    for (const model of Object.keys(TRANSCRIBE_MODELS)) {
      const sent = transcriptionSettings(model);
      const shape = "language" in sent && "languages" in sent ? "both" : "languages" in sent ? "languages" : "language" in sent ? "language" : "neither";
      expect(shape, model).not.toBe("neither");
      expect(transcribeShape(model, shape)?.outcome, `${model} sent ${shape}`).toBe("accepted");
      expect(sent["model"]).toBe(model);
    }
  });

  it("no model is ever sent both fields: the server refuses that for every model (recorded)", () => {
    for (const model of Object.keys(TRANSCRIBE_MODELS)) {
      expect(transcribeShape(model, "both")?.outcome, model).toBe("error");
      const sent = transcriptionSettings(model);
      expect("language" in sent && "languages" in sent, model).toBe(false);
    }
  });

  it("the new models get their documented `languages`, not the old field the server only converts today", () => {
    expect(transcriptionSettings("gpt-transcribe")).toEqual({ model: "gpt-transcribe", languages: ["en"] });
    expect(transcriptionSettings("gpt-live-transcribe")).toEqual({ model: "gpt-live-transcribe", languages: ["en"] });
    // The precondition that makes this a choice and not a necessity: the old field is accepted too.
    expect(transcribeShape("gpt-transcribe", "language")?.outcome).toBe("accepted");
    expect(transcriptionSettings("gpt-4o-mini-transcribe")).toEqual({ model: "gpt-4o-mini-transcribe", language: "en" });
    expect(transcriptionSettings("gpt-realtime-whisper")).toEqual({ model: "gpt-realtime-whisper", language: "en" });
  });

  it("the session.update carries the chosen model, in the audio input's transcription and nowhere else", async () => {
    const { transport } = await fakeSession({}, {}, "gpt-realtime-whisper");
    const update = transport.sent[0]!;
    expect(update).toEqual(transcriptionSession("gpt-realtime-2.1-mini", "gpt-realtime-whisper"));
    const session = update["session"] as { model: string; audio: { input: { transcription: unknown } } };
    expect(session.model).toBe("gpt-realtime-2.1-mini");
    expect(session.audio.input.transcription).toEqual({ model: "gpt-realtime-whisper", language: "en" });
  });

  it("a model the table does not know is refused in code, before anything is sent", () => {
    expect(() => transcriptionSettings("gpt-4o-transcribe-diarize")).toThrow("not a known transcription model");
    expect(() => transcriptionSettings("toString")).toThrow("not a known transcription model");
  });

  // The failure path, with the real server's recorded answer: a session.update the server refuses
  // fails while CONNECTING, so the bar falls to whisper and says nothing was sent.
  it("a refused session.update (recorded: `languages` to the old model) fails as `connect`, and the bar uses whisper", async () => {
    class Misshapen extends FakeRealtimeTransport {
      override send(event: Record<string, unknown>): void {
        if (event["type"] === "session.update") {
          const input = (event["session"] as { audio: { input: { transcription: Record<string, unknown> } } }).audio.input;
          input.transcription = { model: "gpt-4o-mini-transcribe", languages: ["en"] };
        }
        super.send(event);
      }
    }
    const transport = new Misshapen();
    await expect(RealtimeSession.start(() => Promise.resolve(transport), "gpt-realtime-2.1-mini", "gpt-4o-mini-transcribe")).rejects.toMatchObject({
      phase: "connect",
      code: "invalid_parameter",
    });

    const unavailable: string[] = [];
    const press = new RealtimePress(
      () => RealtimeSession.start(() => Promise.resolve(new Misshapen()), "gpt-realtime-2.1-mini", "gpt-4o-mini-transcribe"),
      5_000,
      (code) => unavailable.push(code),
    );
    const whisper = new RecordingWhisper();
    const lines: string[] = [];
    const transcriber = new RealtimeTranscriber({ press: () => press, transcribeModel: "gpt-4o-mini-transcribe", local: whisper, notify: (l) => lines.push(l) });
    expect(await transcriber.transcribe(clip(SPEECH))).toBe("heard by whisper");
    expect(unavailable).toEqual(["invalid_parameter"]);
    expect(lines).toEqual([REALTIME_NOT_USED]);
  });

  it("the fake answers a model it has no recording for as the server answered one it does not offer", async () => {
    const transport = new FakeRealtimeTransport();
    const events: string[] = [];
    transport.onEvent((e) => events.push(`${e.type}:${String((e["error"] as { code?: string } | undefined)?.code)}`));
    transport.send({ type: "session.update", session: { audio: { input: { transcription: { model: "gpt-9-transcribe" } } } } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(events).toEqual(["error:invalid_parameter"]);
  });

  it("each model's completed event: duration usage for the new ones, tokens for the old, languages from gpt-transcribe alone", () => {
    expect(completedFor("gpt-transcribe", "hi")).toMatchObject({ usage: { type: "duration", seconds: 2 }, languages: [{ code: "en" }] });
    expect(completedFor("gpt-live-transcribe", "hi")).not.toHaveProperty("languages");
    expect(completedFor("gpt-4o-mini-transcribe", "hi")).toMatchObject({ usage: { type: "tokens" } });
  });
});

describe("a press: started at the hotkey, used by its instruction", () => {
  it("never rejects: a failed connection is null, and says why with a code", async () => {
    const unavailable: string[] = [];
    const { press } = fakePress({ connect: "bad_key" }, { unavailable });
    expect(await press.ready()).toBeNull();
    expect(unavailable).toEqual(["invalid_api_key"]);
  });

  it("a connection slower than the wait is null, and closed when it does arrive", async () => {
    let finish!: (session: RealtimeSession) => void;
    const transport = new FakeRealtimeTransport();
    const press = new RealtimePress(() => new Promise<RealtimeSession>((resolve) => (finish = resolve)), 10);
    expect(await press.ready()).toBeNull();
    finish(await RealtimeSession.start(() => Promise.resolve(transport), "m", "gpt-transcribe"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(transport.closedByApp).toBe(true);
  });

  it("closed before it connected: the session is closed on arrival and nobody gets it", async () => {
    const { press, transport } = fakePress();
    press.close();
    expect(await press.ready()).toBeNull();
    expect(transport.closedByApp).toBe(true);
  });

  it("the slot: a new press closes one left untaken; take() hands it over once", async () => {
    const transports: FakeRealtimeTransport[] = [];
    const slot = new RealtimeSlot(() => {
      const { press, transport } = fakePress();
      transports.push(transport);
      return press;
    });
    slot.begin();
    const first = slot.current()!;
    await first.ready();
    slot.begin(); // the first was never taken
    expect(transports[0]!.closedByApp).toBe(true);
    const second = slot.take();
    expect(second).not.toBeNull();
    expect(slot.take()).toBeNull();
    expect(slot.current()).toBeNull();
  });

  it("the slot with Realtime off begins nothing", () => {
    const slot = new RealtimeSlot(() => null);
    slot.begin();
    expect(slot.take()).toBeNull();
  });
});

describe("the planning client", () => {
  // The request text carries the current time to the minute ("Current time: …", core/llm/prompt.ts),
  // and two of these tests render it twice: once inside the client, once here to compare. A minute
  // turning over between the two failed the full suite once (2026-12-07, 11:4x PM, under load) and
  // passed alone 3 of 3. Date alone is frozen; timers stay real for the fake press.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-07T18:09:59.900Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const usage: LLMUsage[] = [];
  const client = (press: RealtimePress, chat: LLMClient = new RecordingChat()) =>
    new RealtimePlanningClient(press, chat, { model: "gpt-realtime-2.1-mini", onUsage: (u) => usage.push(u) });

  it("sends the chat client's request: same instructions, request text, picture and menu; text out; out of band", async () => {
    const { press, transport } = fakePress({ responses: [recorded("send").events] });
    const screen = { mime: "image/jpeg" as const, base64: "QUJD", width: 10, height: 10 };
    const context: CapturedContext = { ...NO_CONTEXT, selectedText: "hello team", screen };
    const previous: ActionLogEntry = { ts: "t", instruction: "earlier", tool: null, arguments: null, result: "ok", status: "answered" };

    await client(press).chooseTool("send hello to #social on Slack", context, [SEND_TOOL], previous);

    const create = transport.sent.find((e) => e["type"] === "response.create")!;
    const response = create["response"] as Record<string, unknown>;
    expect(response["conversation"]).toBe("none");
    expect(response["output_modalities"]).toEqual(["text"]);
    expect(response["instructions"]).toBe(CHOOSE_SYSTEM);
    expect((response["tools"] as { name: string }[]).map((t) => t.name)).toEqual(["sendMessage", PLAN_TOOL_NAME]);
    const content = (response["input"] as { content: Record<string, unknown>[] }[])[0]!.content;
    // The chat client's request text, then the Realtime closing (REALTIME_CLOSING, below).
    expect(content).toEqual([
      {
        type: "input_text",
        text:
          renderRequest("send hello to #social on Slack", context, previous, undefined, undefined, []) +
          REALTIME_CLOSING("send hello to #social on Slack"),
      },
      { type: "input_image", image_url: "data:image/jpeg;base64,QUJD" },
    ]);
    // Typed: no audio of any kind was sent.
    expect(transport.sentTypes()).toEqual(["session.update", "response.create"]);
  });

  // M37b fix (Sejal's live H1): the Realtime model answers what the request ENDS with — her
  // clipboard live, the screenshot in the reproduction. Literal strings, not REALTIME_CLOSING's
  // own output, so a change to the wording or the order has to be made here on purpose.
  it("the request text ENDS with the instruction again and the context line, after the clipboard", async () => {
    const { press, transport } = fakePress({ responses: [recorded("fact").events] });
    const context: CapturedContext = { ...NO_CONTEXT, selectedText: "Checklist note: the copied text stays on the clipboard." };

    await client(press).chooseTool("What is the capital of India?", context, [SEND_TOOL], null);

    const create = transport.sent.find((e) => e["type"] === "response.create")!;
    const text = ((create["response"] as { input: { content: { text?: string }[] }[] }).input[0]!.content[0]!.text)!;
    expect(text.startsWith(renderRequest("What is the capital of India?", context, null, undefined, undefined, []))).toBe(true);
    expect(text.indexOf("Checklist note")).toBeLessThan(text.lastIndexOf("Reply to this instruction"));
    expect(
      text.endsWith(
        "\n\nReply to this instruction: What is the capital of India?\n" +
          "The clipboard text, the screenshot and the earlier turns are context: use them only when the " +
          "instruction is about them. When it asks where something is on the screen, call pointAt. When " +
          "you answer in words, use one to three short sentences, with no small talk and no offer of more help.",
      ),
    ).toBe(true);
  });

  it("the chat client's request is unchanged: the closing is Realtime's alone", () => {
    expect(renderRequest("What is the capital of India?", NO_CONTEXT, null)).not.toContain("Reply to this instruction");
  });

  it("returns the recorded call, and reports the usage on the realtime model, for its purpose", async () => {
    usage.length = 0;
    const { press } = fakePress({ responses: [recorded("send").events] });
    const choice = await client(press).chooseTool("send hello", NO_CONTEXT, [SEND_TOOL], null, "retry");
    expect(choice).toMatchObject({ kind: "tool", name: "sendMessage" });
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ purpose: "retry", model: "gpt-realtime-2.1-mini", promptTokens: expect.any(Number) });
  });

  it("with no session (it never connected), the chat model plans, as before M37", async () => {
    const chat = new RecordingChat();
    const { press } = fakePress({ connect: "bad_key" });
    expect(await client(press, chat).chooseTool("hello", NO_CONTEXT, [], null)).toEqual({ kind: "none", text: "from the chat model" });
    expect(chat.chooseCalls).toEqual(["hello"]);
  });

  it("a session that fails during the request THROWS: nothing falls back, nothing is guessed", async () => {
    const chat = new RecordingChat();
    const { press } = fakePress({ responses: ["close"] });
    await expect(client(press, chat).chooseTool("hello", NO_CONTEXT, [], null)).rejects.toBeInstanceOf(RealtimeError);
    expect(chat.chooseCalls).toEqual([]);
  });

  it("summarize, rewrite and the chooser always go to the chat model", async () => {
    const chat = new RecordingChat();
    const { press, transport } = fakePress();
    expect(await client(press, chat).complete("system", "the notes")).toBe("completed by the chat model");
    expect(chat.completeCalls).toEqual(["the notes"]);
    await press.ready();
    expect(transport.sentTypes()).toEqual(["session.update"]);
  });

  it("a retry on the same press is asked fresh (out of band, the second response its own)", async () => {
    const two = withOutput(recorded("send"), {
      output: [
        { type: "function_call", name: "summarize", arguments: "{}" },
        { type: "function_call", name: "sendMessage", arguments: "{}" },
      ],
    });
    const { press, transport } = fakePress({ responses: [two, recorded("fact").events] });
    const planning = client(press);
    expect(await planning.chooseTool("a", NO_CONTEXT, [SEND_TOOL], null)).toMatchObject({ kind: "multiple" });
    expect(await planning.chooseTool("a again", NO_CONTEXT, [SEND_TOOL], null, "retry")).toMatchObject({ kind: "none" });
    expect(transport.sentTypes().filter((t) => t === "response.create")).toHaveLength(2);
  });
});

describe("the bar's transcriber: Realtime, with the computer's whisper behind it", () => {
  function setup(script: Parameters<typeof fakePress>[0], options: { whisper?: boolean; noPress?: boolean; transcribeModel?: string } = {}) {
    const transcribeModel = options.transcribeModel ?? "gpt-transcribe";
    const { press, transport } = fakePress(script, { transcribeModel });
    const whisper = new RecordingWhisper();
    const lines: string[] = [];
    const usage: LLMUsage[] = [];
    const transcriber = new RealtimeTranscriber({
      press: () => (options.noPress === true ? null : press),
      transcribeModel,
      local: options.whisper === false ? null : whisper,
      notify: (line) => lines.push(line),
      onUsage: (u) => usage.push(u),
    });
    return { press, transport, whisper, lines, usage, transcriber };
  }

  it("with a session: Realtime's words, whisper not run, nothing said, usage as `transcribe`", async () => {
    const { transcriber, whisper, lines, usage, transport } = setup({ transcript: "what does this chart say?" });
    expect(await transcriber.transcribe(clip(SPEECH))).toBe("what does this chart say?");
    expect(whisper.calls).toBe(0);
    expect(lines).toEqual([]);
    // M40: the default model, and its seconds of audio (no tokens) — before M40 a duration usage
    // read as "no usage", and the transcription left the log.
    expect(usage).toEqual([
      { purpose: "transcribe", model: "gpt-transcribe", promptTokens: 0, cachedTokens: 0, reasoningTokens: null, outputTokens: 0, audioSeconds: 2 },
    ]);
    expect(transport.sentTypes()).toEqual(["session.update", "input_audio_buffer.append", "input_audio_buffer.commit"]);
  });

  it("usage is labelled with the model the session hears with, not a fixed one (M40)", async () => {
    const { transcriber, usage } = setup({ transcript: "what time is it?" }, { transcribeModel: "gpt-4o-mini-transcribe" });
    await transcriber.transcribe(clip(SPEECH));
    expect(usage).toEqual([expect.objectContaining({ purpose: "transcribe", model: "gpt-4o-mini-transcribe", promptTokens: expect.any(Number) })]);
    expect(usage[0]).not.toHaveProperty("audioSeconds");
  });

  it("local voice chosen (no press): whisper, silently", async () => {
    const { transcriber, whisper, lines } = setup({}, { noPress: true });
    expect(await transcriber.transcribe(clip(SPEECH))).toBe("heard by whisper");
    expect(whisper.calls).toBe(1);
    expect(lines).toEqual([]);
  });

  it("never connected: whisper, and the bar says NOTHING WAS SENT", async () => {
    const { transcriber, whisper, lines, transport } = setup({ connect: "bad_key" });
    expect(await transcriber.transcribe(clip(SPEECH))).toBe("heard by whisper");
    expect(whisper.calls).toBe(1);
    expect(lines).toEqual([REALTIME_NOT_USED]);
    expect(transport.sentTypes()).toEqual(["session.update"]);
  });

  it("a recording it cannot read: whisper, nothing sent, and the press given up", async () => {
    const { transcriber, lines, transport, press } = setup({});
    expect(await transcriber.transcribe(clip(new Uint8Array([1, 2, 3])))).toBe("heard by whisper");
    expect(lines).toEqual([REALTIME_NOT_USED]);
    expect(transport.sentTypes()).toEqual(["session.update"]);
    expect(await press.ready()).toBeNull();
  });

  it("failed after the recording went: whisper, the bar says it REACHED OpenAI, and the press is given up (the chat model plans)", async () => {
    const { transcriber, whisper, lines, transport, press } = setup({ transcript: "fail" });
    expect(await transcriber.transcribe(clip(SPEECH))).toBe("heard by whisper");
    expect(whisper.calls).toBe(1);
    expect(lines).toEqual([REALTIME_SENT_FAILED]);
    expect(transport.sentTypes()).toContain("input_audio_buffer.commit");
    expect(await press.ready()).toBeNull();
  });

  it("the two lines say different things about what was sent", () => {
    expect(REALTIME_NOT_USED).toContain("Nothing was sent");
    expect(REALTIME_SENT_FAILED).toContain("did reach OpenAI");
    expect(REALTIME_SENT_FAILED).not.toContain("Nothing was sent");
  });

  it("no whisper to fall back on: the Realtime failure itself, in fixed words", async () => {
    const { transcriber, lines } = setup({ connect: "bad_key" }, { whisper: false });
    await expect(transcriber.transcribe(clip(SPEECH))).rejects.toThrow("OpenAI rejected your key. Check it in Settings, under Accounts.");
    expect(lines).toEqual([]);
  });

  // M47 F2: the first minute after signing in to Windows, as her log had it.
  it.each(["ENOTFOUND", "ECONNREFUSED", "timeout", "unreachable"])("no whisper and no internet (%s): says to check the connection", async (code) => {
    const press = new RealtimePress(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      throw new RealtimeError("connect", code);
    }, 1_000);
    const transcriber = new RealtimeTranscriber({ press: () => press, transcribeModel: "gpt-transcribe", local: null, notify: () => undefined });
    await expect(transcriber.transcribe(clip(SPEECH))).rejects.toThrow("I can't reach OpenAI. Check your internet connection, then try again.");
  });

  it("no answer in time at all is the same", async () => {
    const press = new RealtimePress(() => new Promise<RealtimeSession>(() => undefined), 5);
    const transcriber = new RealtimeTranscriber({ press: () => press, transcribeModel: "gpt-transcribe", local: null, notify: () => undefined });
    await expect(transcriber.transcribe(clip(SPEECH))).rejects.toThrow("I can't reach OpenAI.");
  });

  it("a connection that failed for another reason, or later on, isn't blamed on the internet", () => {
    expect(new RealtimeError("connect", "closed_1011").message).toBe("OpenAI Realtime failed while connecting (closed_1011).");
    expect(new RealtimeError("connect", "http_500").message).not.toContain("internet");
    expect(new RealtimeError("transcribe", "timeout").message).not.toContain("internet");
    expect(new RealtimeError("plan", "ECONNRESET").message).not.toContain("internet");
  });

  // F7: Sejal's "what is this?" came back from the model as Japanese, though English was asked for.
  describe("a line heard in another script is heard again by whisper (F7)", () => {
    it("the photo's line: whisper hears the recording, the bar says why, the press is KEPT", async () => {
      const { transcriber, whisper, lines, press } = setup({ transcript: "これは何ですか?" });
      expect(await transcriber.transcribe(clip(SPEECH))).toBe("heard by whisper");
      expect(whisper.calls).toBe(1);
      expect(lines).toEqual([REALTIME_NOT_ENGLISH]);
      // the transcription worked as a request: the realtime model still plans
      expect(await press.ready()).not.toBeNull();
    });

    it("half-translated is not trusted either", async () => {
      const { transcriber, whisper } = setup({ transcript: "what is これ" });
      expect(await transcriber.transcribe(clip(SPEECH))).toBe("heard by whisper");
      expect(whisper.calls).toBe(1);
    });

    it.each(["what is this?", "open the café menu", "", "123"])("%j is kept: whisper not run, nothing said", async (heard) => {
      const { transcriber, whisper, lines } = setup({ transcript: heard });
      expect(await transcriber.transcribe(clip(SPEECH))).toBe(heard);
      expect(whisper.calls).toBe(0);
      expect(lines).toEqual([]);
    });

    it("no whisper: asks to say it again, and never returns the foreign line", async () => {
      const { transcriber, lines } = setup({ transcript: "これは何ですか?" }, { whisper: false });
      await expect(transcriber.transcribe(clip(SPEECH))).rejects.toThrow(REALTIME_NOT_ENGLISH_NO_WHISPER);
      expect(lines).toEqual([]);
    });

    it("whisper failing while it hears it again: whisper's error, run once, the press kept, no 'reached OpenAI' line", async () => {
      const { press } = fakePress({ transcript: "これは何ですか?" });
      let calls = 0;
      const broken: Transcriber = {
        async transcribe(): Promise<string> {
          await Promise.resolve();
          calls += 1;
          throw new Error("whisper-cli exited 1");
        },
      };
      const lines: string[] = [];
      const transcriber = new RealtimeTranscriber({ press: () => press, transcribeModel: "gpt-transcribe", local: broken, notify: (l) => lines.push(l) });
      await expect(transcriber.transcribe(clip(SPEECH))).rejects.toThrow("whisper-cli exited 1");
      expect(calls).toBe(1);
      expect(lines).toEqual([REALTIME_NOT_ENGLISH]);
      expect(await press.ready()).not.toBeNull();
    });

    it("the log says what happened, in order, without the words", async () => {
      const { press } = fakePress({ transcript: "これは何ですか?" });
      const log: string[] = [];
      const transcriber = new RealtimeTranscriber({
        press: () => press,
        transcribeModel: "gpt-transcribe",
        local: new RecordingWhisper(),
        notify: () => undefined,
        log: (line) => log.push(line),
      });
      await transcriber.transcribe(clip(SPEECH));
      expect(log).toEqual([
        "[voice] heard by gpt-transcribe (sent at Enter): 8 chars, other",
        "[voice] not English: whisper hears it again",
        "[voice] heard by whisper: 16 chars, latin",
      ]);
    });

    it("the bar's lines differ from the failure lines, and say nothing about what was sent", () => {
      expect(REALTIME_NOT_ENGLISH).toContain("another language");
      expect(REALTIME_NOT_ENGLISH).not.toBe(REALTIME_SENT_FAILED);
      expect(REALTIME_NOT_ENGLISH_NO_WHISPER).toContain("say it again");
    });
  });

  // F7: the next line heard in the wrong language must name the path that heard it.
  describe("the log names which path heard each line, never its words (F7)", () => {
    function logged(script: Parameters<typeof fakePress>[0], options: { noPress?: boolean; transcribeModel?: string } = {}) {
      const transcribeModel = options.transcribeModel ?? "gpt-transcribe";
      const { press } = fakePress(script, { transcribeModel });
      const log: string[] = [];
      const transcriber = new RealtimeTranscriber({
        press: () => (options.noPress === true ? null : press),
        transcribeModel,
        local: new RecordingWhisper(),
        notify: () => undefined,
        log: (line) => log.push(line),
      });
      return { transcriber, log };
    }

    it("heard by Realtime: the model, the length and the script", async () => {
      const { transcriber, log } = logged({ transcript: "what does this chart say?" });
      await transcriber.transcribe(clip(SPEECH));
      expect(log).toEqual(["[voice] heard by gpt-transcribe (sent at Enter): 25 chars, latin"]);
    });

    it("names whichever model LLM_TRANSCRIBE_MODEL chose, not a fixed one (M40)", async () => {
      const { transcriber, log } = logged({ transcript: "what does this chart say?" }, { transcribeModel: "gpt-realtime-whisper" });
      await transcriber.transcribe(clip(SPEECH));
      expect(log).toEqual(["[voice] heard by gpt-realtime-whisper (sent at Enter): 25 chars, latin"]);
    });

    it("heard by whisper (local voice chosen): says whisper", async () => {
      const { transcriber, log } = logged({}, { noPress: true });
      await transcriber.transcribe(clip(SPEECH));
      expect(log).toEqual(["[voice] heard by whisper: 16 chars, latin"]);
    });

    it("Realtime failed after sending: the failure, then whisper's line", async () => {
      const { transcriber, log } = logged({ transcript: "fail" });
      await transcriber.transcribe(clip(SPEECH));
      expect(log).toEqual([
        "[realtime] transcription failed (audio_unintelligible): used whisper",
        "[voice] heard by whisper: 16 chars, latin",
      ]);
    });

    it("no line holds the words heard", async () => {
      const { transcriber, log } = logged({ transcript: "post the launch plan to #secret" });
      await transcriber.transcribe(clip(SPEECH));
      expect(log.join("\n")).not.toMatch(/launch|secret/);
    });
  });

  it("local voice chosen and no whisper: says how to fix it", async () => {
    const { transcriber } = setup({}, { whisper: false, noPress: true });
    await expect(transcriber.transcribe(clip(SPEECH))).rejects.toThrow(LOCAL_VOICE_MISSING);
  });
});
