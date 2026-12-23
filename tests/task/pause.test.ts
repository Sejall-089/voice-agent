// M45 F18 (her 8.3). Pausing a task with the hotkey, through the REAL hotkey handler, job manager, planner and window
// follower. Only the desktop, the model and her presses are fakes, each async as the real one is: what matters here is
// the order things land in (CLAUDE.md, M16.11).
import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import { JobManager } from "../../src/core/jobs/JobManager.ts";
import { InMemoryJobStore } from "../../src/core/jobs/JobStore.ts";
import { NoopMemoryResolver } from "../../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../../src/core/planner.ts";
import { EXPIRED_TASK, FOCUS_NOT_BACK, type TaskSetup } from "../../src/core/task/engine.ts";
import { FollowingTaskWindow } from "../../src/core/task/follow.ts";
import { TaskLock } from "../../src/core/task/lock.ts";
import { PressWaiter } from "../../src/core/task/press.ts";
import type { TaskFacts, TaskModelReply } from "../../src/core/task/types.ts";
import { pointToTool } from "../../src/core/tools/task/pointTo.ts";
import type { Tool } from "../../src/core/types.ts";
import { CHAIN_RUNNING, CONFIRM_WAITING, createOnInstructionHotkey } from "../../src/main/instructionHotkey.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import { FakeLLM } from "../FakeLLM.ts";
import { FakeScreen } from "../FakeScreen.ts";
import { FakeHost, ISLAND, NOTEPAD, OTHER, tick } from "../fakes/follow.ts";
import { FakePressFeed, FakeTaskModel, call, taskTool, type TaskToolCall } from "../fakes/task.ts";
import { deferred } from "../jobWorld.ts";

const NO_CONTEXT = { selectedText: null, activeApp: null, activeWindowTitle: null };
const ON: TaskFacts = { pointing: true, english: true, browser: "none", tab: null, ownInFront: false };

// A tool that acts for as long as the test holds it.
function slowTool(name: string, until: Promise<void>, calls: TaskToolCall[]): Tool {
  const quick = taskTool(name, { calls });
  return {
    ...quick,
    handler: async (input, deps) => {
      const said = await quick.handler(input, deps);
      await until;
      return said;
    },
  };
}

function world(options: { mode?: "show" | "do"; replies: TaskModelReply[]; tools?: Tool[]; onAsk?: (call: number) => void; now?: () => number }) {
  const host = new FakeHost();
  const window = new FollowingTaskWindow(host);
  const manager = new JobManager({ store: new InMemoryJobStore(), now: options.now });
  const calls: TaskToolCall[] = [];
  const lines: string[] = [];
  const feed = new FakePressFeed();
  const screen = new FakeScreen();
  const shell = new MockShell({ context: NO_CONTEXT });
  const model = new FakeTaskModel(options.replies);
  const asked = {
    nextTaskStep: (...args: Parameters<FakeTaskModel["nextTaskStep"]>) => {
      const reply = model.nextTaskStep(...args);
      options.onAsk?.(model.calls);
      return reply;
    },
  };
  const setup: TaskSetup = {
    model: asked,
    window,
    tools: options.tools ?? [pointToTool, taskTool("pressControl", { calls })],
    facts: () => Promise.resolve(ON),
    lock: new TaskLock(),
    log: (line) => lines.push(line),
    presses: new PressWaiter(feed),
  };
  const id = manager.submit("turn on word wrap");
  const planner = new Planner(
    new FakeLLM({ kind: "task", goal: "turn on word wrap", mode: options.mode ?? "do" }), shell, [], new NoopMemoryResolver(),
    new InMemoryActionLog(), undefined, undefined, undefined, undefined, undefined, undefined, screen, undefined, undefined,
    () => Promise.resolve(), undefined, undefined, manager.gateFor(id), undefined, options.now ?? (() => Date.now()),
    undefined, undefined, undefined, setup,
  );
  // The bar opens with the keyboard, as the real one does, and stays open.
  const events: string[] = [];
  const prefills: (string | undefined)[] = [];
  const press = createOnInstructionHotkey({
    shell: {
      isConfirmPending: () => shell.isConfirmPending(),
      isAskPending: () => false,
      focusAsk: () => undefined,
      refocusCapture: () => false,
      narrate: (text) => void events.push(`narrate:${text}`),
      showInput: (prefill?: string) => {
        events.push("bar");
        prefills.push(prefill);
        host.foreground = ISLAND;
        return new Promise<string>(() => undefined);
      },
      clearPointer: () => undefined,
      beginScreenCapture: () => undefined,
      submitSpoken: () => false,
      snapshotPointTarget: () => Promise.resolve(),
    },
    dictation: null,
    voice: null,
    speech: null,
    chain: { isRunning: () => manager.attachedBlocks() },
    pauseAfterStep: (again) => manager.pauseAfterStep(again),
    detach: () => void manager.detachAttached("hotkey"),
    runInstruction: () => Promise.resolve(),
  });
  const paused = async (): Promise<void> => {
    for (let i = 0; i < 400 && manager.get(id)?.state !== "needs-you"; i += 1) await tick();
    expect(manager.get(id)).toMatchObject({ state: "needs-you", waitingFor: "foreground-only" });
    for (let i = 0; i < 20; i += 1) await tick();
  };
  const run = planner.run("turn on word wrap");
  return { host, window, manager, id, calls, lines, feed, screen, shell, model, events, prefills, press, paused, run };
}

