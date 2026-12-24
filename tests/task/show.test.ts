// M44c, "Show me": pointTo through the REAL planner and its runStep, on MockShell and the fake screen, with her R1
// Notepad window and a fake press feed that behaves as the shared pointer watcher does (async start, presses in
// DIP, a failed start rejecting). The box her press is judged against is checked with literal numbers worked out
// by hand from the rounding rule, never by calling the conversion under test (CLAUDE.md, M14).
import { describe, expect, it } from "vitest";
import { Planner } from "../../src/core/planner.ts";
import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../../src/core/memory/NoopMemoryResolver.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import type { GateAnswer, JobGate, StepEntry } from "../../src/core/jobs/gate.ts";
import { JobManager } from "../../src/core/jobs/JobManager.ts";
import { InMemoryJobStore } from "../../src/core/jobs/JobStore.ts";
import { initialPillState, pillView, reducePill } from "../../src/core/jobs/pill.ts";
import { interruptedText } from "../../src/core/jobs/messages.ts";
import { TaskLock } from "../../src/core/task/lock.ts";
import { NO_PRESS, PRESSES_FAILED, STOPPED, SWITCHED, type TaskSetup } from "../../src/core/task/engine.ts";
import { CONTROL_LOOK_MS, GONE_GRACE_MS, LOOK_AFTER_PRESS_MS, LOOKS_AFTER_PRESS, PRESS_SLACK_DIP, PRESS_WAIT_MS, PressWaiter, pressInside, type PressWatch } from "../../src/core/task/press.ts";
import { pointToTool } from "../../src/core/tools/task/pointTo.ts";
import type { TaskFacts, TaskModelReply } from "../../src/core/task/types.ts";
import type { ScreenRect } from "../../src/core/types.ts";
import { FakeLLM } from "../FakeLLM.ts";
import { FakeScreen } from "../FakeScreen.ts";
import { FakeHands, FakePressFeed, FakeTaskModel, FakeTaskWindow, call, fixtureWindow } from "../fakes/task.ts";

const NO_CONTEXT = { selectedText: null, activeApp: null, activeWindowTitle: null };
const ON: TaskFacts = { pointing: true, english: true, browser: "none", tab: null, ownInFront: false };
const tick = (ms = 1): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// Notepad's "View" (number 12 in her R1 window since M44d kept its text area; 11 before): native (281, 176) 75 x 48. On the fake display (1280 x 720 DIP on
// a 1920 x 1080 panel, scale 1.5) its edges round to x 187..237 and y 117..149: a DIP box (187, 117) 50 x 32.
const VIEW_DIP = { x: 187, y: 117, width: 50, height: 32 };
const INSIDE = { x: 200, y: 130 };
const OUTSIDE = { x: 600, y: 400 };

// A gate that can be stopped like the notch's ×, and records the notch row's words.
class RowGate implements JobGate {
  readonly entered: StepEntry[] = [];
  readonly said: string[] = [];
  readonly stop = new AbortController();
  readonly stopped = this.stop.signal;
  admit(): Promise<GateAnswer> {
    return Promise.resolve("go");
  }
  enterStep(step: StepEntry): Promise<GateAnswer> {
    this.entered.push(step);
    return Promise.resolve(this.stopped.aborted ? "cancelled" : "go");
  }
  leaveStep(): void {}
  beforeConfirm(): Promise<{ answer: GateAnswer; waited: boolean }> {
    return Promise.resolve({ answer: "go", waited: false });
  }
  handlerStarting(): void {}
  handlerFinished(): void {}
  stepSays(text: string): void {
    this.said.push(text);
  }
}

// The wait's timer, held by the test: the 2 minutes are never slept through.
class HeldTimer {
  readonly asked: number[] = [];
  private readonly held = new Map<number, () => void>();
  readonly set = (then: () => void, ms: number): (() => void) => {
    this.asked.push(ms);
    this.held.set(ms, then);
    return () => void this.held.delete(ms);
  };
  expire(ms = PRESS_WAIT_MS): void {
    const then = this.held.get(ms);
    this.held.delete(ms);
    then?.();
  }
}

