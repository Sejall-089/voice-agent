import { spawnSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_RESTARTS, mayRestart, RestartBudget, RESTART_WINDOW_MS } from "../src/core/recovery.ts";
import type { KeySample, KeyWatch } from "../src/core/holdToTalk.ts";
import { AppRecovery, QUIT_LIMIT_MS, STOPPED_TEXT, STOPPED_TITLE } from "../src/main/recovery/AppRecovery.ts";
import { CrashStore } from "../src/main/recovery/CrashStore.ts";
import {
  ANSWER_LIMIT_MS,
  LOAD_LIMIT_MS,
  ALIVE_EVERY_MS,
  PageGuard,
  PING,
  PING_EVERY_MS,
  processAlive,
  SILENT_LIMIT_MS,
  type GuardedWindow,
} from "../src/main/recovery/PageGuard.ts";
import { REVIVE_DELAY_MS, RevivingKeyWatch, RevivingPointerWatch } from "../src/main/recovery/revive.ts";
import type { PointerPoint, PointerPressSource } from "../src/main/shell/PointerPressSource.ts";

// M42b. The app, its windows and its helper processes coming back by themselves, and stopping when they
// can't.

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const MINUTE = 60_000;

describe("how often something may be started again", () => {
  it("three times in ten minutes, and again once the first is older than that", () => {
    expect([MAX_RESTARTS, RESTART_WINDOW_MS]).toEqual([3, 10 * MINUTE]);
    const budget = new RestartBudget();
    expect([0, 1, 2, 3].map((minute) => budget.take(minute * MINUTE))).toEqual([true, true, true, false]);
    expect(budget.take(10 * MINUTE - 1)).toBe(false);
    expect(budget.take(10 * MINUTE)).toBe(true);
    expect(budget.take(10 * MINUTE)).toBe(false);
  });

  it("a restart dated in the future does not count: the clock was put back", () => {
    expect(mayRestart([50, 60, 70], 10)).toBe(true);
    expect(mayRestart([1, 2, 3], 10)).toBe(false);
  });
});