type World = ReturnType<typeof world>;
const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !done(); i += 1) await tick();
  expect(done()).toBe(true);
};
// What the desktop was made to do since `from`.
const moved = (w: World, from: number): string[] => w.host.calls.slice(from).filter((entry) => !entry.startsWith("read"));

const THREE = [
  call("pressControl", { number: 1 }),
  call("pressControl", { number: 2 }),
  call("done", { summary: "Word wrap is on." }),
];

describe("pressed between steps", () => {
  it("while the model is asked: the keyboard stays in the bar, nothing is acted on, and nothing is read", async () => {
    let pressed = false;
    const w: World = world({
      replies: THREE,
      onAsk: (n) => {
        if (n !== 2) return;
        pressed = true;
        w.press();
      },
    });
    await until(() => pressed);
    const before = w.host.calls.length;
    await w.paused();
    expect(w.host.foreground).toBe(ISLAND);
    expect(w.host.calls.slice(before)).toEqual([]);
    expect(w.calls).toHaveLength(1);
  });

  it("while the window is read: the keyboard is not taken from the bar", async () => {
    const w = world({ replies: THREE });
    // The confirm-less first act is over; one of ours is in front as round 2 looks, and she presses during that look.
    const front = w.host.front.bind(w.host);
    let looks = 0;
    w.host.front = async () => {
      const seen = await front();
      if (w.calls.length === 1 && w.manager.attachedBlocks() === false && (looks += 1) === 1) w.press();
      return seen;
    };
    await until(() => w.events.includes("bar"));
    const before = w.host.calls.length;
    await w.paused();
    expect(w.host.foreground).toBe(ISLAND);
    expect(moved(w, before)).toEqual([]);
  });

  it("Resume reads the window again and asks again: the step picked before the pause is never run", async () => {
    let pressed = false;
    const w: World = world({
      replies: [call("pressControl", { number: 1 }), call("pressControl", { number: 1 }), call("pressControl", { number: 2 }), call("done", { summary: "Done." })],
      onAsk: (n) => {
        if (n !== 2 || pressed) return;
        pressed = true;
        w.press();
      },
    });
    await w.paused();
    const reads = w.host.calls.filter((entry) => entry.startsWith("read")).length;
    expect(w.manager.resume(w.id)).toBe("ok");
    expect((await w.run).result).toBe("Done.");
    expect(w.calls.map(({ deps }) => deps.task?.control?.name)).toEqual(["File", "View"]);
    expect(w.host.calls.filter((entry) => entry.startsWith("read")).length).toBeGreaterThan(reads);
  });
});

