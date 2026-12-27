import { RealtimeError, type RealtimePhase } from "../../errors.ts";
import type { RealtimeUsageBlock } from "../usage.ts";
import type { RealtimeResponse } from "./parseResponse.ts";
import { appendEvents, audioEvents, CLEAR_EVENT, COMMIT_EVENT, transcriptionSession, type RealtimeEvent, type RealtimeTransport } from "./protocol.ts";

// One Realtime connection, for one press of the hotkey (M37b). Request and answer, one at a
// time: the app never has two things in flight on a session, so each wait is for the next
// matching event, and anything that goes wrong fails it.
//
// ANY failure ends the session for good (`broken`): an `error` event, the socket closing, or a
// wait running out. After a timeout in particular, a late `response.done` could otherwise arrive
// during the NEXT request and be taken as its answer.

export const CONNECT_TIMEOUT_MS = 5_000;
export const TRANSCRIBE_TIMEOUT_MS = 15_000;
export const PLAN_TIMEOUT_MS = 30_000;

const TRANSCRIBED = "conversation.item.input_audio_transcription.completed";
const TRANSCRIBE_FAILED = "conversation.item.input_audio_transcription.failed";
const isTranscribed = (e: RealtimeEvent): boolean => e.type === TRANSCRIBED || e.type === TRANSCRIBE_FAILED;

interface Waiter {
  phase: RealtimePhase;
  match: (event: RealtimeEvent) => boolean;
  resolve: (event: RealtimeEvent) => void;
  reject: (error: RealtimeError) => void;
}

// The API's error code from an `error` event (or a failed transcription's `error`), never its
// message — recon found a wrong key's message quoting the key.
function codeOf(event: RealtimeEvent): string {
  const error = event["error"] as { code?: unknown; type?: unknown } | undefined;
  const code = error?.code ?? error?.type;
  return typeof code === "string" && code.length > 0 ? code : "error";
}

export interface RealtimeSessionTimeouts {
  connectMs?: number;
  transcribeMs?: number;
  planMs?: number;
}

export class RealtimeSession {
  private waiter: Waiter | null = null;
  private broken: RealtimeError | null = null;
  private closed = false;
  private readonly timeouts: Required<RealtimeSessionTimeouts>;

  private constructor(
    private readonly transport: RealtimeTransport,
    timeouts: RealtimeSessionTimeouts,
  ) {
    this.timeouts = {
      connectMs: timeouts.connectMs ?? CONNECT_TIMEOUT_MS,
      transcribeMs: timeouts.transcribeMs ?? TRANSCRIBE_TIMEOUT_MS,
      planMs: timeouts.planMs ?? PLAN_TIMEOUT_MS,
    };
    transport.onEvent((event) => this.receive(event));
    transport.onClose((info) => this.lost(info.code));
  }

  // Open the socket and set it up to transcribe. Throws a `connect` RealtimeError — including
  // for a wrong key, which opens and then fails. Nothing of the user's is sent here.
  // `transcribeModel` (M40) is what hears the recording; `model` plans.
  static async start(
    open: () => Promise<RealtimeTransport>,
    model: string,
    transcribeModel: string,
    timeouts: RealtimeSessionTimeouts = {},
    // M41e. The vocabulary for this press, or null. Sent only where the model takes it.
    transcribePrompt: string | null = null,
  ): Promise<RealtimeSession> {
    let transport: RealtimeTransport;
    try {
      transport = await open();
    } catch (error) {
      throw error instanceof RealtimeError ? error : new RealtimeError("connect", "unreachable");
    }
    const session = new RealtimeSession(transport, timeouts);
    try {
      await session.setUp(model, transcribeModel, transcribePrompt);
    } catch (error) {
      session.close();
      throw error;
    }
    return session;
  }

  // The settings of a press, sent when it opens, and again when a press takes a connection that was kept ready (spare.ts).
  async setUp(model: string, transcribeModel: string, transcribePrompt: string | null, withinMs: number = this.timeouts.connectMs): Promise<void> {
    await this.request("connect", [transcriptionSession(model, transcribeModel, transcribePrompt)], (e) => e.type === "session.updated", withinMs);
  }

  // Nothing has failed on it, and nobody has closed it.
  get usable(): boolean {
    return this.broken === null && !this.closed;
  }

  // Send the recording and wait for its words. "" when nothing was said. `usage` is tokens for the
  // older models and seconds of audio for the new ones (M40b).
  async transcribe(pcm: Int16Array): Promise<{ text: string; usage: RealtimeUsageBlock | undefined }> {
    return this.heard(await this.request("transcribe", audioEvents(pcm), isTranscribed, this.timeouts.transcribeMs));
  }

