import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceleratorKeys, HOLD_MS, HoldToTalk, type KeySample, type KeyWatch } from "../src/core/holdToTalk.ts";

// M41d. The hold rule, from her key-hold run (docs/M41-plan.md M41b step 2): a tap is about 240 ms,
// a hold past 400 ms; every release was seen; a hold auto-repeats the hotkey.
//
// The fake watcher is ASYNCHRONOUS, as the real one is (a reading crosses a process boundary):
// each sample reaches the tracker SAMPLE_DELAY_MS after it is emitted. Its rules are its own:
// it passes on whatever it is handed, and goes quiet on stop, as the real host does.

const SAMPLE_DELAY_MS = 15;
const ALT = 0x12;
const SPACE = 0x20;

class FakeKeyWatch implements KeyWatch {
  ready = true;
  watches: { keys: readonly number[]; onSample: (sample: KeySample) => void }[] = [];
  stops = 0;
  private failure: ((reason: string) => void) | null = null;

  isReady(): boolean {
    return this.ready;
  }
  watch(keys: readonly number[], onSample: (sample: KeySample) => void): void {
    this.watches.push({ keys, onSample });
  }
  stop(): void {
    this.stops += 1;
  }
  onFailure(listener: (reason: string) => void): void {
    this.failure = listener;
  }
  // A reading of the latest watch (or of `watchIndex`), delivered later.
  emit(down: number, first = false, watchIndex = this.watches.length - 1): void {
    const target = this.watches[watchIndex];
    if (target === undefined) throw new Error("nothing is watched");
    setTimeout(() => target.onSample({ first, down }), SAMPLE_DELAY_MS);
  }
  fail(reason: string): void {
    this.failure?.(reason);
  }
}

function world(accelerator: string | null = "Alt+Space") {
  const watch = new FakeKeyWatch();
  const log: string[] = [];
  let clock = 0;
  const hold = new HoldToTalk(watch, { now: () => clock, log: (line) => log.push(line) });
  let combo = accelerator;
  const bar = hold.bind("bar", () => combo);
  const releases: number[] = [];
  let releaseAnswer = true;
  const onRelease = (): boolean => {
    releases.push(Date.now());
    return releaseAnswer;
  };
  return {
    watch,
    log,
    hold,
    bar,
    releases,
    onRelease,
    setClock: (ms: number) => (clock = ms),
    setCombo: (next: string | null) => (combo = next),
    answer: (value: boolean) => (releaseAnswer = value),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("which keys a hotkey is (M41d)", () => {
  it("the app's own hotkeys", () => {
    expect(acceleratorKeys("Alt+Space")).toEqual([ALT, SPACE]);
    expect(acceleratorKeys("CommandOrControl+Shift+Space")).toEqual([0x11, 0x10, SPACE]);
    expect(acceleratorKeys("CommandOrControl+M")).toEqual([0x11, 0x4d]);
    expect(acceleratorKeys("CommandOrControl+Alt+J")).toEqual([0x11, ALT, 0x4a]);
    expect(acceleratorKeys("CommandOrControl+Shift+Alt+D")).toEqual([0x11, 0x10, ALT, 0x44]);
  });

  it("a HOTKEY from .env, in any case, with digits and F-keys", () => {
    expect(acceleratorKeys("ctrl+f9")).toEqual([0x11, 0x78]);
    expect(acceleratorKeys("Alt+1")).toEqual([ALT, 0x31]);
    expect(acceleratorKeys("F24")).toEqual([0x87]);
    expect(acceleratorKeys("Control+CmdOrCtrl+K")).toEqual([0x11, 0x4b]);
  });

  it("anything it cannot read is null, never a guess", () => {
    expect(acceleratorKeys("Super+X")).toBeNull();
    expect(acceleratorKeys("AltGr+E")).toBeNull();
    expect(acceleratorKeys("Ctrl+Plus")).toBeNull();
    expect(acceleratorKeys("Alt+")).toBeNull();
    expect(acceleratorKeys("F25")).toBeNull();
    expect(acceleratorKeys("")).toBeNull();
  });
});

describe("a tap keeps Enter (M41d)", () => {
  it("a key up before the hold line: a tap; nothing is watched after it, and letting go later sends nothing", async () => {
    const w = world();
    w.bar.press(w.onRelease);
    expect(w.watch.watches[0]?.keys).toEqual([ALT, SPACE]);
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(240);
    w.watch.emit(0b01); // Space up, at about her 240 ms tap
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    expect(w.log).toEqual(["[hold] Alt+Space tapped: Enter sends"]);
    expect(w.watch.stops).toBe(1);
    await vi.advanceTimersByTimeAsync(HOLD_MS * 3);
    expect(w.releases).toEqual([]);
    expect(w.log).toHaveLength(1);
  });

  it("released before even the first reading: a tap", async () => {
    const w = world();
    w.bar.press(w.onRelease);
    w.watch.emit(0b00, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS + 10);
    expect(w.log).toEqual(["[hold] Alt+Space tapped: Enter sends"]);
    expect(w.releases).toEqual([]);
  });
});

describe("a hold sends on letting go (M41d)", () => {
  it("still held at 400 ms: a hold; one key up is not yet a release; every key up sends, once", async () => {
    const w = world();
    w.bar.press(w.onRelease);
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1);
    expect(w.log).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(w.log).toEqual(["[hold] Alt+Space held: let go to send"]);

    w.watch.emit(0b10); // Alt still down
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.releases).toEqual([]);

    w.setClock(2300);
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    expect(w.releases).toHaveLength(1);
    expect(w.log.at(-1)).toBe("[hold] Alt+Space let go after 2.3 s: sending");
    expect(w.watch.stops).toBe(1);

    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.releases).toHaveLength(1);
  });

  it("letting go after the recording already ended (typed over, Escape): nothing to send, and said so", async () => {
    const w = world();
    w.answer(false);
    w.bar.press(w.onRelease);
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    expect(w.releases).toHaveLength(1);
    expect(w.log.at(-1)).toMatch(/let go after .* s: nothing to send$/);
  });

  it("the keys are the ones Windows granted, read at the press (a fallback, or HOTKEY)", async () => {
    const w = world();
    w.setCombo("CommandOrControl+Shift+Space");
    w.bar.press(w.onRelease);
    expect(w.watch.watches[0]?.keys).toEqual([0x11, 0x10, SPACE]);
    w.watch.emit(0b011, true); // Space already up: of three keys, not all down
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    expect(w.log).toEqual(["[hold] CommandOrControl+Shift+Space tapped: Enter sends"]);
  });
});

