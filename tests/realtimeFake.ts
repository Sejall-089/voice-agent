import { readFileSync } from "node:fs";
import type { RealtimeEvent, RealtimeTransport } from "../src/core/llm/realtime/protocol.ts";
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

  constructor(private readonly script: FakeScript = {}) {}

  send(event: Record<string, unknown>): void {
    if (this.closed) throw new Error("socket is closed");
    this.sent.push(event);
    const type = String(event["type"]);
    if (type === "session.update") this.answerUpdate();
    if (type === "input_audio_buffer.commit") this.answerCommit();
    if (type === "response.create") this.answerResponse();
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

  private answerUpdate(): void {
    const connect = this.script.connect ?? "ok";
    if (connect === "silent") return;
    if (connect === "bad_key") {
      const { first_event, close } = badKeyShape();
      this.later([first_event], () => this.drop(close.code, close.reason));
      return;
    }
    this.later([{ type: "session.updated", session: { type: "realtime" } }]);
  }

  private answerCommit(): void {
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
    const heard = recorded("fact").transcript;
    this.later([...committed, { ...heard, transcript }]);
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

// A session over a fake, started the way the app starts one.
export async function fakeSession(
  script: FakeScript = {},
  timeouts: RealtimeSessionTimeouts = {},
): Promise<{ session: RealtimeSession; transport: FakeRealtimeTransport }> {
  const transport = new FakeRealtimeTransport(script);
  const session = await RealtimeSession.start(() => Promise.resolve(transport), "gpt-realtime-2.1-mini", timeouts);
  return { session, transport };
}

// A press over a fake: what the hotkey begins and an instruction takes.
export function fakePress(
  script: FakeScript = {},
  options: { timeoutMs?: number; timeouts?: RealtimeSessionTimeouts; unavailable?: string[] } = {},
): { press: RealtimePress; transport: FakeRealtimeTransport } {
  const transport = new FakeRealtimeTransport(script);
  const press = new RealtimePress(
    () => RealtimeSession.start(() => Promise.resolve(transport), "gpt-realtime-2.1-mini", options.timeouts ?? {}),
    options.timeoutMs ?? 5_000,
    (code) => options.unavailable?.push(code),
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
