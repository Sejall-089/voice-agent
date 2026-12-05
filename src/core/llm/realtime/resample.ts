import { REALTIME_SAMPLE_RATE } from "./protocol.ts";

// The bar's recording, as Realtime takes it (M37b). The renderer makes a 16 kHz, 16-bit mono WAV
// for whisper (src/renderer/audio/wav.ts) and that is unchanged; Realtime takes raw 16-bit PCM at
// 24 kHz, so the samples are read out of the WAV and resampled here, in a pure function a test
// can feed literal bytes. Linear interpolation: speech carries nothing above the 8 kHz a 16 kHz
// recording can hold, so upsampling adds no information and loses none.
//
// Throws on anything that is not 16-bit PCM WAV. The caller has not sent anything yet when it
// does, and says so.

export function wavToRealtimePcm(wav: Uint8Array): Int16Array {
  const { rate, channels, samples } = readPcm16Wav(wav);
  const mono = channels === 1 ? samples : downmix(samples, channels);
  return resampleLinear(mono, rate, REALTIME_SAMPLE_RATE);
}

export function readPcm16Wav(wav: Uint8Array): { rate: number; channels: number; samples: Int16Array } {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (at: number): string => String.fromCharCode(wav[at]!, wav[at + 1]!, wav[at + 2]!, wav[at + 3]!);
  if (wav.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("not a WAV file");

  let rate = 0;
  let channels = 0;
  let bits = 0;
  let format = 0;
  for (let at = 12; at + 8 <= wav.byteLength; ) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt " && size >= 16) {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      rate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === "data") {
      if (format !== 1 || bits !== 16 || channels < 1 || rate <= 0) throw new Error("not 16-bit PCM");
      const length = Math.min(size, wav.byteLength - body) >> 1;
      const samples = new Int16Array(length);
      for (let i = 0; i < length; i += 1) samples[i] = view.getInt16(body + i * 2, true);
      return { rate, channels, samples };
    }
    // Chunks are padded to an even length.
    at = body + size + (size & 1);
  }
  throw new Error("no audio data in the WAV file");
}

function downmix(samples: Int16Array, channels: number): Int16Array {
  const frames = Math.floor(samples.length / channels);
  const out = new Int16Array(frames);
  for (let f = 0; f < frames; f += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) sum += samples[f * channels + c]!;
    out[f] = Math.round(sum / channels);
  }
  return out;
}

export function resampleLinear(samples: Int16Array, from: number, to: number): Int16Array {
  if (from === to) return samples.slice();
  if (samples.length === 0) return new Int16Array(0);
  const length = Math.round((samples.length * to) / from);
  const out = new Int16Array(length);
  const step = from / to;
  for (let i = 0; i < length; i += 1) {
    const position = i * step;
    const left = Math.floor(position);
    const right = Math.min(left + 1, samples.length - 1);
    const fraction = position - left;
    const a = samples[Math.min(left, samples.length - 1)]!;
    const b = samples[right]!;
    out[i] = Math.round(a + (b - a) * fraction);
  }
  return out;
}