describe("when it cannot tell, it falls back to Enter, and says why (M41d)", () => {
  it("the watcher not ready: nothing watched, nothing sent", async () => {
    const w = world();
    w.watch.ready = false;
    w.bar.press(w.onRelease);
    expect(w.watch.watches).toEqual([]);
    expect(w.log).toEqual(["[hold] the key watcher is not ready: Enter sends"]);
    await vi.advanceTimersByTimeAsync(HOLD_MS * 2);
    expect(w.releases).toEqual([]);
  });

  it("no reading by the hold line: Enter sends, and nothing later can send", async () => {
    const w = world();
    w.bar.press(w.onRelease);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(w.log).toEqual([`[hold] no key reading in ${HOLD_MS} ms: Enter sends`]);
    w.watch.emit(0b11, true, 0);
    w.watch.emit(0b00, false, 0);
    await vi.advanceTimersByTimeAsync(100);
    expect(w.releases).toEqual([]);
  });

  it("a combination it cannot read: Enter sends", () => {
    const w = world("Super+X");
    w.bar.press(w.onRelease);
    expect(w.watch.watches).toEqual([]);
    expect(w.log).toEqual(["[hold] Super+X cannot be watched: Enter sends"]);
  });

  it("the watcher failing mid-hold: said once, nothing sent, and the next press is not taken for a repeat", async () => {
    const w = world();
    w.bar.press(w.onRelease);
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    w.watch.fail("it exited");
    expect(w.log.at(-1)).toBe("[hold] the key watcher stopped (it exited): Enter sends");
    w.watch.emit(0b00, false, 0);
    await vi.advanceTimersByTimeAsync(100);
    expect(w.releases).toEqual([]);
    let handled = 0;
    w.bar.gate(() => (handled += 1))();
    expect(handled).toBe(1);
  });
});

