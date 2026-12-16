import { describe, expect, it } from "vitest";
import { answerIsLong, barsMode, notchKind, type NotchInputs } from "../src/core/notch/view.ts";
import { BAR_MAX, BAR_MIN, SWEEP_SHARE, THINK_CYCLE_MS, barTargets, sweepPosition } from "../src/core/notch/bars.ts";
import { buttonFor, readSettingsTarget, type NotchEcho, type ResultLook } from "../src/core/notch/look.ts";
import { stepFinished, stepStarted, stepsView } from "../src/core/notch/steps.ts";
import type { PlannedStep } from "../src/core/types.ts";

// M39b. The notch shows one state at a time; core/notch/view.ts decides which, in a fixed order.
// Each case below has the state it names AND everything ranked under it present, so a test fails
// if that state's place in the order moves down (an order that merely happens to agree with one
// case cannot pass all of them).

const echoOf = (look: ResultLook): NotchEcho => ({ text: "x", look, willSpeak: false, button: null });
const steps = { labels: ["a", "b"], asksOk: [false, true], running: 0, done: 0 };
const everything: NotchInputs = {
  voice: "transcribing",
  thinking: true,
  question: null,
  status: "Reading…",
  steps: null,
  echo: null,
  dictation: null,
};

describe("notchKind: which state is drawn", () => {
  it("nothing going on: typing", () => {
    expect(notchKind({ ...everything, voice: "idle", thinking: false, status: null })).toBe("typing");
  });

  it("dictation outranks everything, the open microphone included: Ctrl+M's recording is not an instruction (M39c)", () => {
    const dictating = { kind: "dictating", app: "Notepad" } as const;
    expect(notchKind({ ...everything, dictation: dictating, voice: "recording" })).toBe("dictation");
    expect(notchKind({ ...everything, dictation: dictating, voice: "stopped" })).toBe("dictation");
    expect(notchKind({ ...everything, dictation: { kind: "typed", words: 3, app: null }, question: "Which channel?", steps, echo: echoOf({ kind: "answer" }) })).toBe("dictation");
  });

  it("a question outranks the microphone, steps, a result, narration and thinking", () => {
    expect(notchKind({ ...everything, question: "Which channel?", voice: "recording", steps, echo: echoOf({ kind: "error" }) })).toBe("ask");
  });

  it("the microphone outranks steps, a result, narration and thinking", () => {
    expect(notchKind({ ...everything, voice: "recording", steps, echo: echoOf({ kind: "answer" }) })).toBe("listening");
    expect(notchKind({ ...everything, voice: "stopped", steps, echo: echoOf({ kind: "answer" }) })).toBe("stopped");
  });

  // M39e. Its own job at the confirm window: under the microphone (the hotkeys are blocked while a
  // confirm is up, so the two do not meet; a question is ended when the gate fires), over a
  // chain's steps (the step waiting IS the chain's), a result, narration and thinking.
  it("waiting for your OK outranks steps, a result, narration and thinking, and nothing above it", () => {
    expect(notchKind({ ...everything, waiting: true, steps, echo: echoOf({ kind: "answer" }) })).toBe("waiting");
    expect(notchKind({ ...everything, waiting: true })).toBe("waiting");
    expect(notchKind({ ...everything, waiting: true, voice: "recording" })).toBe("listening");
    expect(notchKind({ ...everything, waiting: true, question: "Which channel?" })).toBe("ask");
    expect(notchKind({ ...everything, waiting: false, steps })).toBe("steps");
    expect(notchKind({ ...everything, steps })).toBe("steps"); // not given: not waiting
  });

  it("steps outrank a result, narration and thinking (a chain's step result is not its end)", () => {
    expect(notchKind({ ...everything, steps, echo: echoOf({ kind: "answer" }) })).toBe("steps");
  });

  it("a result is drawn by its look, over narration and thinking", () => {
    expect(notchKind({ ...everything, echo: echoOf({ kind: "answer" }) })).toBe("answer");
    expect(notchKind({ ...everything, echo: echoOf({ kind: "error" }) })).toBe("error");
    expect(notchKind({ ...everything, echo: echoOf({ kind: "cantDo" }) })).toBe("cantDo");
    expect(notchKind({ ...everything, echo: echoOf({ kind: "notSetUp", features: ["slack"] }) })).toBe("notSetUp");
    expect(notchKind({ ...everything, echo: echoOf({ kind: "firstRun" }) })).toBe("firstRun");
  });

  it("narration outranks thinking", () => {
    expect(notchKind(everything)).toBe("status");
  });

  it("thinking, or writing down what was said", () => {
    expect(notchKind({ ...everything, status: null })).toBe("thinking");
    expect(notchKind({ ...everything, status: null, thinking: false })).toBe("thinking");
    expect(notchKind({ ...everything, status: null, voice: "idle" })).toBe("thinking");
  });

  // M39i (F4). Pointing's narration is drawn as the pointer icon, not a line of words: the notch
  // stays thinking, even with nothing else saying it is working (the planner's thinking flag off).
  it("reading a window for pointing is thinking, under a result and a narration line", () => {
    const quiet = { ...everything, voice: "idle" as const, thinking: false, status: null };
    expect(notchKind({ ...quiet, reading: true })).toBe("thinking");
    expect(notchKind({ ...quiet, reading: false })).toBe("typing");
    expect(notchKind({ ...quiet, reading: true, echo: echoOf({ kind: "answer" }) })).toBe("answer");
    expect(notchKind({ ...quiet, reading: true, status: "Reading…" })).toBe("status");
  });
});

