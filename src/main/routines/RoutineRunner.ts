import type { JobView, PauseReason } from "../../core/jobs/JobManager.ts";
import {
  dueSlots,
  isOver,
  lateNote,
  localNow,
  minutesLate,
  missedInWords,
  missedSlot,
  type LocalNow,
} from "../../core/routines/schedule.ts";
import type { Routine, RoutineStore, RunOutcome } from "../../core/routines/RoutineStore.ts";
import type { RoutineJob } from "../jobs/JobRunner.ts";

// Starts each routine at its time (M47c, docs/M47-plan.md "Rules for something that runs on its own").
//
// Every TICK_MS it asks the clock on the wall which slots are due (core/routines/schedule.ts), and CLAIMS each before
// anything of it starts. The claim is what makes a slot run once: nothing here keeps count.
//
// ONE AT A TIME, so her own jobs keep their slots. A run waiting for her is not in the way.

export const TICK_MS = 30_000;

// How long a once-only routine stays on the page after its end.
export const OVER_FOR_MS = 24 * 60 * 60_000;

export const ALREADY_RUNNING = "That routine is running now.";
export const ANOTHER_RUNNING = "Another routine is running. Try again in a moment.";
export const NO_SUCH_ROUTINE = "That routine isn't there any more.";
export const skippedOverLimit = (limitSentence: string): string => `${limitSentence} This routine didn't run.`;

export interface RoutineRunnerDeps {
  store: RoutineStore;
  // The one place a run starts (JobRunner.createRoutineJobs).
  start: (job: RoutineJob) => { id: string; ended: Promise<RunOutcome> };
  jobs: {
    get(id: string): Pick<JobView, "state" | "waitingFor"> | null;
    replaceWaiting(routineId: string): boolean;
    skipRoutine(instruction: string, routineId: string, why: string): string;
    cancel(id: string): boolean;
  };
  // Deleted on the page, and waiting out their Undo: not run, and nothing written, so an Undo finds today's run still due.
  hidden: () => ReadonlySet<string>;
  // "You've reached your $5 limit for this month.", or null while there is room.
  overLimit: () => string | null;
  now: () => number;
  // Called every TICK_MS.
  every: (ms: number, run: () => void) => void;
  // Ids, slots and fixed words: never a routine's words.
  log: (line: string) => void;
}

export type RunNowReply = { started: true } | { started: false; sentence: string };

export class RoutineRunner {
  // The runs under way, by routine. In memory: a restart interrupts them (`start`).
  private readonly going = new Map<string, { runId: number; jobId: string }>();

  constructor(private readonly deps: RoutineRunnerDeps) {}

  start(): void {
    const cut = this.deps.store.interruptRunning();
    if (cut > 0) this.deps.log(`[routines] ${cut} run(s) were cut off when the app last stopped - not run again`);
    this.deps.every(TICK_MS, () => this.tick());
  }

  // Also called when the PC wakes.
  tick(): void {
    const { store, log } = this.deps;
    const now = localNow(this.deps.now());
    const hidden = this.deps.hidden();
    for (const routine of store.list()) {
      if (hidden.has(routine.id)) continue;
      const missed = missedSlot(routine, now);
      if (missed !== null && this.claim(routine, missed, "missed") !== null) {
        log(`[routines] ${routine.id}: ${missed} missed, that day is over`);
        // One that repeats says so on the page, and runs again. This one never will.
        if (routine.schedule.rule.kind === "once") this.deps.jobs.skipRoutine(routine.what, routine.id, missedInWords(missed, now));
      }
      if (this.leaves(routine, now)) {
        store.remove(routine.id);
        log(`[routines] ${routine.id}: over, and taken off the list`);
        continue;
      }

      const [slot, ...earlier] = dueSlots(routine, now);
      if (slot === undefined || store.hasRun(routine.id, slot)) continue;
      if (this.isBusy(routine.id) || !this.anyBusy()) for (const old of earlier.reverse()) this.claim(routine, old, "missed");
      if (this.isBusy(routine.id)) {
        this.claim(routine, slot, "still-running");
        log(`[routines] ${routine.id}: ${slot} skipped, its last run is still going`);
        continue;
      }
      // Another routine's turn. Nothing is written, so this slot is still due at the next tick.
      if (this.anyBusy()) continue;
      const limit = this.deps.overLimit();
      if (limit !== null) {
        if (this.claim(routine, slot, "over-limit") === null) continue;
        this.deps.jobs.skipRoutine(routine.what, routine.id, skippedOverLimit(limit));
        log(`[routines] ${routine.id}: ${slot} skipped, the monthly limit is reached`);
        continue;
      }
      this.run(routine, slot, now);
    }
  }