describe("the hotkey's auto-repeat is the same press (M41d)", () => {
  it("while held, the hotkey's repeats are dropped, logged once; another hotkey is not; after letting go, a press goes through", async () => {
    const w = world();
    const handled: string[] = [];
    const barHandler = w.bar.gate(() => handled.push("bar"));
    const dictation = w.hold.bind("dictation", () => "CommandOrControl+M").gate(() => handled.push("dictation"));

    barHandler();
    w.bar.press(w.onRelease);
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(500);
    // Her run: 110 callbacks in a 3.8 s hold, every 30 ms after the first 500 ms.
    for (let i = 0; i < 20; i += 1) {
      barHandler();
      await vi.advanceTimersByTimeAsync(30);
    }
    dictation();
    expect(handled).toEqual(["bar", "dictation"]);
    expect(w.log.filter((line) => line.includes("repeats ignored"))).toEqual(["[hold] Alt+Space repeats ignored while it is held"]);

    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    barHandler();
    expect(handled).toEqual(["bar", "dictation", "bar"]);
  });

  it("before the hold line too: a repeat while the keys are still down is dropped", async () => {
    const w = world();
    let handled = 0;
    const gate = w.bar.gate(() => (handled += 1));
    gate();
    w.bar.press(w.onRelease);
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(100);
    gate();
    expect(handled).toBe(1);
  });

  it("after a tap, the next press goes through", async () => {
    const w = world();
    let handled = 0;
    const gate = w.bar.gate(() => (handled += 1));
    gate();
    w.bar.press(w.onRelease);
    w.watch.emit(0b00, true);
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    gate();
    expect(handled).toBe(2);
  });
});

describe("one press at a time (M41d)", () => {
  it("a new press replaces the last; a reading of the old one can never let go of the new", async () => {
    const w = world();
    const first: number[] = [];
    w.bar.press(() => first.push(1) > 0);
    w.watch.emit(0b11, true, 0);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    w.bar.press(w.onRelease);
    expect(w.watch.stops).toBe(1);
    w.watch.emit(0b11, true, 1);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    // The old watch's "all up" arrives late.
    w.watch.emit(0b00, false, 0);
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    expect(first).toEqual([]);
    expect(w.releases).toEqual([]);
    w.watch.emit(0b00, false, 1);
    await vi.advanceTimersByTimeAsync(SAMPLE_DELAY_MS);
    expect(w.releases).toHaveLength(1);
  });
});

// M42 live finding F8: with voice off a press is tracked with nothing to send (`null`), only so its
// auto-repeats are dropped. It says nothing about holding or sending.
describe("watch only: a press with nothing to send (M42 F8)", () => {
  it("held: its repeats are dropped; letting go runs nothing and says nothing; then a press goes through", async () => {
    const w = world();
    let handled = 0;
    const press = w.bar.gate(() => {
      handled += 1;
      w.bar.press(null);
    });
    press();
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS + 100);
    for (let i = 0; i < 10; i += 1) press();
    expect(handled).toBe(1);
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(50);
    expect(w.releases).toEqual([]);
    expect(w.log).toEqual(["[hold] Alt+Space repeats ignored while it is held"]);
    expect(w.watch.stops).toBeGreaterThan(0);
    press();
    expect(handled).toBe(2);
  });

  it("tapped: silent, and the next press goes through", async () => {
    const w = world();
    w.bar.press(null);
    w.watch.emit(0b01, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS + 50);
    expect(w.log).toEqual([]);
    let handled = 0;
    w.bar.gate(() => (handled += 1))();
    expect(handled).toBe(1);
  });

  it("when it cannot watch (watcher not ready, no reading, keys it can't read): silent, nothing tracked", async () => {
    const notReady = world();
    notReady.watch.ready = false;
    notReady.bar.press(null);
    const noReading = world();
    noReading.bar.press(null);
    await vi.advanceTimersByTimeAsync(HOLD_MS + 50);
    const unreadable = world("Alt+Nonsense");
    unreadable.bar.press(null);
    for (const w of [notReady, noReading, unreadable]) expect(w.log).toEqual([]);
    expect(notReady.watch.watches).toHaveLength(0);
  });
});
