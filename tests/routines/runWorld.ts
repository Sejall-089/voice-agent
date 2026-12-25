import { SqliteJobStore } from "../../src/core/jobs/JobStore.ts";
import { JobManager } from "../../src/core/jobs/JobManager.ts";
import { InMemorySpeechStore } from "../../src/core/speechStore.ts";
import { SqliteMemory } from "../../src/core/memory/SqliteMemory.ts";
import { createDatabase } from "../../src/core/memory/db.ts";
import { buildRegistry } from "../../src/core/registry.ts";
import { SqliteRoutineStore, type Routine } from "../../src/core/routines/RoutineStore.ts";
import { weekly } from "../../src/core/routines/schedule.ts";
import { InMemorySettings } from "../../src/core/settings.ts";
import { UnavailableElements } from "../../src/core/screen/UnavailableElements.ts";
import type { TaskSetup } from "../../src/core/task/engine.ts";
import { FollowingTaskWindow } from "../../src/core/task/follow.ts";
import { TaskLock } from "../../src/core/task/lock.ts";
import { PressWaiter } from "../../src/core/task/press.ts";
import { pointToTool } from "../../src/core/tools/task/pointTo.ts";
import { FakeHost, NOTEPAD } from "../fakes/follow.ts";
import { call, FakePressFeed, FakeTaskModel, taskTool, type TaskToolCall } from "../fakes/task.ts";
import type { ActionLogEntry, CapturedContext, LLMClient, ToolChoice, WebSearchSurface } from "../../src/core/types.ts";
import { createRoutineJobs } from "../../src/main/jobs/JobRunner.ts";
import { PillController } from "../../src/main/pill/PillController.ts";
import { buildRoutinePlanner } from "../../src/main/routines/routinePlanner.ts";
import { RoutineRunner } from "../../src/main/routines/RoutineRunner.ts";
import { FakeCalendar } from "../FakeCalendar.ts";
import { FakeWebhookSender } from "../botChainHarness.ts";
import { GmailInbox } from "../../src/core/gmail/GmailInbox.ts";
import { FakeGmail } from "../google/fakeGmail.ts";
import { LiveClipboardShell, settle, tool } from "../jobWorld.ts";
import type { RoutineCheck } from "../../src/core/routines/draft.ts";
import { Routines } from "../../src/main/routines/routineKeeper.ts";
import { routineDeletes, RoutinesPage } from "../../src/main/routines/routinesPage.ts";

// What run.test.ts and page.test.ts run routines in: the real runner, page, jobs, planner, gate, menu, database and jobs notch, over a
// clock the test moves. Stand-ins: the model (scripted, and slow as the real one is), the web search, Slack's sender.

// 2026-12-28 is a Monday. Local time, as the app reads it.
export const at = (day: number, hours: number, minutes: number, seconds = 0): number => new Date(2026, 11, day, hours, minutes, seconds).getTime();
export const NEWS = "tell me the top AI news";
export const POST = "post good morning to the #social channel";

