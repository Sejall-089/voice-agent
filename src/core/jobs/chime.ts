import type { JobState } from "../types.ts";

// The needs-you chime (M23): one short sound when a job starts waiting for the user.
//
// The sound is a bundled file and playing it involves no speech engine and no network. What
// is here is the DECISION, which is the part that can be wrong: when to play, when to hold it,
// when to drop it. All of it is pure or runs on an injected clock, and audio only ever leaves
// through the `play` it is handed — a fake in every test.
//
//   - Only `needs-you`, and the end of a routine's run (M47c, below). A job of hers finishing or failing is not announced: the pill shows it — until
//     the user has seen it, for done jobs as well since M26 — and a sound for every completion
//     is exactly what a background job is supposed to spare you.
//   - Never over the microphone or the app's own voice. Whisper would transcribe it into an
//     instruction or a dictation, and it would talk over a sentence in progress. While any of
//     those is active the chime is DEFERRED, not dropped.
//   - A deferred chime plays once, afterwards — and only if something is STILL waiting. If
//     every job that wanted it was approved, cancelled or expired in the meantime, there is
//     nothing left to call attention to.
//   - Several jobs pausing together are one chime, not a peal.
//   - A ROUTINE'S RUN (M47c) makes one sound: when it starts waiting for her, or, if it never does, when it ends. Nobody
//     has just asked for it, so Windows is asked first whether anything may interrupt: held over a full-screen app, a
//     presentation or a locked PC, and dropped if she has seen the result by then.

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
  // M47c. This is a routine's run, and its end is announced (JobView.chimeAtEnd).
  atEnd?: boolean;
  // M47c. Nobody asked for this just now: Windows has to be asked before it plays.
  uninvited?: boolean;
}

// Should a job's change of state make a sound? Pure.
export function shouldChime(input: ChimeInput): ChimeDecision {
  if (!isNews(input)) return "skip";
  if (input.muted) return "skip";
  if (input.lastPlayedAt !== null && input.now - input.lastPlayedAt < COALESCE_MS) return "skip";
  if (input.busy || input.uninvited === true) return "defer";
  return "play";
}

function isNews({ state, previous, atEnd }: Pick<ChimeInput, "state" | "previous" | "atEnd">): boolean {
  if (state === "needs-you") return previous !== "needs-you";
  return atEnd === true && (state === "done" || state === "failed");
}

// After Windows said no, it isn't asked again every second.
export const ASK_WINDOWS_AGAIN_MS = 60_000;

export interface ChimeDeps {
  play: () => void;
  isMuted: () => boolean;
  isBusy: () => boolean;
  // Does this job still want her? It is waiting for her now, or it is a routine's result she has not seen.
  isWaiting: (jobId: string) => boolean;
  // M47c. Windows' own answer to "may something nobody asked for come up now?". Absent: yes.
  windowsAllows?: () => Promise<boolean>;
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
  // The deferred ones Windows has not said yes to.
  private readonly uninvited = new Set<string>();
  private asking = false;
  private askAgainAt = 0;
  private readonly now: () => number;

  constructor(private readonly deps: ChimeDeps) {
    this.now = deps.now ?? Date.now;
  }

  // A job changed state.
  onJobState(
    jobId: string,
    state: JobState,
    previous: JobState | null,
    routine?: { atEnd: boolean },
  ): ChimeDecision {
    const uninvited = routine !== undefined && this.deps.windowsAllows !== undefined;
    const atEnd = routine?.atEnd === true;
    const decision = shouldChime({
      state,
      previous,
      muted: this.deps.isMuted(),
      busy: this.deps.isBusy(),
      lastPlayedAt: this.lastPlayedAt,
      now: this.now(),
      atEnd,
      uninvited,
    });
    if (decision === "play") this.play();
    if (decision === "defer") {
      this.deferred.add(jobId);
      if (uninvited) this.uninvited.add(jobId);
    }
    // Logged only where there is news: every other change of state is no chime by design.
    if (isNews({ state, previous, atEnd })) {
      const why =
        decision !== "skip"
          ? uninvited
            ? "held: asking Windows first"
            : WHY[decision]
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
    const wanted = owed.filter((jobId) => this.deps.isWaiting(jobId));
    if (!this.deps.isMuted() && wanted.length > 0 && wanted.every((jobId) => this.uninvited.has(jobId))) {
      this.askWindows();
      return false;
    }
    this.deferred.clear();
    this.uninvited.clear();
    // Muted in the meantime: the chimes that were held are dropped, not saved up.
    if (this.deps.isMuted()) {
      this.deps.log?.(`held chime for ${owed.join(", ")}: dropped, muted meanwhile`);
      return false;
    }
    // Dropped unless a job that asked for it is still waiting. One chime, however many are.
    if (wanted.length === 0) {
      this.deps.log?.(`held chime for ${owed.join(", ")}: dropped, nothing is waiting any more`);
      return false;
    }
    this.play();
    this.deps.log?.(`held chime for ${owed.join(", ")}: played`);
    return true;
  }

  // The answer takes a second or two, and the microphone may have opened meanwhile: a yes only lets the next flush play it.
  private askWindows(): void {
    if (this.asking || this.now() < this.askAgainAt) return;
    this.asking = true;
    const asked = [...this.uninvited];
    void (this.deps.windowsAllows?.() ?? Promise.resolve(true))
      .catch(() => false)
      .then((allowed) => {
        this.asking = false;
        if (allowed) {
          for (const jobId of asked) this.uninvited.delete(jobId);
        } else {
          this.askAgainAt = this.now() + ASK_WINDOWS_AGAIN_MS;
          this.deps.log?.(`held chime for ${asked.join(", ")}: Windows says not now, asked again in a minute`);
        }
      });
  }

  hasDeferred(): boolean {
    return this.deferred.size > 0;
  }

  private play(): void {
    this.lastPlayedAt = this.now();
    this.deps.play();
  }
}
