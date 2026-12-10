import { readFileSync } from "node:fs";
import type { RealtimeEvent, RealtimeTransport } from "../src/core/llm/realtime/protocol.ts";
import { TRANSCRIBE_DEFAULT_MODEL } from "../src/core/llm/modelSettings.ts";
import { RealtimePress } from "../src/core/llm/realtime/press.ts";
import { RealtimeSession, type RealtimeSessionTimeouts } from "../src/core/llm/realtime/session.ts";

// A Realtime socket for tests (M37b), built from what the REAL one sent. Every event it emits is
// taken from tests/fixtures/realtime/ — recorded by scripts/realtime-recon.ts against the live API
// (M37a and M37b) — or, where a shape could not be provoked live, written from OpenAI's own event
// reference and marked so below. Nothing here is more lenient than the real thing:
//
//   - it is ASYNC: every reply arrives on a later tick, one event per tick, as a socket's would
//     (CLAUDE.md M16.11: a synchronous fake cannot test ordering);
//   - a wrong key OPENS and then fails with an `error` event and a close (code 3000), as the
//     recon found, not with a refused handshake;
//   - it records everything sent to it, so a test can say what was NOT sent.

const FIXTURES = new URL("./fixtures/realtime/", import.meta.url);

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(name, FIXTURES), "utf8"));
}

export interface RecordedResponse {
  transcript: RealtimeEvent;
  events: RealtimeEvent[];
}

// The recorded out-of-band response for one M37a/M37b case: error, font, chart, rewrite, send, fact.
export function recorded(caseKey: string): RecordedResponse {
  return fixture(`oob-${caseKey}.json`) as RecordedResponse;
}

const shapes = (): Record<string, unknown> => fixture("failure-shapes.json") as Record<string, unknown>;

export function cancelledResponseDone(): RealtimeEvent {
  return shapes()["cancelled_response_done"] as RealtimeEvent;
}

export function badKeyShape(): { first_event: RealtimeEvent; close: { code: number; reason: string } } {
  return shapes()["bad_key"] as { first_event: RealtimeEvent; close: { code: number; reason: string } };
}

// NOT RECORDED: a failed transcription could not be provoked live (silence transcribes to "").
// Written from OpenAI's Realtime event reference for
// `conversation.item.input_audio_transcription.failed`.
export const TRANSCRIPTION_FAILED_EVENT: RealtimeEvent = {
  type: "conversation.item.input_audio_transcription.failed",
  item_id: "item_fake",
  content_index: 0,
  error: { type: "transcription_error", code: "audio_unintelligible", message: "Audio could not be transcribed.", param: null },
};

// M40. How the real server answered a `session.update` for each transcription model and language
// field, recorded by scripts/transcribe-models-recon.ts --save-fixtures (free: no audio). The fake
// answers from this table and from nothing else: a model or shape it has no recording for is
// refused, as the real server refuses a model it does not take, so the fake is never the more
// lenient of the two.
type UpdateShape = "languages" | "language" | "both" | "neither";
interface RecordedUpdate {
  outcome: "accepted" | "error";
  event: RealtimeEvent;
}
export function transcribeShape(model: string, shape: UpdateShape): RecordedUpdate | undefined {
  const table = fixture("transcribe-shapes.json") as { shapes: Record<string, RecordedUpdate> };
  return table.shapes[`${model} | ${shape}`];
}
const shapeOf = (transcription: Record<string, unknown>): UpdateShape => {
  const one = "language" in transcription;
  const many = "languages" in transcription;
  return one && many ? "both" : many ? "languages" : one ? "language" : "neither";
};
// M41b's free probe (2026-12-10, docs/M41-plan.md): the models that echoed `transcription.prompt`
// back. gpt-realtime-whisper refused it with `invalid_value` on the param below. The code and the
// param were recorded; the message was not (the recon prints no API text), so it is written here.
const PROMPT_ACCEPTED_BY: readonly string[] = ["gpt-transcribe", "gpt-live-transcribe", "gpt-4o-mini-transcribe"];
export const PROMPT_REFUSED_EVENT: RealtimeEvent = {
  type: "error",
  error: { type: "invalid_request_error", code: "invalid_value", message: "(not recorded)", param: "session.audio.input.transcription.prompt" },
};

// What the real server said for a transcription model it does not offer this key
// (gpt-4o-transcribe-diarize, recorded): the fake says it for any model it has no recording of.
const UNKNOWN_MODEL_ERROR = (): RealtimeEvent => transcribeShape("gpt-4o-transcribe-diarize", "neither")!.event;

