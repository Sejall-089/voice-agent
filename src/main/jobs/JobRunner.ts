import { content } from "../../core/logRedact.ts";
import { InMemoryChainState } from "../../core/chainState.ts";
import { ClipboardMemory } from "../../core/clipboardMemory.ts";
import type { ChainState } from "../../core/chainState.ts";
import type { JobGate } from "../../core/jobs/gate.ts";
import type { JobManager } from "../../core/jobs/JobManager.ts";
import { JobLog, JobShell, JobSpeechStore, RoutineLog } from "../../core/jobs/JobShell.ts";
import type { ForegroundShell, JobHandle } from "../../core/jobs/JobShell.ts";
import type { InstructionInput } from "../../core/jobs/JobStore.ts";
import { CANCELLED_BEFORE_START, EXPIRED, QUEUED_NOTICE } from "../../core/jobs/messages.ts";
import type { RoutineMay } from "../../core/routines/menu.ts";
import { preparedNote } from "../../core/routines/schedule.ts";
import type { Clock } from "../../core/timing.ts";
import type { Captured } from "../../core/planner.ts";
import type { SpeechStore } from "../../core/speechStore.ts";
import type { ActionLog, LLMClient, PlannerOutcome } from "../../core/types.ts";
import type { OSShell } from "../shell/OSShell.ts";
import { NO_CONNECTION_CODES } from "../../core/errors.ts";
import { createRunInstruction, failureText } from "../runInstruction.ts";

// One instruction becomes one job (M23). This is the call site that used to be
// `runInstruction(instruction)` and still has its signature: the hotkey handler hands it a
// string and does not learn that anything changed. (M34: and, optionally, whether that string
// was typed or spoken — written to the job's record for a person to read, and never handed to
// the planner.)
//
// What it does for each instruction:
//   1. opens a job, attached, and STARTS CAPTURING CONTEXT AT ONCE — the clipboard and the
//      email-open flag as they are when the instruction is given, not when the job gets a slot;
//   2. builds that job its OWN planner over facades of the shell, the log and the speech store
//      (core/jobs/JobShell.ts), with its own chain state and its own gate — so two jobs cannot
//      share a step counter, and a detached one cannot reach the bar;
//   3. runs it through the same `createRunInstruction` every instruction has gone through
//      since M8, which is what keeps the Thinking… indicator, the `[main]` ground-truth line
//      and the "it threw" report exactly as they were for an attached job;
//   4. records how it ended.
//
// No electron import: the whole thing runs under vitest against MockShell.

// The per-job pieces a planner is built from. Everything else a planner needs (the model, the
// registry, memory, the surfaces) is shared and is the builder's own business.
export interface JobPlannerParts {
  shell: OSShell;
  log: ActionLog;
  chain: ChainState;
  speech: SpeechStore;
  gate: JobGate;
  // M37b. This instruction's own planning model (the Realtime client over its press), when it
  // has one. Absent: the builder's shared model.
  llm?: LLMClient;
  // M37b fix. What the clipboard held at the previous request: ONE for the runner, the same for
  // every job, so the M36 "not copied since the previous request" label can be sent at all.
  clipboard: ClipboardMemory;
}

// A press's Realtime session, as the runner handles it: turned into a planning model, and closed.
export interface RunnerPress {
  close(): void;
}

export interface JobPlanner {
  run(instruction: string, captured: Captured): Promise<PlannerOutcome>;
  // M43c part 2. The file picked in the open-file dialog, answered against the words that offered it
  // (Planner.readChosenFile). Optional so a test's planner need not have it; the real one does.
  readChosenFile?(instruction: string, path: string, captured: Captured): Promise<PlannerOutcome>;
}

// M43c part 2. What a job is, past its words: a file picked in the open-file dialog, for readFile to read.
export interface JobExtras {
  chosenFile?: string;
}

export interface JobRunnerDeps {
  manager: JobManager;
  // The REAL shell, log and speech store — the ones in front of the user.
  shell: ForegroundShell;
  log: ActionLog;
  speech: SpeechStore;
  // Capture context now (core/planner.ts, `captureContext`, over the real shell and Gmail).
  capture: () => Promise<Captured>;
  buildPlanner: (parts: JobPlannerParts) => JobPlanner;
  // M37a. The clock each run is timed on (core/timing.ts). main.ts passes the real one.
  now?: Clock;
  // M37b. The planning model for a press (main.ts: a RealtimePlanningClient over it).
  planningFor?: (press: RunnerPress) => LLMClient;
  // M39b. True while there is no OpenAI key (settingsHandlers.ts firstRun): a run that then
  // throws shows the first-run look ("Add your OpenAI key to start") instead of RUN_FAILED.
  firstRun?: () => boolean;
}

type EndState = "done" | "failed" | "cancelled" | "expired";

export function endStateOf(outcome: PlannerOutcome | undefined): EndState {
  if (outcome === undefined) return "failed";
  if (outcome.status === "ok" || outcome.status === "answered") return "done";
  if (outcome.status === "cancelled") return "cancelled";
  if (outcome.status === "expired") return "expired";
  return "failed";
}

