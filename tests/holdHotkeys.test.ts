import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_MS, HoldToTalk, type KeySample, type KeyWatch } from "../src/core/holdToTalk.ts";
import { createOnDictateHotkey, dictationRelease } from "../src/main/dictate.ts";
import { createOnInstructionHotkey, spokenRelease, type InstructionHotkeyShell } from "../src/main/instructionHotkey.ts";

// M41d. Hold-to-talk as main.ts composes it: the real HoldToTalk, each hotkey's handler wrapped in
// `gate` and given the binding, over fakes of the bar, the voice and dictation. The key watcher is
// asynchronous, as the real one is.

const DELAY = 15;

class FakeKeyWatch implements KeyWatch {
  private current: ((sample: KeySample) => void) | null = null;
  keys: readonly number[] = [];
  isReady(): boolean {
    return true;
  }
  watch(keys: readonly number[], onSample: (sample: KeySample) => void): void {
    this.keys = keys;
    this.current = onSample;
  }
  stop(): void {
    this.current = null;
  }
  onFailure(): void {}
  emit(down: number, first = false): void {
    const target = this.current;
    setTimeout(() => target?.({ first, down }), DELAY);
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// The bar, as WindowsShell behaves: showInput stays pending until Enter (submit) or a release
// (submitSpoken, only while the voice records); typing abandons the voice.
// `withVoice` false: the bar is typed only (no OpenAI key and no whisper), as in M42 live finding F8.
function barWorld(withVoice = true) {
  const watch = new FakeKeyWatch();
  const log: string[] = [];
  const hold = new HoldToTalk(watch, { log: (line) => log.push(line) });
  const binding = hold.bind("bar", () => "Alt+Space");
  let voiceState = "idle";
  let resolveInput: ((text: string) => void) | null = null;
  const runs: string[] = [];
  const shell: InstructionHotkeyShell = {
    isConfirmPending: () => false,
    isAskPending: () => false,
    focusAsk: () => undefined,
    refocusCapture: () => false,
    narrate: () => undefined,
    showInput: () => new Promise<string>((resolve) => (resolveInput = resolve)),
    clearPointer: () => undefined,
    beginScreenCapture: () => undefined,
    submitSpoken: () => {
      if (resolveInput === null || (voiceState !== "recording" && voiceState !== "stopped")) return false;
      const resolve = resolveInput;
      resolveInput = null;
      resolve("");
      return true;
    },
    snapshotPointTarget: () => new Promise((resolve) => setTimeout(resolve, 5)),
  };
  const voice = {
    begin: () => {
      voiceState = "recording";
      return Promise.resolve();
    },
    finish: () => {
      if (voiceState !== "recording" && voiceState !== "stopped") return Promise.resolve("");
      voiceState = "transcribing";
      return new Promise<string>((resolve) =>
        setTimeout(() => {
          voiceState = "idle";
          resolve("what's the time");
        }, 20),
      );
    },
    getState: () => voiceState,
  };
  let presses = 0;
  const onHotkey = createOnInstructionHotkey({
    shell,
    dictation: null,
    voice: withVoice ? voice : null,
    speech: null,
    chain: { isRunning: () => false },
    runInstruction: (text) => {
      runs.push(text);
      return Promise.resolve();
    },
    hold: binding,
  });
  const press = binding.gate(() => {
    presses += 1;
    onHotkey();
  });
  return {
    watch,
    log,
    runs,
    press,
    presses: () => presses,
    enter: () => resolveInput?.(""),
    typeOver: () => {
      voiceState = "idle";
      resolveInput?.("hello");
    },
    voiceState: () => voiceState,
  };
}

describe("the bar's hotkey, held (M41d)", () => {
  it("hold Alt+Space, speak, let go: what was heard runs, with no Enter", async () => {
    const w = barWorld();
    w.press();
    expect(w.watch.keys).toEqual([0x12, 0x20]);
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(w.voiceState()).toBe("recording");
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(DELAY + 50);
    expect(w.runs).toEqual(["what's the time"]);
    expect(w.log).toContain("[hold] Alt+Space held: let go to send");
    expect(w.log.at(-1)).toMatch(/let go after .* s: sending$/);
  });

  it("its auto-repeats while held never reach the handler: one press, one run", async () => {
    const w = barWorld();
    w.press();
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(500);
    for (let i = 0; i < 30; i += 1) {
      w.press();
      await vi.advanceTimersByTimeAsync(30);
    }
    expect(w.presses()).toBe(1);
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(DELAY + 50);
    expect(w.runs).toEqual(["what's the time"]);
  });

  // M42 live finding F8: her installed copy, voice off, accepted a held Alt+Space 70 times in 3 s.
  it("voice off: a held Alt+Space is one press, its repeats dropped; letting go sends nothing; the next press goes through", async () => {
    const w = barWorld(false);
    w.press();
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(500);
    for (let i = 0; i < 70; i += 1) {
      w.press();
      await vi.advanceTimersByTimeAsync(30);
    }
    expect(w.presses()).toBe(1);
    expect(w.log.filter((line) => line.includes("repeats ignored"))).toHaveLength(1);
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(DELAY + 50);
    expect(w.runs).toEqual([]);
    // Nothing about holding or sending: there is nothing to send.
    expect(w.log.some((line) => /held: let go|let go after|Enter sends/.test(line))).toBe(false);
    w.press();
    expect(w.presses()).toBe(2);
  });

  it("a tap, then Enter: as before, and letting go sends nothing", async () => {
    const w = barWorld();
    w.press();
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(200);
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(w.runs).toEqual([]);
    expect(w.voiceState()).toBe("recording");
    w.enter();
    await vi.advanceTimersByTimeAsync(50);
    expect(w.runs).toEqual(["what's the time"]);
  });

  it("typed over while held: the typed text runs once, and letting go sends nothing more", async () => {
    const w = barWorld();
    w.press();
    w.watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    w.typeOver();
    await vi.advanceTimersByTimeAsync(10);
    w.watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(DELAY + 50);
    expect(w.runs).toEqual(["hello"]);
    expect(w.log.at(-1)).toMatch(/nothing to send$/);
  });
});

describe("what letting go does (M41d)", () => {
  it("the bar: Enter on an empty box only while recording or held at the cap", () => {
    for (const [state, expected] of [
      ["recording", true],
      ["stopped", true],
      ["idle", false],
      ["transcribing", false],
    ] as const) {
      let submitted = 0;
      const release = spokenRelease(
        { begin: () => Promise.resolve(), finish: () => Promise.resolve(""), getState: () => state },
        {
          submitSpoken: () => {
            submitted += 1;
            return true;
          },
        },
      );
      expect(release(), state).toBe(expected);
      expect(submitted, state).toBe(expected ? 1 : 0);
    }
  });

  it("dictation: finish, as Enter does, only while recording or held at the cap", () => {
    for (const [state, expected] of [
      ["recording", true],
      ["stopped", true],
      ["idle", false],
      ["transcribing", false],
      ["inserting", false],
    ] as const) {
      let finished = 0;
      const release = dictationRelease({
        getState: () => state,
        finish: () => {
          finished += 1;
          return Promise.resolve();
        },
      });
      expect(release(), state).toBe(expected);
      expect(finished, state).toBe(expected ? 1 : 0);
    }
  });
});

describe("only an accepted press is tracked (M41d)", () => {
  // M42 F8 changed this rule: with no voice a press IS tracked, with nothing to send on letting go
  // (`null`), so its repeats are dropped. Before, it was not tracked at all.
  it("the bar: not for a blocked press or Ask again; with no voice, tracked with nothing to send", async () => {
    const presses: string[] = [];
    const hold = { press: (onRelease: (() => boolean) | null) => void presses.push(onRelease === null ? "watch only" : "press") };
    const shell: InstructionHotkeyShell = {
      isConfirmPending: () => true,
      isAskPending: () => false,
      focusAsk: () => undefined,
      refocusCapture: () => false,
      narrate: () => undefined,
      showInput: () => new Promise<string>(() => undefined),
      clearPointer: () => undefined,
      beginScreenCapture: () => undefined,
      submitSpoken: () => false,
      snapshotPointTarget: () => Promise.resolve(),
    };
    const voice = { begin: () => Promise.resolve(), finish: () => Promise.resolve(""), getState: () => "idle" };
    const base = { dictation: null, speech: null, chain: { isRunning: () => false }, runInstruction: () => Promise.resolve(), hold };
    createOnInstructionHotkey({ ...base, shell, voice })();
    expect(presses).toEqual([]);

    const open = { ...shell, isConfirmPending: () => false };
    createOnInstructionHotkey({ ...base, shell: open, voice })({ prefill: "what's the time" });
    expect(presses).toEqual([]);
    createOnInstructionHotkey({ ...base, shell: open, voice: null })();
    expect(presses).toEqual(["watch only"]);

    createOnInstructionHotkey({ ...base, shell: open, voice })();
    expect(presses).toEqual(["watch only", "press"]);
  });

  it("dictation: tracked when accepted, not when the bar is busy", () => {
    const presses: number[] = [];
    const start = { press: () => void presses.push(1) };
    const dictation = { begin: () => Promise.resolve() };
    createOnDictateHotkey(dictation, { getState: () => "recording" }, undefined, { start, release: () => true })();
    expect(presses).toEqual([]);
    createOnDictateHotkey(dictation, { getState: () => "idle" }, undefined, { start, release: () => true })();
    expect(presses).toEqual([1]);
  });

  it("dictation, held Ctrl+M: letting go finishes it, as Enter would", async () => {
    const watch = new FakeKeyWatch();
    const hold = new HoldToTalk(watch, { log: () => undefined });
    const binding = hold.bind("dictation", () => "CommandOrControl+M");
    let state = "idle";
    let finished = 0;
    const session = {
      begin: () => {
        state = "recording";
        return Promise.resolve();
      },
      getState: () => state,
      finish: () => {
        finished += 1;
        state = "transcribing";
        return Promise.resolve();
      },
    };
    const onDictate = binding.gate(createOnDictateHotkey(session, null, undefined, { start: binding, release: dictationRelease(session) }));
    onDictate();
    expect(watch.keys).toEqual([0x11, 0x4d]);
    watch.emit(0b11, true);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    for (let i = 0; i < 10; i += 1) onDictate();
    watch.emit(0b01); // M up, Ctrl still down: not yet, or typing would come with Ctrl held
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    expect(finished).toBe(0);
    watch.emit(0b00);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(finished).toBe(1);
  });
});
