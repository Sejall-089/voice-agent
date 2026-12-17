// M44c. One pointer watcher shared by the jobs notch's open list (M27) and "Show me"'s wait for her press. The
// fake source below behaves as RevivingPointerWatch does: ONE listener at a time (a second `watch` replaces the
// first), a press reported only to the listener watching when it happens, `prepare` async and rejecting with an
// Error when the host cannot start, and `onFailure` told once the host is gone for good.
import { describe, expect, it } from "vitest";
import type { PointerPoint, PointerPressSource } from "../src/main/shell/PointerPressSource.ts";
import { SharedPointerPresses } from "../src/main/shell/sharedPresses.ts";

function fakeSource(options: { fail?: string } = {}) {
  const record = {
    ready: false,
    watchCalls: 0,
    stopCalls: 0,
    disposed: false,
    current: null as ((point: PointerPoint) => void) | null,
    failureListeners: [] as ((reason: string) => void)[],
  };
  const source: PointerPressSource = {
    prepare: () =>
      new Promise<void>((resolve, reject) =>
        setTimeout(() => {
          if (options.fail !== undefined) return reject(new Error(options.fail));
          record.ready = true;
          resolve();
        }, 5),
      ),
    // As WindowsPointerWatcher: a watch before the host is ready is IGNORED, silently.
    watch: (onPress) => {
      if (!record.ready) return;
      record.watchCalls += 1;
      record.current = onPress;
    },
    stop: () => {
      record.stopCalls += 1;
      record.current = null;
    },
    onFailure: (listener) => void record.failureListeners.push(listener),
    dispose: () => {
      record.disposed = true;
    },
  };
  return {
    source,
    record,
    press: (point: PointerPoint) => record.current?.(point),
    die: (reason: string) => record.failureListeners.forEach((listener) => listener(reason)),
  };
}

describe("one pointer watcher for the jobs notch and 'Show me'", () => {
  it("hands each press to both listeners, and watches once for both", async () => {
    const fake = fakeSource();
    const shared = new SharedPointerPresses(fake.source);
    await shared.prepare();
    const pill: PointerPoint[] = [];
    const step: PointerPoint[] = [];
    shared.client().watch((point) => pill.push(point));
    shared.feed().subscribe((point) => step.push(point));
    fake.press({ x: 10, y: 20 });
    expect(pill).toEqual([{ x: 10, y: 20 }]);
    expect(step).toEqual([{ x: 10, y: 20 }]);
    expect(fake.record.watchCalls).toBe(1);
  });

  it("keeps watching for one when the other stops, and stops polling when nobody listens", async () => {
    const fake = fakeSource();
    const shared = new SharedPointerPresses(fake.source);
    await shared.prepare();
    const pill = shared.client();
    const pillPresses: PointerPoint[] = [];
    pill.watch((point) => pillPresses.push(point));
    const step: PointerPoint[] = [];
    const unsubscribe = shared.feed().subscribe((point) => step.push(point));
    pill.stop();
    fake.press({ x: 1, y: 1 });
    expect(pillPresses).toEqual([]);
    expect(step).toEqual([{ x: 1, y: 1 }]);
    expect(fake.record.stopCalls).toBe(0);
    unsubscribe();
    expect(fake.record.stopCalls).toBe(1);
    expect(fake.record.current).toBeNull();
  });

  it("never hands a listener a press made before it subscribed", async () => {
    const fake = fakeSource();
    const shared = new SharedPointerPresses(fake.source);
    await shared.prepare();
    shared.client().watch(() => undefined);
    fake.press({ x: 5, y: 5 });
    const late: PointerPoint[] = [];
    shared.feed().subscribe((point) => late.push(point));
    expect(late).toEqual([]);
  });

  it("a second watch by the notch replaces its own listener, not the step's", async () => {
    const fake = fakeSource();
    const shared = new SharedPointerPresses(fake.source);
    await shared.prepare();
    const pill = shared.client();
    const first: PointerPoint[] = [];
    const second: PointerPoint[] = [];
    const step: PointerPoint[] = [];
    shared.feed().subscribe((point) => step.push(point));
    pill.watch((point) => first.push(point));
    pill.watch((point) => second.push(point));
    fake.press({ x: 2, y: 2 });
    expect(first).toEqual([]);
    expect(second).toEqual([{ x: 2, y: 2 }]);
    expect(step).toEqual([{ x: 2, y: 2 }]);
  });

  it("tells a waiting step and the notch when the watcher is gone for good", async () => {
    const fake = fakeSource();
    const shared = new SharedPointerPresses(fake.source);
    await shared.prepare();
    const failures: string[] = [];
    const pill = shared.client();
    pill.onFailure((reason) => failures.push(`pill: ${reason}`));
    const lost: string[] = [];
    shared.feed().subscribe(() => undefined, (reason) => lost.push(reason));
    fake.die("the host exited");
    expect(lost).toEqual(["the host exited"]);
    expect(failures).toEqual(["pill: the host exited"]);
  });

  it("is ready when the source is, and fails as it does", async () => {
    await expect(new SharedPointerPresses(fakeSource().source).feed().ready()).resolves.toBeUndefined();
    await expect(new SharedPointerPresses(fakeSource({ fail: "no host" }).source).feed().ready()).rejects.toThrow("no host");
  });

  it("disposing the notch's view leaves the watcher to the step; disposing the shared one ends it", async () => {
    const fake = fakeSource();
    const shared = new SharedPointerPresses(fake.source);
    await shared.prepare();
    const pill = shared.client();
    pill.watch(() => undefined);
    const step: PointerPoint[] = [];
    shared.feed().subscribe((point) => step.push(point));
    pill.dispose();
    expect(fake.record.disposed).toBe(false);
    fake.press({ x: 3, y: 3 });
    expect(step).toEqual([{ x: 3, y: 3 }]);
    shared.dispose();
    expect(fake.record.disposed).toBe(true);
  });

  it("a listener added while the watcher is still starting is watched once it is ready (the task-step finding)", async () => {
    const fake = fakeSource();
    const shared = new SharedPointerPresses(fake.source);
    const seen: PointerPoint[] = [];
    shared.feed().subscribe((point) => seen.push(point));
    expect(fake.record.watchCalls).toBe(0);
    await shared.feed().ready();
    expect(fake.record.watchCalls).toBe(1);
    fake.press({ x: 7, y: 7 });
    expect(seen).toEqual([{ x: 7, y: 7 }]);
  });
});
