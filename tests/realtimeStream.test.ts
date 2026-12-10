import { describe, expect, it } from "vitest";
import { RealtimeError } from "../src/core/errors.ts";
import { REALTIME_NOT_USED, REALTIME_SENT_FAILED, RealtimeTranscriber } from "../src/core/llm/realtime/RealtimeTranscriber.ts";
import { resampleLinear, StreamResampler, wavToRealtimePcm } from "../src/core/llm/realtime/resample.ts";
import { dismissedWhileRecording, forwardVoiceChunk, typedOverRecording } from "../src/core/llm/realtime/streamRouting.ts";
import { RealtimeStream } from "../src/core/llm/realtime/stream.ts";
import type { RealtimeSession } from "../src/core/llm/realtime/session.ts";
import type { AudioClip, Transcriber } from "../src/core/types.ts";
import { downsampleTo16k, encodeWav, StreamDownsampler, toPcm16 } from "../src/renderer/audio/wav.ts";
import { fakePress, joinPcm } from "./realtimeFake.ts";

// M41c, "Send while I speak": the bar's recording goes to OpenAI Realtime as it is spoken, and Enter
// only commits it. What these pin:
//   1. the streamed audio is SAMPLE FOR SAMPLE what the WAV holds and what was sent at Enter before
//      M41, through both the renderer's downsampler and core's resampler;
//   2. chunks that arrive before the socket opens are kept and sent first, in order (an ASYNC fake
//      that connects late: CLAUDE.md M16.9, a synchronous fake cannot test ordering);
//   3. a cancel clears what was streamed, and nothing is sent after it;
//   4. with the switch off, nothing is sent before Enter;
//   5. what the bar says when a streamed recording fails is true about where the audio went.

// --- Input: a fixed pseudo-random signal from a hand-written generator (never the code under test),
// past ±1 in places so the clamp is exercised. --------------------------------------------------

function signal(length: number, seed = 7): Float32Array {
  const out = new Float32Array(length);
  let x = seed;
  for (let i = 0; i < length; i += 1) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out[i] = (x / 2147483648) * 2.2 - 1.1;
  }
  return out;
}

function pcm(length: number, seed = 11): Int16Array {
  const out = new Int16Array(length);
  let x = seed;
  for (let i = 0; i < length; i += 1) {
    x = (x * 1103515245 + 12345) % 2147483648;
    out[i] = Math.round((x / 2147483648) * 65535 - 32768);
  }
  return out;
}

// Splits into chunks of the given sizes, repeating the pattern.
function chunked<T extends Float32Array | Int16Array>(all: T, sizes: number[]): T[] {
  const parts: T[] = [];
  let at = 0;
  let n = 0;
  while (at < all.length) {
    const size = sizes[n % sizes.length]!;
    parts.push(all.subarray(at, Math.min(all.length, at + size)) as T);
    at += size;
    n += 1;
  }
  return parts;
}

const wholeAs16 = (input: Float32Array, rate: number): Int16Array => Int16Array.from(downsampleTo16k(input, rate), toPcm16);

const clip = (wav: Uint8Array): AudioClip => ({ wav, durationMs: 1200 });

class RecordingWhisper implements Transcriber {
  public calls = 0;
  async transcribe(): Promise<string> {
    await Promise.resolve();
    this.calls += 1;
    return "heard by whisper";
  }
}

const tick = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// --- 1. The same samples ------------------------------------------------------------------------

describe("the renderer's StreamDownsampler gives exactly the WAV's samples (M41c)", () => {
  for (const rate of [48_000, 44_100, 32_000, 16_000]) {
    for (const sizes of [[4096], [1], [777, 13, 4096], [3]]) {
      it(`${rate} Hz in chunks of ${sizes.join("/")}`, () => {
        const input = signal(rate === 16_000 ? 9_001 : 20_011);
        const streamer = new StreamDownsampler(rate);
        const parts = chunked(input, sizes).map((part) => streamer.push(part));
        parts.push(streamer.flush());
        expect(Array.from(joinPcm(parts))).toEqual(Array.from(wholeAs16(input, rate)));
      });
    }
  }

  it("the WAV is built from the same conversion (toPcm16), so its samples are the stream's", () => {
    const input = signal(4_800);
    const wav = encodeWav(downsampleTo16k(input, 48_000));
    const view = new DataView(wav.buffer, wav.byteOffset);
    const inWav = Array.from({ length: (wav.byteLength - 44) / 2 }, (_, i) => view.getInt16(44 + i * 2, true));
    expect(inWav).toEqual(Array.from(wholeAs16(input, 48_000)));
  });

  it("flush twice gives nothing the second time; nothing pushed gives nothing", () => {
    const streamer = new StreamDownsampler(48_000);
    streamer.push(signal(5_000));
    expect(streamer.flush().length).toBeGreaterThan(0);
    expect(streamer.flush().length).toBe(0);
    expect(streamer.push(signal(10)).length).toBe(0);
    expect(new StreamDownsampler(48_000).flush().length).toBe(0);
  });
});