describe("the pause itself", () => {
  // Paused while the model was asked for the second step; `at` is the clock, which the test moves.
  async function pausedAt(replies: TaskModelReply[]): Promise<{ w: World; at: { ms: number } }> {
    const at = { ms: 1_000_000 };
    let pressed = false;
    const w: World = world({
      replies,
      now: () => at.ms,
      onAsk: (n) => {
        if (n !== 2 || pressed) return;
        pressed = true;
        w.press();
      },
    });
    await w.paused();
    return { w, at };
  }

  it("is not the task's own time: ten minutes later it still goes on", async () => {
    const { w, at } = await pausedAt([call("pressControl", { number: 1 }), call("pressControl", { number: 2 }), ...THREE.slice(1)]);
    at.ms += 10 * 60_000;
    expect(w.manager.resume(w.id)).toBe("ok");
    expect((await w.run).result).toBe("Word wrap is on.");
  });

  it("left too long, it ends as one that waited too long, and nothing more is done", async () => {
    const { w, at } = await pausedAt(THREE);
    at.ms += 31 * 60_000;
    expect(w.manager.expireDue()).toBe(1);
    expect((await w.run).result).toContain(EXPIRED_TASK);
    expect(w.calls).toHaveLength(1);
  });

  it("stopped while it waits to look at the window: it ends there, and doesn't look", async () => {
    const calls: TaskToolCall[] = [];
    const hold = deferred();
    const at = { ms: 1_000_000 };
    const w = world({ replies: THREE, tools: [slowTool("pressControl", hold.promise, calls)], now: () => at.ms });
    await until(() => calls.length === 1);
    w.press();
    hold.resolve();
    await w.paused();
    const before = w.host.calls.length;
    at.ms += 31 * 60_000;
    w.manager.expireDue();
    expect((await w.run).result).toContain(EXPIRED_TASK);
    expect(w.host.calls.slice(before)).toEqual([]);
    expect(w.model.calls).toBe(1);
  });

  it("another window she goes to as the step ends is not her leaving the task", async () => {
    const calls: TaskToolCall[] = [];
    const hold = deferred();
    const w = world({ replies: THREE, tools: [slowTool("pressControl", hold.promise, calls)] });
    await until(() => calls.length === 1);
    w.press();
    hold.resolve();
    await until(() => w.events.includes("bar"));
    w.host.bringUp(OTHER);
    await w.paused();
    w.manager.resume(w.id);
    expect((await w.run).result).toBe("Word wrap is on.");
  });

  it("pressed again right after Resume, from another app: that app keeps the front", async () => {
    const { w } = await pausedAt([call("pressControl", { number: 1 }), ...THREE.slice(1)]);
    w.host.bringUp(OTHER);
    // She presses as the island steps aside for the way back, with the bar not in front yet.
    const aside = w.host.stepAside.bind(w.host);
    let once = false;
    w.host.stepAside = async () => {
      await aside();
      if (once) return;
      once = true;
      w.press();
      w.host.bringUp(OTHER);
    };
    w.manager.resume(w.id);
    await until(() => once);
    await w.paused();
    expect(w.host.calls.filter((entry) => entry.startsWith("bringForward"))).toEqual([]);
  });
});

describe("pressed during a step", () => {
  it("is remembered: the step finishes, then the task pauses and the bar opens by itself", async () => {
    const calls: TaskToolCall[] = [];
    const hold = deferred();
    const w = world({ replies: THREE, tools: [slowTool("pressControl", hold.promise, calls)] });
    await until(() => calls.length === 1);
    w.press();
    w.press(); // the key's own repeat
    await tick();
    expect(w.events).toEqual([]);
    expect(w.host.foreground).toBe(NOTEPAD);
    hold.resolve();
    await w.paused();
    expect(w.events.filter((event) => event === "bar")).toHaveLength(1);
    expect(w.events.some((event) => event.includes(CHAIN_RUNNING))).toBe(false);
    expect(w.host.foreground).toBe(ISLAND);
    expect(calls).toHaveLength(1);
    w.manager.resume(w.id);
    expect((await w.run).result).toBe("Word wrap is on.");
    expect(calls).toHaveLength(2);
    expect(w.events.filter((event) => event === "bar")).toHaveLength(1);
  });

  it("with a confirm on screen it is refused as before, and nothing is remembered", async () => {
    const calls: TaskToolCall[] = [];
    const w = world({
      replies: [call("pressControl", { number: 1 }), call("done", { summary: "Sent." })],
      tools: [taskTool("pressControl", { calls, risk: "dangerous" })],
    });
    const answered = deferred<boolean>();
    let pending = false;
    w.shell.confirm = async () => {
      pending = true;
      const said = await answered.promise;
      pending = false;
      return said;
    };
    w.shell.isConfirmPending = () => pending;
    await until(() => pending);
    w.press();
    expect(w.events[0]).toBe(`narrate:${CONFIRM_WAITING}`);
    answered.resolve(true);
    expect((await w.run).result).toBe("Sent.");
    expect(w.events).not.toContain("bar");
  });

  it("a job that is not a task still blocks the press, and says so", async () => {
    const manager = new JobManager({ store: new InMemoryJobStore() });
    const id = manager.submit("reply to this");
    const gate = manager.gateFor(id);
    await gate.admit({ tools: ["draftReply"], statusOnly: false });
    await gate.enterStep({ tool: "draftReply", index: 1, total: 1, foregroundOnly: true });
    let again = 0;
    expect(manager.pauseAfterStep(() => (again += 1))).toBe("no");
    gate.leaveStep();
    expect(again).toBe(0);
  });
});