function world(options: {
  replies: (TaskModelReply | "network-error" | "hang")[];
  feed?: FakePressFeed;
  presses?: PressWatch | null;
  timer?: HeldTimer;
  inFront?: (boolean | "throws")[];
  now?: () => number;
  hands?: FakeHands;
}) {
  const shell = new MockShell({ context: NO_CONTEXT });
  const log = new InMemoryActionLog();
  const screen = new FakeScreen();
  const feed = options.feed ?? new FakePressFeed();
  const timer = options.timer ?? new HeldTimer();
  const window = new FakeTaskWindow([fixtureWindow("notepad", "Untitled - Notepad")]);
  window.inFront = [...(options.inFront ?? [])];
  const model = new FakeTaskModel(options.replies);
  const lines: string[] = [];
  const gate = new RowGate();
  const presses = options.presses === undefined ? new PressWaiter(feed, timer.set) : options.presses;
  const setup: TaskSetup = {
    model,
    window,
    tools: [pointToTool],
    facts: () => Promise.resolve(ON),
    lock: new TaskLock(),
    log: (line) => lines.push(line),
    ...(presses === null ? {} : { presses }),
    ...(options.hands === undefined ? {} : { hands: options.hands }),
  };
  const planner = new Planner(
    new FakeLLM({ kind: "task", goal: "turn on word wrap", mode: "show" }), shell, [], new NoopMemoryResolver(), log,
    undefined, undefined, undefined, undefined, undefined, undefined, screen, undefined, undefined,
    () => Promise.resolve(), undefined, undefined, gate, undefined, options.now ?? (() => Date.now()),
    undefined, undefined, undefined, setup,
  );
  return { shell, log, screen, feed, timer, window, model, lines, gate, planner };
}

// Run until the step is waiting for her press (a box drawn and the feed subscribed).
async function untilWaiting(w: ReturnType<typeof world>): Promise<void> {
  while (w.feed.listening === 0) await tick();
}