describe("barsMode", () => {
  it("teal while the microphone is open, violet while working, gone while the voice speaks", () => {
    expect(barsMode("listening", false)).toBe("listening");
    expect(barsMode("thinking", false)).toBe("thinking");
    expect(barsMode("status", false)).toBe("thinking");
    expect(barsMode("steps", false)).toBe("thinking");
    expect(barsMode("thinking", true)).toBe("off");
    expect(barsMode("answer", false)).toBe("off");
    // The microphone wins over speech: a person talking over the voice still sees it listen.
    expect(barsMode("listening", true)).toBe("listening");
  });
});

// M39i: a long answer rolls instead of moving to the sheet, and the answer's line is 22, not 21.
describe("answerIsLong: whole, or rolling in three lines", () => {
  it("measured: more than three lines at the answer's 22 px line height (with a little slack)", () => {
    expect(answerIsLong("anything", 22 * 3)).toBe(false);
    expect(answerIsLong("anything", 22 * 3 + 6)).toBe(false);
    expect(answerIsLong("anything", 22 * 3 + 7)).toBe(true);
  });

  it("measured wins over the text: a short text drawn tall (a list) is long", () => {
    expect(answerIsLong("1. a\n2. b", 120)).toBe(true);
  });

  it("not measured (0): estimated from the text, a line per paragraph or item and 60 characters to a line", () => {
    expect(answerIsLong("It runs for 45 minutes.", 0)).toBe(false);
    expect(answerIsLong("one\ntwo\nthree", 0)).toBe(false);
    expect(answerIsLong("one\ntwo\nthree\nfour", 0)).toBe(true);
    expect(answerIsLong("x".repeat(60 * 3), 0)).toBe(false);
    expect(answerIsLong("x".repeat(60 * 3 + 1), 0)).toBe(true);
    // Blank lines between paragraphs are not lines of text.
    expect(answerIsLong("one\n\ntwo\n\nthree", 0)).toBe(false);
  });
});

describe("the bars", () => {
  const still = [0.5, 0.5, 0.5, 0.5, 0.5];

  it("listening: silence is a row of stubs, and a louder voice is taller, never past the top", () => {
    expect(barTargets("listening", 0, still, 0)).toEqual([BAR_MIN, BAR_MIN, BAR_MIN, BAR_MIN, BAR_MIN]);
    const quiet = barTargets("listening", 0.2, still, 0);
    const loud = barTargets("listening", 0.8, still, 0);
    loud.forEach((h, i) => expect(h).toBeGreaterThan(quiet[i]!));
    barTargets("listening", 1, [1, 1, 1, 1, 1], 0).forEach((h) => expect(h).toBeLessThanOrEqual(BAR_MAX));
    // A level that is not a number is silence.
    expect(barTargets("listening", Number.NaN, still, 0)).toEqual(barTargets("listening", 0, still, 0));
  });

  it("listening: the middle bar moves most", () => {
    const heights = barTargets("listening", 0.6, still, 0);
    expect(heights[2]).toBe(Math.max(...heights));
  });

  it("thinking: a crest rolls left to right after the sweep has crossed the text, and repeats each cycle", () => {
    const tallest = (t: number): number => {
      const h = barTargets("thinking", 0, still, t);
      return h.indexOf(Math.max(...h));
    };
    const late = THINK_CYCLE_MS * (SWEEP_SHARE + 0.12);
    const later = THINK_CYCLE_MS * 0.95;
    expect(tallest(late)).toBeLessThan(tallest(later));
    expect(barTargets("thinking", 0, still, late)).toEqual(barTargets("thinking", 0, still, late + THINK_CYCLE_MS));
  });

  it("off: stubs", () => {
    expect(barTargets("off", 1, [1, 1, 1, 1, 1], 500)).toEqual([BAR_MIN, BAR_MIN, BAR_MIN, BAR_MIN, BAR_MIN]);
  });

  it("the sweep crosses the text from right to left in the first part of the cycle, then waits off the left", () => {
    expect(sweepPosition(0)).toBe(100);
    expect(sweepPosition(THINK_CYCLE_MS * SWEEP_SHARE)).toBeCloseTo(-50);
    expect(sweepPosition(THINK_CYCLE_MS * 0.9)).toBe(-50);
    expect(sweepPosition(THINK_CYCLE_MS * (SWEEP_SHARE / 2))).toBeCloseTo(25);
  });
});

