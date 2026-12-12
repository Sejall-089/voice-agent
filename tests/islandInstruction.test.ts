import { describe, expect, it } from "vitest";
import {
  CHAIN_RUNNING,
  CONFIRM_WAITING,
  createOnInstructionHotkey,
  createOnIslandInstruction,
  type InstructionHotkeyDeps,
} from "../src/main/instructionHotkey.ts";
import { toSpokenLine } from "../src/core/speech.ts";

// M38 F3 (live box 3.4, Sejal, 2026-12-07). She asked "what time is it", then typed "what's the
// date?" into the open island and pressed Enter: the answer vanished and nothing ran. Main took
// ONE instruction per hotkey press, and the second Enter had nothing waiting for it.
//
// Now WindowsShell hands such a line to `createOnIslandInstruction`
// (tests/WindowsShell.capture.test.ts pins that routing). These tests pin what the handler does
// with it:
//   - it is refused by exactly the hotkey's guards, in the hotkey's order (one shared function,
//     and a table run through BOTH handlers below, so a guard added to one path and not the
//     other fails here);
//   - it runs the line as a typed instruction;
//   - it never takes a pointing snapshot (the island has the keyboard: a snapshot now would record
//     the app itself, the M16.11 bug), never resets the bar, never opens the microphone.

interface State {
  dictating: boolean;
  voice: string;
  confirm: boolean;
  ask: boolean;
  chain: boolean;
}

