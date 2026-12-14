import { describe, it, expect } from "vitest";
import {
  CHAIN_RUNNING,
  CONFIRM_WAITING,
  VOICE_NOT_SET_UP,
  createOnInstructionHotkey,
} from "../src/main/instructionHotkey.ts";
import { Planner } from "../src/core/planner.ts";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { InMemoryChainState } from "../src/core/chainState.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { VoiceSession } from "../src/main/shell/VoiceSession.ts";
import { FakeLLM } from "./FakeLLM.ts";
import type { CapturedContext, Tool, ToolInput } from "../src/core/types.ts";

// M14 §8. The guard that was designed, approved, and then never built.
//
// It was found by a person driving the real app: a createEvent invite sat on screen unanswered
// while the instruction hotkey started a whole second planner run, which transcribed, answered,
// spoke and displayed itself over the top of the dialog it should have been blocked by.
//
// The reason nothing failed first is that the handler lived inside main.ts, which boots
// electron and therefore cannot be imported by a test. It is a separate module now. Everything
// below would have failed on the commit that shipped without the guard, which is the only
// property of this file that actually matters.

function harness(
  options: {
    confirmPending?: boolean;
    dictating?: boolean;
    typed?: string;
    // M17. A chain partway through — the second long-lived state a press can land in.
    chaining?: boolean;
    // A question is open in the bar, waiting for a typed answer (`shell.askUser`).
    askPending?: boolean;
    // M35. No voice set up: the session is null, as main.ts passes it with no transcriber.
    noVoice?: boolean;
    // M37a. A clock the test drives, and how long `finish()` takes on it (stopping the recording
    // and whisper). With it, the handler is given `now` and an Enter mark.
    finishTakesMs?: number;
    // What the recording turned into. Default: an instruction. "" is a press that heard nothing
    // (the bar dismissed, or silence).
    heard?: string;
    // M37b. A Realtime slot that records what the handler does with presses.
    realtime?: boolean;
    // M42d. The monthly limit is reached (overLimit.ts says so itself).
    overLimit?: boolean;
  } = {},
) {
  const events: string[] = [];
  // M41 F1. Whether each opening was asked to open listening.
  const listeningAsked: boolean[] = [];
  // M37a. The test's clock, the Enter marks set, and the timing each run was handed.
  let now = 1000;
  const marks: number[] = [];
  const timings: ({ heardMs?: number } | undefined)[] = [];
  // M37b. Every press begun, whether it was closed, and the press each run was handed.
  const presses: { id: number; closed: boolean }[] = [];
  const handed: ({ id: number; closed: boolean } | null | undefined)[] = [];
  let waiting: { id: number; closed: boolean; close(): void } | null = null;
  // Where in `events` each screen capture was started (its length at that moment).
  const screenBegins: number[] = [];
  let confirmPending = options.confirmPending ?? false;
  let chaining = options.chaining ?? false;
  let askPending = options.askPending ?? false;

  const shell = {
    isConfirmPending: () => confirmPending,
    isAskPending: () => askPending,
    focusAsk: () => events.push("focusAsk"),
    refocusCapture: () => false,
    narrate: (text: string) => events.push(`narrate:${text}`),
    // M39g: an "Ask again" opens the box holding the earlier instruction; Enter with it unchanged
    // submits that text (unless the test typed something else).
    showInput: (prefill?: string, how?: { listening?: boolean }) => {
      listeningAsked.push(how?.listening === true);
      events.push(prefill === undefined ? "showInput" : `showInput:${prefill}`);
      return Promise.resolve(options.typed ?? prefill ?? "");
    },
    clearPointer: () => events.push("clearPointer"),
    // M36. Counted apart from `events`, so the ordering lists below are unchanged by it.
    beginScreenCapture: () => {
      screenBegins.push(events.length);
    },
    submitSpoken: () => false,
    // M16.9, CORRECTED AT M16.11. This fake used to be SYNCHRONOUS, and that is exactly why the
    // test below passed while the shipped app was broken.
    //
    // The real implementation asks a PowerShell host for GetForegroundWindow(), which is
    // asynchronous — and on the first press it also spawns that host (~918ms). Recording only
    // that the CALL happened before showInput() proves nothing: what has to happen first is the
    // READ. A synchronous fake cannot tell those apart, so it reported a green test on a code
    // path that captured the command bar every single time.
    //
    // Now async, resolving on a later tick, and it records the resolution separately from the
    // call. CLAUDE.md's rule about fakes drifting from the real thing, learned again.
    snapshotPointTarget: () => {
      events.push("snapshotTarget:called");
      return new Promise<void>((resolve) => {
        setTimeout(() => {
          events.push("snapshotTarget:read");
          resolve();
        }, 0);
      });
    },
  };
  const voice = {
    begin: () => {
      events.push("mic");
      return Promise.resolve();
    },
    // Async, and it moves the clock while it works, as stopping a recording and running whisper
    // do (M16.11: a fake that is synchronous where the real thing is async proves nothing about
    // what is measured around it).
    finish: async () => {
      await Promise.resolve();
      now += options.finishTakesMs ?? 0;
      return options.heard ?? "what's in my calendar today?";
    },
    // Idle: these tests are about the guards after the voice one (M32).
    getState: () => "idle",
  };
  const speech = {
    speak: (text: string) => events.push(`speak:${text}`),
    stop: () => events.push("stop"),
  };
  const dictation = options.dictating === true ? { getState: () => "recording" } : null;

  const onHotkey = createOnInstructionHotkey({
    shell,
    dictation,
    voice: options.noVoice === true ? null : voice,
    speech,
    chain: { isRunning: () => chaining },
    overLimit: (who) => {
      if (options.overLimit !== true) return false;
      events.push(`overLimit:${who}`);
      return true;
    },
    runInstruction: (instruction: string, _input, timing, press) => {
      events.push(`run:${instruction}`);
      timings.push(timing);
      handed.push(press as { id: number; closed: boolean } | null | undefined);
      return Promise.resolve();
    },
    ...(options.realtime === true
      ? {
          realtime: {
            begin: () => {
              events.push("realtime:begin");
              const press = { id: presses.length + 1, closed: false, close: () => (press.closed = true) };
              presses.push(press);
              waiting = press;
            },
            take: () => {
              const press = waiting;
              waiting = null;
              return press;
            },
          },
        }
      : {}),
    ...(options.finishTakesMs === undefined
      ? {}
      : { now: () => now, submitted: { set: (at: number) => marks.push(at) } }),
  });

  return {
    listeningAsked,
    onHotkey,
    events,
    screenBegins,
    marks,
    timings,
    presses,
    handed,
    release: () => (confirmPending = false),
    finishChain: () => (chaining = false),
    answerAsk: () => (askPending = false),
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("the instruction hotkey while a confirm is waiting", () => {
  it("starts no planner run", async () => {
    const { onHotkey, events } = harness({ confirmPending: true });

    onHotkey();
    await settle();

    expect(events.filter((e) => e.startsWith("run:"))).toEqual([]);
  });

  it("does not open the bar or the microphone", async () => {
    // showInput() calls window.focus(), which takes focus OFF the dialog, and window.show()
    // re-registers the global Escape that confirm() released so the dialog's own cancel would
    // work. Both are damage done on the way to the second run, not just noise.
    const { onHotkey, events } = harness({ confirmPending: true });

    onHotkey();
    await settle();

    expect(events).not.toContain("showInput");
    expect(events).not.toContain("mic");
  });

  it("says so rather than doing nothing", async () => {
    // A hotkey that silently ignores you is indistinguishable from a broken app — this
    // project's own stated worst failure (spec §4a).
    const { onHotkey, events } = harness({ confirmPending: true });

    onHotkey();
    await settle();

    expect(events).toContain(`narrate:${CONFIRM_WAITING}`);
    expect(events.some((e) => e.startsWith("speak:"))).toBe(true);
  });

  it("speaks it through the cleaner, so no em dash reaches the engine", async () => {
    const { onHotkey, events } = harness({ confirmPending: true });

    onHotkey();
    await settle();

    const spoken = events.find((e) => e.startsWith("speak:")) ?? "";
    expect(spoken).not.toContain("—");
    expect(CONFIRM_WAITING).toContain("—"); // the written form does have one
  });

  it("leaves the pointing marker alone", async () => {
    // M15, and the same reasoning as the barge-in above: a press that was IGNORED changed
    // nothing, so it must not silently clear the answer still on screen. The marker is only
    // dismissed by a press that actually starts something.
    const { onHotkey, events } = harness({ confirmPending: true });

    onHotkey();
    await settle();

    expect(events).not.toContain("clearPointer");
  });

  it("does not cut off the confirm question it is answering about", async () => {
    // The barge-in stop must not fire on this path: the dialog's own question may still be
    // being read out, and silencing it to say "there's a confirmation waiting" is absurd.
    const { onHotkey, events } = harness({ confirmPending: true });

    onHotkey();
    await settle();

    expect(events).not.toContain("stop");
  });

  it("works normally again once the dialog is answered", async () => {
    // The flag must not strand the hotkey. WindowsShell clears it in a `finally` so even a
    // dialog that throws cannot leave the app deaf.
    const { onHotkey, events, release } = harness({ confirmPending: true });

    onHotkey();
    await settle();
    release();
    onHotkey();
    await settle();

    expect(events).toContain("run:what's in my calendar today?");
  });
});

describe("the instruction hotkey otherwise", () => {
  it("opens the bar, starts the microphone, and runs what was said", async () => {
    const { onHotkey, events } = harness();

    onHotkey();
    await settle();

    expect(events).toContain("showInput");
    expect(events).toContain("mic");
    expect(events).toContain("run:what's in my calendar today?");
  });

  it("runs typed text without waiting on the transcript", async () => {
    const { onHotkey, events } = harness({ typed: "summarize this" });

    onHotkey();
    await settle();

    expect(events).toContain("run:summarize this");
  });

  it("stops any speech before listening", async () => {
    // The app must be quiet before the microphone opens, or whisper transcribes its own voice
    // into the user's instruction.
    const { onHotkey, events } = harness();

    onHotkey();
    await settle();

    expect(events.indexOf("stop")).toBeLessThan(events.indexOf("mic"));
  });

  it("takes down the pointing marker before the next question", async () => {
    // A marker answers a question asked at a moment. Reaching for the hotkey is the clearest
    // signal that the moment has passed, and a highlight left floating over another app while a
    // new instruction runs is pointing at the answer to the wrong question.
    const { onHotkey, events } = harness();

    onHotkey();
    await settle();

    expect(events.indexOf("clearPointer")).toBeLessThan(events.indexOf("showInput"));
  });

  // M35. Before this, an installed app's hotkey opened a bar that never listened, and only the
  // console said why.
  it("with no voice set up, says so in the bar after it opens — and still runs what was typed", async () => {
    const { onHotkey, events } = harness({ noVoice: true, typed: "what time is it" });

    onHotkey();
    await settle();

    expect(events).toContain(`narrate:${VOICE_NOT_SET_UP}`);
    expect(events.indexOf(`narrate:${VOICE_NOT_SET_UP}`)).toBeGreaterThan(events.indexOf("showInput"));
    expect(events).not.toContain("mic");
    expect(events).toContain("run:what time is it");
  });

  it("with voice set up, never says it is not (the control)", async () => {
    const { onHotkey, events } = harness();

    onHotkey();
    await settle();

    expect(events).toContain("mic");
    expect(events.some((event) => event.includes(VOICE_NOT_SET_UP))).toBe(false);
  });

  it("stays out of the way while dictation is running", async () => {
    const { onHotkey, events } = harness({ dictating: true });

    onHotkey();
    await settle();

    // Nothing at all — including no clearPointer. Dictation owns the screen and the microphone,
    // and an ignored press must leave every one of them exactly as it found them.
    expect(events).toEqual([]);
  });
});

// M16.9. The one ordering that matters in this file, and the one nothing else could catch: the
// target snapshot has to be taken BEFORE showInput(), because showInput() calls window.focus()
// and makes this app the foreground window. Taken after, it would record the command bar every
// single time and pointAt would read its own UI.
//
// Exactly the mistake DictationSession already avoids by capturing getForegroundWindow() before
// opening the microphone — same problem, same one-line answer, and worth an assertion rather
// than a comment because a later refactor moving one line would break it silently.
describe("the target snapshot", () => {
  it("happens before the bar takes focus", async () => {
    const { onHotkey, events } = harness({ typed: "where is the file menu" });
    onHotkey();
    await settle();

    // The CALL happening first is not the property that matters.
    expect(events.indexOf("snapshotTarget:called")).toBeLessThan(events.indexOf("showInput"));
    // THIS is the property. The foreground has to be READ before the bar takes focus; if the
    // read lands afterwards it records the command bar, which is what shipped and what M16.11
    // found by hand.
    expect(events.indexOf("snapshotTarget:read")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("snapshotTarget:read")).toBeLessThan(events.indexOf("showInput"));
  });

  it("is NOT taken when the press was ignored for a pending confirm", async () => {
    // A press that changed nothing must not move the target either — otherwise answering a
    // dialog would silently repoint the next question at whatever was in front then.
    const { onHotkey, events } = harness({ confirmPending: true });
    onHotkey();
    await settle();

    expect(events).not.toContain("snapshotTarget:called");
  });

  it("is NOT taken while dictation is running", async () => {
    const { onHotkey, events } = harness({ dictating: true });
    onHotkey();
    await settle();

    expect(events).not.toContain("snapshotTarget:called");
  });
});

// M36. The screenshot starts on an accepted press, before the bar opens, and is never awaited.
describe("the screen capture", () => {
  it("starts once, after the marker is cleared and before the bar opens", async () => {
    const { onHotkey, events, screenBegins } = harness({ typed: "what's this error?" });
    onHotkey();
    await settle();

    expect(screenBegins).toHaveLength(1);
    // `screenBegins` holds how many events had happened when it started.
    expect(events.slice(0, screenBegins[0])).toContain("clearPointer");
    expect(events.slice(0, screenBegins[0])).not.toContain("showInput");
  });

  it("is not started for a press ignored for a confirm, a question, a chain or dictation", async () => {
    for (const options of [{ confirmPending: true }, { askPending: true }, { chaining: true }, { dictating: true }]) {
      const { onHotkey, screenBegins } = harness(options);
      onHotkey();
      await settle();
      expect(screenBegins).toEqual([]);
    }
  });
});

// M17. The second long-lived state a press can land in. A chain is on screen for three steps
// rather than one, so reaching for the hotkey partway through is an ordinary thing to do — and
// without a guard it starts a second concurrent planner run over a sequence that is still
// acting inside Chrome. Exactly the M14 §8 failure, with a much wider window to hit.
describe("the instruction hotkey while a chain is still running", () => {
  it("starts no second planner run", async () => {
    const { onHotkey, events } = harness({ chaining: true });

    onHotkey();
    await settle();

    expect(events.filter((e) => e.startsWith("run:"))).toEqual([]);
  });

  it("does not open the bar or the microphone", async () => {
    const { onHotkey, events } = harness({ chaining: true });

    onHotkey();
    await settle();

    expect(events).not.toContain("showInput");
    expect(events).not.toContain("mic");
  });

  it("says so rather than doing nothing", async () => {
    const { onHotkey, events } = harness({ chaining: true });

    onHotkey();
    await settle();

    expect(events).toContain(`narrate:${CHAIN_RUNNING}`);
    // Spoken through the same cleaner every other utterance goes through, so this line cannot
    // be the one that sends an em dash to the engine — the written form has one.
    const spoken = events.find((e) => e.startsWith("speak:")) ?? "";
    expect(spoken).toContain("partway through");
    expect(spoken).not.toContain("—");
    expect(CHAIN_RUNNING).toContain("—");
  });

  it("does not move the pointing target or clear the marker", async () => {
    // Same rule as the confirm guard: a press that was IGNORED changed nothing.
    const { onHotkey, events } = harness({ chaining: true });

    onHotkey();
    await settle();

    expect(events).not.toContain("clearPointer");
    expect(events).not.toContain("snapshotTarget:called");
  });

  it("works normally again once the chain finishes", async () => {
    const { onHotkey, events, finishChain } = harness({ chaining: true });

    onHotkey();
    await settle();
    finishChain();
    onHotkey();
    await settle();

    expect(events).toContain("run:what's in my calendar today?");
  });
});

// THE REQUIRED REGRESSION TEST (M17 plan, "Verification"): the M14 §8 guard at step N of N.
//
// Inside a chain, a step parked at its confirm gate makes BOTH guards' conditions true at the
// same moment — proven at the planner level in tests/planner.chain.test.ts, where the held
// dialog has `isConfirmPending()` and `chain.isRunning()` both reporting true. What this file
// has to pin is which of the two ANSWERS, because only one of them names something the user can
// act on. A chain guard that ran first would tell someone to wait for a chain that is, in fact,
// waiting for them — a dialog they would then never think to look for.
describe("the instruction hotkey when a chain is parked at a confirm dialog", () => {
  it("still starts nothing", async () => {
    const { onHotkey, events } = harness({ chaining: true, confirmPending: true });

    onHotkey();
    await settle();

    expect(events.filter((e) => e.startsWith("run:"))).toEqual([]);
    expect(events).not.toContain("showInput");
    expect(events).not.toContain("mic");
  });

  it("points at the dialog, not at the chain", async () => {
    // The ordering assertion. This is what distinguishes the two guards being in the right
    // order from them merely both existing — swap them and only this test fails.
    const { onHotkey, events } = harness({ chaining: true, confirmPending: true });

    onHotkey();
    await settle();

    expect(events).toContain(`narrate:${CONFIRM_WAITING}`);
    expect(events).not.toContain(`narrate:${CHAIN_RUNNING}`);
  });

  it("does not cut off the confirm question it is answering about", async () => {
    // The confirm guard's own barge-in rule has to survive being reached from inside a chain:
    // the dialog's question may still be being read out.
    const { onHotkey, events } = harness({ chaining: true, confirmPending: true });

    onHotkey();
    await settle();

    expect(events).not.toContain("stop");
  });
});

// A question is open in the bar (`shell.askUser`). The bar is ALREADY the thing on screen, so a
// second capture would land on top of the answer box: `showInput()` resets the bar and opens the
// microphone, and whatever was typed next would be taken as a new instruction instead of the
// answer. Unlike the two guards above there is something better to do than say "wait" — the
// question may have lost focus (it stays up when you click away), so the press brings it back.
describe("the instruction hotkey while a question is waiting", () => {
  it("starts no planner run and opens no competing capture", async () => {
    const { onHotkey, events } = harness({ askPending: true });

    onHotkey();
    await settle();

    expect(events.filter((e) => e.startsWith("run:"))).toEqual([]);
    expect(events).not.toContain("showInput");
    expect(events).not.toContain("mic");
  });

  it("brings the question back into focus, and that is ALL it does", async () => {
    const { onHotkey, events } = harness({ askPending: true });

    onHotkey();
    await settle();

    // The whole event list: no narration over the question, no barge-in on a question that may
    // still be being read out, no marker cleared, no target moved.
    expect(events).toEqual(["focusAsk"]);
  });

  it("works normally again once the question is answered", async () => {
    const { onHotkey, events, answerAsk } = harness({ askPending: true });

    onHotkey();
    await settle();
    answerAsk();
    onHotkey();
    await settle();

    expect(events).toContain("run:what's in my calendar today?");
    expect(events.filter((e) => e === "focusAsk")).toHaveLength(1);
  });

  it("stays out of the way while dictation is running, question or not", async () => {
    const { onHotkey, events } = harness({ askPending: true, dictating: true });

    onHotkey();
    await settle();

    expect(events).toEqual([]);
  });
});

// WHERE IT SITS IN THE ORDER, pinned from both sides. Each case makes two conditions true at once
// and asserts which one answers — the only kind of test that can tell "in the right order" from
// "both present".
describe("the question guard's place in the order", () => {
  it("comes AFTER a waiting confirm: the dialog is modal and is the thing to answer first", async () => {
    const { onHotkey, events } = harness({ askPending: true, confirmPending: true });

    onHotkey();
    await settle();

    expect(events).toContain(`narrate:${CONFIRM_WAITING}`);
    expect(events).not.toContain("focusAsk");
  });

  it("comes BEFORE a running chain: a chain parked on a question is waiting for the user", async () => {
    const { onHotkey, events } = harness({ askPending: true, chaining: true });

    onHotkey();
    await settle();

    expect(events).toContain("focusAsk");
    expect(events).not.toContain(`narrate:${CHAIN_RUNNING}`);
  });
});

// THE GAP THE TWO SUITES ABOVE LEAVE BETWEEN THEM, CLOSED.
//
// tests/planner.chain.test.ts's "pending-confirm guard at the last step of a chain" proves the
// STATE: a real Planner running a real chain against a real MockShell.holdConfirm genuinely
// makes isConfirmPending() and chain.isRunning() both true while parked. Every describe block
// above this one proves the GUARD: createOnInstructionHotkey does the right thing when handed
// those two booleans. Neither, on its own, proves the real handler reads the real objects a
// real parked chain actually leaves behind — the harness above sets `confirmPending` and
// `chaining` by hand, which is exactly the kind of fake CLAUDE.md warns can drift from what
// the thing it stands in for would really do.
//
// This wires all three together: a genuine Planner, a genuine held confirm dialog produced by
// running a real chain, and the real createOnInstructionHotkey reading the same shell/chain
// instances the planner is actually using.

const NO_CONTEXT: CapturedContext = {
  selectedText: null,
  activeApp: null,
  activeWindowTitle: null,
};

function planTool(tool: string, args: ToolInput = {}, describe = ""): { tool: string; arguments: ToolInput; describe: string } {
  return { tool, arguments: args, describe };
}

const readThing: Tool = {
  name: "readThing",
  description: "Read a thing.",
  inputSchema: { type: "object", properties: {}, required: [] },
  background: "ok",
  planPhrase: "run a test step",
  risk: "safe",
  handler: (): Promise<string> => Promise.resolve("THING ONE"),
};

const sendThing: Tool = {
  name: "sendThing",
  description: "Send a thing.",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string", description: "What to send." } },
    required: ["text"],
  },
  background: "ok",
  planPhrase: "run a test step",
  risk: "dangerous",
  confirmSummary: (): string => `Send it?`,
  handler: (): Promise<string> => Promise.resolve("Sent it"),
};

// Only the two methods the confirm/chain guard actually reaches are real MockShell behaviour;
// clearPointer/snapshotPointTarget are stubbed because a BLOCKED press never gets far enough to
// call them — which is the very thing this test is proving. Stubbing them here is not lenience
// on the property under test, only on two unrelated methods this code path cannot reach.
function hotkeyShellFrom(shell: MockShell): {
  isConfirmPending: () => boolean;
  isAskPending: () => boolean;
  focusAsk: () => void;
  refocusCapture: () => false,
  narrate: (text: string) => void;
  showInput: () => Promise<string>;
  clearPointer: () => void;
  beginScreenCapture: () => void;
  submitSpoken: () => boolean;
  snapshotPointTarget: () => Promise<void>;
} {
  return {
    isConfirmPending: () => shell.isConfirmPending(),
    isAskPending: () => shell.isAskPending(),
    focusAsk: () => shell.focusAsk(),
    refocusCapture: () => false,
    narrate: (text: string) => shell.narrate(text),
    showInput: () => shell.showInput(),
    clearPointer: () => {},
    beginScreenCapture: () => {},
    submitSpoken: () => false,
    snapshotPointTarget: () => Promise.resolve(),
  };
}

describe("the instruction hotkey wired to a genuinely running chain", () => {
  it("blocks a press while a real chain is really parked at its confirm dialog", async () => {
    const shell = new MockShell({ context: NO_CONTEXT, holdConfirm: true });
    const chain = new InMemoryChainState();
    const planner = new Planner(
      new FakeLLM({
        kind: "plan",
        steps: [planTool("readThing", {}, "read it"), planTool("sendThing", { text: "hello" }, "send it")],
      }),
      shell,
      [readThing, sendThing],
      new NoopMemoryResolver(),
      new InMemoryActionLog(),
      undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined,
      // NEVER the real setTimeout-based default — this chain narrates a plan preview and holds
      // it on screen via `this.sleep()` (M17 live-testing fix); the real one would make this
      // test wait out that duration for no reason.
      (): Promise<void> => Promise.resolve(),
      chain,
    );

    const runInstructionCalls: string[] = [];
    const onHotkey = createOnInstructionHotkey({
      shell: hotkeyShellFrom(shell),
      dictation: null,
      voice: null,
      speech: null,
      chain,
      runInstruction: (instruction: string) => {
        runInstructionCalls.push(instruction);
        return Promise.resolve();
      },
    });

    const running = planner.run("read it and send hello");
    await settle();

    // The dialog and the chain are genuinely, not merely nominally, both live.
    expect(shell.isConfirmPending()).toBe(true);
    expect(chain.isRunning()).toBe(true);
    expect(shell.confirmMessages).toEqual(["Step 2 of 2: Send it?"]);

    onHotkey();
    await settle();

    // No second run, and the real dialog is what got named — not a fabricated "chaining" flag.
    expect(runInstructionCalls).toEqual([]);
    expect(shell.narrations).toContain(CONFIRM_WAITING);
    expect(shell.narrations).not.toContain(CHAIN_RUNNING);
    // The press changed nothing about the parked state — still one dialog, still one chain.
    expect(shell.confirmMessages).toEqual(["Step 2 of 2: Send it?"]);
    expect(chain.position()).toEqual({ step: 2, total: 2 });

    shell.answerConfirm(true);
    const outcome = await running;

    expect(outcome.status).toBe("ok");
    expect(chain.isRunning()).toBe(false);
  });
});

// M32. A SECOND PRESS WHILE THE BAR'S OWN VOICE CAPTURE IS UNDER WAY. Before M32 nothing stopped
// it: the press detached the attached job, showInput() resolved the first bar's promise with "",
// the first capture was cut off and what had been said so far ran as the instruction, and the new
// bar was deaf (begin() is a no-op unless the session is idle). Now it is ignored and logged.
//
// The fake voice is ASYNC with a real delay (CLAUDE.md: a synchronous fake cannot test ordering),
// and it moves through the same states VoiceSession does.
describe("a second press while the bar's voice capture is under way (M32)", () => {
  const later = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  // Waits for something to HAPPEN by polling, never a fixed delay: under the full suite's load a
  // fixed wait sized to a fake's 20 ms was not always enough. A fixed wait is kept only where the
  // test checks that nothing happened, which a slow machine cannot make fail.
  const until = async (condition: () => boolean, ms = 3000): Promise<void> => {
    const deadline = Date.now() + ms;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error("condition not reached in time");
      await later(2);
    }
  };

  function captureHarness() {
    const events: string[] = [];
    let state = "idle";
    // Whether the bar has the keyboard. showInput() gives it; a test takes it away to stand in
    // for a click elsewhere or a modal dialog taking activation (the M36 live finding).
    let focused = false;
    let pressEnter: ((text: string) => void) | null = null;
    const shell = {
      isConfirmPending: () => false,
      isAskPending: () => false,
      focusAsk: () => events.push("focusAsk"),
      // As WindowsShell does: true, and focus back, only when there is something to give back.
      refocusCapture: () => {
        if (focused) return false;
        focused = true;
        events.push("refocus");
        return true;
      },
      narrate: (text: string) => events.push(`narrate:${text}`),
      showInput: () => {
        events.push("showInput");
        focused = true;
        // As WindowsShell does: a capture that never resolved does not outlive a new one.
        pressEnter?.("");
        return new Promise<string>((resolve) => (pressEnter = resolve));
      },
      clearPointer: () => events.push("clearPointer"),
      beginScreenCapture: () => {},
      submitSpoken: () => false,
      snapshotPointTarget: () => later(1),
    };
    const voice = {
      getState: () => state,
      begin: async () => {
        if (state !== "idle") return;
        state = "recording";
        events.push("mic");
        await later();
      },
      finish: async () => {
        if (state === "idle" || state === "transcribing") return "";
        state = "transcribing";
        await later(20);
        state = "idle";
        return "create a linear issue and send to fun";
      },
    };
    const onHotkey = createOnInstructionHotkey({
      shell,
      dictation: null,
      voice,
      speech: { speak: () => undefined, stop: () => events.push("stop") },
      chain: { isRunning: () => false },
      detach: () => events.push("detach"),
      runInstruction: (instruction: string) => {
        events.push(`run:${instruction}`);
        return Promise.resolve();
      },
    });
    return {
      onHotkey,
      events,
      enter: () => pressEnter?.(""),
      setState: (next: string) => (state = next),
      state: () => state,
      blur: () => (focused = false),
      isFocused: () => focused,
    };
  }

  it("CONTROL: with the microphone idle a press opens the bar, detaches and listens", async () => {
    const h = captureHarness();
    h.onHotkey();
    await until(() => h.events.includes("mic"));
    expect(h.events).toEqual(["detach", "stop", "clearPointer", "showInput", "mic"]);
    expect(h.state()).toBe("recording");
  });

  // Re-justified for the M36 fix: M32's "the press changes nothing" now holds only while the bar
  // HAS the keyboard. The precondition is asserted, so these cannot pass because the bar was
  // unfocused and the press happened to do nothing for another reason.
  it.each(["recording", "stopped", "transcribing"])(
    "while %s and focused: no detach, no showInput, no run, and the first capture's text is delivered",
    async (busy) => {
      const h = captureHarness();
      h.onHotkey();
      await until(() => h.events.includes("mic"));
      expect(h.state()).toBe("recording");
      expect(h.isFocused()).toBe(true);
      const before = [...h.events];

      if (busy === "transcribing") {
        h.enter(); // Enter: the first capture moves to transcribing
        await until(() => h.state() === "transcribing");
      } else {
        h.setState(busy);
      }
      h.onHotkey();
      await later(2);
      // The second press changed nothing.
      expect(h.events.slice(before.length)).toEqual([]);

      if (busy !== "transcribing") {
        if (busy === "stopped") h.setState("recording");
        h.enter();
      }
      await until(() => h.events.some((event) => event.startsWith("run:")));
      await later(5);
      expect(h.events.filter((event) => event === "detach")).toHaveLength(1);
      expect(h.events.filter((event) => event === "showInput")).toHaveLength(1);
      expect(h.events.filter((event) => event.startsWith("run:"))).toEqual([
        "run:create a linear issue and send to fun",
      ]);
    },
  );

  // M36 fix. THE LIVE FINDING: focus left a recording bar (Notepad's modal dialog took it back),
  // the bar stayed up and listening, and every press was refused — "voice is recording", then
  // "voice is stopped" after the cap — so only Escape or a click got out. Now the press gives the
  // bar the keyboard back, and does nothing else.
  it.each(["recording", "stopped", "transcribing"])(
    "while %s and UNFOCUSED: the press refocuses the bar and does nothing else",
    async (busy) => {
      const h = captureHarness();
      h.onHotkey();
      await until(() => h.events.includes("mic"));

      if (busy === "transcribing") {
        h.enter();
        await until(() => h.state() === "transcribing");
      } else {
        h.setState(busy);
      }
      h.blur();
      const before = [...h.events];

      h.onHotkey();
      await later(2);
      expect(h.events.slice(before.length)).toEqual(["refocus"]);
      expect(h.isFocused()).toBe(true);

      if (busy !== "transcribing") {
        if (busy === "stopped") h.setState("recording");
        h.enter();
      }
      await until(() => h.events.some((event) => event.startsWith("run:")));
      await later(5);
      expect(h.events.filter((event) => event === "detach")).toHaveLength(1);
      expect(h.events.filter((event) => event === "showInput")).toHaveLength(1);
      expect(h.events.filter((event) => event.startsWith("run:"))).toEqual([
        "run:create a linear issue and send to fun",
      ]);
    },
  );

  it("the live sequence, with the real VoiceSession: press, focus lost, press — refocused, one run", async () => {
    const events: string[] = [];
    const clip = { wav: new Uint8Array(3200), durationMs: 2000 };
    const voiceShell = new MockShell({
      context: { selectedText: null, activeApp: null, activeWindowTitle: null },
      clips: [clip],
    });
    const transcribed: number[] = [];
    const session = new VoiceSession(voiceShell, {
      transcribe: async () => {
        transcribed.push(Date.now());
        await later(30);
        return "create a linear issue and send to fun";
      },
    });
    const bar: { enter: ((text: string) => void) | null; focused: boolean } = { enter: null, focused: false };
    const onHotkey = createOnInstructionHotkey({
      shell: {
        isConfirmPending: () => false,
        isAskPending: () => false,
        focusAsk: () => undefined,
        refocusCapture: () => {
          if (bar.focused || session.getState() === "idle") return false;
          bar.focused = true;
          events.push("refocus");
          return true;
        },
        narrate: () => undefined,
        showInput: () => {
          events.push("showInput");
          bar.focused = true;
          bar.enter?.("");
          return new Promise<string>((resolve) => (bar.enter = resolve));
        },
        clearPointer: () => undefined,
        beginScreenCapture: () => {},
        submitSpoken: () => false,
        snapshotPointTarget: () => later(1),
      },
      dictation: null,
      voice: session,
      speech: null,
      chain: { isRunning: () => false },
      detach: () => events.push("detach"),
      runInstruction: (instruction: string) => {
        events.push(`run:${instruction}`);
        return Promise.resolve();
      },
    });

    onHotkey();
    await until(() => session.getState() === "recording" && bar.enter !== null);
    bar.focused = false; // the modal dialog took activation back

    onHotkey();
    await later(20);
    expect(session.getState()).toBe("recording"); // still listening, nothing reset
    expect(transcribed).toEqual([]);

    bar.enter?.(""); // the person's own Enter, now that the bar has the keyboard
    await until(() => events.some((event) => event.startsWith("run:")));
    await later(5);

    expect(transcribed).toHaveLength(1);
    expect(events).toEqual(["detach", "showInput", "refocus", "run:create a linear issue and send to fun"]);
  });

  it("with the real VoiceSession and a slow transcriber, a second press submits nothing partial", async () => {
    const events: string[] = [];
    const clip = { wav: new Uint8Array(3200), durationMs: 2000 };
    const voiceShell = new MockShell({
      context: { selectedText: null, activeApp: null, activeWindowTitle: null },
      clips: [clip],
    });
    const transcribed: number[] = [];
    const session = new VoiceSession(voiceShell, {
      transcribe: async () => {
        transcribed.push(Date.now());
        await later(30);
        return "create a linear issue and send to fun";
      },
    });
    const bar: { enter: ((text: string) => void) | null } = { enter: null };
    const onHotkey = createOnInstructionHotkey({
      shell: {
        isConfirmPending: () => false,
        isAskPending: () => false,
        focusAsk: () => undefined,
        refocusCapture: () => false,
        narrate: () => undefined,
        showInput: () => {
          events.push("showInput");
          bar.enter?.("");
          return new Promise<string>((resolve) => (bar.enter = resolve));
        },
        clearPointer: () => undefined,
        beginScreenCapture: () => {},
        submitSpoken: () => false,
        snapshotPointTarget: () => later(1),
      },
      dictation: null,
      voice: session,
      speech: null,
      chain: { isRunning: () => false },
      detach: () => events.push("detach"),
      runInstruction: (instruction: string) => {
        events.push(`run:${instruction}`);
        return Promise.resolve();
      },
    });

    onHotkey();
    await until(() => session.getState() === "recording" && bar.enter !== null);

    onHotkey(); // mid-recording: before M32 this cut the capture off and ran it
    await later(50); // nothing must happen
    expect(transcribed).toEqual([]);
    expect(events.filter((event) => event.startsWith("run:"))).toEqual([]);

    bar.enter?.(""); // the person's own Enter
    await until(() => session.getState() === "transcribing");
    onHotkey(); // mid-transcription
    await until(() => events.some((event) => event.startsWith("run:")));
    await later(5);

    expect(transcribed).toHaveLength(1);
    expect(events).toEqual(["detach", "showInput", "run:create a linear issue and send to fun"]);
    expect(session.getState()).toBe("idle");
  });
});