describe("pressed while a walkthrough waits for her click", () => {
  it("pauses at once: the box goes, the bar opens, and the wait is not counted as a step", async () => {
    const w = world({
      mode: "show",
      replies: [
        call("pointTo", { number: 1, say: "Click File." }),
        call("pointTo", { number: 2, say: "Click View." }),
        call("done", { summary: "There." }),
      ],
    });
    await until(() => w.feed.listening === 1);
    w.press();
    await w.paused();
    expect(w.events).toContain("bar");
    expect(w.feed.listening).toBe(0);
    expect(w.lines.some((line) => line.includes("outcome paused"))).toBe(true);
    w.manager.resume(w.id);
    await until(() => w.feed.listening === 1);
    expect(w.screen.pointed.at(-1)!.label).toBe("Step 1: View");
    w.manager.cancel(w.id);
    await w.run;
  });

  it("the notch's Stop there is a stop, not a pause", async () => {
    const w = world({ mode: "show", replies: [call("pointTo", { number: 1, say: "Click File." })] });
    await until(() => w.feed.listening === 1);
    w.manager.cancel(w.id);
    await w.run;
    expect(w.lines.some((line) => line.includes("outcome paused"))).toBe(false);
    expect(w.lines.some((line) => line.includes("outcome stopped"))).toBe(true);
  });
});

describe("Ask again during a step", () => {
  it("comes back with its words when the step is over", async () => {
    const calls: TaskToolCall[] = [];
    const hold = deferred();
    const w = world({ replies: THREE, tools: [slowTool("pressControl", hold.promise, calls)] });
    await until(() => calls.length === 1);
    w.press({ prefill: "open the archive" });
    hold.resolve();
    await w.paused();
    expect(w.prefills).toEqual(["open the archive"]);
    w.manager.cancel(w.id);
    await w.run;
  });
});

describe("paused again and again at one box", () => {
  it("is not going round: each pause takes its own step back", async () => {
    const w = world({ mode: "show", replies: [...Array.from({ length: 4 }, () => call("pointTo", { number: 1, say: "Click File." })), call("done", { summary: "There." })] });
    for (let n = 1; n <= 3; n += 1) {
      await until(() => w.feed.listening === 1);
      w.press();
      await w.paused();
      w.manager.resume(w.id);
    }
    await until(() => w.feed.listening === 1);
    expect(w.screen.pointed.at(-1)!.label).toBe("Step 1: File");
    w.manager.cancel(w.id);
    await w.run;
  });
});

describe("Resume brings the task's window back", () => {
  async function pausedElsewhere(options: { works?: boolean } = {}): Promise<World> {
    let pressed = false;
    const w: World = world({
      replies: [call("pressControl", { number: 1 }), call("pressControl", { number: 2 }), call("pressControl", { number: 2 }), call("done", { summary: "Done." })],
      onAsk: (n) => {
        if (n !== 2 || pressed) return;
        pressed = true;
        w.press();
      },
    });
    await w.paused();
    w.host.bringUp(OTHER);
    w.host.handBackWorks = options.works ?? true;
    return w;
  }

  it("from another app's window she went to meanwhile, and goes on there", async () => {
    const w = await pausedElsewhere();
    w.manager.resume(w.id);
    expect((await w.run).result).toBe("Done.");
    expect(w.host.calls).toContain(`bringForward ${NOTEPAD}`);
    expect(w.calls).toHaveLength(2);
    expect(w.calls[1]!.deps.task?.window.handle).toBe(NOTEPAD);
  });

  it("or says it couldn't, and acts on nothing", async () => {
    const w = await pausedElsewhere({ works: false });
    w.manager.resume(w.id);
    expect((await w.run).result).toContain(FOCUS_NOT_BACK);
    expect(w.calls).toHaveLength(1);
  });

  it("but her switching away while it RUNS still ends it", async () => {
    const w: World = world({ replies: THREE, onAsk: (n) => void (n === 2 && w.host.bringUp(OTHER)) });
    expect((await w.run).result).toContain("You switched windows");
    expect(w.host.calls.some((entry) => entry.startsWith("bringForward"))).toBe(false);
  });

  it("before the first read: the window she asked in, not the one in front at the press", async () => {
    const w = world({ replies: [call("done", { summary: "Done." })] });
    await until(() => w.manager.get(w.id)?.state === "running" && w.manager.isInTask(w.id));
    w.press();
    w.host.snapshotHandle = OTHER;
    await w.paused();
    w.host.bringUp(OTHER);
    w.manager.resume(w.id);
    await w.run;
    expect(w.host.calls.filter((entry) => entry.startsWith("read"))).toEqual([`read ${NOTEPAD}`]);
  });
});
