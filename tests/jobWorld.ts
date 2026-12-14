import { InMemoryActionLog } from "../src/core/actionLog.ts";
import type { ChainState } from "../src/core/chainState.ts";
import { JobManager } from "../src/core/jobs/JobManager.ts";
import { InMemoryJobStore, type JobStore } from "../src/core/jobs/JobStore.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { captureContext, Planner } from "../src/core/planner.ts";
import { InMemorySpeechStore } from "../src/core/speechStore.ts";
import type {
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  Memory,
  Tool,
  ToolChoice,
  ToolSchema,
} from "../src/core/types.ts";
import { createJobRunner } from "../src/main/jobs/JobRunner.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import type { MockShellOptions } from "../src/main/shell/MockShell.ts";

// A whole job system in one process, for the M23 tests: the REAL JobManager, JobRunner,
// Planner, gate, facades and confirm queue, over MockShell. Only three things are stand-ins,
// and each is written to be no more lenient than what it replaces:
//
//   the model     answers by instruction from a script, on a LATER TICK (the real one is a
//                 network call; a synchronous fake could only test call order — CLAUDE.md).
//   the shell     MockShell, with a clipboard a test can CHANGE after submission.
//   Gmail         one boolean, which a test can also change.

// The model's answer for each instruction. An instruction with no entry throws, the way an
// unreachable model does.
export class ScriptedLLM implements LLMClient {
  public chooseCalls = 0;
  public previousTurns: (ActionLogEntry | null)[] = [];
  public contexts: CapturedContext[] = [];
  public menus: ToolSchema[][] = [];

  constructor(
    private readonly script: Readonly<Record<string, ToolChoice>>,
    // M37a. Called while a planning call is "in flight", so a test can move its clock by the time
    // the call takes. Absent: nothing moves, as before.
    private readonly whileThinking?: () => void,
  ) {}

  async chooseTool(
    instruction: string,
    context: CapturedContext,
    tools: ToolSchema[],
    previousTurn: ActionLogEntry | null,
  ): Promise<ToolChoice> {
    this.chooseCalls += 1;
    this.contexts.push(context);
    this.previousTurns.push(previousTurn);
    this.menus.push(tools);
    await new Promise((resolve) => setTimeout(resolve, 0));
    this.whileThinking?.();
    const choice = this.script[instruction];
    if (choice === undefined) throw new Error("model unreachable");
    return choice;
  }

  complete(): Promise<string> {
    return Promise.resolve("");
  }
}

// MockShell with a clipboard that can move, and a count of how often it was read.
export class LiveClipboardShell extends MockShell {
  public clipboard: string | null;
  public contextReads = 0;

  constructor(options: Omit<MockShellOptions, "context"> & { clipboard?: string | null }) {
    super({ ...options, context: { selectedText: null, activeApp: null, activeWindowTitle: null } });
    this.clipboard = options.clipboard ?? null;
  }

  override getContext(): Promise<CapturedContext> {
    this.contextReads += 1;
    return Promise.resolve({
      selectedText: this.clipboard,
      activeApp: null,
      activeWindowTitle: null,
    });
  }
}

// Let everything that is ready to run, run. Several turns of the timer queue, because a job
// crosses the model's tick, the chain's preview and the gate before it settles somewhere.
export async function settle(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

// A handle on a promise a test resolves by hand — how a handler is held "mid-step".
export function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

export interface WorldOptions {
  script: Readonly<Record<string, ToolChoice>>;
  tools: Tool[];
  shell?: Omit<MockShellOptions, "context"> & { clipboard?: string | null };
  maxRunning?: number;
  memory?: Memory;
  // M36. A real store in place of the in-memory one, and whether `run` takes the
  // screenshot the shell's last hotkey press started (as main.ts's capture does).
  store?: JobStore;
  withScreen?: boolean;
  // M37a. Time the runs on the world's clock: each planning call takes `planMs` on it, and the
  // runner and the planner are given that clock (as main.ts gives them the real one).
  timed?: { planMs: number };
  // M37b. The planning model for the n-th job (0-based) in place of the script — how a job is
  // planned through the Realtime client over a recorded fake. Absent: the script, as before.
  llmFor?: (scripted: ScriptedLLM, job: number) => LLMClient;
  // M39b. No OpenAI key yet.
  firstRun?: () => boolean;
  // M37b. The runner's own hook: the planning model for a press handed to `run`.
  planningFor?: (press: { close(): void }) => LLMClient;
}

export function jobWorld(options: WorldOptions) {
  const clock = { now: 5_000_000 };
  const shell = new LiveClipboardShell(options.shell ?? {});
  const gmail = { emailOpen: false, hasOpenEmail: () => Promise.resolve(gmail.emailOpen) };
  const log = new InMemoryActionLog();
  const speech = new InMemorySpeechStore();
  // Typed as the in-memory store for the tests that read `records`; a test passing a real one
  // reads it through its own handle.
  const store = (options.store ?? new InMemoryJobStore()) as InMemoryJobStore;
  const timed = options.timed;
  const llm = new ScriptedLLM(
    options.script,
    timed === undefined ? undefined : () => (clock.now += timed.planMs),
  );
  let seq = 0;
  const manager = new JobManager({
    store,
    now: () => clock.now,
    newId: () => `job${(seq += 1)}`,
    foregroundFree: () => shell.isForegroundFree(),
    ...(options.maxRunning === undefined ? {} : { maxRunning: options.maxRunning }),
  });
  // Each job's own chain state, in submission order — so a test can ask two of them at once.
  const chains: ChainState[] = [];

  const run = createJobRunner({
    manager,
    shell,
    log,
    speech,
    ...(timed === undefined ? {} : { now: () => clock.now }),
    ...(options.planningFor === undefined ? {} : { planningFor: options.planningFor }),
    ...(options.firstRun === undefined ? {} : { firstRun: options.firstRun }),
    capture: () =>
      captureContext(
        shell,
        gmail,
        // As main.ts does: the picture the press started, and the setting, read per instruction.
        options.withScreen === true
          ? { screen: () => shell.takeScreenshot(), seeScreen: options.shell?.seeScreen ?? (() => true) }
          : {},
      ),
    buildPlanner: (parts) => {
      const job = chains.length;
      chains.push(parts.chain);
      return new Planner(
        parts.llm ?? options.llmFor?.(llm, job) ?? llm,
        parts.shell,
        options.tools,
        (options.memory ?? new NoopMemoryResolver()) as Memory,
        parts.log,
        undefined, // sender
        undefined, // gmail
        undefined, // draft
        undefined, // notion
        undefined, // calendar
        parts.speech,
        undefined, // screen
        undefined, // elements
        undefined, // chooser
        // Never the real clock: a chain holds its preview on screen for a minimum time.
        () => Promise.resolve(),
        parts.chain,
        undefined, // channel directory
        parts.gate,
        manager,
        timed === undefined ? undefined : () => clock.now,
        // As main.ts does (M37b fix): the runner's one clipboard memory, shared by every job.
        parts.clipboard,
      );
    },
  });

  return { clock, shell, gmail, log, speech, store, llm, manager, chains, run };
}

export type World = ReturnType<typeof jobWorld>;

export const tool = (name: string, input: Record<string, unknown> = {}): ToolChoice => ({
  kind: "tool",
  name,
  input,
});

export const plan = (
  ...steps: { tool: string; arguments?: Record<string, unknown> }[]
): ToolChoice => ({
  kind: "plan",
  steps: steps.map((step) => ({
    tool: step.tool,
    arguments: step.arguments ?? {},
    describe: `do ${step.tool}`,
  })),
});