describe("where the time goes (M37a)", () => {
  it("a spoken instruction is handed how long it took from Enter to the transcript", async () => {
    const { onHotkey, timings, marks } = harness({ finishTakesMs: 700 });

    onHotkey();
    await settle();

    expect(marks).toEqual([1000]); // Enter, marked before the transcript was asked for
    expect(timings).toEqual([{ heardMs: 700 }]);
  });

  it("a typed instruction marks Enter but has no transcript time", async () => {
    const { onHotkey, timings, marks } = harness({ typed: "summarize this", finishTakesMs: 700 });

    onHotkey();
    await settle();

    expect(marks).toEqual([1000]);
    expect(timings).toEqual([{}]);
  });

  it("a press that heard nothing sets no Enter mark: the next thing said is not charged to it", async () => {
    const { onHotkey, marks } = harness({ heard: "", finishTakesMs: 700 });

    onHotkey();
    await settle();

    expect(marks).toEqual([]);
  });

  it("without a clock (as before M37a), nothing is measured and nothing is passed", async () => {
    const { onHotkey, timings, marks } = harness();

    onHotkey();
    await settle();

    expect(marks).toEqual([]);
    expect(timings).toEqual([undefined]);
  });
});

describe("the press's Realtime session (M37b)", () => {
  it("is begun after every guard, before the bar opens, and handed to the spoken instruction open", async () => {
    const { onHotkey, events, presses, handed } = harness({ realtime: true });

    onHotkey();
    await settle();

    expect(events.indexOf("realtime:begin")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("realtime:begin")).toBeLessThan(events.indexOf("showInput"));
    expect(presses).toHaveLength(1);
    expect(handed).toEqual([presses[0]]);
    expect(presses[0]!.closed).toBe(false); // the instruction closes it when its run is done
  });

  it("a typed instruction gets the press too", async () => {
    const { onHotkey, handed, presses } = harness({ realtime: true, typed: "summarize this" });
    onHotkey();
    await settle();
    expect(handed).toEqual([presses[0]]);
  });

  it("a press that heard nothing (dismissed, silence) closes its session: nothing runs on it", async () => {
    const { onHotkey, presses, handed } = harness({ realtime: true, heard: "" });
    onHotkey();
    await settle();
    expect(presses[0]!.closed).toBe(true);
    expect(handed).toEqual([null]);
  });

  it("an ignored press begins nothing", async () => {
    const { onHotkey, events, presses } = harness({ realtime: true, confirmPending: true });
    onHotkey();
    await settle();
    expect(presses).toEqual([]);
    expect(events).not.toContain("realtime:begin");
  });
});

