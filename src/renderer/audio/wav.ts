// Pure audio maths — no DOM, no browser APIs, so it typechecks under both tsconfigs and
// is directly unit-testable. whisper.cpp wants 16 kHz mono 16-bit PCM; microphones hand us
// 44.1/48 kHz float. Normalizing here, at the capture site, keeps every Transcriber
// implementation free of resampling concerns.

export const TARGET_SAMPLE_RATE = 16_000;

// Rate-convert to 16 kHz. Box-averaging over each output sample's source window is the
// cheap anti-aliasing that keeps a 48 kHz downsample from sounding gritty to whisper.
export function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_SAMPLE_RATE) return input;
  if (input.length === 0) return input;

  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);

    if (end <= start) {
      // Window narrower than one sample (only when up-rating): fall back to nearest.
      output[i] = input[Math.min(start, input.length - 1)];
      continue;
    }

    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    output[i] = sum / (end - start);
  }

  return output;
}

// One sample as the WAV stores it: clamped, then scaled. Shared by `encodeWav` and the stream
// (M41c), so the two can never round differently.
export function toPcm16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return Math.round(clamped * 0x7fff);
}

// M41c, "Send while I speak". `downsampleTo16k` frame by frame, as the microphone delivers them,
// giving EXACTLY the samples the finished WAV holds: the concatenation of every `push` and the
// final `flush` equals `downsampleTo16k(whole recording)`, converted by `toPcm16`. So what goes to
// OpenAI while you speak is the recording whisper would hear, sample for sample.
//
// An output sample averages a window of input; `push` emits the samples whose whole window has
// arrived, and `flush` (at the stop) emits the rest by the whole-recording rule.
//
// Exact for 16 kHz and for every rate of 32 kHz or more (a window of two samples or more), which
// is what Windows microphones run at (44.1 and 48 kHz). Between 16 and 32 kHz the whole-recording
// rounding can end one sample earlier than the stream already sent: a sample of silence at most.
export class StreamDownsampler {
  private readonly ratio: number;
  private pending: Float32Array = new Float32Array(0);
  private base = 0;
  private received = 0;
  private produced = 0;
  private flushed = false;

  constructor(private readonly inputRate: number) {
    this.ratio = inputRate / TARGET_SAMPLE_RATE;
  }

  push(frame: Float32Array): Int16Array {
    if (this.flushed || frame.length === 0) return new Int16Array(0);
    const joined = new Float32Array(this.pending.length + frame.length);
    joined.set(this.pending, 0);
    joined.set(frame, this.pending.length);
    this.pending = joined;
    this.received += frame.length;
    if (this.inputRate === TARGET_SAMPLE_RATE) return this.take(this.received);
    let end = this.produced;
    while (this.windowEnd(end) <= this.received) end += 1;
    return this.take(end);
  }

  flush(): Int16Array {
    if (this.flushed) return new Int16Array(0);
    this.flushed = true;
    if (this.received === 0) return new Int16Array(0);
    const total = this.inputRate === TARGET_SAMPLE_RATE ? this.received : Math.max(1, Math.round(this.received / this.ratio));
    return this.take(total);
  }

  // The input index one past output k's window, never less than one past its start (the
  // up-rating case, where a window is narrower than one sample and the nearest is taken).
  private windowEnd(k: number): number {
    return Math.max(Math.floor((k + 1) * this.ratio), Math.floor(k * this.ratio) + 1);
  }

  private take(end: number): Int16Array {
    const count = Math.max(0, end - this.produced);
    const out = new Int16Array(count);
    for (let n = 0; n < count; n += 1) {
      const k = this.produced + n;
      if (this.inputRate === TARGET_SAMPLE_RATE) {
        out[n] = toPcm16(this.at(k));
        continue;
      }
      // downsampleTo16k's rule, over the whole recording received so far.
      const start = Math.floor(k * this.ratio);
      const stop = Math.min(Math.floor((k + 1) * this.ratio), this.received);
      if (stop <= start) {
        out[n] = toPcm16(this.at(Math.min(start, this.received - 1)));
        continue;
      }
      let sum = 0;
      for (let j = start; j < stop; j += 1) sum += this.at(j);
      // fround: downsampleTo16k stores the average in a Float32Array, which rounds it to float32
      // before it is converted; without this, about one sample in a hundred is one step off.
      out[n] = toPcm16(Math.fround(sum / (stop - start)));
    }
    this.produced += count;
    const keepFrom =
      this.inputRate === TARGET_SAMPLE_RATE
        ? this.produced
        : Math.min(Math.floor(this.produced * this.ratio), this.received - 1);
    if (keepFrom > this.base) {
      this.pending = this.pending.slice(keepFrom - this.base);
      this.base = keepFrom;
    }
    return out;
  }

  private at(index: number): number {
    return this.pending[index - this.base];
  }
}

// Float32 [-1, 1] → a complete 16-bit PCM WAV file (44-byte RIFF header + data).
export function encodeWav(samples: Float32Array, sampleRate: number = TARGET_SAMPLE_RATE): Uint8Array {
  const bytesPerSample = 2;
  const channels = 1;
  const dataBytes = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true); // file size minus the first 8 bytes
  writeAscii(view, 8, "WAVE");

  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk length
  view.setUint16(20, 1, true); // format 1 = PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true); // byte rate
  view.setUint16(32, channels * bytesPerSample, true); // block align
  view.setUint16(34, 8 * bytesPerSample, true); // bits per sample

  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    // Clamp before scaling (toPcm16): a sample slightly past 1.0 would otherwise wrap to a loud click.
    view.setInt16(44 + i * bytesPerSample, toPcm16(samples[i]), true);
  }

  return new Uint8Array(buffer);
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}
