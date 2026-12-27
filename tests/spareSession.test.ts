import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRANSCRIBE_DEFAULT_MODEL } from "../src/core/llm/modelSettings.ts";
import { RealtimePress } from "../src/core/llm/realtime/press.ts";
import { resampleLinear } from "../src/core/llm/realtime/resample.ts";
import { RealtimeSession } from "../src/core/llm/realtime/session.ts";
import { SPARE_KEEP_MS, SPARE_WAIT_MS, SpareSession } from "../src/core/llm/realtime/spare.ts";
import { FakeRealtimeTransport, type FakeScript } from "./realtimeFake.ts";

// Part E (docs/speed-and-accuracy-plan.md): one connection kept ready for the next press.
const MODEL = "gpt-realtime-2.1-mini";
const NAMES = "Names she uses: Priya, #design-team.";

function world() {
  const opened: { transport: FakeRealtimeTransport; script: FakeScript }[] = [];
  const log: string[] = [];
  const state = { wanted: true, offline: false, tries: 0 };
  const connect = (vocabulary: string | null): Promise<RealtimeSession> => {
    const script: FakeScript = {};
    const transport = new FakeRealtimeTransport(script);
    const open = (): Promise<FakeRealtimeTransport> => {
      state.tries += 1;
      if (state.offline) return Promise.reject(new Error("no network"));
      opened.push({ transport, script });
      return new Promise((resolve) => setTimeout(() => resolve(transport), 20));
    };
    return RealtimeSession.start(open, MODEL, TRANSCRIBE_DEFAULT_MODEL, {}, vocabulary);
  };
  const spare = new SpareSession({ open: () => connect(null), wanted: () => state.wanted, log: (line) => log.push(line) });
  // A press as main.ts makes one.
  const press = (options: { stream?: boolean; vocabulary?: string | null } = {}): RealtimePress =>
    new RealtimePress(
      () =>
        spare.takeOrOpen(
          (session, withinMs) => session.setUp(MODEL, TRANSCRIBE_DEFAULT_MODEL, options.vocabulary ?? null, withinMs),
          () => connect(options.vocabulary ?? null),
        ),
      5_000 + SPARE_WAIT_MS,
      () => undefined,
      { stream: options.stream ?? false, onOver: () => spare.prepare() },
    );
  return { spare, press, opened, log, state };
}
// Enter: what the server was asked to hear, which must be all she said (the app sends it at 24 kHz).
async function heardBy(press: RealtimePress, transport: FakeRealtimeTransport): Promise<number[]> {
  const done = press.stream!.finish();
  await later();
  await done;
  return transport.committedAudio.flatMap((audio) => [...audio]);
}
const said = (...samples: number[]): number[] => [...resampleLinear(Int16Array.from(samples), 16_000, 24_000)];
const later = (ms = 100): Promise<void> => vi.advanceTimersByTimeAsync(ms) as unknown as Promise<void>;

// One press, start to end, and the connection made ready after it.
async function afterOnePress() {
  const w = world();
  const first = w.press();
  await later();
  await first.ready();
  first.close();
  await later();
  return w;
}

