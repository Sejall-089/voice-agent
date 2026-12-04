import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../src/core/planner.ts";
import { registry } from "../src/core/registry.ts";
import { formatSpeechTiming, formatTiming, MAX_MARK_AGE_MS, SubmitMark } from "../src/core/timing.ts";
import type {
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  PlannerOutcome,
  Tool,
  ToolChoice,
  ToolSchema,
} from "../src/core/types.ts";
import { createRunInstruction } from "../src/main/runInstruction.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { jobWorld, tool } from "./jobWorld.ts";

// M37a. Where an instruction's time goes: heard (Enter to transcript), plan (the planning model's
// calls), run (the whole planner run), and — on the speech line, tested in SpeechSession.test.ts —
// synthesis and the first sound after Enter. M37 decides between realtime cloud voice and a faster
// local pipeline on these numbers, so each is measured by a clock the test drives.

const CONTEXT: CapturedContext = {
  selectedText: "a long article about otters",
  activeApp: null,
  activeWindowTitle: null,
};

// A planning model that takes `planMs` on the test's clock for each `chooseTool`, and `taskMs` for
// each `complete` (summarize's own call). Async, as the real one is.
class ClockedLLM implements LLMClient {
  public chooseCalls = 0;
  constructor(
    private readonly clock: { now: number },
    private readonly answers: ToolChoice[],
    private readonly planMs: number,
    private readonly taskMs = 0,
  ) {}

  async chooseTool(
    _instruction: string,
    _context: CapturedContext,
    _tools: ToolSchema[],
    _previousTurn: ActionLogEntry | null,
  ): Promise<ToolChoice> {
    await Promise.resolve();
    this.clock.now += this.planMs;
    const answer = this.answers[this.chooseCalls] ?? this.answers.at(-1)!;
    this.chooseCalls += 1;
    return answer;
  }

  async complete(): Promise<string> {
    await Promise.resolve();
    this.clock.now += this.taskMs;
    return "SUMMARY";
  }
}

function plannerWith(llm: LLMClient, clock: { now: number }): Planner {
  const shell = new MockShell({ context: CONTEXT });
  return new Planner(
    llm,
    shell,
    registry,
    new NoopMemoryResolver(),
    new InMemoryActionLog(),
    undefined, // sender
    undefined, // gmail
    undefined, // draft
    undefined, // notion
    undefined, // calendar
    undefined, // speech
    undefined, // screen
    undefined, // elements
    undefined, // chooser
    () => Promise.resolve(), // sleep
    undefined, // chain
    undefined, // channel directory
    undefined, // gate
    undefined, // jobs
    () => clock.now,
  );
}

describe("formatTiming", () => {
  it("names each stage that happened, in order", () => {
    expect(formatTiming({ heardMs: 812, planMs: 3420, planCalls: 1, runMs: 3990 })).toBe(
      "timing: heard 812 ms; plan 3420 ms (1 call); run 3990 ms",
    );
  });

  it("leaves out a stage that did not happen: no transcript for typed text, no plan without a call", () => {
    expect(formatTiming({ planMs: 2000, planCalls: 2, runMs: 2500 })).toBe("timing: plan 2000 ms (2 calls); run 2500 ms");
    expect(formatTiming({ heardMs: 600, planMs: 0, planCalls: 0, runMs: 40 })).toBe("timing: heard 600 ms; run 40 ms");
    expect(formatTiming({})).toBe("timing: none");
  });

  it("rounds, and never prints a negative duration", () => {
    expect(formatTiming({ heardMs: 811.6, runMs: -3 })).toBe("timing: heard 812 ms; run 0 ms");
  });
});

describe("SubmitMark and the speech line", () => {
  it("is taken once", () => {
    const mark = new SubmitMark();
    mark.set(1000);
    expect(mark.take(1450)).toBe(450);
    expect(mark.take(1500)).toBeNull();
  });

  it("an Enter older than the limit is not charged to a later utterance", () => {
    const mark = new SubmitMark();
    mark.set(0);
    expect(mark.take(MAX_MARK_AGE_MS + 1)).toBeNull();
    mark.set(0);
    expect(mark.take(MAX_MARK_AGE_MS)).toBe(MAX_MARK_AGE_MS);
  });

  it("formats synthesis alone, or with the time since Enter", () => {
    expect(formatSpeechTiming(160, null)).toBe("[speech] synth 160 ms");
    expect(formatSpeechTiming(160, 4630)).toBe("[speech] synth 160 ms; first audio 4630 ms after Enter");
  });
});