describe("the app, after an error nothing caught", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "va-recovery-test-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  // One running copy. A restart is a NEW one, with nothing but the folder in common.
  function copy(at: number, options: { fs?: typeof nodeFs; send?: () => Promise<void> } = {}) {
    const did: string[] = [];
    const log: string[] = [];
    const recovery = new AppRecovery({
      store: new CrashStore(folder, options.fs ?? nodeFs),
      now: () => at,
      record: (_error, recovered) => did.push(`record(recovered: ${recovered})`),
      sendWaiting: () => {
        did.push("send");
        return options.send?.() ?? Promise.resolve();
      },
      relaunch: () => did.push("relaunch"),
      quit: () => did.push("quit"),
      exit: (code) => did.push(`exit ${code}`),
      say: (title, text) => did.push(`say: ${title} / ${text}`),
      log: (line) => log.push(line),
    });
    return { did, log, recovery };
  }
  const boom = new TypeError("the key is sk-proj-Abc123Def456Ghi789");

  it("restarts, saying nothing: written down, relaunched, then quit so the helpers are released", () => {
    const app = copy(0);
    app.recovery.fatal(boom);
    expect(app.did).toEqual(["record(recovered: true)", "relaunch", "quit"]);
    expect(app.log[0]).toMatch(/^\[recovery\] restarting the app after: TypeError/);
    expect(app.log.join()).not.toContain("sk-proj");
  });

  it("a loop stops: three restarts, then it says so and does not start again", async () => {
    for (let n = 0; n < 3; n++) {
      const app = copy(n * 1000);
      app.recovery.fatal(boom);
      expect(app.did, `restart ${n + 1}`).toContain("relaunch");
    }
    const last = copy(4000);
    last.recovery.fatal(boom);
    await vi.advanceTimersByTimeAsync(0);
    expect(last.did).toEqual(["record(recovered: false)", "send", `say: ${STOPPED_TITLE} / ${STOPPED_TEXT}`, "quit"]);
  });

  it("a crash now and then always restarts", () => {
    for (let n = 0; n < 12; n++) {
      const app = copy(n * 5 * MINUTE);
      app.recovery.fatal(boom);
      expect(app.did, `after ${n * 5} minutes`).toContain("relaunch");
    }
  });

  it("does not restart when that can't be written down: it could never be stopped", async () => {
    const full = {
      ...nodeFs,
      writeFileSync: () => {
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
      },
    } as unknown as typeof nodeFs;
    const app = copy(0, { fs: full });
    app.recovery.fatal(boom);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.did).not.toContain("relaunch");
    expect(app.did).toContain("quit");
  });

  it("the message does not wait for ever for the last report", async () => {
    for (let n = 0; n < 3; n++) copy(n).recovery.fatal(boom);
    const app = copy(4, { send: () => new Promise(() => {}) });
    app.recovery.fatal(boom);
    await vi.advanceTimersByTimeAsync(2_900);
    expect(app.did.some((step) => step.startsWith("say"))).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(app.did.some((step) => step.startsWith("say"))).toBe(true);
  });

  it("only the first error counts", () => {
    const app = copy(0);
    app.recovery.fatal(boom);
    app.recovery.fatal(new Error("another"));
    expect(app.did.filter((step) => step === "relaunch")).toHaveLength(1);
  });

  it("an error while the app is closing does not bring it back", () => {
    const app = copy(0);
    app.recovery.noteQuitting();
    app.recovery.fatal(boom);
    expect(app.did).toEqual(["record(recovered: true)", "exit 1"]);
  });

  it("exits if quitting is stuck", () => {
    const app = copy(0);
    app.recovery.fatal(boom);
    vi.advanceTimersByTime(QUIT_LIMIT_MS - 1);
    expect(app.did).not.toContain("exit 1");
    vi.advanceTimersByTime(1);
    expect(app.did.at(-1)).toBe("exit 1");
  });
});

// A window whose page behaves as Electron 45's was measured to (scripts/crash-recon.cjs): a crash is
// told about 10 ms later, a reload takes about 85 ms, whatever is sent to a page that is not there is
// lost without an error, and a frozen page says nothing at all.
class FakePage implements GuardedWindow {
  visible = false;
  destroyed = false;
  devTools = false;
  frozen = false;
  // What the next reloads do: load, crash again while loading, fail to load, or never finish.
  next: ("load" | "crash" | "fail" | "hang")[] = [];
  up = false;
  reloads = 0;
  got: unknown[] = [];
  guard: PageGuard | null = null;
  // A program is holding the page's pipe (scripts/page-lost-recon.cjs): its process ends, no event comes
  // and no reload does anything, until that program ends.
  held = false;
  running = true;
  private readonly listeners = new Map<string, ((...args: never[]) => void)[]>();

  on(event: string, listener: (...args: never[]) => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) (listener as (...a: unknown[]) => void)(...args);
  }
  isDestroyed = (): boolean => this.destroyed;
  isVisible = (): boolean => this.visible;
  show(): void {
    this.visible = true;
    this.emit("show");
  }
  hide(): void {
    this.visible = false;
    this.emit("hide");
  }
  load(): void {
    this.up = true;
    this.emit("did-finish-load");
  }
  crash(reason = "crashed"): void {
    if (!this.running) return; // Nothing there to stop.
    this.up = false;
    this.frozen = false;
    this.running = false;
    setTimeout(() => {
      if (!this.held) this.emit("render-process-gone", {}, { reason, exitCode: 2 });
    }, 10);
  }
  letGo(): void {
    if (!this.held) return;
    this.held = false;
    if (!this.running) setTimeout(() => this.emit("render-process-gone", {}, { reason: "killed", exitCode: 1 }), 5);
  }
  readonly webContents = {
    on: (event: string, listener: (...args: never[]) => void): void => this.on(event, listener),
    send: (channel: string, ...args: unknown[]): void => {
      if (!this.up) return; // lost
      this.got.push([channel, ...args]);
      if (channel === PING && !this.frozen) setTimeout(() => this.guard?.answered(this.webContents, args[0]), 2);
    },
    reload: (): void => {
      this.reloads += 1;
      if (this.held) return;
      this.running = true;
      const how = this.next.shift() ?? "load";
      if (how === "load") setTimeout(() => this.load(), 85);
      if (how === "crash") this.crash();
      if (how === "fail") setTimeout(() => this.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", "file:///x", true), 20);
    },
    forcefullyCrashRenderer: (): void => this.crash(),
    isDevToolsOpened: (): boolean => this.devTools,
    getOSProcessId: (): number => 4242,
  };
}