export function createJobRunner(
  deps: JobRunnerDeps,
): (
  instruction: string,
  input?: InstructionInput,
  timing?: { heardMs?: number },
  press?: RunnerPress | null,
  extras?: JobExtras,
) => Promise<void> {
  const { manager } = deps;
  // M37b fix: one for every job this runner starts (see JobPlannerParts.clipboard).
  const clipboard = new ClipboardMemory();

  // Two things the bar has to be told when a job's standing changes, and only then.
  manager.onChange((change) => {
    // Detached: the job no longer speaks through the bar, so the indicator it turned on is
    // turned off here — its own `showThinking(false)`, when the run ends, will go nowhere.
    //
    // (M25) And logged with what did it, so a job found in the pill can be traced live to the
    // press, click or submission that put it there. The instruction is cut to 40 characters.
    if (change.type === "detached") {
      const job = change.job;
      // M35 (B5): the instruction excerpt is the user's words, so it comes LAST, marked as content
      // (core/logRedact.ts) — an exported log keeps the state and step and leaves the words out.
      console.log(
        `[main] job ${job.id} detached by ${change.trigger} (${job.state}, step ${job.step}/${job.total}): ` +
          content(`"${job.instruction.slice(0, 40)}"`),
      );
      deps.shell.showThinking(false);
    }
    // Queued while the user is still looking: say so, rather than let "Thinking…" sit there.
    if (change.type === "state" && change.job.state === "queued" && change.job.attached) {
      void deps.shell.executeAction({ kind: "notify", payload: QUEUED_NOTICE });
    }
  });

  return async (
    instruction: string,
    input?: InstructionInput,
    timing?: { heardMs?: number },
    press?: RunnerPress | null,
    extras?: JobExtras,
  ): Promise<void> => {
    try {
      await runJob(instruction, input, timing, press ?? null, extras ?? {});
    } finally {
      // M37b. The session lives as long as the instruction's run, retry and chain included.
      press?.close();
    }
  };

  async function runJob(
    instruction: string,
    input: InstructionInput | undefined,
    timing: { heardMs?: number } | undefined,
    press: RunnerPress | null,
    extras: JobExtras,
  ): Promise<void> {
    if (instruction.trim().length === 0) return;

    const id = manager.submit(instruction, input ?? null);
    // Started HERE, synchronously with the submission, and awaited later inside the run — so
    // what is captured is the moment the instruction was given.
    const capturing = deps.capture();
    // If the run never gets as far as awaiting it, a failed capture must not surface as an
    // unhandled rejection on top of the failure that stopped the run.
    capturing.catch(() => undefined);

    const handle = handleFor(manager, id);
    const shell = new JobShell(
      deps.shell,
      handle,
      capturing.then((captured) => captured.context),
    );
    const log = new JobLog(deps.log, handle);
    const planner = deps.buildPlanner({
      shell,
      log,
      chain: new InMemoryChainState(),
      speech: new JobSpeechStore(deps.speech, handle),
      gate: manager.gateFor(id),
      clipboard,
      ...(press !== null && deps.planningFor !== undefined ? { llm: deps.planningFor(press) } : {}),
    });

    let outcome: PlannerOutcome | undefined;
    let failure: unknown;
    const run = createRunInstruction(
      {
        run: async (text: string): Promise<PlannerOutcome> => {
          try {
            const chosen = extras.chosenFile;
            if (chosen === undefined) outcome = await planner.run(text, await capturing);
            else if (planner.readChosenFile !== undefined) outcome = await planner.readChosenFile(text, chosen, await capturing);
            else throw new Error("this planner cannot read a chosen file");
          } catch (error) {
            failure = error;
            throw error;
          }
          return outcome;
        },
      },
      shell,
      log,
      // M37a. Timed whenever the runner has a clock; the heard time is the hotkey's, when spoken.
      deps.now === undefined
        ? undefined
        : { ...(timing?.heardMs === undefined ? {} : { heardMs: timing.heardMs }), now: deps.now },
      deps.firstRun,
    );
    await run(instruction);

    // `outcome` undefined means the run threw; `createRunInstruction` has already reported it
    // (to the bar or to the job's record, whichever the job could reach) and logged it. The job keeps
    // the words that were shown, which is what History has.
    manager.finish(id, endStateOf(outcome), outcome === undefined ? failureText(failure, deps.firstRun?.() === true) : outcome.result);
  }
}

function handleFor(manager: JobManager, id: string): JobHandle {
  return {
    id,
    isAttached: () => manager.isAttached(id),
    record: (line) => manager.appendLine(id, line),
    takeConfirmPermit: () => manager.takeConfirmPermit(id),
    isCancelled: () => manager.isCancelRequested(id),
    inTask: () => manager.isInTask(id),
  };
}

// --- A routine's run (M47c) ---