describe("core's StreamResampler gives exactly resampleLinear over the whole recording (M41c)", () => {
  for (const sizes of [[1366], [1], [2], [997, 5, 1]]) {
    it(`16 kHz to 24 kHz in chunks of ${sizes.join("/")}`, () => {
      const input = pcm(10_007);
      const resampler = new StreamResampler(16_000, 24_000);
      const parts = chunked(input, sizes).map((part) => resampler.push(part));
      parts.push(resampler.flush());
      expect(Array.from(joinPcm(parts))).toEqual(Array.from(resampleLinear(input, 16_000, 24_000)));
    });
  }

  it("a single sample, and the same rate, also match", () => {
    const one = new StreamResampler(16_000, 24_000);
    expect(Array.from(joinPcm([one.push(Int16Array.of(1234)), one.flush()]))).toEqual(Array.from(resampleLinear(Int16Array.of(1234), 16_000, 24_000)));
    const same = new StreamResampler(24_000, 24_000);
    const input = pcm(100);
    expect(Array.from(joinPcm([same.push(input.subarray(0, 37)), same.push(input.subarray(37)), same.flush()]))).toEqual(Array.from(input));
  });

  it("emits as it goes, not all at the flush (otherwise nothing would stream)", () => {
    const resampler = new StreamResampler(16_000, 24_000);
    expect(resampler.push(pcm(1_366)).length).toBeGreaterThan(2_000);
  });
});

// --- 2. Into the session, in order --------------------------------------------------------------

// The renderer's chunks for a recording at 48 kHz, and the WAV it ends with.
function recording(length = 48_000 * 2): { chunks: Int16Array[]; wav: Uint8Array } {
  const input = signal(length);
  const streamer = new StreamDownsampler(48_000);
  const chunks = chunked(input, [4096]).map((frame) => streamer.push(frame));
  chunks.push(streamer.flush());
  return { chunks: chunks.filter((c) => c.length > 0), wav: encodeWav(downsampleTo16k(input, 48_000)) };
}

function transcriberFor(press: ReturnType<typeof fakePress>["press"], whisper: Transcriber | null = new RecordingWhisper()) {
  const lines: string[] = [];
  const log: string[] = [];
  const transcriber = new RealtimeTranscriber({
    press: () => press,
    transcribeModel: "gpt-transcribe",
    local: whisper,
    notify: (line) => lines.push(line),
    log: (line) => log.push(line),
  });
  return { transcriber, lines, log };
}