describe("her press, judged in DIP (R4)", () => {
  const box = VIEW_DIP as ScreenRect;

  it("is inside within 1 px of slack at every edge, and outside beyond it", () => {
    expect(PRESS_SLACK_DIP).toBe(1);
    expect(pressInside({ x: 186, y: 117 }, box)).toBe(true);
    expect(pressInside({ x: 238, y: 149 }, box)).toBe(true);
    expect(pressInside({ x: 212, y: 116 }, box)).toBe(true);
    expect(pressInside({ x: 212, y: 150 }, box)).toBe(true);
    expect(pressInside({ x: 185, y: 130 }, box)).toBe(false);
    expect(pressInside({ x: 239, y: 130 }, box)).toBe(false);
    expect(pressInside({ x: 212, y: 115 }, box)).toBe(false);
    expect(pressInside({ x: 212, y: 151 }, box)).toBe(false);
  });

  it("waits through presses outside the box, and ends on one inside it, letting go of the feed", async () => {
    const feed = new FakePressFeed();
    const waiter = new PressWaiter(feed, new HeldTimer().set);
    const waiting = waiter.waitForPressIn(box, PRESS_WAIT_MS, new AbortController().signal);
    while (feed.listening === 0) await tick();
    feed.press(OUTSIDE.x, OUTSIDE.y);
    let settled = false;
    void waiting.then(() => (settled = true));
    await tick(5);
    expect(settled).toBe(false);
    feed.press(INSIDE.x, INSIDE.y);
    expect(await waiting).toBe("pressed");
    expect(feed.listening).toBe(0);
  });

  // M45 F16 (her 6.1, 2026-12-24).
  describe("a press outside the box", () => {
    const BOX_TIMER = 120_000;
    // Timers by what they are for: the 2 minutes, and the looks after a press.
    function timers() {
      const held = new Set<{ then: () => void; ms: number }>();
      return {
        held,
        set: (then: () => void, ms: number) => {
          const one = { then, ms };
          held.add(one);
          return () => void held.delete(one);
        },
        look: async (): Promise<boolean> => {
          const one = [...held].find(({ ms }) => ms === LOOK_AFTER_PRESS_MS);
          if (one === undefined) return false;
          held.delete(one);
          one.then();
          await tick(5);
          return true;
        },
      };
    }
    async function waitingAt(moved: () => Promise<boolean>) {
      const feed = new FakePressFeed();
      const time = timers();
      const stop = new AbortController();
      const waiting = new PressWaiter(feed, time.set).waitForPressIn(box, BOX_TIMER, stop.signal, moved);
      let result: string | null = null;
      void waiting.then((value) => (result = value));
      while (feed.listening === 0) await tick();
      return { feed, time, stop, result: () => result };
    }
    const after = (answers: (boolean | "throws")[]) => {
      let asked = 0;
      return {
        asked: () => asked,
        moved: async (): Promise<boolean> => {
          asked += 1;
          const next = answers.shift() ?? false;
          await tick();
          if (next === "throws") throw new Error("the UIA host did not answer");
          return next;
        },
      };
    };

    it("that changes the window ends the wait, even when it takes a moment to change, or a look fails", async () => {
      const window = after([false, "throws", true]);
      const w = await waitingAt(window.moved);
      expect(w.time.held.size).toBe(1);
      w.feed.press(OUTSIDE.x, OUTSIDE.y);
      expect(window.asked()).toBe(0);
      await w.time.look();
      await w.time.look();
      expect(w.result()).toBeNull();
      await w.time.look();
      expect(w.result()).toBe("elsewhere");
      expect(w.feed.listening).toBe(0);
      expect(w.time.held.size).toBe(0);
    });

    it("that changes nothing leaves it waiting, and it stops looking after 3 seconds", async () => {
      const window = after([]);
      const w = await waitingAt(window.moved);
      w.feed.press(OUTSIDE.x, OUTSIDE.y);
      while (await w.time.look());
      expect(window.asked()).toBe(LOOKS_AFTER_PRESS);
      expect(LOOK_AFTER_PRESS_MS * LOOKS_AFTER_PRESS).toBe(3_000);
      expect(w.result()).toBeNull();
      // A later one is followed again, and a press inside the box is still the answer.
      w.feed.press(OUTSIDE.x, OUTSIDE.y);
      await w.time.look();
      expect(window.asked()).toBe(LOOKS_AFTER_PRESS + 1);
      w.feed.press(INSIDE.x, INSIDE.y);
      await tick(2);
      expect(w.result()).toBe("pressed");
      expect(w.time.held.size).toBe(0);
    });

    it("again while it looks: one look at a time, for 3 seconds from the last", async () => {
      const window = after([]);
      const w = await waitingAt(window.moved);
      w.feed.press(OUTSIDE.x, OUTSIDE.y);
      for (let i = 0; i < 5; i += 1) await w.time.look();
      w.feed.press(OUTSIDE.x, OUTSIDE.y);
      w.feed.press(OUTSIDE.x, OUTSIDE.y);
      expect([...w.time.held].filter(({ ms }) => ms === LOOK_AFTER_PRESS_MS)).toHaveLength(1);
      while (await w.time.look());
      // The five, the one already on its way, and ten more.
      expect(window.asked()).toBe(6 + LOOKS_AFTER_PRESS);
    });

    it("a press INSIDE the box is never followed, and nothing is looked at after a Stop", async () => {
      const window = after([true]);
      const w = await waitingAt(window.moved);
      w.feed.press(OUTSIDE.x, OUTSIDE.y);
      w.stop.abort();
      await tick(2);
      expect(w.result()).toBe("stopped");
      expect(w.time.held.size).toBe(0);
      const inside = await waitingAt(window.moved);
      inside.feed.press(INSIDE.x, INSIDE.y);
      expect([...inside.time.held].filter(({ ms }) => ms === LOOK_AFTER_PRESS_MS)).toHaveLength(0);
      expect(window.asked()).toBe(0);
    });
  });

  it("ends after the wait it was given, and asks for exactly that wait", async () => {
    const feed = new FakePressFeed();
    const timer = new HeldTimer();
    const waiting = new PressWaiter(feed, timer.set).waitForPressIn(box, PRESS_WAIT_MS, new AbortController().signal);
    while (feed.listening === 0) await tick();
    expect(timer.asked).toEqual([120_000]);
    timer.expire();
    expect(await waiting).toBe("timeout");
    expect(feed.listening).toBe(0);
  });

  it("ends at once on Stop, and never starts when already stopped", async () => {
    const feed = new FakePressFeed();
    const stop = new AbortController();
    const waiting = new PressWaiter(feed, new HeldTimer().set).waitForPressIn(box, PRESS_WAIT_MS, stop.signal);
    while (feed.listening === 0) await tick();
    stop.abort();
    expect(await waiting).toBe("stopped");
    expect(feed.listening).toBe(0);
    const before = feed.readyCalls;
    expect(await new PressWaiter(feed).waitForPressIn(box, PRESS_WAIT_MS, stop.signal)).toBe("stopped");
    expect(feed.readyCalls).toBe(before);
  });

  it("says presses can't be watched when the watcher can't start, or dies while waiting", async () => {
    expect(await new PressWaiter(new FakePressFeed(true)).waitForPressIn(box, PRESS_WAIT_MS, new AbortController().signal)).toBe("unavailable");
    const feed = new FakePressFeed();
    const waiting = new PressWaiter(feed, new HeldTimer().set).waitForPressIn(box, PRESS_WAIT_MS, new AbortController().signal);
    while (feed.listening === 0) await tick();
    feed.fail();
    expect(await waiting).toBe("unavailable");
  });
});