function harness(initial: Partial<State> = {}, options: { clock?: boolean; realtime?: boolean } = {}) {
  const state: State = { dictating: false, voice: "idle", confirm: false, ask: false, chain: false, ...initial };
  const events: string[] = [];
  const runs: { text: string; input: string; timing: unknown; press: unknown }[] = [];
  const marks: number[] = [];
  let pressCount = 0;
  let waiting: { id: number; close(): void } | null = null;

  const deps: InstructionHotkeyDeps = {
    shell: {
      isConfirmPending: () => state.confirm,
      isAskPending: () => state.ask,
      focusAsk: () => events.push("focusAsk"),
      refocusCapture: () => false,
      narrate: (text) => events.push(`narrate:${text}`),
      showInput: () => {
        events.push("showInput");
        return new Promise<string>(() => undefined);
      },
      clearPointer: () => events.push("clearPointer"),
      // Async, as the real reader is (CLAUDE.md, M16.11): a synchronous fake would let a call
      // that should never happen hide behind ordering.
      snapshotPointTarget: () => {
        events.push("snapshot");
        return new Promise<void>((resolve) => setTimeout(resolve, 0));
      },
      beginScreenCapture: () => events.push("screen"),
      submitSpoken: () => false,
    },
    dictation: state.dictating ? { getState: () => "recording" } : null,
    voice: {
      begin: () => {
        events.push("mic");
        return Promise.resolve();
      },
      finish: () => Promise.resolve(""),
      getState: () => state.voice,
    },
    speech: {
      speak: (text) => events.push(`speak:${text}`),
      stop: () => events.push("stop"),
    },
    chain: { isRunning: () => state.chain },
    detach: (trigger) => events.push(`detach:${trigger}`),
    runInstruction: (text, input, timing, press) => {
      events.push(`run:${text}`);
      runs.push({ text, input, timing, press });
      return Promise.resolve();
    },
    ...(options.clock === true ? { now: () => 5000, submitted: { set: (at: number) => marks.push(at) } } : {}),
    ...(options.realtime === true
      ? {
          realtime: {
            begin: () => {
              events.push("realtime:begin");
              pressCount += 1;
              waiting = { id: pressCount, close: () => events.push("realtime:close") };
            },
            take: () => {
              const press = waiting;
              waiting = null;
              return press;
            },
          },
        }
      : {}),
  };
  return {
    island: createOnIslandInstruction(deps),
    hotkey: createOnInstructionHotkey(deps),
    events,
    runs,
    marks,
    state,
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe("a line typed into the open island (M38 F3)", () => {
  it("runs as a typed instruction, after the hotkey's own preparations, in the hotkey's order", async () => {
    const h = harness();
    h.island("what's the date?");
    await settle();
    expect(h.events).toEqual(["detach:island", "stop", "clearPointer", "screen", "run:what's the date?"]);
    expect(h.runs).toEqual([{ text: "what's the date?", input: "typed", timing: undefined, press: null }]);
  });

  it("NEVER takes a pointing snapshot, resets the bar or opens the microphone", async () => {
    const h = harness();
    h.island("where do I change the font?");
    await settle();
    expect(h.events).not.toContain("snapshot");
    expect(h.events).not.toContain("showInput");
    expect(h.events).not.toContain("mic");
    // CONTROL: the hotkey, from the same harness, does all three, so the fakes can record them.
    h.hotkey();
    await settle();
    expect(h.events).toEqual(expect.arrayContaining(["snapshot", "showInput", "mic"]));
  });

  it("an empty or blank line runs nothing and touches nothing", async () => {
    const h = harness();
    h.island("");
    h.island("   ");
    await settle();
    expect(h.events).toEqual([]);
  });

  it("with a clock, marks Enter for the speech queue and hands a typed run its (empty) timing", async () => {
    const h = harness({}, { clock: true });
    h.island("what's the date?");
    await settle();
    expect(h.marks).toEqual([5000]);
    expect(h.runs[0]?.timing).toEqual({});
  });

  it("with Realtime, begins a session after every guard and hands it to the run open", async () => {
    const h = harness({}, { realtime: true });
    h.island("what's the date?");
    await settle();
    expect(h.events).toEqual(["detach:island", "stop", "clearPointer", "screen", "realtime:begin", "run:what's the date?"]);
    expect(h.runs[0]?.press).toMatchObject({ id: 1 });
    expect(h.events).not.toContain("realtime:close");
  });

  it("a refused line begins no Realtime session", async () => {
    const h = harness({ confirm: true }, { realtime: true });
    h.island("what's the date?");
    await settle();
    expect(h.events).not.toContain("realtime:begin");
  });
});

// ONE TABLE, BOTH HANDLERS. Each row is a state a typed line or a press can land in, and what the
// app must do about it. If the island had its own copy of the guards and one was missed or
// reordered, the island's column would differ from the hotkey's here.
const GUARDED: [string, Partial<State>, string[]][] = [
  ["dictation is running", { dictating: true }, []],
  ["the bar's own voice capture is under way", { voice: "transcribing" }, []],
  ["a confirm is waiting", { confirm: true }, [`narrate:${CONFIRM_WAITING}`, `speak:${toSpokenLine(CONFIRM_WAITING)}`]],
  ["a question is waiting", { ask: true }, ["focusAsk"]],
  ["the attached job holds the foreground", { chain: true }, [`narrate:${CHAIN_RUNNING}`, `speak:${toSpokenLine(CHAIN_RUNNING)}`]],
  // The ORDER, by states that make two guards true at once (instructionHotkey.ts says why each
  // comes where it does).
  ["a confirm AND a chain: the confirm is the thing to answer", { confirm: true, chain: true }, [`narrate:${CONFIRM_WAITING}`, `speak:${toSpokenLine(CONFIRM_WAITING)}`]],
  ["a question AND a chain: the chain is waiting for the user", { ask: true, chain: true }, ["focusAsk"]],
  ["a confirm AND a question: the dialog is modal", { confirm: true, ask: true }, [`narrate:${CONFIRM_WAITING}`, `speak:${toSpokenLine(CONFIRM_WAITING)}`]],
  ["dictation AND a confirm: dictation's window must not be touched", { dictating: true, confirm: true }, []],
];

describe("the island and the hotkey are refused by the same guards, in the same order", () => {
  it.each(GUARDED)("%s", async (_name, state, expected) => {
    const island = harness(state);
    island.island("what's the date?");
    const hotkey = harness(state);
    hotkey.hotkey();
    await settle();
    expect(island.events).toEqual(expected);
    expect(hotkey.events).toEqual(expected);
    expect(island.runs).toEqual([]);
  });

  it("CONTROL: with nothing in the way, both run", async () => {
    const h = harness();
    h.island("what's the date?");
    h.hotkey();
    await settle();
    expect(h.events).toContain("run:what's the date?");
    expect(h.events).toContain("showInput");
  });
});