describe("a streamed recording reaches the session whole and in order (M41c)", () => {
  it("chunks before the socket opens are kept, then sent first; what was committed is the WAV, resampled", async () => {
    const { press, transport } = fakePress({ transcript: "post it to the social channel" }, { stream: true, connectDelayMs: 40 });
    const { chunks, wav } = recording();
    const half = Math.floor(chunks.length / 2);
    for (const chunk of chunks.slice(0, half)) forwardVoiceChunk(chunk, true, press);
    // Nothing can have gone yet: the socket is not open.
    expect(transport.sentTypes()).toEqual([]);
    await press.ready();
    // The kept half went the moment it opened, before ready() answered.
    expect(transport.sentTypes().filter((t) => t === "input_audio_buffer.append").length).toBeGreaterThan(0);
    for (const chunk of chunks.slice(half)) forwardVoiceChunk(chunk, true, press);
    const { transcriber, log } = transcriberFor(press);

    expect(await transcriber.transcribe(clip(wav))).toBe("post it to the social channel");
    const types = transport.sentTypes();
    expect(types[0]).toBe("session.update");
    expect(types.at(-1)).toBe("input_audio_buffer.commit");
    expect(types.filter((t) => t === "input_audio_buffer.commit")).toHaveLength(1);
    expect(Array.from(transport.committedAudio[0]!)).toEqual(Array.from(wavToRealtimePcm(wav)));
    expect(log).toEqual([expect.stringMatching(/^\[voice\] heard by gpt-transcribe \(streamed 2\.0 s before Enter\): 29 chars, latin$/)]);
  });

  it("Enter before the socket opens: every chunk is still sent, in order, before the commit", async () => {
    const { press, transport } = fakePress({ transcript: "what's this?" }, { stream: true, connectDelayMs: 40 });
    const { chunks, wav } = recording(48_000);
    for (const chunk of chunks) forwardVoiceChunk(chunk, true, press);
    const { transcriber } = transcriberFor(press);
    expect(await transcriber.transcribe(clip(wav))).toBe("what's this?");
    expect(Array.from(transport.committedAudio[0]!)).toEqual(Array.from(wavToRealtimePcm(wav)));
  });

  it("at Enter only the resampler's last samples and the commit go: the rest was already sent", async () => {
    const { press, transport } = fakePress({ transcript: "pause the music" }, { stream: true });
    await press.ready();
    const { chunks, wav } = recording(48_000);
    for (const chunk of chunks) forwardVoiceChunk(chunk, true, press);
    const before = transport.sent.length;
    const { transcriber } = transcriberFor(press);
    await transcriber.transcribe(clip(wav));
    const atEnter = transport.sent.slice(before);
    expect(atEnter.map((e) => e["type"])).toEqual(["input_audio_buffer.append", "input_audio_buffer.commit"]);
    // The held-back tail: the samples past the last one with a right neighbour (two at most).
    expect(Buffer.from(String(atEnter[0]!["audio"]), "base64").length / 2).toBeLessThanOrEqual(2);
  });

  it("a chunk while the bar is not recording (dictation) goes nowhere", async () => {
    const { press, transport } = fakePress({}, { stream: true });
    await press.ready();
    forwardVoiceChunk(pcm(1_366), false, press);
    forwardVoiceChunk(pcm(1_366), true, null);
    expect(transport.sentTypes()).toEqual(["session.update"]);
  });
});

// --- 3. Cancelled -------------------------------------------------------------------------------

describe("a cancelled streamed recording is cleared, and nothing follows (M41c)", () => {
  it("typing over it: the buffer is cleared, later chunks are dropped, the session stays for planning", async () => {
    const { press, transport } = fakePress({}, { stream: true });
    const session = await press.ready();
    forwardVoiceChunk(pcm(1_366), true, press);
    typedOverRecording(press);
    forwardVoiceChunk(pcm(1_366), true, press);
    const types = transport.sentTypes();
    expect(types.at(-1)).toBe("input_audio_buffer.clear");
    expect(types.filter((t) => t === "input_audio_buffer.append")).toHaveLength(1);
    expect(types).not.toContain("input_audio_buffer.commit");
    expect(transport.closed).toBe(false);
    expect(await press.ready()).toBe(session);
  });

  it("dismissed while recording: cleared, then the socket closed at once", async () => {
    const { press, transport } = fakePress({}, { stream: true });
    await press.ready();
    forwardVoiceChunk(pcm(1_366), true, press);
    dismissedWhileRecording(true, press);
    expect(transport.sentTypes().at(-1)).toBe("input_audio_buffer.clear");
    expect(transport.closedByApp).toBe(true);
    expect(await press.ready()).toBeNull();
  });

  it("dismissed after Enter (not recording): left alone, as before M41", async () => {
    const { press, transport } = fakePress({}, { stream: true });
    await press.ready();
    dismissedWhileRecording(false, press);
    expect(transport.closed).toBe(false);
  });

  it("dismissed before the socket opened: nothing is ever sent, and the late session is closed", async () => {
    const { press, transport } = fakePress({}, { stream: true, connectDelayMs: 30 });
    forwardVoiceChunk(pcm(1_366), true, press);
    dismissedWhileRecording(true, press);
    await tick(80);
    expect(transport.sentTypes().filter((t) => t.startsWith("input_audio_buffer"))).toEqual([]);
    expect(transport.closedByApp).toBe(true);
  });

  it("closing after Enter sends no clear: the stream already ended with its commit", async () => {
    const { press, transport } = fakePress({ transcript: "next track" }, { stream: true });
    await press.ready();
    const { chunks, wav } = recording(24_000);
    for (const chunk of chunks) forwardVoiceChunk(chunk, true, press);
    await transcriberFor(press).transcriber.transcribe(clip(wav));
    press.close();
    expect(transport.sentTypes()).not.toContain("input_audio_buffer.clear");
  });
});

