import { describe, expect, it } from "vitest";
import type { ResultLook } from "../src/core/notch/look.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import { LAST_VERSION, UPDATE_BUSY, UPDATE_NOT_READY, UPDATE_ROUTINE_WAITING } from "../src/core/updates.ts";
import { ASK_WINDOWS_AGAIN_MS, DAY_MS, OFFER_AGAIN_MS, RETRY_MS, TICK_MS, Updates, type FoundUpdate, type Updater } from "../src/main/updates.ts";

// M42f. When an update is looked for, when it is offered, and above all when it is NOT installed. The
// library itself is seen working by scripts/update-recon.mjs, on two real installs.

type Answer = "none" | { version: string } | Error;

const settle = async (rounds = 5): Promise<void> => {
  for (let i = 0; i < rounds; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};

function world(options: { packaged?: boolean; last?: string | null } = {}) {
  const clock = { now: 1_000_000 };
  const store = new InMemorySettings();
  if (options.last != null) store.set(LAST_VERSION, options.last);
  const w = {
    clock,
    store,
    answer: "none" as Answer,
    checks: 0,
    installs: [] as boolean[],
    fileThere: true,
    busy: false,
    routineWaiting: false,
    mayInterrupt: true,
    // What Windows says, and how often it was asked. Slow, as the real one is.
    windows: true,
    windowsAsked: 0,
    whileAsking: null as (() => void) | null,
    said: [] as { sentence: string; look: ResultLook }[],
    lines: [] as string[],
    finish: null as (() => void) | null,
    breakOff: null as ((error: Error) => void) | null,
    tick: null as (() => void) | null,
    updates: null as unknown as Updates,
    async pass(ms: number) {
      clock.now += ms;
      w.tick?.();
      // Longer than the look and Windows' answer together.
      await settle(30);
    },
    async ready(version = "1.0.0-beta.2") {
      w.answer = { version };
      await w.updates.check();
      w.finish!();
      await settle();
    },
  };
  const updater: Updater = {
    async check() {
      w.checks += 1;
      await settle();
      if (w.answer instanceof Error) throw w.answer;
      if (w.answer === "none") return null;
      const found: FoundUpdate = {
        version: w.answer.version,
        downloaded: new Promise<void>((resolve, reject) => {
          w.finish = resolve;
          w.breakOff = reject;
        }),
      };
      return found;
    },
    install(startAfter) {
      if (!w.fileThere) return false;
      w.installs.push(startAfter);
      return true;
    },
  };
  w.updates = new Updates({
    updater: options.packaged === false ? null : updater,
    version: "1.0.0-beta.1",
    store,
    now: () => clock.now,
    every: (ms, run) => {
      expect(ms).toBe(TICK_MS);
      w.tick = run;
    },
    busy: () => w.busy,
    routineWaiting: () => w.routineWaiting,
    mayInterrupt: () => w.mayInterrupt,
    windowsAllows: async () => {
      w.windowsAsked += 1;
      await settle();
      w.whileAsking?.();
      return w.windows;
    },
    notify: (sentence, look) => w.said.push({ sentence, look }),
    log: (line) => w.lines.push(line),
  });
  w.updates.start();
  return w;
}

const coded = (code: string, message = "boom"): Error => Object.assign(new Error(message), { code });

describe("looking for an update", () => {
  it("a minute after starting, then once a day", async () => {
    const w = world();
    expect(w.checks).toBe(0);
    await w.pass(TICK_MS);
    expect(w.checks).toBe(1);
    expect(w.updates.view()).toMatchObject({ version: "1.0.0-beta.1", state: { kind: "current" } });
    await w.pass(DAY_MS - TICK_MS);
    expect(w.checks).toBe(1);
    await w.pass(TICK_MS);
    expect(w.checks).toBe(2);
  });

  it("from source it never looks, and the page says why", async () => {
    const w = world({ packaged: false });
    expect(w.tick).toBeNull();
    expect((await w.updates.check()).state).toEqual({ kind: "off" });
    expect(w.updates.restart()).toEqual({ restarting: false, sentence: UPDATE_NOT_READY });
    expect(w.updates.installAtQuit()).toBe(false);
  });

  it("A FAILURE IS SILENT: nothing in the notch, tried again in an hour, and no message or path in the log", async () => {
    const w = world();
    w.answer = coded("ERR_UPDATER_CHANNEL_FILE_NOT_FOUND", "Cannot find beta.yml at C:\\Users\\sejal\\secret");
    await w.pass(TICK_MS);
    expect(w.updates.view().state).toEqual({ kind: "failed" });
    expect(w.said).toEqual([]);
    expect(w.lines.join("\n")).toContain("(ERR_UPDATER_CHANNEL_FILE_NOT_FOUND)");
    expect(w.lines.join("\n")).not.toMatch(/sejal|beta\.yml/);
    await w.pass(RETRY_MS - 1);
    expect(w.checks).toBe(1);
    await w.pass(1);
    expect(w.checks).toBe(2);
  });

  it("a download that breaks off is a failure too, tried again in an hour", async () => {
    const w = world();
    w.answer = { version: "1.0.0-beta.2" };
    await w.pass(TICK_MS);
    expect(w.updates.view().state).toEqual({ kind: "downloading", version: "1.0.0-beta.2" });
    w.breakOff!(coded("ECONNRESET"));
    await settle();
    expect(w.updates.view().state).toEqual({ kind: "failed" });
    expect(w.updates.installAtQuit()).toBe(false);
    await w.pass(RETRY_MS);
    expect(w.checks).toBe(2);
  });

  it("with one on its way or ready, no other is looked for", async () => {
    const w = world();
    w.answer = { version: "1.0.0-beta.2" };
    await Promise.all([w.updates.check(), w.updates.check()]);
    await w.updates.check();
    expect(w.checks).toBe(1);
    w.finish!();
    await settle();
    await w.pass(3 * DAY_MS);
    await w.updates.check();
    expect(w.checks).toBe(1);
    expect(w.updates.view().state).toEqual({ kind: "ready", version: "1.0.0-beta.2" });
  });
});

describe("offering it in the notch", () => {
  it("with the button's look; not taken, again OFFER_AGAIN_MS later and not before (F1)", async () => {
    const w = world();
    await w.ready();
    await w.pass(TICK_MS);
    expect(w.said).toEqual([{ sentence: "Version 1.0.0-beta.2 is ready.", look: { kind: "update" } }]);
    await w.pass(TICK_MS);
    await w.pass(OFFER_AGAIN_MS - 2 * TICK_MS);
    expect(w.said).toHaveLength(1);
    await w.pass(2 * TICK_MS);
    expect(w.said).toHaveLength(2);
    expect(w.said[1]).toEqual(w.said[0]);
    await w.pass(TICK_MS);
    expect(w.said).toHaveLength(2);
  });

  it("not while something is under way, or the notch is up; then as soon as it isn't", async () => {
    const w = world();
    await w.ready();
    w.busy = true;
    await w.pass(TICK_MS);
    w.busy = false;
    w.mayInterrupt = false;
    await w.pass(TICK_MS);
    expect(w.said).toEqual([]);
    expect(w.windowsAsked).toBe(0);
    w.mayInterrupt = true;
    await w.pass(TICK_MS);
    expect(w.said).toHaveLength(1);
  });

  it("not over a full-screen app, and Windows isn't asked again every minute", async () => {
    const w = world();
    await w.ready();
    w.windows = false;
    await w.pass(TICK_MS);
    await w.pass(TICK_MS);
    expect(w.windowsAsked).toBe(1);
    w.windows = true;
    await w.pass(ASK_WINDOWS_AGAIN_MS);
    expect(w.windowsAsked).toBe(2);
    expect(w.said).toHaveLength(1);
  });

  it("not if a press came while Windows was being asked", async () => {
    const w = world();
    await w.ready();
    w.whileAsking = () => void (w.busy = true);
    await w.pass(TICK_MS);
    expect(w.windowsAsked).toBe(1);
    expect(w.said).toEqual([]);
    w.whileAsking = null;
    w.busy = false;
    await w.pass(TICK_MS);
    expect(w.said).toHaveLength(1);
  });
});

describe("installing it", () => {
  it("NOTHING INSTALLS BY ITSELF: not when it is ready, not when it is offered, not after days", async () => {
    const w = world();
    await w.ready();
    await w.pass(TICK_MS);
    await w.pass(5 * DAY_MS);
    // Offered again since F1 (OFFER_AGAIN_MS), and still only offered.
    expect(w.said.length).toBeGreaterThanOrEqual(2);
    expect(w.said.every((line) => line.look.kind === "update")).toBe(true);
    expect(w.installs).toEqual([]);
  });

  it("the button installs it and starts again; Quit installs it and stays closed", async () => {
    const first = world();
    await first.ready();
    expect(first.updates.restart()).toEqual({ restarting: true });
    expect(first.installs).toEqual([true]);
    const second = world();
    await second.ready();
    expect(second.updates.installAtQuit()).toBe(true);
    expect(second.installs).toEqual([false]);
  });

  it("NEVER WHILE SOMETHING IS UNDER WAY: the button says so, and works once it is over", async () => {
    const w = world();
    await w.ready();
    w.busy = true;
    expect(w.updates.restart()).toEqual({ restarting: false, sentence: UPDATE_BUSY });
    // M47c: a routine's message can wait a day, so it is named.
    w.routineWaiting = true;
    expect(w.updates.restart()).toEqual({ restarting: false, sentence: UPDATE_ROUTINE_WAITING });
    expect(w.installs).toEqual([]);
    w.busy = false;
    expect(w.updates.restart()).toEqual({ restarting: true });
  });

  it("with none ready, Quit just quits", async () => {
    const w = world();
    expect(w.updates.installAtQuit()).toBe(false);
    w.answer = { version: "1.0.0-beta.2" };
    await w.updates.check();
    expect(w.updates.installAtQuit()).toBe(false);
    expect(w.installs).toEqual([]);
  });

  it("a downloaded file that is gone isn't installed, the app stays, and it is fetched again", async () => {
    const w = world();
    await w.ready();
    w.fileThere = false;
    expect(w.updates.restart()).toEqual({ restarting: false, sentence: UPDATE_NOT_READY });
    expect(w.updates.view().state).toEqual({ kind: "failed" });
    expect(w.updates.installAtQuit()).toBe(false);
    await w.pass(TICK_MS);
    expect(w.checks).toBe(2);
  });
});

describe("the first start after an update", () => {
  it("says the new version once, and not again at the next start", async () => {
    const w = world({ last: "1.0.0-beta.0" });
    await w.pass(TICK_MS);
    expect(w.said).toEqual([{ sentence: "Updated to version 1.0.0-beta.1.", look: { kind: "answer" } }]);
    await w.pass(TICK_MS);
    expect(w.said).toHaveLength(1);
    expect(w.store.get(LAST_VERSION)).toBe("1.0.0-beta.1");
    const again = world({ last: w.store.get(LAST_VERSION) });
    await again.pass(TICK_MS);
    expect(again.said).toEqual([]);
  });

  it("says nothing on a first install", async () => {
    const w = world();
    await w.pass(TICK_MS);
    expect(w.said).toEqual([]);
    expect(w.store.get(LAST_VERSION)).toBe("1.0.0-beta.1");
  });
});