describe("the planner times its planning calls, and only those", () => {
  it("one call: its duration and a count of 1", async () => {
    const clock = { now: 0 };
    const llm = new ClockedLLM(clock, [{ kind: "none", text: "Paris." }], 3000);

    const outcome = await plannerWith(llm, clock).run("what's the capital of France?");

    expect(outcome.timing).toEqual({ planMs: 3000, planCalls: 1 });
  });

  it("the retry after a multi-call answer counts as a second planning call", async () => {
    const clock = { now: 0 };
    const llm = new ClockedLLM(
      clock,
      [
        { kind: "multiple", tools: ["summarize", "rewrite"] },
        { kind: "none", text: "Done." },
      ],
      2000,
    );

    const outcome = await plannerWith(llm, clock).run("summarize and rewrite this");

    expect(llm.chooseCalls).toBe(2);
    expect(outcome.timing).toEqual({ planMs: 4000, planCalls: 2 });
  });

  it("a task's own model call (summarize) is not planning", async () => {
    const clock = { now: 0 };
    const llm = new ClockedLLM(clock, [{ kind: "tool", name: "summarize", input: {} }], 1500, 5000);

    const outcome = await plannerWith(llm, clock).run("summarize this");

    expect(outcome.result).toContain("SUMMARY");
    expect(outcome.timing).toEqual({ planMs: 1500, planCalls: 1 });
  });

  it("each run starts from zero", async () => {
    const clock = { now: 0 };
    const llm = new ClockedLLM(clock, [{ kind: "none", text: "Paris." }], 1000);
    const planner = plannerWith(llm, clock);

    await planner.run("what's the capital of France?");
    const second = await planner.run("and of Spain?");

    expect(second.timing).toEqual({ planMs: 1000, planCalls: 1 });
  });
});

describe("the [main] line carries the timing when the call site is given a clock", () => {
  afterEach(() => vi.restoreAllMocks());

  it("heard, plan and run, between the context bracket and the result", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    let now = 10_000;
    const planner = {
      run: async (): Promise<PlannerOutcome> => {
        await Promise.resolve();
        now += 3500;
        return { status: "answered", tool: null, result: "Paris.", reply: "model answer", timing: { planMs: 3000, planCalls: 1 } };
      },
    };

    await createRunInstruction(planner, { showThinking: () => undefined, showResult: () => undefined }, undefined, {
      heardMs: 700,
      now: () => now,
    })("what's the capital of France?");

    expect(lines).toEqual(["[main] answered [reply: model answer] [timing: heard 700 ms; plan 3000 ms (1 call); run 3500 ms]: ⁣Paris."]);
  });

  it("without a clock, the line is exactly as before M37a", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    const planner = {
      run: (): Promise<PlannerOutcome> =>
        Promise.resolve({ status: "answered", tool: null, result: "Paris.", reply: "model answer", timing: { planMs: 3000, planCalls: 1 } }),
    };

    await createRunInstruction(planner, { showThinking: () => undefined, showResult: () => undefined })("what's the capital of France?");

    expect(lines).toEqual(["[main] answered [reply: model answer]: ⁣Paris."]);
  });
});

describe("a job's [main] line carries its own timing (the job runner)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a spoken instruction: the heard time it was handed, and the planner's own plan time", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    const w = jobWorld({ script: { "what's the time?": tool("tellTime") }, tools: [tellTime], timed: { planMs: 2500 } });

    await w.run("what's the time?", "spoken", { heardMs: 640 });

    const main = lines.filter((line) => line.startsWith("[main] ok"));
    expect(main).toHaveLength(1);
    expect(main[0]).toContain("[timing: heard 640 ms; plan 2500 ms (1 call); run 2500 ms]");
  });

  it("a typed instruction has no heard time", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    const w = jobWorld({ script: { "what's the time?": tool("tellTime") }, tools: [tellTime], timed: { planMs: 900 } });

    await w.run("what's the time?", "typed", {});

    const main = lines.filter((line) => line.startsWith("[main] ok"));
    expect(main[0]).toContain("[timing: plan 900 ms (1 call); run 900 ms]");
  });
});

const tellTime: Tool = {
  name: "tellTime",
  description: "Say the time.",
  inputSchema: { type: "object", properties: {}, required: [] },
  risk: "safe",
  background: "ok",
  planPhrase: "say the time",
  handler: () => Promise.resolve("It's 2 PM."),
};
