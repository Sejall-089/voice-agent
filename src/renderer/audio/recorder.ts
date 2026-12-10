import { downsampleTo16k, encodeWav, StreamDownsampler, TARGET_SAMPLE_RATE } from "./wav.ts";
import { levelOf } from "./level.ts";

// Microphone capture, renderer-side (M7). The command-bar window already exists and has
// Web Audio, so raw PCM is available with no ffmpeg and no native audio module — we take
// Float32 frames straight off the graph and encode the WAV ourselves.
//
// ScriptProcessorNode is deprecated in favour of AudioWorklet, but a worklet needs a
// separately-bundled module file for one buffer copy. Not worth it here.

const FRAME_SIZE = 4096;

export interface RecordedClip {
  wav: Uint8Array;
  durationMs: number;
}

export class MicRecorder {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private lastLevel = 0;
  private streamer: { downsampler: StreamDownsampler; onChunk: (pcm: Int16Array) => void } | null = null;

  isRecording(): boolean {
    return this.stream !== null;
  }

  // How loud the latest frame was, 0..1, for the waveform (B7b). 0 when nothing is recording.
  level(): number {
    return this.stream === null ? 0 : this.lastLevel;
  }

  // M41c. `onChunk`, when given, receives the recording AS IT IS SPOKEN: 16 kHz PCM16, frame by
  // frame, the same samples the finished WAV will hold (StreamDownsampler), and the last few at
  // `stop()`, before the clip is returned. Main decides whether any of it goes anywhere.
  async start(onChunk?: (pcm: Int16Array) => void): Promise<void> {
    if (this.stream) return; // already recording; the state machine owns the toggle

    // Browser echo-cancellation/noise-suppression genuinely help whisper on a laptop mic.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });

    this.chunks = [];
    this.context = new AudioContext();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.processor = this.context.createScriptProcessor(FRAME_SIZE, 1, 1);

    const streamer = onChunk === undefined ? null : new StreamDownsampler(this.context.sampleRate);
    this.streamer = streamer === null ? null : { downsampler: streamer, onChunk: onChunk! };
    this.processor.onaudioprocess = (event): void => {
      // The event buffer is reused by the browser — copy, don't retain.
      const frame = new Float32Array(event.inputBuffer.getChannelData(0));
      this.chunks.push(frame);
      this.lastLevel = levelOf(frame);
      if (streamer !== null) {
        const pcm = streamer.push(frame);
        if (pcm.length > 0) onChunk!(pcm);
      }
    };

    this.source.connect(this.processor);
    // ScriptProcessor only fires while connected to a destination. Route it through a
    // muted gain node so nothing is played back into the speakers.
    const silence = this.context.createGain();
    silence.gain.value = 0;
    this.processor.connect(silence);
    silence.connect(this.context.destination);
  }

  async stop(): Promise<RecordedClip> {
    const sampleRate = this.context?.sampleRate ?? TARGET_SAMPLE_RATE;
    const chunks = this.chunks;
    // M41c. The tail of the stream goes before the clip, so main has every sample at Enter.
    const streamer = this.streamer;
    if (streamer !== null) {
      const tail = streamer.downsampler.flush();
      if (tail.length > 0) streamer.onChunk(tail);
    }
    await this.teardown();

    const samples = concat(chunks);
    const durationMs = Math.round((samples.length / sampleRate) * 1000);
    const wav = encodeWav(downsampleTo16k(samples, sampleRate));
    return { wav, durationMs };
  }

  async cancel(): Promise<void> {
    await this.teardown();
  }

  // Releasing the mic track is the point: leave it open and Windows keeps showing "this app
  // is using your microphone" long after the recording ended.
  private async teardown(): Promise<void> {
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    this.source?.disconnect();
    this.source = null;

    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;

    if (this.context) {
      await this.context.close().catch(() => undefined);
      this.context = null;
    }
    this.chunks = [];
    this.lastLevel = 0;
    this.streamer = null;
  }
}

function concat(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