// Nothing about the moment goes with it: nobody is asking, so nothing on the clipboard, on the screen or open in an
// app was meant for it. There is no way to pass any of it here.
export const NOTHING_CAPTURED: Captured = {
  context: { selectedText: null, activeApp: null, activeWindowTitle: null },
  planning: { emailHint: false, emailCheckMs: 0, clipboardChars: 0, screenBytes: 0 },
};

// Just started, or just woken, the PC may have no network yet.
export const ROUTINE_TRIES = 3;
export const ROUTINE_RETRY_MS = 60_000;

export interface RoutineJob {
  routineId: string;
  what: string;
  sends: readonly string[];
  // It needs her screen: nothing of it starts before she presses Start.
  needsYou: boolean;
  // "Late: this was for 9:00 AM.", or null.
  note: string | null;
}

export interface RoutineJobDeps extends Pick<JobRunnerDeps, "manager" | "shell" | "log" | "speech" | "now"> {
  // The planner for one run, over the menu that routine may use (main/routines/routinePlanner.ts).
  buildPlanner: (parts: JobPlannerParts, may: RoutineMay) => JobPlanner;
  // She pressed Start: which window is hers is read now, as the hotkey does for a request of hers.
  started: () => Promise<void>;
  wait: (ms: number) => Promise<void>;
}

// Starts it in the background, and says when it has ended. `ended` never rejects.
export function createRoutineJobs(deps: RoutineJobDeps): (job: RoutineJob) => { id: string; ended: Promise<EndState> } {
  const { manager } = deps;
  const now = deps.now ?? Date.now;

  return ({ routineId, what, sends, needsYou, note }) => {
    const id = manager.submitRoutine(what, { routineId, note });
    return { id, ended: run().catch(() => "failed" as const) };

    async function run(): Promise<EndState> {
      let readyFrom: number | null = null;
      const handle: JobHandle = {
        ...handleFor(manager, id),
        mayPressMediaKeys: true,
        confirmNote: () => {
          const since = manager.waitedFrom(id);
          // Her Start came before anything was prepared: that wait is not what the note is about.
          return since === null || since === readyFrom ? null : preparedNote(since, now());
        },
      };
      const shell = new JobShell(deps.shell, handle, Promise.resolve(NOTHING_CAPTURED.context));
      const log = new RoutineLog(deps.log, handle);
      if (needsYou) {
        const answer = await manager.waitForStart(id);
        if (answer !== "go") {
          const result = answer === "expired" ? (manager.gateFor(id).expiredText?.() ?? EXPIRED) : CANCELLED_BEFORE_START;
          log.logAction({ ts: new Date(now()).toISOString(), instruction: what, tool: null, arguments: null, result, status: answer });
          manager.finish(id, answer, result);
          return answer;
        }
        readyFrom = manager.waitedFrom(id);
        await deps.started();
      }
      const planner = deps.buildPlanner(
        {
          shell,
          log,
          chain: new InMemoryChainState(),
          speech: new JobSpeechStore(deps.speech, handle),
          gate: manager.gateFor(id),
          // Its own: the shared one remembers HER last clipboard, for her next request.
          clipboard: new ClipboardMemory(),
        },
        { sends, screen: needsYou },
      );

      let outcome: PlannerOutcome | undefined;
      let failure: unknown;
      const attempt = async (tries: number): Promise<PlannerOutcome> => {
        try {
          return await planner.run(what, NOTHING_CAPTURED);
        } catch (error) {
          // Only a run that never got an answer from the model, and has done nothing. A step entered (`step`) may have
          // sent something, so that is never tried again.
          const untouched = manager.get(id)?.step === 0 && !manager.isCancelRequested(id);
          // One she started tells her at once instead: she is there.
          if (needsYou || tries >= ROUTINE_TRIES || !untouched || !neverReached(error)) throw error;
          console.log(`[routines] ${id}: no connection, try ${tries} of ${ROUTINE_TRIES}`);
          await deps.wait(ROUTINE_RETRY_MS);
          if (manager.isCancelRequested(id)) throw error;
          return await attempt(tries + 1);
        }
      };
      await createRunInstruction(
        {
          run: async (): Promise<PlannerOutcome> => {
            try {
              outcome = await attempt(1);
              return outcome;
            } catch (error) {
              failure = error;
              throw error;
            }
          },
        },
        shell,
        log,
        deps.now === undefined ? undefined : { now: deps.now },
      )(what);
      const state = endStateOf(outcome);
      manager.finish(id, state, outcome === undefined ? failureText(failure, false) : outcome.result);
      return state;
    }
  };
}

// Did the request never get an answer? The SDKs' own classes for it, or a system error's code, here or in a cause. An
// answer that said no (a wrong key, no credit left) has a status, and is not this.
export function neverReached(error: unknown): boolean {
  let at: unknown = error;
  for (let depth = 0; depth < 4 && at instanceof Error; depth += 1) {
    if (typeof (at as { status?: unknown }).status === "number") return false;
    if (/^APIConnection(?:Timeout)?Error$/.test(at.constructor.name)) return true;
    const code = (at as { code?: unknown }).code;
    if (typeof code === "string" && NO_CONNECTION_CODES.has(code)) return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}