  private heard(done: RealtimeEvent): { text: string; usage: RealtimeUsageBlock | undefined } {
    if (done.type === TRANSCRIBE_FAILED) throw this.fail(new RealtimeError("transcribe", codeOf(done)));
    const transcript = done["transcript"];
    return {
      text: typeof transcript === "string" ? transcript : "",
      usage: done["usage"] as RealtimeUsageBlock | undefined,
    };
  }

  // M41c. Part of a recording, sent as it is spoken. Sends only: nothing answers an append, so
  // nothing waits (the one-waiter rule is untouched). A send that throws breaks the session, so
  // the commit at Enter fails and the recording goes to whisper, saying it reached OpenAI. Ignored
  // once the session is broken or closed.
  append(pcm: Int16Array): void {
    if (this.broken !== null || this.closed || pcm.length === 0) return;
    try {
      for (const event of appendEvents(pcm)) this.transport.send(event);
    } catch {
      this.fail(new RealtimeError("transcribe", "send_failed"));
    }
  }

  // M41c. Enter, for a streamed recording: everything was already appended, so only the commit
  // goes, and the words are waited for as `transcribe` waits for them.
  async commitAndWait(): Promise<{ text: string; usage: RealtimeUsageBlock | undefined }> {
    return this.heard(await this.request("transcribe", [{ ...COMMIT_EVENT }], isTranscribed, this.timeouts.transcribeMs));
  }

  // M41c. A streamed recording cancelled (typing over it, Escape): what was appended and not
  // committed is dropped. Best effort: a broken or closed session has nothing left to drop.
  clear(): void {
    if (this.broken !== null || this.closed) return;
    try {
      this.transport.send({ ...CLEAR_EVENT });
    } catch {
      this.fail(new RealtimeError("transcribe", "send_failed"));
    }
  }

  // Ask for one response and wait for it to finish. `timeoutMs` (M41f): dictation's cleanup waits
  // far less than a plan, and a wait that runs out breaks the session as any other does.
  async respond(create: Record<string, unknown>, timeoutMs: number = this.timeouts.planMs): Promise<RealtimeResponse> {
    const done = await this.request("plan", [create], (e) => e.type === "response.done", timeoutMs);
    return (done["response"] ?? {}) as RealtimeResponse;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.lost(null);
    try {
      this.transport.close();
    } catch {
      // Closing is best effort; the session is unusable either way.
    }
  }

  private request(
    phase: RealtimePhase,
    events: Record<string, unknown>[],
    match: (event: RealtimeEvent) => boolean,
    timeoutMs: number,
  ): Promise<RealtimeEvent> {
    if (this.broken !== null) return Promise.reject(new RealtimeError(phase, this.broken.code));
    if (this.closed) return Promise.reject(new RealtimeError(phase, "closed"));
    return new Promise<RealtimeEvent>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiter === waiter) this.waiter = null;
        reject(this.fail(new RealtimeError(phase, "timeout")));
      }, timeoutMs);
      const waiter: Waiter = {
        phase,
        match,
        resolve: (event) => {
          clearTimeout(timer);
          resolve(event);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      // Waiting BEFORE sending: an answer can never arrive ahead of its waiter.
      this.waiter = waiter;
      try {
        for (const event of events) this.transport.send(event);
      } catch {
        this.waiter = null;
        waiter.reject(this.fail(new RealtimeError(phase, "send_failed")));
      }
    });
  }

  private receive(event: RealtimeEvent): void {
    const waiter = this.waiter;
    if (event.type === "error") {
      const error = this.fail(new RealtimeError(waiter?.phase ?? "connect", codeOf(event)));
      if (waiter !== null) {
        this.waiter = null;
        waiter.reject(error);
      }
      return;
    }
    if (waiter !== null && waiter.match(event)) {
      this.waiter = null;
      waiter.resolve(event);
    }
  }

  // The socket closed (code), or the app closed it (null).
  private lost(code: number | null): void {
    const waiter = this.waiter;
    this.waiter = null;
    this.closed = true;
    const error = this.fail(new RealtimeError(waiter?.phase ?? "connect", code === null ? "closed" : `closed_${code}`));
    waiter?.reject(error);
  }

  // The first failure is the one remembered.
  private fail(error: RealtimeError): RealtimeError {
    if (this.broken === null) this.broken = error;
    return error;
  }
}
