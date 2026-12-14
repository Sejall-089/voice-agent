import { describe, it, expect } from "vitest";
import {
  createOnDictateHotkey,
  dictationIsBusy,
  combineInstructionBusy,
  onCopyDictation,
} from "../src/main/dictate.ts";

// The mutual-exclusion rule (M12, widened M12.1): DictationSession and VoiceSession share one
// microphone and, while dictation runs, the same BrowserWindow the instruction bar focuses.
// Neither hotkey handler may fire while the other session is mid-flight. M12.1 widened the
// dictation-hotkey side specifically: once Enter is a global trigger both flows can reach for,
// it must stay blocked for the bar's WHOLE open lifetime, not just while voice is recording —
// see combineInstructionBusy below.

function startable(initial = "idle") {
  let state = initial;
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    getState: () => state,
    setState: (s: string) => (state = s),
    begin: async () => {
      calls += 1;
    },
  };
}

describe("createOnDictateHotkey", () => {
  it("starts dictation when no instruction voice session is running", () => {
    const dictation = startable("idle");
    const onHotkey = createOnDictateHotkey(dictation, { getState: () => "idle" });

    onHotkey();

    expect(dictation.calls).toBe(1);
  });

  it("does nothing when there is no busy-state to check (voice disabled)", () => {
    const dictation = startable("idle");
    const onHotkey = createOnDictateHotkey(dictation, null);

    onHotkey();

    expect(dictation.calls).toBe(1); // null means "nothing to conflict with", not "blocked"
  });

  it("ignores the dictation hotkey while the instruction bar is capturing voice", () => {
    const dictation = startable("idle");
    const onHotkey = createOnDictateHotkey(dictation, { getState: () => "recording" });

    onHotkey();

    expect(dictation.calls).toBe(0);
  });

  it("still fires once the busy-state returns to idle", () => {
    const dictation = startable("idle");
    let busy = "transcribing";
    const onHotkey = createOnDictateHotkey(dictation, { getState: () => busy });

    onHotkey();
    expect(dictation.calls).toBe(0);

    busy = "idle";
    onHotkey();
    expect(dictation.calls).toBe(1);
  });
});

describe("dictationIsBusy", () => {
  it("is false when dictation does not exist (voice off, so dictation is off too)", () => {
    expect(dictationIsBusy(null)).toBe(false);
  });

  it("is false while idle and true in every other state", () => {
    const dictation = startable("idle");
    expect(dictationIsBusy(dictation)).toBe(false);

    dictation.setState("recording");
    expect(dictationIsBusy(dictation)).toBe(true);

    dictation.setState("inserting");
    expect(dictationIsBusy(dictation)).toBe(true);
  });
});

describe("combineInstructionBusy (M12.1)", () => {
  it("is idle when neither voice nor the bar is busy", () => {
    const busy = combineInstructionBusy({ getState: () => "idle" }, { isInputCapturing: () => false, isConfirmPending: () => false, isAskPending: () => false });
    expect(busy.getState()).toBe("idle");
  });

  it("is busy while voice is recording, exactly as before", () => {
    const busy = combineInstructionBusy(
      { getState: () => "recording" },
      { isInputCapturing: () => false, isConfirmPending: () => false, isAskPending: () => false },
    );
    expect(busy.getState()).not.toBe("idle");
  });

  it("is busy while the bar is open, even if voice itself has already gone idle", () => {
    // The exact gap M12.1 closes: voice was abandoned (commandbar:typing fired) but the bar
    // is still open with unsubmitted typed text — dictation's Enter must not collide with it.
    const busy = combineInstructionBusy(
      { getState: () => "idle" },
      { isInputCapturing: () => true, isConfirmPending: () => false, isAskPending: () => false },
    );
    expect(busy.getState()).not.toBe("idle");
  });

  it("is busy while a confirm dialog is waiting (M14 §8)", () => {
    // Dictation would grab the shared microphone and type into whatever has focus — which,
    // with a confirm dialog up, is the dialog.
    const busy = combineInstructionBusy(null, {
      isInputCapturing: () => false,
      isConfirmPending: () => true,
      isAskPending: () => false,
    });
    expect(busy.getState()).not.toBe("idle");
  });

  it("is idle when there is no voice session at all and the bar isn't capturing", () => {
    const busy = combineInstructionBusy(null, { isInputCapturing: () => false, isConfirmPending: () => false, isAskPending: () => false });
    expect(busy.getState()).toBe("idle");
  });
});