// The completed event per transcription model. gpt-4o-mini-transcribe's is the M37a recording
// (usage in tokens). NOT RECORDED WHOLE for the newer models: M40b's paid recon kept each event's
// transcript, usage and detected languages, not the event itself, so their event is the recorded
// one with those two fields replaced by what M40b recorded: usage `{"type":"duration","seconds":N}`
// for all three, and `languages: [{"code":"en"}]` from gpt-transcribe alone (the streaming models
// returned none).
export function completedFor(model: string, transcript: string): RealtimeEvent {
  const heard = { ...recorded("fact").transcript, transcript };
  if (model === "gpt-4o-mini-transcribe") return heard;
  const event: RealtimeEvent = { ...heard, usage: { type: "duration", seconds: 2 } };
  if (model === "gpt-transcribe") event["languages"] = [{ code: "en" }];
  return event;
}

// M41c. NOT RECORDED: a commit with nothing appended could not be provoked by the recons (the app
// never sends one). Written from OpenAI's Realtime reference: the server refuses an empty buffer
// with an `error` event, code `input_audio_buffer_commit_empty`. The fake refuses one too, so a
// stream that loses its audio cannot pass against it.
export const COMMIT_EMPTY_EVENT: RealtimeEvent = {
  type: "error",
  error: { type: "invalid_request_error", code: "input_audio_buffer_commit_empty", message: "Error committing input audio buffer: buffer too small.", param: null },
};
// M41c. NOT RECORDED either: the reference's reply to `input_audio_buffer.clear`.
export const CLEARED_EVENT: RealtimeEvent = { type: "input_audio_buffer.cleared" };

export type ResponseScript = RealtimeEvent[] | "close" | "silent";

export interface FakeScript {
  // On `session.update`: answer it, fail as a wrong key does, or say nothing.
  connect?: "ok" | "bad_key" | "silent";
  // On `input_audio_buffer.commit`: the words heard, a failure, or nothing.
  transcript?: string | "fail" | "silent" | "close";
  // One per `response.create`, in order: the events to send back (a recording's `events`).
  responses?: ResponseScript[];
}

export class FakeRealtimeTransport implements RealtimeTransport {
  public readonly sent: Record<string, unknown>[] = [];
  public closed = false;
  public closedByApp = false;
  private readonly eventListeners: ((event: RealtimeEvent) => void)[] = [];
  private readonly closeListeners: ((info: { code: number; reason: string }) => void)[] = [];
  private responseIndex = 0;
  // The transcription model the last accepted session.update named.
  private transcribeModel = TRANSCRIBE_DEFAULT_MODEL;

  constructor(private readonly script: FakeScript = {}) {}

  // M41c. The audio appended since the last commit or clear, as the server's buffer holds it.
  private buffer: Int16Array[] = [];
  // Every committed buffer, in order: what the server actually transcribed.
  public readonly committedAudio: Int16Array[] = [];
  // Set to make the next send throw, as a socket that died mid-stream does.
  public failSends = false;

  send(event: Record<string, unknown>): void {
    if (this.closed) throw new Error("socket is closed");
    if (this.failSends) throw new Error("socket write failed");
    this.sent.push(event);
    const type = String(event["type"]);
    if (type === "session.update") this.answerUpdate(event);
    if (type === "input_audio_buffer.append") this.buffer.push(decodePcm(String(event["audio"])));
    if (type === "input_audio_buffer.clear") {
      this.buffer = [];
      this.later([CLEARED_EVENT]);
    }
    if (type === "input_audio_buffer.commit") this.answerCommit();
    if (type === "response.create") this.answerResponse();
  }

  // M41c. Every append's audio since the socket opened, joined: what was sent, committed or not.
  appendedAudio(): Int16Array {
    return joinPcm(this.sent.filter((e) => e["type"] === "input_audio_buffer.append").map((e) => decodePcm(String(e["audio"]))));
  }

  onEvent(listener: (event: RealtimeEvent) => void): void {
    this.eventListeners.push(listener);
  }

  onClose(listener: (info: { code: number; reason: string }) => void): void {
    this.closeListeners.push(listener);
  }

  close(): void {
    this.closedByApp = true;
    this.drop(1000, "");
  }

  // The types of everything sent, in order.
  sentTypes(): string[] {
    return this.sent.map((event) => String(event["type"]));
  }

  private answerUpdate(update: Record<string, unknown>): void {
    const connect = this.script.connect ?? "ok";
    if (connect === "silent") return;
    if (connect === "bad_key") {
      const { first_event, close } = badKeyShape();
      this.later([first_event], () => this.drop(close.code, close.reason));
      return;
    }
    // M40: the transcription settings are answered as the real server answered them.
    const session = update["session"] as { audio?: { input?: { transcription?: Record<string, unknown> } } } | undefined;
    const transcription = session?.audio?.input?.transcription ?? {};
    const model = String(transcription["model"]);
    // M41e. A `prompt` is answered from M41b's probe, kept HERE and not read from the app's
    // TRANSCRIBE_MODELS, so the fake cannot agree with a wrong table.
    if ("prompt" in transcription && !PROMPT_ACCEPTED_BY.includes(model)) {
      this.later([PROMPT_REFUSED_EVENT]);
      return;
    }
    const answer = transcribeShape(model, shapeOf(transcription));
    if (answer === undefined) {
      this.later([UNKNOWN_MODEL_ERROR()]);
      return;
    }
    if (answer.outcome === "accepted") this.transcribeModel = model;
    this.later([answer.event]);
  }