describe("buttonFor: the white button beside a reply", () => {
  it("first run: Open settings, at the OpenAI card", () => {
    expect(buttonFor({ kind: "firstRun" }, true)).toEqual({ label: "Open settings", target: { page: "accounts", card: "openai" } });
  });

  it("at the monthly limit: Change limit, at the spending card, which the settings window accepts", () => {
    const button = buttonFor({ kind: "overLimit" }, true);
    expect(button).toEqual({ label: "Change limit", target: { page: "status", card: "spending" } });
    expect(readSettingsTarget(button!.target)).toEqual(button!.target);
  });

  it("an update: no settings button; the page draws Restart to update itself (M42f)", () => {
    expect(buttonFor({ kind: "update" }, true)).toBeNull();
  });

  it("not set up: the FIRST named feature's button", () => {
    expect(buttonFor({ kind: "notSetUp", features: ["linear", "slack"] }, true)).toEqual({
      label: "Set up",
      target: { page: "accounts", card: "linear" },
    });
    expect(buttonFor({ kind: "notSetUp", features: ["pointing"] }, true)?.label).toBe("Turn on");
  });

  it("Google Calendar in the installed app: none; from source: Set up", () => {
    expect(buttonFor({ kind: "notSetUp", features: ["calendar"] }, true)).toBeNull();
    expect(buttonFor({ kind: "notSetUp", features: ["calendar"] }, false)?.label).toBe("Set up");
  });

  it("an answer, an error and a can't-do get none", () => {
    expect(buttonFor({ kind: "answer" }, true)).toBeNull();
    expect(buttonFor({ kind: "error" }, true)).toBeNull();
    expect(buttonFor({ kind: "cantDo" }, true)).toBeNull();
    expect(buttonFor({ kind: "notSetUp", features: [] }, true)).toBeNull();
  });
});

describe("the steps list", () => {
  const plan: PlannedStep[] = [
    { tool: "readEmail", arguments: {}, describe: "Read your latest email" },
    { tool: "summarize", arguments: {}, describe: "Summarise it" },
    { tool: "sendMessage", arguments: {}, describe: "Send the summary to #standup" },
  ];
  const tools = [
    { name: "readEmail", planPhrase: "read the open email", risk: "safe" as const },
    { name: "summarize", planPhrase: "summarize text", risk: "reversible" as const },
    { name: "sendMessage", planPhrase: "send a message", risk: "dangerous" as const },
  ];

  // The labels are the tools' own phrases, as the preview's: never the model's `describe` (M28).
  it("labels each step with its tool's phrase, as the preview does, and marks the one that may ask for an OK", () => {
    const view = stepsView(plan, tools);
    expect(view.labels).toEqual(["Read the open email", "Summarize text", "Send a message"]);
    expect(view.asksOk).toEqual([false, false, true]);
    expect([view.running, view.done]).toEqual([null, 0]);
  });

  it("a tool whose tiers depend on its arguments may ask if any of them is dangerous", () => {
    const view = stepsView([{ tool: "connector", arguments: {}, describe: "File it" }], [
      { name: "connector", planPhrase: "file it", risk: { tiers: ["safe", "dangerous"], decide: () => "safe" } },
    ] as never);
    expect(view.asksOk).toEqual([true]);
  });

  it("a step starting: it runs, every one before it is done; finishing: it is done, nothing runs", () => {
    const view = stepsView(plan, tools);
    expect(stepStarted(view, 1)).toMatchObject({ running: 1, done: 1 });
    expect(stepFinished(stepStarted(view, 1), 1)).toMatchObject({ running: null, done: 2 });
    // The labels and marks are kept.
    expect(stepFinished(view, 2).labels).toEqual(view.labels);
  });
});

// M43c part 2: readFile's no-file reply is drawn in the not-set-up row: the sentence and a white button.
describe("notchKind: the chooseFile look", () => {
  it("is drawn as the row with a button", () => {
    expect(notchKind({ ...everything, echo: echoOf({ kind: "chooseFile", words: "what's in this file?" }) })).toBe("notSetUp");
  });
});
