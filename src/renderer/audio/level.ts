// How loud the microphone is right now, for the bar's waveform (M35, B7b).
//
// Pure functions, so the one rule that matters can be tested without a microphone: the level
// comes from the signal's ENERGY (root mean square), never its plain average. Speech swings
// above and below zero in equal measure, so an average of the samples sits near 0 however loud
// someone talks, and the waveform would lie flat while they speak.

// One frame of samples (-1..1) to a level from 0 to 1. A square root spreads the quiet end, where
// speech actually sits (RMS ≈ 0.02–0.2), across most of the range. An empty frame is silence, and
// so is anything that is not a finite number.
export function levelOf(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const rms = Math.sqrt(sum / samples.length);
  if (!Number.isFinite(rms)) return 0;
  return Math.min(1, Math.sqrt(rms) * 2.2);
}

// The lowest a bar is drawn: a silent bar is a short stub, not nothing, so the waveform reads as
// "listening" before the first word.
export const BAR_FLOOR = 0.18;

// The last `count` levels as bar heights (0..1), oldest on the left and the newest on the right.
// Fewer levels than bars pad the left with silent bars, so the wave enters from the right.
export function barsFrom(levels: readonly number[], count: number): number[] {
  const recent = levels.slice(Math.max(0, levels.length - count));
  const padded = [...Array<number>(Math.max(0, count - recent.length)).fill(0), ...recent];
  return padded.map((level) => {
    const clean = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
    return Math.max(BAR_FLOOR, clean);
  });
}