export class Model implements LLMClient {
  asked: { words: string; context: CapturedContext; previous: ActionLogEntry | null; tools: string[] }[] = [];
  // Each entry is thrown once, in order, before the script answers.
  failures: unknown[] = [];
  script: Record<string, ToolChoice> = {
    [NEWS]: tool("webSearch", { query: "top AI news", care: "quick" }),
    [POST]: tool("sendMessage", { channel: "#social", notes: "good morning" }),
  };
  async chooseTool(words: string, context: CapturedContext, tools: { name: string }[], previous: ActionLogEntry | null): Promise<ToolChoice> {
    this.asked.push({ words, context, previous, tools: tools.map((entry) => entry.name) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (this.failures.length > 0) throw this.failures.shift();
    const choice = this.script[words];
    if (choice === undefined) throw new Error("not in the script");
    return choice;
  }
  complete(): Promise<string> {
    return Promise.resolve("Good morning");
  }
}

export function world(options: { db?: ReturnType<typeof createDatabase>; now?: number } = {}) {
  const w = {
    clock: { now: options.now ?? at(28, 8, 59, 50) },
    db: options.db ?? createDatabase(":memory:"),
    model: new Model(),
    shell: new LiveClipboardShell({ clipboard: "something private she copied", confirms: [true] }),
    sender: new FakeWebhookSender(),
    gmail: new FakeGmail(),
    settings: new InMemorySettings(),
    searches: [] as string[],
    // Holds every search until it is let go.
    hold: null as Promise<void> | null,
    limit: null as string | null,
    windows: true,
    chimes: 0,
    busy: false,
    waits: [] as number[],
    lines: [] as string[],
    checks: [] as string[],
    // The windows on her desktop. `front` is what has the keyboard; the app's own snapshot of it is taken at Start.
    host: new FakeHost(),
    front: NOTEPAD,
    acts: [] as TaskToolCall[],
    taskModel: new FakeTaskModel([call("pressControl", { number: 1 }), call("done", { summary: "Word wrap is on." })]),
    pictures: 0,
    checked: { ok: true, sends: [], needsYou: false, onlyWords: false } as RoutineCheck | Error,
  };
  const memory = new SqliteMemory(w.db);
  const store = new SqliteRoutineStore(w.db);
  // The page's Undo, on a timer the test fires.
  const undoTimers: (() => void)[] = [];
  const deletes = routineDeletes({
    store,
    stop: (id) => runner.stop(id),
    log: (line) => w.lines.push(line),
    setTimer: (callback) => (undoTimers.push(callback), callback),
    clearTimer: (callback) => void undoTimers.splice(undoTimers.indexOf(callback as () => void), 1),
  });
  const now = (): number => w.clock.now;
  const jobs = new JobManager({ store: new SqliteJobStore(w.db), now, foregroundFree: () => true });
  jobs.restore();
  const pill = new PillController({
    manager: jobs,
    settings: w.settings,
    surface: { render: () => undefined },
    playChime: () => (w.chimes += 1),
    isBusy: () => w.busy,
    windowsAllows: async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return w.windows;
    },
    now,
  });
  const search: WebSearchSurface["search"] = async (query) => {
    w.searches.push(query);
    await (w.hold ?? new Promise<void>((resolve) => setTimeout(resolve, 0)));
    return { text: "Three things happened.", sources: [], searches: 1 };
  };
  const tools = buildRegistry({ gmail: true, notion: true, calendar: true, email: true, speech: true, pointing: true, connectors: [], jobs: true, webSearch: true });
  const elements = Object.assign(new UnavailableElements(), {
    frontApp: () => Promise.resolve({ own: { process: "notepad", description: "Notepad", product: "" }, hosted: null }),
    frontKind: () => Promise.resolve("other" as const),
  });
  const tasks: TaskSetup = {
    model: w.taskModel,
    window: new FollowingTaskWindow(w.host),
    tools: [pointToTool, taskTool("pressControl", { calls: w.acts })],
    facts: () => Promise.resolve({ pointing: true, english: true, browser: "none", tab: null, ownInFront: false }),
    lock: new TaskLock(),
    log: (line) => w.lines.push(line),
    presses: new PressWaiter(new FakePressFeed()),
    screenshot: () => Promise.resolve((w.pictures += 1, null)),
  };
  let ticking = (): void => undefined;
  const runner = new RoutineRunner({
    store,
    start: createRoutineJobs({
      manager: jobs,
      shell: w.shell,
      log: memory,
      speech: new InMemorySpeechStore(),
      now,
      wait: async (ms) => {
        w.waits.push(ms);
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
      started: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        w.host.snapshotHandle = w.front;
        w.host.foreground = w.front;
      },
      buildPlanner: (parts, may) =>
        buildRoutinePlanner(
          { llm: w.model, tools, memory, sender: w.sender, calendar: new FakeCalendar(), inbox: new GmailInbox({ auth: w.gmail.auth, fetchFn: w.gmail.fetch }), channelDirectory: undefined, jobs, webSearch: { search }, screen: { elements, tasks, taskOff: undefined } },
          parts,
          may,
        ),
    }),
    jobs,
    hidden: () => deletes.hidden(),
    overLimit: () => w.limit,
    now,
    every: (_ms, run) => (ticking = run),
    log: (line) => w.lines.push(line),
  });
  runner.start();

  // The check of an edit: `checked` is what it answers, a moment later, as the real one does (create.test.ts has the real one).
  const keeper = new Routines({ store, surfaces: () => { throw new Error("not used"); }, shell: w.shell as never, now, log: (line) => w.lines.push(line) });
  keeper.check = async (what) => {
    w.checks.push(what);
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (w.checked instanceof Error) throw w.checked;
    return w.checked;
  };
  const page = new RoutinesPage({ store, keeper, runner, deletes, overLimit: () => w.limit, now, log: (line) => w.lines.push(line) });

  const rows = () => jobs.views().map((job) => ({ state: job.state, result: job.result, note: job.note ?? null }));
  return {
    ...w,
    // The live object: the fields a test changes must be the ones the world reads.
    set: w,
    memory, store, jobs, pill, runner, rows, page, deletes,
    undoIsOver: () => undoTimers.splice(0).forEach((callback) => callback()),
    add(id: string, over: Partial<Routine> = {}) {
      store.add(
        { id, what: NEWS, schedule: weekly([1, 2, 3, 4, 5], 9 * 60), sends: [], paused: false, needsYou: false, activeFrom: "2026-12-27 20:00", ...over },
        w.clock.now,
      );
    },
    // The timer's tick at that time, and everything it started run as far as it goes by itself.
    async tickAt(time: number) {
      w.clock.now = time;
      ticking();
      await settle();
    },
    // The jobs notch's own second-by-second tick: the held sound, and Windows' answer to it.
    async quiet() {
      for (let i = 0; i < 3; i += 1) {
        pill.tick();
        await settle(3);
      }
    },
    outcomes: () => w.db.prepare("SELECT routine_id AS id, slot, outcome FROM routine_runs ORDER BY rowid").all(),
  };
}
