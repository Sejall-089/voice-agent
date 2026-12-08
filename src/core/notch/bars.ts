// M39b. The notch's five bars: how tall each should be, and in what colour, in each mode.
//
// One set of bars at the right edge of the row carries listening and thinking (Part A):
// - LISTENING: they follow the microphone's level, in teal. A little jitter per bar makes them
//   read as a voice, not a meter.
// - THINKING: the same bars ease into a calm violet ripple that rolls across them, in step with
//   the violet light sweeping over the question (one cycle every THINK_CYCLE_MS: the sweep crosses
//   the text in the first SWEEP_SHARE of the cycle and rolls on into the bars).
// - OFF (speaking, or anything else): they sink to a stub and fade.
// The colour itself eases from one to the other in the page; this gives the targets.
//
// Pure: the page calls it every frame with the time and the level.

import type { BarsMode } from "./view.ts";

export const BAR_COUNT = 5;
export const BAR_MIN = 4;
export const BAR_MAX = 16;
export const THINK_CYCLE_MS = 1700;
export const SWEEP_SHARE = 0.62;

export const TEAL: readonly [number, number, number] = [46, 230, 197]; // #2EE6C5
export const VIOLET: readonly [number, number, number] = [167, 139, 250]; // #A78BFA

// The middle bars move more than the outer ones.
const WEIGHT = [0.55, 0.85, 1, 0.8, 0.6] as const;

// Each bar's target height (px), BAR_MIN to BAR_MAX. `level` is the microphone's 0..1; `jitter`
// is one 0..1 number per bar, changed by the page a few times a second; `elapsedMs` is the time
// since the mode began.
export function barTargets(mode: BarsMode, level: number, jitter: readonly number[], elapsedMs: number): number[] {
  const span = BAR_MAX - BAR_MIN;
  if (mode === "off") return Array<number>(BAR_COUNT).fill(BAR_MIN);
  if (mode === "listening") {
    const clean = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
    return WEIGHT.map((w, i) => {
      const j = jitter[i] ?? 0.5;
      return BAR_MIN + span * Math.min(1, clean * w * (0.7 + 0.6 * j));
    });
  }
  // The ripple's crest enters at the left as the sweep leaves the text, and rolls off the right.
  const phase = (((elapsedMs % THINK_CYCLE_MS) + THINK_CYCLE_MS) % THINK_CYCLE_MS) / THINK_CYCLE_MS;
  const crest = ((phase - (SWEEP_SHARE - 0.07)) / (1 - SWEEP_SHARE + 0.07)) * (BAR_COUNT + 1) - 1;
  return WEIGHT.map((_, i) => BAR_MIN + 9 * Math.exp(-((i - crest) ** 2) / 1.1));
}

// Where the sweep's light is across the question, as a background-position percentage (the
// gradient is 250 % wide): from 100 % (off the right) to -50 % (off the left) in the first
// SWEEP_SHARE of the cycle, then parked off the left while the ripple runs in the bars.
export function sweepPosition(elapsedMs: number): number {
  const phase = (((elapsedMs % THINK_CYCLE_MS) + THINK_CYCLE_MS) % THINK_CYCLE_MS) / THINK_CYCLE_MS;
  return phase <= SWEEP_SHARE ? 100 - 150 * (phase / SWEEP_SHARE) : -50;
}