describe("a window whose page crashes or freezes", () => {
  function guarded(options: { ours?: boolean } = {}) {
    const page = new FakePage();
    const did: string[] = [];
    const reports: unknown[] = [];
    const log: string[] = [];
    page.guard = new PageGuard(page, {
      name: "the notch",
      onGone: () => did.push("gone"),
      onBack: () => did.push(page.up ? "back" : "back TOO EARLY"),
      onGaveUp: () => did.push("gave up"),
      report: (failure) => reports.push(failure),
      alive: (pid) => pid === 4242 && page.running,
      release: () => {
        did.push("helpers restarted");
        if (options.ours ?? true) page.letGo();
      },
      log: (line) => log.push(line),
      now: Date.now,
    });
    page.load();
    return { page, did, reports, log };
  }

  it("a crash: told it went, reloaded, told it is back once it can hear, reported as recovered", () => {
    const w = guarded();
    w.page.crash();
    vi.advanceTimersByTime(10);
    expect(w.did).toEqual(["gone"]);
    vi.advanceTimersByTime(85);
    expect(w.did).toEqual(["gone", "back"]);
    expect(w.page.reloads).toBe(1);
    expect(w.reports).toEqual([{ frozen: false, reason: "crashed", recovered: true }]);
  });

  it("the first load is not a recovery", () => {
    const w = guarded();
    expect(w.did).toEqual([]);
    expect(w.reports).toEqual([]);
  });

  it("a page that will not stay up is left after three tries, and said so once", () => {
    const w = guarded();
    w.page.next = ["crash", "fail", "crash", "crash"];
    w.page.crash();
    vi.advanceTimersByTime(60_000);
    expect(w.page.reloads).toBe(3);
    expect(w.did).toEqual(["gone", "gave up"]);
    expect(w.reports).toEqual([{ frozen: false, reason: "crashed", recovered: false }]);
  });

  it("a reload that never finishes is tried again", () => {
    const w = guarded();
    w.page.next = ["hang", "load"];
    w.page.crash();
    vi.advanceTimersByTime(10 + LOAD_LIMIT_MS + 85);
    expect(w.page.reloads).toBe(2);
    expect(w.did).toEqual(["gone", "back"]);
  });

  it("a notch that hides itself when its page goes is still brought back if the reload hangs", () => {
    const w = guarded();
    w.page.show();
    w.page.next = ["hang", "load"];
    w.page.crash();
    vi.advanceTimersByTime(20);
    w.page.hide();
    vi.advanceTimersByTime(LOAD_LIMIT_MS + 85);
    expect(w.did).toEqual(["gone", "back"]);
  });

  it("frozen on screen: asked twice, then stopped and brought back, and reported as frozen", () => {
    const w = guarded();
    w.page.show();
    w.page.frozen = true;
    vi.advanceTimersByTime(PING_EVERY_MS + ANSWER_LIMIT_MS);
    expect(w.did).toEqual([]);
    vi.advanceTimersByTime(ANSWER_LIMIT_MS + 100);
    expect(w.did).toEqual(["gone", "back"]);
    expect(w.reports).toEqual([{ frozen: true, reason: "crashed", recovered: true }]);
  });

  it("a page that answers is left alone for an hour; one that is off screen is not asked", () => {
    const w = guarded();
    vi.advanceTimersByTime(MINUTE);
    expect(w.page.got).toEqual([]); // loaded, not shown yet
    w.page.show();
    vi.advanceTimersByTime(60 * MINUTE);
    expect(w.page.reloads).toBe(0);
    expect(w.page.got.length).toBeGreaterThan(300);
    w.page.hide();
    const asked = w.page.got.length;
    w.page.frozen = true;
    vi.advanceTimersByTime(60 * MINUTE);
    expect(w.page.got.length).toBe(asked);
    expect(w.page.reloads).toBe(0);
  });

  it("one unanswered question, as after the PC wakes from sleep, is not a freeze, however often it happens", () => {
    const w = guarded();
    w.page.show();
    for (let sleep = 0; sleep < 3; sleep++) {
      vi.advanceTimersByTime(MINUTE);
      w.page.frozen = true;
      const asked = w.page.got.length;
      while (w.page.got.length === asked) vi.advanceTimersByTime(100);
      w.page.frozen = false; // that one is never answered; the next is
    }
    vi.advanceTimersByTime(MINUTE);
    expect(w.page.reloads).toBe(0);
  });

  it("only its own page's answer counts", () => {
    const w = guarded();
    w.page.show();
    w.page.frozen = true;
    for (let second = 0; second < 25; second++) {
      vi.advanceTimersByTime(1000);
      for (let n = 0; n < 5; n++) w.page.guard!.answered({}, n);
    }
    expect(w.did).toEqual(["gone", "back"]);
  });

  it("a page paused in the debugger is not frozen", () => {
    const w = guarded();
    w.page.devTools = true;
    w.page.show();
    w.page.frozen = true;
    vi.advanceTimersByTime(5 * MINUTE);
    expect(w.page.reloads).toBe(0);
  });

  it("Electron's own word that it is stuck is enough", () => {
    const w = guarded();
    w.page.show();
    w.page.emit("unresponsive");
    vi.advanceTimersByTime(100);
    expect(w.reports).toEqual([{ frozen: true, reason: "crashed", recovered: true }]);
  });

  it("dead in silence, hidden: noticed in four seconds, the helpers let go of it, and it comes back", () => {
    const w = guarded();
    w.page.held = true;
    w.page.crash("killed");
    vi.advanceTimersByTime(2 * ALIVE_EVERY_MS + 100);
    expect(w.did).toEqual(["gone", "helpers restarted", "back"]);
    expect(w.page.reloads).toBe(1);
    expect(w.reports).toEqual([{ frozen: false, reason: "silent", recovered: true }]);
  });

  it("frozen, and silent when it is stopped: the same, and reported as frozen", () => {
    const w = guarded();
    w.page.show();
    w.page.frozen = true;
    w.page.held = true;
    vi.advanceTimersByTime(PING_EVERY_MS + 2 * ANSWER_LIMIT_MS + 3 * ALIVE_EVERY_MS);
    expect(w.did).toEqual(["gone", "helpers restarted", "back"]);
    expect(w.reports).toEqual([{ frozen: true, reason: "silent", recovered: true }]);
  });

  it("held by a program that is not ours: given up on, once, not reloaded for nothing", () => {
    const w = guarded({ ours: false });
    w.page.held = true;
    w.page.crash("killed");
    vi.advanceTimersByTime(2 * ALIVE_EVERY_MS + SILENT_LIMIT_MS);
    expect(w.did).toEqual(["gone", "helpers restarted", "gave up"]);
    vi.advanceTimersByTime(MINUTE);
    w.page.letGo(); // that program is closed, much later
    vi.advanceTimersByTime(MINUTE);
    expect(w.did).toEqual(["gone", "helpers restarted", "gave up"]);
    expect(w.page.reloads).toBe(0);
    expect(w.reports).toEqual([{ frozen: false, reason: "silent", recovered: false }]);
  });

  it("a death that is told about never costs the helpers a restart, whenever the check falls", () => {
    for (let offset = 0; offset < 2 * ALIVE_EVERY_MS; offset += 5) {
      const w = guarded();
      vi.advanceTimersByTime(offset);
      w.page.crash();
      vi.advanceTimersByTime(3 * ALIVE_EVERY_MS);
      expect(w.did, `${offset} ms`).toEqual(["gone", "back"]);
      w.page.guard!.stop();
    }
  });

  it("asks Windows whether a process is there", () => {
    expect(processAlive(process.pid)).toBe(true);
    expect(processAlive(spawnSync(process.execPath, ["-e", ""]).pid)).toBe(false);
  });

  it("closing the app, or its window, is not a failure", () => {
    for (const close of [(page: FakePage) => page.guard!.stop(), (page: FakePage) => page.emit("closed")]) {
      const w = guarded();
      close(w.page);
      w.page.crash("killed");
      vi.advanceTimersByTime(MINUTE);
      expect(w.did).toEqual([]);
      expect(w.reports).toEqual([]);
      expect(w.page.reloads).toBe(0);
    }
  });
});