// --- 4. The switch off ---------------------------------------------------------------------------

describe("with Send while I speak off, nothing goes before Enter (M41c)", () => {
  it("chunks are dropped; at Enter the WAV goes, as in M37b", async () => {
    const { press, transport } = fakePress({ transcript: "open YouTube" }, { stream: false });
    await press.ready();
    const { chunks, wav } = recording(48_000);
    for (const chunk of chunks) forwardVoiceChunk(chunk, true, press);
    expect(press.stream).toBeNull();
    expect(transport.sentTypes()).toEqual(["session.update"]);
    const { transcriber, log } = transcriberFor(press);
    expect(await transcriber.transcribe(clip(wav))).toBe("open YouTube");
    expect(log[0]).toContain("(sent at Enter)");
    expect(Array.from(transport.committedAudio[0]!)).toEqual(Array.from(wavToRealtimePcm(wav)));
  });
});

// --- 5. Failures: what the bar says is true about where the audio went -------------------------

describe("a streamed recording that fails (M41c)", () => {
  it("the socket fails mid-stream: whisper hears the WAV, and the bar says the recording reached OpenAI", async () => {
    const { press, transport } = fakePress({}, { stream: true });
    await press.ready();
    const { chunks, wav } = recording(48_000);
    forwardVoiceChunk(chunks[0]!, true, press);
    transport.failSends = true;
    for (const chunk of chunks.slice(1)) forwardVoiceChunk(chunk, true, press);
    const whisper = new RecordingWhisper();
    const { transcriber, lines, log } = transcriberFor(press, whisper);
    expect(await transcriber.transcribe(clip(wav))).toBe("heard by whisper");
    expect(whisper.calls).toBe(1);
    expect(lines).toEqual([REALTIME_SENT_FAILED]);
    expect(log[0]).toBe("[realtime] streamed transcription failed (send_failed): used whisper");
  });

  it("the press never connected: nothing was sent, and the bar says so", async () => {
    const { press, transport } = fakePress({ connect: "bad_key" }, { stream: true });
    const { chunks, wav } = recording(48_000);
    for (const chunk of chunks) forwardVoiceChunk(chunk, true, press);
    const whisper = new RecordingWhisper();
    const { transcriber, lines } = transcriberFor(press, whisper);
    expect(await transcriber.transcribe(clip(wav))).toBe("heard by whisper");
    expect(lines).toEqual([REALTIME_NOT_USED]);
    expect(transport.sentTypes().filter((t) => t.startsWith("input_audio_buffer"))).toEqual([]);
  });

  it("no chunk ever arrived: the WAV goes at Enter instead of an empty commit", async () => {
    const { press, transport } = fakePress({ transcript: "what time is it?" }, { stream: true });
    await press.ready();
    const { wav } = recording(48_000);
    const { transcriber, lines, log } = transcriberFor(press);
    expect(await transcriber.transcribe(clip(wav))).toBe("what time is it?");
    expect(lines).toEqual([]);
    expect(log[0]).toContain("(sent at Enter)");
    expect(Array.from(transport.committedAudio[0]!)).toEqual(Array.from(wavToRealtimePcm(wav)));
  });

  it("the fake refuses an empty commit as the server does (so an empty stream cannot pass)", async () => {
    const { press } = fakePress({}, { stream: true });
    const session = (await press.ready()) as RealtimeSession;
    await expect(session.commitAndWait()).rejects.toEqual(new RealtimeError("transcribe", "input_audio_buffer_commit_empty"));
  });
});

describe("RealtimeStream on its own (M41c)", () => {
  it("finish without a session throws a RealtimeError, and sends nothing", async () => {
    const stream = new RealtimeStream();
    stream.append(pcm(1_366));
    await expect(stream.finish()).rejects.toBeInstanceOf(RealtimeError);
  });
});