  // The page's button. Its own slot, so the day's run is still to come.
  runNow(routineId: string): RunNowReply {
    const routine = this.deps.store.get(routineId);
    if (routine === null) return { started: false, sentence: NO_SUCH_ROUTINE };
    if (this.isBusy(routineId)) return { started: false, sentence: ALREADY_RUNNING };
    if (this.anyBusy()) return { started: false, sentence: ANOTHER_RUNNING };
    const limit = this.deps.overLimit();
    if (limit !== null) return { started: false, sentence: limit };
    this.run(routine, `manual ${this.deps.now()}`, null);
    return { started: true };
  }

  // What its run is waiting for in the notch: her yes, or her Start. Null when it isn't.
  waitingFor(routineId: string): PauseReason | null {
    const going = this.going.get(routineId);
    return going === undefined ? null : (this.deps.jobs.get(going.jobId)?.waitingFor ?? null);
  }

  // The routine is being deleted: its run stops, and one waiting for her yes is not sent.
  stop(routineId: string): void {
    const going = this.going.get(routineId);
    if (going !== undefined) this.deps.jobs.cancel(going.jobId);
  }

  // `at` is null for Run now, which is never late.
  private run(routine: Routine, slot: string, at: LocalNow | null): void {
    const { store, jobs, log } = this.deps;
    const runId = this.claim(routine, slot, "running");
    if (runId === null) return;

    const last = this.going.get(routine.id);
    if (jobs.replaceWaiting(routine.id) && last !== undefined) {
      store.settle(last.runId, "replaced");
      log(`[routines] ${routine.id}: the run waiting for a yes was replaced`);
    }

    const late = at === null ? 0 : minutesLate(slot, at);
    const { id, ended } = this.deps.start({
      routineId: routine.id,
      what: routine.what,
      sends: routine.sends,
      needsYou: routine.needsYou,
      note: late > 0 ? lateNote(slot) : null,
    });
    this.going.set(routine.id, { runId, jobId: id });
    log(`[routines] ${routine.id}: ${slot} started as ${id}${late > 0 ? `, ${late} minutes late` : ""}`);
    void ended.then((outcome) => {
      store.settle(runId, outcome);
      if (this.going.get(routine.id)?.runId === runId) this.going.delete(routine.id);
      log(`[routines] ${routine.id}: ${slot} ended, ${outcome}`);
      // Another may have been waiting its turn.
      this.tick();
    });
  }

  // Is this a once-only routine that ended a day ago? One waiting for her yes stays.
  private leaves(routine: Routine, now: LocalNow): boolean {
    if (!isOver(routine.schedule, now) || this.going.has(routine.id)) return false;
    const last = this.deps.store.lastRun(routine.id);
    // Paused over its date, it has no run to count from.
    const ended = last?.at ?? new Date(`${routine.schedule.rule.kind === "once" ? routine.schedule.rule.date : now.date}T23:59:00`).getTime();
    return this.deps.now() - ended > OVER_FOR_MS;
  }

  private claim(routine: Routine, slot: string, outcome: RunOutcome): number | null {
    return this.deps.store.claim(routine.id, slot, outcome, this.deps.now());
  }

  // Going, and not waiting for her.
  private isBusy(routineId: string): boolean {
    const going = this.going.get(routineId);
    return going !== undefined && this.deps.jobs.get(going.jobId)?.state !== "needs-you";
  }

  private anyBusy(): boolean {
    return [...this.going.keys()].some((id) => this.isBusy(id));
  }
}