describe("a walkthrough step (pointTo)", () => {
  it("draws a held box on the control from this round's list, labelled with the step, and moves on at her press inside it", async () => {
    const w = world({ replies: [call("pointTo", { number: 12, say: "Click View to open its menu." }), call("done", { summary: "Word wrap is on." })] });
    const running = w.planner.run("show me how to turn on word wrap");
    await untilWaiting(w);
    expect(w.screen.pointed).toHaveLength(1);
    const drawn = w.screen.pointed[0]!;
    expect({ x: drawn.rect.x, y: drawn.rect.y, width: drawn.rect.width, height: drawn.rect.height }).toEqual(VIEW_DIP);
    expect(drawn.label).toBe("Step 1: View");
    expect(drawn.hold).toBe(true);
    // The model is not asked again while she has not pressed.
    expect(w.model.calls).toBe(1);
    w.feed.press(INSIDE.x, INSIDE.y);
    const outcome = await running;
    expect(outcome.result).toBe("Word wrap is on.");
    expect(w.screen.clears).toBeGreaterThanOrEqual(1);
    expect(w.model.requests[1]).toContain('1. pointTo on "View": the user clicked it.');
    expect(w.lines.some((line) => line.includes("tool pointTo") && line.includes("outcome clicked"))).toBe(true);
  });

  it("F16: she gets there another way: the box goes, and it looks again, told what she did", async () => {
    const w = world({ replies: [call("pointTo", { number: 12 }), call("done", { summary: "Settings is open." })] });
    w.window.moves = [true];
    const running = w.planner.run("show me how to turn on word wrap");
    await untilWaiting(w);
    w.feed.press(OUTSIDE.x, OUTSIDE.y);
    expect(w.timer.asked).toEqual([PRESS_WAIT_MS, LOOK_AFTER_PRESS_MS]);
    w.timer.expire(LOOK_AFTER_PRESS_MS);
    expect((await running).result).toBe("Settings is open.");
    expect(w.screen.clears).toBeGreaterThanOrEqual(1);
    expect(w.window.reads).toBe(2);
    expect(w.model.requests[1]).toContain('1. pointTo on "View": the user clicked something else instead, and the window changed.');
    expect(w.lines.some((line) => line.includes("tool pointTo") && line.includes("outcome elsewhere"))).toBe(true);
  });

  // M45 R1 (her re-watch, 2026-12-24): a menu scrolled by itself and another item came under the box; another menu was opened
  // and the box stayed.
  describe("R1: what the box is on", () => {
    const steps = () => [call("pointTo", { number: 12 }), call("done", { summary: "Done." })];
    const GONE_LINE = '1. pointTo on "View": it moved or closed before the user clicked it, so the box was taken down.';

    it("moves or closes: the box goes with no click from her, and it looks again, told why", async () => {
      const hands = new FakeHands();
      const w = world({ replies: steps(), hands });
      const running = w.planner.run("show me how to turn on word wrap");
      await untilWaiting(w);
      expect(w.screen.pointed).toHaveLength(1);
      hands.there = [true, "throws", false];
      for (let look = 0; look < 3; look += 1) {
        w.timer.expire(CONTROL_LOOK_MS);
        await tick(8);
        expect(w.model.calls).toBe(1);
      }
      w.timer.expire(GONE_GRACE_MS);
      expect((await running).result).toBe("Done.");
      expect(w.screen.clears).toBeGreaterThanOrEqual(1);
      expect(w.window.reads).toBe(2);
      expect(w.model.requests[1]).toContain(GONE_LINE);
      expect(w.lines.some((line) => line.includes("tool pointTo") && line.includes("outcome gone"))).toBe(true);
      expect(w.feed.listening).toBe(0);
    });

    // M45 R4, as she did it: View, File instead of Word wrap, View, Word wrap. Number 11 stands in for Word wrap.
    it("the wrong menu once is not going round: after View again, the same item is pointed at again", async () => {
      const hands = new FakeHands();
      const replies = [12, 11, 12, 11].map((number) => call("pointTo", { number }));
      const w = world({ replies: [...replies, call("done", { summary: "Done." })], hands });
      const running = w.planner.run("show me how to turn on word wrap");
      const pressBox = (): void => {
        const { x, y } = w.screen.pointed.at(-1)!.rect;
        w.feed.press(x + 2, y + 2);
      };
      for (let shown = 1; shown <= 4; shown += 1) {
        while (w.screen.pointed.length < shown || w.feed.listening === 0) await tick();
        if (shown !== 2) {
          pressBox();
        } else {
          hands.there = [false];
          w.timer.expire(CONTROL_LOOK_MS);
          await tick(8);
          w.timer.expire(GONE_GRACE_MS);
        }
        while (w.feed.listening > 0) await tick();
      }
      expect((await running).result).toBe("Done.");
      expect(w.lines.filter((line) => line.includes("tool pointTo")).map((line) => /outcome (\w+)/.exec(line)?.[1])).toEqual(["clicked", "gone", "clicked", "clicked"]);
    });

    it("has already moved when the box would be drawn: none is", async () => {
      const hands = new FakeHands();
      hands.there = [false];
      const w = world({ replies: steps(), hands });
      expect((await w.planner.run("show me how to turn on word wrap")).result).toBe("Done.");
      expect(w.screen.pointed).toEqual([]);
      expect(w.model.requests[1]).toContain(GONE_LINE);
    });

    it("a look that fails before the box is drawn does not stop it", async () => {
      const hands = new FakeHands();
      hands.there = ["throws"];
      const w = world({ replies: steps(), hands });
      const running = w.planner.run("show me how to turn on word wrap");
      await untilWaiting(w);
      expect(w.screen.pointed).toHaveLength(1);
      w.feed.press(INSIDE.x, INSIDE.y);
      await running;
      // The look still to come goes with the box.
      const looks = hands.looks;
      w.timer.expire(CONTROL_LOOK_MS);
      expect(hands.looks).toBe(looks);
    });

    it("closes because she clicked it: her click, told a moment later, still counts, and nothing looks after it", async () => {
      const hands = new FakeHands();
      const w = world({ replies: steps(), hands });
      const running = w.planner.run("show me how to turn on word wrap");
      await untilWaiting(w);
      hands.there = [false];
      w.timer.expire(CONTROL_LOOK_MS);
      await tick(8);
      w.feed.press(INSIDE.x, INSIDE.y);
      expect((await running).result).toBe("Done.");
      expect(w.model.requests[1]).toContain('1. pointTo on "View": the user clicked it.');
      const looks = hands.looks;
      w.timer.expire(CONTROL_LOOK_MS);
      w.timer.expire(GONE_GRACE_MS);
      await tick(8);
      expect(hands.looks).toBe(looks);
    });
  });

  it("shows the step's line in the notch and its row, and does not speak it", async () => {
    const w = world({ replies: [call("pointTo", { number: 12, say: "  Click   View\nto open its menu. " }), call("done", { summary: "Done." })] });
    const running = w.planner.run("show me how to turn on word wrap");
    await untilWaiting(w);
    w.feed.press(INSIDE.x, INSIDE.y);
    await running;
    expect(w.shell.actions).toContainEqual({ kind: "notify", payload: "Step 1: Click View to open its menu." });
    expect(w.gate.said).toEqual(["Step 1: Click View to open its menu."]);
    expect(w.shell.spoken.some((line) => line.includes("Click View"))).toBe(false);
    expect(w.shell.spoken.length).toBe(2);
    expect(w.gate.entered[0]).toMatchObject({ tool: "pointTo", index: 1, openEnded: true, foregroundOnly: true });
  });

  it("names the control itself when the model wrote no line", async () => {
    const w = world({ replies: [call("pointTo", { number: 12 }), call("done", { summary: "Done." })] });
    const running = w.planner.run("show me how to turn on word wrap");
    await untilWaiting(w);
    w.feed.press(INSIDE.x, INSIDE.y);
    await running;
    expect(w.gate.said).toEqual(['Step 1: Click "View".']);
  });

  it("stops after 2 minutes with no press inside the box, and takes the box away", async () => {
    const w = world({ replies: [call("pointTo", { number: 12 }), call("done", { summary: "x" })] });
    const running = w.planner.run("show me how to turn on word wrap");
    await untilWaiting(w);
    w.feed.press(OUTSIDE.x, OUTSIDE.y);
    w.timer.expire();
    const outcome = await running;
    expect(outcome).toMatchObject({ status: "expired", result: `${NO_PRESS} Nothing was done.` });
    expect(NO_PRESS).toBe("I waited 2 minutes for your click, so I stopped.");
    expect(w.screen.clears).toBeGreaterThanOrEqual(1);
    expect(w.model.calls).toBe(1);
    expect(w.lines.at(-1)).toContain("outcome no-press");
  });

  it("stops at once when she stops the job while it waits", async () => {
    const w = world({ replies: [call("pointTo", { number: 12 }), call("done", { summary: "x" })] });
    const running = w.planner.run("show me how to turn on word wrap");
    await untilWaiting(w);
    w.gate.stop.abort();
    const outcome = await running;
    expect(outcome).toMatchObject({ status: "cancelled", result: `${STOPPED} Nothing was done.` });
    expect(w.model.calls).toBe(1);
    expect(w.screen.clears).toBeGreaterThanOrEqual(1);
  });

  it("stops when her presses can't be watched, before or during the wait", async () => {
    const failed = world({ feed: new FakePressFeed(true), replies: [call("pointTo", { number: 12 })] });
    expect((await failed.planner.run("show me how to turn on word wrap")).result).toBe(`${PRESSES_FAILED} Nothing was done.`);
    const none = world({ presses: null, replies: [call("pointTo", { number: 12 })] });
    expect((await none.planner.run("show me how to turn on word wrap")).result).toBe(`${PRESSES_FAILED} Nothing was done.`);
    const dies = world({ replies: [call("pointTo", { number: 12 })] });
    const running = dies.planner.run("show me how to turn on word wrap");
    await untilWaiting(dies);
    dies.feed.fail();
    expect((await running).result).toBe(`${PRESSES_FAILED} Nothing was done.`);
  });

  it("draws nothing over a window she has switched to, or when that can't be checked", async () => {
    for (const answer of [false, "throws"] as const) {
      const w = world({ inFront: [answer], replies: [call("pointTo", { number: 12 }), call("done", { summary: "x" })] });
      const outcome = await w.planner.run("show me how to turn on word wrap");
      expect(outcome.result).toBe(`${SWITCHED} Nothing was done.`);
      expect(w.screen.pointed).toEqual([]);
      expect(w.feed.subscribed).toBe(0);
    }
  });

  it("does not count the wait for her press against the 5 minutes", async () => {
    let now = 0;
    const w = world({ now: () => now, replies: [call("pointTo", { number: 12 }), call("pointTo", { number: 12 }), call("done", { summary: "Done." })] });
    const running = w.planner.run("show me how to turn on word wrap");
    for (let step = 0; step < 2; step += 1) {
      await untilWaiting(w);
      now += 4 * 60_000;
      w.feed.press(INSIDE.x, INSIDE.y);
      while (w.feed.listening > 0) await tick();
    }
    expect((await running).result).toBe("Done.");
  });

  it("refuses to run outside a task", async () => {
    await expect(pointToTool.handler({ number: 12 }, {} as Parameters<typeof pointToTool.handler>[1])).rejects.toThrow(
      "pointTo runs only as a step of a task.",
    );
  });
});

