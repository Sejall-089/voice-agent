import { RealtimeError } from "../../errors.ts";
import type { RealtimeSession } from "./session.ts";
import { RealtimeStream } from "./stream.ts";

// One press of the hotkey's Realtime session (M37b), started when the bar opens and used by the
// instruction that press produces: first to transcribe (if it was spoken), then to plan.
//
// Shaped like M36's `ScreenshotSlot` (core/screen/screenshot.ts): started at the press, in
// parallel with the microphone warming up and the screenshot, awaited only when needed, and it
// NEVER REJECTS — a press whose connection failed, timed out, or was given up on answers null,
// and the caller uses the computer's own voice and the chat client instead.

export interface RealtimePressOptions {
  // M41c, "Send while I speak": the recording is streamed to the session as it is spoken.
  stream?: boolean;
  // Called once, when a press that had a connection is over (spare.ts).
  onOver?: () => void;
}

export class RealtimePress {
  private session: RealtimeSession | null = null;
  private ended = false;
  private why: string | null = null;
  private readonly ready_: Promise<RealtimeSession | null>;
  // M41c. The recording as it is spoken, when "Send while I speak" is on; null otherwise.
  readonly stream: RealtimeStream | null;

  constructor(
    start: () => Promise<RealtimeSession>,
    // How long the instruction will wait for the connection, counted from the press.
    timeoutMs: number,
    // Told why a connection was not made: a code, never a message.
    onUnavailable: (code: string) => void = () => undefined,
    private readonly options: RealtimePressOptions = {},
  ) {
    const stream = options.stream === true ? new RealtimeStream() : null;
    this.stream = stream;
    this.ready_ = new Promise<RealtimeSession | null>((resolve) => {
      let settled = false;
      const settle = (session: RealtimeSession | null, code?: string): void => {
        if (settled) {
          // Arrived after the wait was over: nobody will use it.
          session?.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (session !== null && this.ended) {
          session.close();
          stream?.unavailable();
          resolve(null);
          return;
        }
        if (session === null && code !== undefined) {
          this.why = code;
          onUnavailable(code);
        }
        this.session = session;
        // M41c. The kept chunks go now, BEFORE `ready()` answers anyone.
        if (session === null) stream?.unavailable();
        else stream?.attach(session);
        resolve(session);
      };
      const timer = setTimeout(() => settle(null, "timeout"), timeoutMs);
      let started: Promise<RealtimeSession>;
      try {
        started = start();
      } catch (error) {
        settle(null, error instanceof RealtimeError ? error.code : "error");
        return;
      }
      started.then(
        (session) => settle(session),
        (error: unknown) => settle(null, error instanceof RealtimeError ? error.code : "error"),
      );
    });
  }

  // The session, or null if there is none to use (failed, timed out, given up on, closed).
  async ready(): Promise<RealtimeSession | null> {
    const session = await this.ready_;
    return this.ended ? null : session;
  }

  // Why there was never a connection: a code, or null when there was one, or none was waited for.
  whyNot(): string | null {
    return this.why;
  }

  // Stop using it: a step failed, so the rest of this instruction goes the local way.
  fail(): void {
    this.close();
  }

  // Done with it. Closing a press that never connected, or closing twice, is harmless.
  close(): void {
    if (this.ended) return;
    this.ended = true;
    // An uncommitted recording is cleared before the socket goes (Escape mid-speech, M41c); after
    // Enter the stream has ended and this sends nothing.
    this.stream?.cancel();
    const had = this.session !== null;
    this.session?.close();
    this.session = null;
    if (had) this.options.onOver?.();
  }
}

// Holds the one press that has not been taken by an instruction yet. A new press replaces (and
// closes) one left untaken; `take()` hands it over and empties the slot. `start` returns null
// when Realtime is not to be used for this press (local voice chosen, no key, not OpenAI).
export class RealtimeSlot {
  private press: RealtimePress | null = null;

  constructor(private readonly start: () => RealtimePress | null) {}

  begin(): void {
    this.press?.close();
    this.press = this.start();
  }

  current(): RealtimePress | null {
    return this.press;
  }

  take(): RealtimePress | null {
    const press = this.press;
    this.press = null;
    return press;
  }
}
