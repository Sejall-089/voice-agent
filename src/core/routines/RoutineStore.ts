import type { Database } from "better-sqlite3";
import { weekly, type Schedule, type Timed, type Weekday } from "./schedule.ts";

// Her routines, and what became of each run (M47b). Two tables of the app's one database (core/memory/db.ts).
//
// NEVER TWICE is this file's: a run is CLAIMED, written down once per routine and slot, before anything of it starts.
// The database refuses the second claim, so no timer, clock change, crash or restart can run the same slot again.

export const MAX_ROUTINES = 20;
// Over all of them, on a day when every one runs.
export const MAX_RUNS_A_DAY = 48;
// Her words are a line, not a document (core/tools/remember.ts has the same rule for a fact).
export const ROUTINE_WORDS_MAX = 500;

export interface Routine extends Timed {
  id: string;
  // Her words, without the schedule: "tell me the top AI news". Planned again at every run.
  what: string;
  schedule: Schedule;
  // The sending tools its words planned when it was saved. A run may use no other (core/routines/menu.ts).
  sends: readonly string[];
  // Its words need her screen, so each run waits for her Start (ROUTINE_SCREEN, or a task).
  needsYou: boolean;
}

export type RunOutcome =
  | "running"
  | "done"
  | "failed"
  | "cancelled"
  // Waited for her yes, or her Start, for a day, and nobody answered.
  | "expired"
  // Was still waiting for her when its next run came.
  | "replaced"
  // The app stopped while it was going. Not run again.
  | "interrupted"
  // The PC or the app was off for the whole of its day.
  | "missed"
  // The monthly limit was reached: nothing was asked of a model.
  | "over-limit"
  // Its last run was still going.
  | "still-running";

export interface RoutineRun {
  id: number;
  routineId: string;
  // "2026-12-28 09:00", or "manual …" for Run now.
  slot: string;
  outcome: RunOutcome;
  at: number;
}

export interface RoutineEdit {
  what: string;
  schedule: Schedule;
  sends: readonly string[];
  needsYou: boolean;
  activeFrom: string;
}

export interface RoutineStore {
  list(): Routine[];
  get(id: string): Routine | null;
  add(routine: Routine, at: number): void;
  edit(id: string, edit: RoutineEdit): boolean;
  // Resuming moves `activeFrom`, so what was due while it was paused is not run at once.
  setPaused(id: string, paused: boolean, activeFrom: string): boolean;
  // The routine and its runs.
  remove(id: string): boolean;
  // Write down that this slot is being dealt with. Null when it already was: the caller does nothing.
  claim(routineId: string, slot: string, outcome: RunOutcome, at: number): number | null;
  settle(runId: number, outcome: RunOutcome): void;
  hasRun(routineId: string, slot: string): boolean;
  lastRun(routineId: string): RoutineRun | null;
  // At startup: every run still "running" was cut off. Returns how many.
  interruptRunning(): number;
}

interface RoutineRow {
  id: string;
  what: string;
  days: string;
  time: number;
  schedule: string | null;
  sends: string;
  needs_you: number | null;
  paused: number;
  active_from: string;
}

interface RunRow {
  id: number;
  routine_id: string;
  slot: string;
  outcome: string;
  at: number;
}

const list = (text: string): string[] => (text === "" ? [] : text.split(","));

// `days` stays empty beside a `schedule`, so a version of the app that can't read one never runs the routine.
const fromRow = (row: RoutineRow): Routine => ({
  id: row.id,
  what: row.what,
  schedule:
    row.schedule === null ? weekly(list(row.days).map((day) => Number(day) as Weekday), row.time) : (JSON.parse(row.schedule) as Schedule),
  sends: list(row.sends),
  needsYou: row.needs_you === 1,
  paused: row.paused === 1,
  activeFrom: row.active_from,
});

export class SqliteRoutineStore implements RoutineStore {
  constructor(private readonly db: Database) {}

  list(): Routine[] {
    return this.db.prepare<[], RoutineRow>(`SELECT * FROM routines ORDER BY created_at, id`).all().map(fromRow);
  }

  get(id: string): Routine | null {
    const row = this.db.prepare<[string], RoutineRow>(`SELECT * FROM routines WHERE id = ?`).get(id);
    return row === undefined ? null : fromRow(row);
  }

  add(routine: Routine, at: number): void {
    this.db
      .prepare(
        `INSERT INTO routines (id, what, days, time, schedule, sends, needs_you, paused, active_from, created_at)
         VALUES (@id, @what, '', 0, @schedule, @sends, @needsYou, @paused, @activeFrom, @at)`,
      )
      .run({
        id: routine.id,
        what: routine.what,
        schedule: JSON.stringify(routine.schedule),
        sends: routine.sends.join(","),
        needsYou: routine.needsYou ? 1 : 0,
        paused: routine.paused ? 1 : 0,
        activeFrom: routine.activeFrom,
        at,
      });
  }

  edit(id: string, edit: RoutineEdit): boolean {
    const { changes } = this.db
      .prepare(`UPDATE routines SET what = ?, days = '', time = 0, schedule = ?, sends = ?, needs_you = ?, active_from = ? WHERE id = ?`)
      .run(edit.what, JSON.stringify(edit.schedule), edit.sends.join(","), edit.needsYou ? 1 : 0, edit.activeFrom, id);
    return changes === 1;
  }

  setPaused(id: string, paused: boolean, activeFrom: string): boolean {
    const { changes } = this.db
      .prepare(`UPDATE routines SET paused = ?, active_from = ? WHERE id = ?`)
      .run(paused ? 1 : 0, activeFrom, id);
    return changes === 1;
  }

  remove(id: string): boolean {
    return this.db.transaction(() => {
      this.db.prepare(`DELETE FROM routine_runs WHERE routine_id = ?`).run(id);
      return this.db.prepare(`DELETE FROM routines WHERE id = ?`).run(id).changes === 1;
    })();
  }

  claim(routineId: string, slot: string, outcome: RunOutcome, at: number): number | null {
    const { changes, lastInsertRowid } = this.db
      .prepare(`INSERT OR IGNORE INTO routine_runs (routine_id, slot, outcome, at) VALUES (?, ?, ?, ?)`)
      .run(routineId, slot, outcome, at);
    return changes === 1 ? Number(lastInsertRowid) : null;
  }

  // A run is settled once: what a late finish says about one already replaced or interrupted changes nothing.
  settle(runId: number, outcome: RunOutcome): void {
    this.db.prepare(`UPDATE routine_runs SET outcome = ? WHERE id = ? AND outcome = 'running'`).run(outcome, runId);
  }

  hasRun(routineId: string, slot: string): boolean {
    return (
      this.db.prepare(`SELECT 1 FROM routine_runs WHERE routine_id = ? AND slot = ?`).get(routineId, slot) !== undefined
    );
  }

  lastRun(routineId: string): RoutineRun | null {
    const row = this.db
      .prepare<[string], RunRow>(`SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY id DESC LIMIT 1`)
      .get(routineId);
    return row === undefined
      ? null
      : { id: row.id, routineId: row.routine_id, slot: row.slot, outcome: row.outcome as RunOutcome, at: row.at };
  }

  interruptRunning(): number {
    return this.db.prepare(`UPDATE routine_runs SET outcome = 'interrupted' WHERE outcome = 'running'`).run().changes;
  }
}