// M41 F1. The notch opens listening only when the voice opens with it.
describe("the notch opens listening (M41 F1)", () => {
  it.each([
    ["a press with voice", {}, undefined, true],
    ["a press with no voice set up", { noVoice: true, typed: "what time is it" }, undefined, false],
    ["Ask again", {}, { prefill: "summarize my inbox" }, false],
  ] as const)("%s", async (_name, options, press, listening) => {
    const { onHotkey, listeningAsked } = harness(options);
    onHotkey(press);
    await settle();
    expect(listeningAsked).toEqual([listening]);
  });
});

// M39g. The History page's "Ask again": the hotkey's own handler, guards and snapshot, with the
// box filled and nothing that belongs to speaking.
describe("ask again (M39g)", () => {
  it("opens the box holding the instruction, with no microphone and no Realtime session, and runs it as typed", async () => {
    const { onHotkey, events, presses } = harness({ realtime: true });
    onHotkey({ prefill: "summarize my inbox" });
    await settle();
    expect(events).toEqual([
      "stop",
      "clearPointer",
      "snapshotTarget:called",
      "snapshotTarget:read",
      "showInput:summarize my inbox",
      "run:summarize my inbox",
    ]);
    expect(presses).toEqual([]);
  });

  it("an emptied box runs nothing heard: the transcript of a microphone it never opened is never asked for", async () => {
    const { onHotkey, events } = harness({ typed: "" });
    onHotkey({ prefill: "summarize my inbox" });
    await settle();
    expect(events).not.toContain("mic");
    expect(events.filter((event) => event.startsWith("run:"))).toEqual(["run:"]);
  });

  it("passes the hotkey's guards: with a confirm waiting, the box does not open", async () => {
    const { onHotkey, events } = harness({ confirmPending: true });
    onHotkey({ prefill: "summarize my inbox" });
    await settle();
    expect(events.some((event) => event.startsWith("showInput"))).toBe(false);
    expect(events.some((event) => event.startsWith("run:"))).toBe(false);
  });

  it("with no voice set up, it does not say voice isn't set up: nothing was to be said", async () => {
    const { onHotkey, events } = harness({ noVoice: true });
    onHotkey({ prefill: "summarize my inbox" });
    await settle();
    expect(events.some((event) => event.startsWith("narrate:"))).toBe(false);
  });
});

// M42d. Refused at the press: nothing is opened, heard, pictured or sent.
describe("at the monthly limit", () => {
  it.each([["the hotkey", undefined, "instruction hotkey"], ["Ask again", { prefill: "summarize my inbox" }, "ask again"]] as const)(
    "%s does nothing but say so",
    async (_name, press, who) => {
      const { onHotkey, events, screenBegins, presses } = harness({ overLimit: true, realtime: true });
      onHotkey(press);
      await settle();
      expect(events).toEqual([`overLimit:${who}`]);
      expect([screenBegins, presses]).toEqual([[], []]);
    },
  );

  // A question already on screen can still be answered: the limit is only about something new.
  it.each([{ confirmPending: true }, { askPending: true }, { chaining: true }, { dictating: true }])(
    "what is already under way comes first: %o",
    async (state) => {
      const { onHotkey, events } = harness({ overLimit: true, ...state });
      onHotkey();
      await settle();
      expect(events.some((event) => event.startsWith("overLimit"))).toBe(false);
    },
  );
});