// A watcher as WindowsKeyWatcher and WindowsPointerWatcher are: it starts once, after a while, and once
// it has ended it is deaf: a watch or a stop does nothing, and `prepare` only repeats its first answer.
class FakeHost implements KeyWatch, PointerPressSource {
  up = false;
  ended = false;
  disposed = false;
  watching: unknown = null;
  private failure: ((reason: string) => void) | null = null;
  constructor(private readonly starts: boolean) {}
  prepare(): Promise<void> {
    return new Promise((resolve, reject) =>
      setTimeout(() => {
        if (this.starts) {
          this.up = true;
          resolve();
        } else {
          this.ended = true;
          reject(new Error("did not start in time"));
        }
      }, 1_500),
    );
  }
  isReady = (): boolean => this.up && !this.ended;
  watch(first: unknown, second?: unknown): void {
    if (this.isReady()) this.watching = second ?? first;
  }
  stop(): void {
    if (this.isReady()) this.watching = null;
  }
  onFailure(listener: (reason: string) => void): void {
    this.failure = listener;
  }
  dispose(): void {
    this.disposed = true;
  }
  kill(): void {
    this.ended = true;
    this.watching = null;
    this.failure?.("it exited");
  }
}

describe("a helper process that stops", () => {
  function helpers(starts: boolean[] = []) {
    const made: FakeHost[] = [];
    const reports: boolean[] = [];
    const create = (): FakeHost => {
      const host = new FakeHost(starts.shift() ?? true);
      made.push(host);
      return host;
    };
    const options = { name: "watcher", now: Date.now, log: () => {}, report: (again: boolean) => void reports.push(again) };
    return { made, reports, create, options };
  }
  const RESTARTED = REVIVE_DELAY_MS + 1_500;

  it("keys: the press in hand is told at once, and the next press has a working one", async () => {
    const w = helpers();
    const keys = new RevivingKeyWatch(w.create, w.options);
    const failed: string[] = [];
    keys.onFailure((reason) => failed.push(reason));
    void keys.prepare();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(keys.isReady()).toBe(true);

    w.made[0]!.kill();
    expect(failed).toEqual(["it exited"]);
    expect(keys.isReady()).toBe(false);
    await vi.advanceTimersByTimeAsync(RESTARTED);
    expect(keys.isReady()).toBe(true);
    const onSample = (_sample: KeySample): void => {};
    keys.watch([0x12], onSample);
    expect(w.made[1]!.watching).toBe(onSample);
    expect(w.made[0]!.disposed).toBe(true);
    expect(w.reports).toEqual([true]);
  });

  it("pointer: an open list goes on being watched by the new one, and is not told", async () => {
    const w = helpers();
    const pointer = new RevivingPointerWatch(w.create, w.options);
    const failed: string[] = [];
    pointer.onFailure((reason) => failed.push(reason));
    void pointer.prepare();
    await vi.advanceTimersByTimeAsync(1_500);
    const onPress = (_point: PointerPoint): void => {};
    pointer.watch(onPress);
    w.made[0]!.kill();
    await vi.advanceTimersByTimeAsync(RESTARTED);
    expect(w.made[1]!.watching).toBe(onPress);
    expect(failed).toEqual([]);

    // A list closed while it was away is not watched again.
    w.made[1]!.kill();
    pointer.stop();
    await vi.advanceTimersByTimeAsync(RESTARTED);
    expect(w.made[2]!.watching).toBeNull();
  });

  it("one that is slow to start is tried again, and `prepare` waits for that", async () => {
    const w = helpers([false, true]);
    const pointer = new RevivingPointerWatch(w.create, w.options);
    const ready = vi.fn();
    void pointer.prepare().then(ready);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RESTARTED);
    expect(ready).toHaveBeenCalledOnce();
  });

  it("stops after three restarts, and says so", async () => {
    const w = helpers([false, false, false, false, false]);
    const pointer = new RevivingPointerWatch(w.create, w.options);
    const gaveUp = vi.fn();
    pointer.prepare().catch(gaveUp);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(w.made).toHaveLength(4);
    expect(gaveUp).toHaveBeenCalledOnce();
    expect(w.reports).toEqual([true, true, true, false]);
  });

  it("let go of on purpose: stopped now, another started a second later, not counted and not reported", async () => {
    const w = helpers();
    const keys = new RevivingKeyWatch(w.create, w.options);
    const failed: string[] = [];
    keys.onFailure((reason) => failed.push(reason));
    void keys.prepare();
    await vi.advanceTimersByTimeAsync(1_500);
    for (let n = 0; n < 5; n++) {
      keys.release();
      expect(w.made[n]!.disposed).toBe(true);
      expect(keys.isReady()).toBe(false);
      w.made[n]!.kill(); // its ending, heard of late
      await vi.advanceTimersByTimeAsync(REVIVE_DELAY_MS - 1);
      expect(w.made).toHaveLength(n + 1);
      await vi.advanceTimersByTimeAsync(1_501);
      expect(keys.isReady()).toBe(true);
    }
    expect(failed).toHaveLength(5); // a press in hand is told each time
    expect(w.reports).toEqual([]);
  });

  it("let go of while it is still starting: the one that is replaced does not count as started", async () => {
    const w = helpers();
    const pointer = new RevivingPointerWatch(w.create, w.options);
    const ready = vi.fn();
    pointer.release(); // never started: nothing to let go of
    expect(w.made).toHaveLength(0);
    void pointer.prepare().then(ready);
    await vi.advanceTimersByTimeAsync(500);
    pointer.release();
    await vi.advanceTimersByTimeAsync(1_100);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(ready).toHaveBeenCalledOnce();
    expect(w.made).toHaveLength(2);
  });

  it("closing the app does not start another", async () => {
    const w = helpers();
    const keys = new RevivingKeyWatch(w.create, w.options);
    void keys.prepare();
    await vi.advanceTimersByTimeAsync(1_500);
    keys.dispose();
    w.made[0]!.kill();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(w.made).toHaveLength(1);

    // Nor one that was about to be.
    const other = helpers();
    const second = new RevivingKeyWatch(other.create, other.options);
    void second.prepare();
    await vi.advanceTimersByTimeAsync(1_500);
    other.made[0]!.kill();
    second.dispose();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(other.made).toHaveLength(1);
  });
});
