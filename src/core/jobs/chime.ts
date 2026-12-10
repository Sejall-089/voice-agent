import type { JobState } from "../types.ts";

// The needs-you chime (M23): one short sound when a job starts waiting for the user.
//
// The sound is a bundled file and playing it involves no speech engine and no network. What
// is here is the DECISION, which is the part that can be wrong: when to play, when to hold it,
// when to drop it. All of it is pure or runs on an injected clock, and audio only ever leaves
// through the `play` it is handed — a fake in every test.
//
//   - Only `needs-you`. A job finishing or failing is not announced: the pill shows it — until
//     the user has seen it, for done jobs as well since M26 — and a sound for every completion
//     is exactly what a background job is supposed to spare you.
//   - Never over the microphone or the app's own voice. Whisper would transcribe it into an
//     instruction or a dictation, and it would talk over a sentence in progress. While any of
//     those is active the chime is DEFERRED, not dropped.
//   - A deferred chime plays once, afterwards — and only if something is STILL waiting. If
//     every job that wanted it was approved, cancelled or expired in the meantime, there is
//     nothing left to call attention to.
//   - Several jobs pausing together are one chime, not a peal.

// Jobs that start waiting within this long of the last chime are covered by it.
export const COALESCE_MS = 2_000;

export type ChimeDecision = "play" | "defer" | "skip";

export interface ChimeInput {
  // The state the job has just entered, and the one it left.
  state: JobState;
  previous: JobState | null;
  muted: boolean;
  // Dictation, an instruction recording, or the app speaking is in progress.
  busy: boolean;
  // When a chime last played, or null. And now.
  lastPlayedAt: number | null;
  now: number;
}

// Should a job's change of state make a sound? Pure.
export function shouldChime(input: ChimeInput): ChimeDecision {
  if (input.state !== "needs-you" || input.previous === "needs-you") return "skip";
  if (input.muted) return "skip";
  if (input.lastPlayedAt !== null && input.now - input.lastPlayedAt < COALESCE_MS) return "skip";
  if (input.busy) return "defer";
  return "play";
}

export interface ChimeDeps {
  play: () => void;
  isMuted: () => boolean;
  isBusy: () => boolean;
  // Is this job waiting for the user right now?
  isWaiting: (jobId: string) => boolean;
  now?: () => number;
  // M39 live pass 2 (P10, Sejal, 2026-12-10): with the bell on she heard no chime, and nothing had
  // recorded whether one was played, held or skipped. One line per decision, in fixed words with
  // the job's id: never an instruction or a result.
  log?: (line: string) => void;
}

// Why a job's change of state made no sound, or did, in the words of the log line.
const WHY: Record<ChimeDecision, string> = {
  play: "played",
  defer: "held: the microphone or the app's voice is busy; it plays when they are quiet",
  skip: "skipped",
};

// Holds the two pieces of state the decision needs between calls: when a chime last played,
// and which jobs are owed one.
export class Chime {
  private lastPlayedAt: number | null = null;
  private readonly deferred = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly deps: ChimeDeps) {
    this.now = deps.now ?? Date.now;
  }

  // A job changed state.
  onJobState(jobId: string, state: JobState, previous: JobState | null): ChimeDecision {
    const decision = shouldChime({
      state,
      previous,
      muted: this.deps.isMuted(),
      busy: this.deps.isBusy(),
      lastPlayedAt: this.lastPlayedAt,
      now: this.now(),
    });
    if (decision === "play") this.play();
    if (decision === "defer") this.deferred.add(jobId);
    // Logged only where a job starts waiting: every other change of state is no chime by design.
    if (state === "needs-you" && previous !== "needs-you") {
      const why =
        decision !== "skip"
          ? WHY[decision]
          : this.deps.isMuted()
            ? "skipped: muted"
            : "skipped: one played under 2 s ago covers it";
      this.deps.log?.(`chime for ${jobId}: ${why}`);
    }
    return decision;
  }

  // Called on a timer, and whenever the microphone or the speaker goes quiet: is a held chime
  // now due? Returns true when it played.
  flush(): boolean {
    if (this.deferred.size === 0) return false;
    if (this.deps.isBusy()) return false;
    const owed = [...this.deferred];
    this.deferred.clear();
    // Muted in the meantime: the chimes that were held are dropped, not saved up.
    if (this.deps.isMuted()) {
      this.deps.log?.(`held chime for ${owed.join(", ")}: dropped, muted meanwhile`);
      return false;
    }
    // Dropped unless a job that asked for it is still waiting. One chime, however many are.
    if (!owed.some((jobId) => this.deps.isWaiting(jobId))) {
      this.deps.log?.(`held chime for ${owed.join(", ")}: dropped, nothing is waiting any more`);
      return false;
    }
    this.play();
    this.deps.log?.(`held chime for ${owed.join(", ")}: played`);
    return true;
  }

  hasDeferred(): boolean {
    return this.deferred.size > 0;
  }

  private play(): void {
    this.lastPlayedAt = this.now();
    this.deps.play();
  }
}
