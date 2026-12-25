import { UserFixableError } from "../../core/errors.ts";
import { settleDraft, settleSchedule } from "../../core/routines/draft.ts";
import { quittingLoses, routineItem, type RoutineItem, type RoutineReply } from "../../core/routines/page.ts";
import type { RoutineStore } from "../../core/routines/RoutineStore.ts";
import { localNow, nextSlot, slotNow } from "../../core/routines/schedule.ts";
import { UndoDeletes, type UndoDeletesDeps } from "../settings/undoDeletes.ts";
import { NOT_CHECKED, type Routines } from "./routineKeeper.ts";
import { NO_SUCH_ROUTINE, type RoutineRunner } from "./RoutineRunner.ts";

// What the Routines page can do (M47e), behind src/main/settings/settingsHandlers.ts. The page names a routine by id and
// sends words and a schedule for an edit; everything it sends is checked here or in what this calls.
//
// A DELETED ROUTINE IS GONE FROM THE MOMENT IT IS PRESSED: during its Undo it is not listed, not run (RoutineRunner asks
// `hidden`), and can't be edited. The delete itself waits, so Undo brings back all of it, a message waiting for her yes too.

export interface RoutinesPageDeps {
  store: RoutineStore;
  keeper: Pick<Routines, "now" | "noRoom" | "check" | "edit">;
  runner: Pick<RoutineRunner, "runNow" | "stop" | "waitingFor">;
  deletes: UndoDeletes;
  // As the runner's: an edit costs a planning call.
  overLimit: () => string | null;
  now: () => number;
  log: (line: string) => void;
}

// Made before the runner, which asks it what is hidden. `stop` is the runner's.
export function routineDeletes(
  deps: { store: RoutineStore; stop: (id: string) => void } & Pick<UndoDeletesDeps, "log" | "setTimer" | "clearTimer">,
): UndoDeletes {
  return new UndoDeletes({
    ...deps,
    what: "routine",
    commit: (id) => {
      // Before the row goes: a run of it is cancelled, and one waiting for her yes is never sent.
      deps.stop(id);
      return deps.store.remove(id) ? `[routines] ${id}: deleted` : `[routines] ${id}: already gone`;
    },
  });
}

export class RoutinesPage {
  constructor(private readonly deps: RoutinesPageDeps) {}

  list(): RoutineItem[] {
    const { store, runner, deletes } = this.deps;
    const now = localNow(this.deps.now());
    const hidden = deletes.hidden();
    return store
      .list()
      .filter(({ id }) => !hidden.has(id))
      .map((routine) =>
        routineItem(routine, now, {
          last: store.lastRun(routine.id),
          hasRun: (slot) => store.hasRun(routine.id, slot),
          waiting: runner.waitingFor(routine.id),
        }),
      );
  }

  // For the question before quitting.
  quittingLoses(): string | null {
    const { store, deletes } = this.deps;
    const now = localNow(this.deps.now());
    const next = store
      .list()
      .filter(({ id }) => !deletes.hidden().has(id))
      .map((routine) => nextSlot(routine, now, (slot) => store.hasRun(routine.id, slot)))
      .filter((slot) => slot !== null)
      // Slots sort as text.
      .sort();
    return quittingLoses(next[0] ?? null, now);
  }

  runNow(id: string): RoutineReply {
    if (!this.isThere(id)) return GONE;
    const reply = this.deps.runner.runNow(id);
    return reply.started ? { ok: true } : { ok: false, sentence: reply.sentence };
  }

  setPaused(id: string, paused: boolean): RoutineReply {
    if (!this.isThere(id)) return GONE;
    // From this minute on: what was due while it was paused is not run at once.
    if (!this.deps.store.setPaused(id, paused, slotNow(localNow(this.deps.now())))) return GONE;
    this.deps.log(`[routines] ${id}: ${paused ? "paused" : "resumed"}`);
    return { ok: true };
  }

  // The same check as saving one (draft.ts), so an edit can't make a routine that asking couldn't.
  async edit(id: string, given: { what: unknown; when: unknown }): Promise<RoutineReply> {
    const routine = this.deps.store.get(id);
    if (routine === null || !this.isThere(id)) return GONE;
    const limit = this.deps.overLimit();
    if (limit !== null) return { ok: false, sentence: limit };
    try {
      const { keeper } = this.deps;
      const when = typeof given.when === "object" && given.when !== null ? (given.when as Record<string, unknown>) : {};
      const schedule = settleSchedule(when, keeper.now(), routine.schedule.rule);
      const draft = await settleDraft(keeper, { what: given.what, schedule }, id);
      // Asked again: the check takes seconds, and she may have deleted it meanwhile.
      return this.isThere(id) && this.deps.keeper.edit(id, draft) ? { ok: true } : GONE;
    } catch (error) {
      if (error instanceof UserFixableError) return { ok: false, sentence: error.message };
      this.deps.log(`[routines] ${id}: the check of an edit failed (${error instanceof Error ? error.name : "unknown"})`);
      return { ok: false, sentence: NOT_CHECKED };
    }
  }

  delete(id: string): RoutineReply {
    if (!this.isThere(id)) return GONE;
    this.deps.deletes.schedule(id);
    return { ok: true };
  }

  undo(id: string): boolean {
    return this.deps.deletes.undo(id);
  }

  private isThere(id: string): boolean {
    return !this.deps.deletes.hidden().has(id) && this.deps.store.get(id) !== null;
  }
}

const GONE: RoutineReply = { ok: false, sentence: NO_SUCH_ROUTINE };