  private answerCommit(): void {
    const audio = joinPcm(this.buffer);
    this.buffer = [];
    if (audio.length === 0) {
      this.later([COMMIT_EMPTY_EVENT]);
      return;
    }
    this.committedAudio.push(audio);
    const transcript = this.script.transcript ?? "what's the capital of France?";
    if (transcript === "silent") return;
    if (transcript === "close") {
      this.later([], () => this.drop(1006, ""));
      return;
    }
    const committed: RealtimeEvent[] = [
      { type: "input_audio_buffer.committed", item_id: "item_fake" },
      { type: "conversation.item.added", item: { id: "item_fake", type: "message" } },
    ];
    if (transcript === "fail") {
      this.later([...committed, TRANSCRIPTION_FAILED_EVENT]);
      return;
    }
    this.later([...committed, completedFor(this.transcribeModel, transcript)]);
  }

  private answerResponse(): void {
    const scripted = this.script.responses?.[this.responseIndex];
    this.responseIndex += 1;
    if (scripted === undefined || scripted === "silent") return;
    if (scripted === "close") {
      this.later([{ type: "response.created", response: { status: "in_progress" } }], () => this.drop(1006, ""));
      return;
    }
    this.later(scripted);
  }

  // Each event on its own later tick, then `after`.
  private later(events: RealtimeEvent[], after?: () => void): void {
    let at = 0;
    for (const event of events) {
      at += 1;
      setTimeout(() => {
        if (!this.closed) for (const listener of this.eventListeners) listener(event);
      }, at);
    }
    if (after !== undefined) setTimeout(after, at + 1);
  }

  private drop(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.closeListeners) listener({ code, reason });
  }
}

function decodePcm(base64: string): Int16Array {
  const bytes = Buffer.from(base64, "base64");
  const out = new Int16Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = bytes.readInt16LE(i * 2);
  return out;
}

export function joinPcm(parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// A session over a fake, started the way the app starts one: by default with the app's default
// transcription model (M40).
export async function fakeSession(
  script: FakeScript = {},
  timeouts: RealtimeSessionTimeouts = {},
  transcribeModel: string = TRANSCRIBE_DEFAULT_MODEL,
  // M41e: the vocabulary, as the app passes it.
  transcribePrompt: string | null = null,
): Promise<{ session: RealtimeSession; transport: FakeRealtimeTransport }> {
  const transport = new FakeRealtimeTransport(script);
  const session = await RealtimeSession.start(() => Promise.resolve(transport), "gpt-realtime-2.1-mini", transcribeModel, timeouts, transcribePrompt);
  return { session, transport };
}

// A press over a fake: what the hotkey begins and an instruction takes.
export function fakePress(
  script: FakeScript = {},
  options: {
    timeoutMs?: number;
    timeouts?: RealtimeSessionTimeouts;
    unavailable?: string[];
    transcribeModel?: string;
    // M41c: "Send while I speak".
    stream?: boolean;
    // M41c: how long the socket takes to open, so chunks can arrive before it (the app's ~1.2 s).
    connectDelayMs?: number;
  } = {},
): { press: RealtimePress; transport: FakeRealtimeTransport } {
  const transport = new FakeRealtimeTransport(script);
  const open = (): Promise<FakeRealtimeTransport> =>
    options.connectDelayMs === undefined
      ? Promise.resolve(transport)
      : new Promise((resolve) => setTimeout(() => resolve(transport), options.connectDelayMs));
  const press = new RealtimePress(
    () => RealtimeSession.start(open, "gpt-realtime-2.1-mini", options.transcribeModel ?? TRANSCRIBE_DEFAULT_MODEL, options.timeouts ?? {}),
    options.timeoutMs ?? 5_000,
    (code) => options.unavailable?.push(code),
    { stream: options.stream === true },
  );
  return { press, transport };
}

// The `response.done` of a recording, for parse tests.
export function responseOf(recording: RecordedResponse): Record<string, unknown> {
  const done = recording.events.find((event) => event.type === "response.done");
  if (done === undefined) throw new Error("the recording has no response.done");
  return done["response"] as Record<string, unknown>;
}

// A recorded response with its `response.done` output replaced: for shapes no live case
// produced (two calls, a plan, an incomplete response). Every other event is the recording's.
export function withOutput(recording: RecordedResponse, response: Record<string, unknown>): RealtimeEvent[] {
  return recording.events.map((event) =>
    event.type === "response.done" ? { ...event, response: { ...(event["response"] as object), ...response } } : event,
  );
}
