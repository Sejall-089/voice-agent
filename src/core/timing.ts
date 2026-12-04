// Where the time goes, per instruction (M37a).
//
// M36 closed with "a call takes 4–10 s" and nothing that could say which part of the wait was
// which: no stage was timed, whisper's time had never been measured, and the `[llm]` lines carry
// tokens and cost but no duration. M37 has to decide between realtime cloud voice and a faster
// local pipeline, and that decision needs the stages measured on the real machine, not guessed.
//
// Three numbers ride on the `[main]` line, all from ONE instruction's own run:
//   - heard: Enter pressed to the transcript in hand (stopping the recording, sending the clip to
//     main, and whisper). Absent for a typed instruction. Measured by the hotkey handler.
//   - plan:  the time spent waiting on the planning model (`chooseTool`: the first ask and the
//     retry), with how many calls there were. Measured by the planner around those calls only;
//     task calls (`complete`: summarize, the pointing chooser) are not planning.
//   - run:   the whole planner run (context, planning, the tool, the result shown). Measured by
//     the run's call site.
// And one more on the `[speech]` line, because speech is queued and plays after the `[main]` line
// is printed: how long synthesis took, and — for the first utterance after an Enter — how long
// after that Enter the voice actually started.
//
// Every clock is injected: a test hands in the numbers rather than waiting for them (M25).
// Durations only. No text of any kind passes through here.

export type Clock = () => number;

export interface StageTimes {
  heardMs?: number;
  planMs?: number;
  planCalls?: number;
  runMs?: number;
}

function ms(value: number): string {
  return `${Math.max(0, Math.round(value))} ms`;
}

// "timing: heard 812 ms; plan 3420 ms (1 call); run 3990 ms". A stage that did not happen is left
// out (a typed instruction has no "heard"; a run that never asked the model has no "plan").
export function formatTiming(times: StageTimes): string {
  const parts: string[] = [];
  if (times.heardMs !== undefined) parts.push(`heard ${ms(times.heardMs)}`);
  const calls = times.planCalls ?? 0;
  if (calls > 0) parts.push(`plan ${ms(times.planMs ?? 0)} (${calls} ${calls === 1 ? "call" : "calls"})`);
  if (times.runMs !== undefined) parts.push(`run ${ms(times.runMs)}`);
  return `timing: ${parts.length > 0 ? parts.join("; ") : "none"}`;
}

// When Enter was last pressed in the bar, for "how long until I heard something". Set at every
// Enter; TAKEN (read and cleared) by the first utterance that starts playing after it, so only
// that one reports it. A mark older than `MAX_MARK_AGE_MS` is not reported: an instruction that
// said nothing must not have its Enter charged to some later, unrelated utterance.
export const MAX_MARK_AGE_MS = 120_000;

export class SubmitMark {
  private at: number | null = null;

  set(now: number): void {
    this.at = now;
  }

  // Milliseconds since the mark, once; null when there is none or it is too old.
  take(now: number): number | null {
    const at = this.at;
    this.at = null;
    if (at === null) return null;
    const since = now - at;
    return since >= 0 && since <= MAX_MARK_AGE_MS ? since : null;
  }
}

// "[speech] synth 160 ms; first audio 4630 ms after Enter". The second half only for the first
// utterance after an Enter.
export function formatSpeechTiming(synthMs: number, sinceEnterMs: number | null): string {
  return `[speech] synth ${ms(synthMs)}${sinceEnterMs === null ? "" : `; first audio ${ms(sinceEnterMs)} after Enter`}`;
}
