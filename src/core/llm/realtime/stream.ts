import { RealtimeError } from "../../errors.ts";
import type { RealtimeUsageBlock } from "../usage.ts";
import { REALTIME_SAMPLE_RATE } from "./protocol.ts";
import { StreamResampler } from "./resample.ts";
import type { RealtimeSession } from "./session.ts";

// M41c, "Send while I speak". The bar's recording, sent to the press's Realtime session AS IT IS
// SPOKEN instead of all at Enter. Owned by the press (press.ts), which hands it the session the
// moment there is one.
//
// THE ORDER IS THE WHOLE JOB. The socket takes about 1.2 s to open, and the microphone starts
// sooner, so the first chunks arrive with no session to send them to. They are kept, in order,
// and sent the moment the session is attached, before any chunk that arrives after. Everything is
// synchronous between `attach` and the next `append`, so nothing can slip in between.
//
// Chunks come from the renderer as 16 kHz PCM16 (the same samples the WAV holds) and are resampled
// here to the session's 24 kHz by `StreamResampler`, which gives exactly what `wavToRealtimePcm`
// gives the whole WAV.
//
// After `finish` or `cancel` nothing more is sent. `cancel` clears what was appended (typing over a
// recording, Escape): the audio has reached OpenAI, and nothing is done with it.

export const STREAM_INPUT_RATE = 16_000;

type State = "waiting" | "streaming" | "ended";

export class RealtimeStream {
  private state: State = "waiting";
  private session: RealtimeSession | null = null;
  private queue: Int16Array[] = [];
  private readonly resampler = new StreamResampler(STREAM_INPUT_RATE, REALTIME_SAMPLE_RATE);
  private appended = 0;

  // The press connected: send what was kept, in order. Called before the press's `ready()`
  // resolves, so the transcriber always finds the kept chunks already sent.
  attach(session: RealtimeSession): void {
    if (this.state !== "waiting") return;
    this.session = session;
    this.state = "streaming";
    const kept = this.queue;
    this.queue = [];
    for (const pcm of kept) this.send(pcm);
  }

  // The press will never connect: keep nothing. The recording goes to whisper from the WAV, and
  // nothing was sent.
  unavailable(): void {
    this.state = "ended";
    this.queue = [];
  }

  // A chunk of the recording, 16 kHz PCM16.
  append(chunk: Int16Array): void {
    if (this.state === "ended") return;
    const pcm = this.resampler.push(chunk);
    if (pcm.length === 0) return;
    if (this.state === "waiting") this.queue.push(pcm);
    else this.send(pcm);
  }

  // Whether this recording is being streamed to a session (so Enter commits instead of sending
  // the WAV).
  isStreaming(): boolean {
    return this.state === "streaming";
  }

  // How many 24 kHz samples went to the session: the log's "streamed N s".
  sentSamples(): number {
    return this.appended;
  }

  // Enter: the tail, then the commit; the words. Throws a RealtimeError when there is no session
  // to commit on, or the session fails.
  async finish(): Promise<{ text: string; usage: RealtimeUsageBlock | undefined }> {
    const session = this.session;
    if (this.state !== "streaming" || session === null) {
      this.state = "ended";
      throw new RealtimeError("transcribe", "not_streaming");
    }
    this.send(this.resampler.flush());
    this.state = "ended";
    return session.commitAndWait();
  }

  // Typing over the recording, Escape, or the press closed with the recording uncommitted.
  cancel(): void {
    const wasStreaming = this.state === "streaming";
    this.state = "ended";
    this.queue = [];
    if (wasStreaming) this.session?.clear();
  }

  private send(pcm: Int16Array): void {
    if (pcm.length === 0 || this.session === null) return;
    this.session.append(pcm);
    this.appended += pcm.length;
  }
}