describe("a connection kept ready", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("is not opened before she has used the app", async () => {
    const w = world();
    await later(10_000);
    expect(w.opened).toHaveLength(0);
  });

  it("is opened when a press is over, and the next press uses it, and no other", async () => {
    const w = await afterOnePress();
    expect(w.opened).toHaveLength(2);
    const second = w.press();
    await later();
    expect(await second.ready()).not.toBeNull();
    expect(w.opened).toHaveLength(2);
    expect(w.log.at(-1)).toContain("was used");
    // Used once: the one after it has its own.
    second.close();
    await later();
    expect(w.opened).toHaveLength(3);
    expect(w.opened[1]!.transport.closed).toBe(true);
    expect(w.opened[2]!.transport.closed).toBe(false);
  });

  it("has nothing of hers on it until a press, which sets it up with its own settings", async () => {
    const w = await afterOnePress();
    const { transport } = w.opened[1]!;
    expect(transport.sentTypes()).toEqual(["session.update"]);
    expect(JSON.stringify(transport.sent)).not.toContain("prompt");
    const second = w.press({ vocabulary: NAMES });
    await later();
    await second.ready();
    expect(transport.sentTypes()).toEqual(["session.update", "session.update"]);
    expect(JSON.stringify(transport.sent[1])).toContain(NAMES);
  });

  it("gets every word she says from the press on", async () => {
    const w = await afterOnePress();
    const second = w.press({ stream: true });
    second.stream!.append(Int16Array.from([10, 20, 30]));
    await later();
    second.stream!.append(Int16Array.from([40, 50]));
    await second.ready();
    expect(await heardBy(second, w.opened[1]!.transport)).toEqual(said(10, 20, 30, 40, 50));
  });

  it("that no longer answers is given up for a new one, and no word is lost", async () => {
    const w = await afterOnePress();
    w.opened[1]!.script.connect = "silent";
    const second = w.press({ stream: true });
    second.stream!.append(Int16Array.from([10, 20, 30]));
    await later(SPARE_WAIT_MS + 100);
    expect(await second.ready()).not.toBeNull();
    expect(w.opened).toHaveLength(3);
    expect(await heardBy(second, w.opened[2]!.transport)).toEqual(said(10, 20, 30));
    expect(w.opened[1]!.transport.appendedAudio()).toHaveLength(0);
    expect(w.opened[1]!.transport.closed).toBe(true);
  });

  it("that is still being opened is left for the press after, and this one opens its own", async () => {
    const w = world();
    const first = w.press();
    await later();
    await first.ready();
    first.close();
    const second = w.press();
    await later();
    expect(await second.ready()).not.toBeNull();
    expect(w.opened).toHaveLength(3);
    second.close();
    await later();
    const third = w.press();
    await later();
    expect(await third.ready()).not.toBeNull();
    expect(w.opened).toHaveLength(3);
  });

  it("is one press's alone: another press while it is in use opens its own", async () => {
    const w = await afterOnePress();
    const second = w.press();
    const third = w.press();
    await later();
    const both = [await second.ready(), await third.ready()];
    expect(both[0]).not.toBeNull();
    expect(both[1]).not.toBeNull();
    expect(both[0]).not.toBe(both[1]);
    expect(w.opened).toHaveLength(3);
  });

  it("that broke while it waited is replaced at once", async () => {
    const w = await afterOnePress();
    w.opened[1]!.transport.close();
    const second = w.press();
    await later(50);
    expect(await second.ready()).not.toBeNull();
    expect(w.opened).toHaveLength(3);
  });

  it("is closed after 5 minutes without a press, and not opened again", async () => {
    const w = await afterOnePress();
    await later(SPARE_KEEP_MS - 1_000);
    expect(w.opened[1]!.transport.closed).toBe(false);
    await later(2_000);
    expect(w.opened[1]!.transport.closed).toBe(true);
    await later(SPARE_KEEP_MS * 3);
    expect(w.opened).toHaveLength(2);
    expect(w.spare.ready).toBe(false);
  });

  it("is closed when it is dropped, even while it is still being opened", async () => {
    const w = await afterOnePress();
    w.spare.drop("the PC is going to sleep");
    await later();
    expect(w.opened[1]!.transport.closed).toBe(true);
    expect(w.log.at(-1)).toBe("[realtime] the connection kept ready was closed: the PC is going to sleep");
    w.spare.prepare();
    w.spare.drop("Realtime was turned off");
    await later();
    expect(w.opened.at(-1)!.transport.closed).toBe(true);
  });

  it("is not opened when a press would not use one", async () => {
    const w = world();
    const first = w.press();
    await later();
    await first.ready();
    w.state.wanted = false;
    first.close();
    await later();
    expect(w.opened).toHaveLength(1);
  });

  it("is one, however many presses end", async () => {
    const w = await afterOnePress();
    w.spare.prepare();
    w.spare.prepare();
    await later();
    expect(w.opened).toHaveLength(2);
  });

  it("is not tried again after a press that never connected, and a failure to open one is nobody's error", async () => {
    const w = world();
    w.state.offline = true;
    const first = w.press();
    await later();
    expect(await first.ready()).toBeNull();
    first.close();
    await later();
    expect(w.state.tries).toBe(1);
    w.spare.prepare();
    await later();
    expect(w.spare.ready).toBe(false);
    expect(w.log).toEqual([]);
  });

  it("is closed, not used, when the press ends while it is being set up", async () => {
    const w = await afterOnePress();
    const second = w.press();
    second.close();
    await later();
    expect(await second.ready()).toBeNull();
    expect(w.opened[1]!.transport.closed).toBe(true);
  });
});
