import { randomUUID } from "node:crypto";
import { InMemoryActionLog } from "../../core/actionLog.ts";
import { InMemoryChainState } from "../../core/chainState.ts";
import { ClipboardMemory } from "../../core/clipboardMemory.ts";
import { UserFixableError } from "../../core/errors.ts";
import { JobShell, type ForegroundShell } from "../../core/jobs/JobShell.ts";
import { OPEN_GATE } from "../../core/jobs/gate.ts";
import { TOO_MANY, TOO_MANY_RUNS, type RoutineCheck, type RoutineDraft, type RoutineKeeper, type RoutineSaved } from "../../core/routines/draft.ts";
import { NOTHING_TO_READ, ROUTINE_SCREEN, ROUTINE_SENDS } from "../../core/routines/menu.ts";
import { MAX_ROUTINES, MAX_RUNS_A_DAY, type RoutineEdit, type RoutineStore } from "../../core/routines/RoutineStore.ts";
import { isOver, localNow, nextInWords, slotNow, type LocalNow, type Schedule } from "../../core/routines/schedule.ts";
import { InMemorySpeechStore } from "../../core/speechStore.ts";
import type { LLMClient, Tool } from "../../core/types.ts";
import { neverReached, NOTHING_CAPTURED } from "../jobs/JobRunner.ts";
import { buildRoutinePlanner, type RoutineSurfaces } from "./routinePlanner.ts";

// Checking and saving a routine (M47d).
//
// THE CHECK IS A RUN WITH NOTHING BEHIND IT. Her words go through the very planner a 9:00 run uses, over the same menu,
// so what is refused then is refused now, in the same words. What it can't do is act: every tool on the menu it is given
// has its handler taken out (`hollow`), and what it would show, say, log or ask goes nowhere.

export const NOT_CHECKED = "I couldn't work out how to do that, so nothing was saved. Try saying it another way.";

export const NOT_REACHED = "I couldn't reach OpenAI to check that, so nothing was saved. Check your internet connection, then ask again.";

// Stands for what a step would have found, where a later step is handed it.
const STAND_IN = "(what this step finds)";

// What the check's planner "refuses" a task with: never shown, only recognised. A task has no steps to try before it runs.
const STARTS_A_TASK = "(a task)";

interface Tried {
  tools: string[];
  // The first refusal in the tool's own words. A plan of several steps would wrap it in "step 2 of 3 stopped".
  refused: string | null;
}

// A tool that is asked everything a run would ask it before acting, and then does nothing.
function hollow(tool: Tool, tried: Tried): Tool {
  if (tool.notSetUp !== undefined) return tool;
  // Not its narration, its question or what it says after: they are about an act there won't be.
  const { narrate: _narrate, confirmSummary: _summary, speakConfirm: _asks, speakResult: _says, ...rest } = tool;
  return {
    ...rest,
    risk: "safe",
    // For the plan's own checks, which a run will meet too.
    ...(tool.risk === "dangerous" ? { wouldAsk: true as const } : {}),
    prepare: async (args, deps) => {
      try {
        const reads = typeof tool.readsContext === "function" ? tool.readsContext(args) : tool.readsContext === true;
        // What she copied, which a run never has. (These two declare it, and read her calendar and her inbox.)
        if (reads && !["readSchedule", "readInbox"].includes(tool.name)) throw new UserFixableError(NOTHING_TO_READ);
        return (await tool.prepare?.(args, { ...deps, llm: NO_MODEL })) ?? args;
      } catch (error) {
        if (error instanceof UserFixableError) tried.refused ??= error.message;
        throw error;
      }
    },
    handler: () => {
      tried.tools.push(tool.name);
      return Promise.resolve(STAND_IN);
    },
  };
}

// The check costs one planning call, and no other.
const NO_MODEL: LLMClient = {
  chooseTool: () => Promise.reject(new Error("the check plans once")),
  complete: () => Promise.resolve(STAND_IN),
};