// M17. A chain acts inside Chrome for the length of three steps. Dictation would grab the
// shared microphone and start typing into whatever holds focus while it does — which, mid-chain,
// is very likely the reply box the chain is in the middle of writing. Same reasoning as the
// confirm case, over a much longer window.
describe("combineInstructionBusy while a chain is running (M17)", () => {
  const idleShell = { isInputCapturing: () => false, isConfirmPending: () => false, isAskPending: () => false };

  it("is busy while a chain runs, even with the bar closed and voice idle", () => {
    const busy = combineInstructionBusy({ getState: () => "idle" }, idleShell, {
      isRunning: () => true,
    });

    expect(busy.getState()).toBe("chaining");
  });

  it("blocks the dictation hotkey for the whole chain", () => {
    const dictation = startable("idle");
    let chaining = true;
    const onHotkey = createOnDictateHotkey(
      dictation,
      combineInstructionBusy(null, idleShell, { isRunning: () => chaining }),
    );

    onHotkey();
    expect(dictation.calls).toBe(0);

    chaining = false;
    onHotkey();
    expect(dictation.calls).toBe(1);
  });

  it("still reports a waiting confirm ahead of the chain it is inside", () => {
    // Both are true at once when a chained step is parked at its gate. "confirming" is the more
    // specific fact and the one the instruction hotkey's own ordering agrees with.
    const busy = combineInstructionBusy(
      { getState: () => "idle" },
      { isInputCapturing: () => false, isConfirmPending: () => true, isAskPending: () => false },
      { isRunning: () => true },
    );

    expect(busy.getState()).toBe("confirming");
  });

  // A question open in the bar (`shell.askUser`). Dictation would type into whatever has focus —
  // which is the answer box — and its Enter-to-finish is the box's own Enter-to-answer.
  it("is busy while a question is waiting, with everything else idle", () => {
    const asking = { isInputCapturing: () => false, isConfirmPending: () => false, isAskPending: () => true };
    // The precondition: the same shell with the question closed is idle, so "asking" below is
    // the question's doing and not any of the three older reasons.
    expect(
      combineInstructionBusy({ getState: () => "idle" }, { ...asking, isAskPending: () => false }).getState(),
    ).toBe("idle");

    expect(combineInstructionBusy({ getState: () => "idle" }, asking).getState()).toBe("asking");
  });

  it("reports a waiting confirm ahead of a question, and a question ahead of its chain", () => {
    const both = { isInputCapturing: () => false, isConfirmPending: () => true, isAskPending: () => true };
    expect(combineInstructionBusy(null, both).getState()).toBe("confirming");

    const inChain = { isInputCapturing: () => false, isConfirmPending: () => false, isAskPending: () => true };
    expect(combineInstructionBusy(null, inChain, { isRunning: () => true }).getState()).toBe("asking");
  });

  it("is unchanged when no chain state is supplied at all", () => {
    // The parameter defaults to null, so every existing caller — and any install whose planner
    // never chains — behaves exactly as it did before M17.
    const busy = combineInstructionBusy({ getState: () => "idle" }, idleShell);

    expect(busy.getState()).toBe("idle");
  });
});

describe("onCopyDictation: 'Copy what you said' (M39c)", () => {
  const copier = (held: boolean) => {
    const calls: string[] = [];
    return { calls, copyUntyped: () => (calls.push("copy"), Promise.resolve(held)) };
  };

  it("from the bar: asks the session, which copies what it held back", async () => {
    const session = copier(true);
    expect(await onCopyDictation(true, session, () => undefined)).toBe(true);
    expect(session.calls).toEqual(["copy"]);
  });

  it("from any other window: ignored, logged, and the session is never asked", async () => {
    const session = copier(true);
    const logs: string[] = [];
    expect(await onCopyDictation(false, session, (line) => logs.push(line))).toBe(false);
    expect(session.calls).toEqual([]);
    expect(logs).toEqual(["[dictate] copy ignored: not from the bar"]);
  });

  it("nothing held, or no dictation at all (voice off): false", async () => {
    expect(await onCopyDictation(true, copier(false), () => undefined)).toBe(false);
    expect(await onCopyDictation(true, null, () => undefined)).toBe(false);
  });
});