describe("the jobs notch's row for a task", () => {
  it("says the step's words, never 'of 15', and 'Step N' before its words", async () => {
    const manager = new JobManager({ store: new InMemoryJobStore() });
    const id = manager.submit("show me how to turn on word wrap");
    const gate = manager.gateFor(id);
    await gate.admit({ tools: ["task"], statusOnly: false });
    await gate.enterStep({ tool: "pointTo", index: 3, total: 15, foregroundOnly: true, openEnded: true });
    const row = (): string => {
      // As a detached job, which is what the notch lists.
      const views = [manager.get(id)!].map((job) => ({ ...job, background: true }));
      const state = reducePill(initialPillState(false, 0), { type: "jobs", jobs: views, now: 0 });
      return pillView(state).items[0]!.detail;
    };
    expect(manager.get(id)).toMatchObject({ step: 3, total: 0, says: null });
    expect(row()).toBe("Running — Step 3 · pointTo");
    gate.stepSays?.("Step 3: Click View to open its menu.");
    expect(row()).toBe("Running — Step 3: Click View to open its menu.");
    // The next step starts without the last one's words.
    gate.leaveStep();
    await gate.enterStep({ tool: "pointTo", index: 4, total: 15, foregroundOnly: true, openEnded: true });
    expect(row()).toBe("Running — Step 4 · pointTo");
  });

  it("keeps 'Step N of M' for a chain", async () => {
    const manager = new JobManager({ store: new InMemoryJobStore() });
    const id = manager.submit("summarize this and send it");
    const gate = manager.gateFor(id);
    await gate.admit({ tools: ["summarize", "sendMessage"], statusOnly: false });
    await gate.enterStep({ tool: "summarize", index: 1, total: 2, foregroundOnly: false });
    expect(manager.get(id)).toMatchObject({ step: 1, total: 2 });
  });

  it("an interrupted task's message has no count", () => {
    expect(interruptedText({ step: 3, total: 0, tool: "pointTo", inFlightTool: "pointTo", inFlightStep: 3 })).toBe(
      "Interrupted: the app closed while step 3 (pointTo) was running. It may or may not have gone through. Check before trying again.",
    );
    expect(interruptedText({ step: 2, total: 3, tool: "sendMessage", inFlightTool: null, inFlightStep: null })).toContain(
      "before step 2 of 3 (sendMessage)",
    );
  });
});