export async function checkRoutine(surfaces: RoutineSurfaces, shell: ForegroundShell, what: string): Promise<RoutineCheck> {
  const tried: Tried = { tools: [], refused: null };
  // A job nobody is in front of, so JobShell sends everything it is given to `record`, and opens nothing.
  const nobody = {
    id: "check",
    isAttached: () => false,
    record: () => undefined,
    takeConfirmPermit: () => "none" as const,
    isCancelled: () => false,
    inTask: () => false,
  };
  const planner = buildRoutinePlanner(
    surfaces,
    {
      shell: new JobShell(shell, nobody, Promise.resolve(NOTHING_CAPTURED.context)),
      log: new InMemoryActionLog(),
      chain: new InMemoryChainState(),
      speech: new InMemorySpeechStore(),
      gate: OPEN_GATE,
      clipboard: new ClipboardMemory(),
    },
    { sends: "any", screen: true },
    { as: (tool) => hollow(tool, tried), taskOff: surfaces.screen.tasks === undefined ? surfaces.screen.taskOff : { sentence: STARTS_A_TASK } },
  );
  const { status, result } = await planner.run(what, NOTHING_CAPTURED);
  if (result === STARTS_A_TASK) return { ok: true, sends: [], needsYou: true, onlyWords: false };
  if (status === "ok" || status === "answered") {
    const uses = (names: readonly string[]): string[] => names.filter((name) => tried.tools.includes(name));
    return { ok: true, sends: uses(ROUTINE_SENDS), needsYou: uses(ROUTINE_SCREEN).length > 0, onlyWords: tried.tools.length === 0 };
  }
  return { ok: false, sentence: tried.refused ?? result ?? NOT_CHECKED };
}

export interface RoutineKeeperDeps {
  store: RoutineStore;
  surfaces: () => RoutineSurfaces;
  shell: ForegroundShell;
  now: () => number;
  log: (line: string) => void;
}

export class Routines implements RoutineKeeper {
  constructor(private readonly deps: RoutineKeeperDeps) {}

  now(): LocalNow {
    return localNow(this.deps.now());
  }

  // Paused ones count: resuming one asks nothing. One that is over doesn't.
  noRoom(schedule: Schedule, editing: string | null): string | null {
    const others = this.deps.store.list().filter((routine) => routine.id !== editing && !isOver(routine.schedule, this.now()));
    if (editing === null && others.length >= MAX_ROUTINES) return TOO_MANY;
    const runs = others.reduce((sum, routine) => sum + routine.schedule.times.length, schedule.times.length);
    return runs > MAX_RUNS_A_DAY ? TOO_MANY_RUNS : null;
  }

  async check(what: string): Promise<RoutineCheck> {
    const checked = await checkRoutine(this.deps.surfaces(), this.deps.shell, what).catch((error: unknown): RoutineCheck => {
      if (neverReached(error)) return { ok: false, sentence: NOT_REACHED };
      throw error;
    });
    this.deps.log(`[routines] checked: ${checked.ok ? `ok, sends with ${checked.sends.join(", ") || "nothing"}${checked.needsYou ? ", waits for Start" : ""}${checked.onlyWords ? ", only words" : ""}` : "refused"}`);
    return checked;
  }

  save({ what, schedule, sends, needsYou }: Omit<RoutineDraft, "onlyWords">): RoutineSaved {
    const { store, now, log } = this.deps;
    const at = localNow(now());
    // Slots up to this minute are not its own, so one made at 10:00 for 9:00 first runs on its next day.
    const routine = { id: `r-${randomUUID().slice(0, 8)}`, what, schedule, sends, needsYou, paused: false, activeFrom: slotNow(at) };
    // Asked again: another may have been saved while her yes was waited for.
    const full = this.noRoom(schedule, null);
    if (full !== null) return { ok: false, sentence: full };
    store.add(routine, now());
    log(`[routines] ${routine.id}: saved`);
    return { ok: true, next: nextInWords(routine, at, () => false) };
  }

  edit(id: string, { what, schedule, sends, needsYou }: RoutineDraft): boolean {
    const edit: RoutineEdit = { what, schedule, sends, needsYou, activeFrom: slotNow(localNow(this.deps.now())) };
    const done = this.deps.store.edit(id, edit);
    if (done) this.deps.log(`[routines] ${id}: edited`);
    return done;
  }
}
