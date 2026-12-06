import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { CLIPBOARD_LABEL_WITH_EMAIL } from "../src/core/contextHints.ts";
import { CLIPBOARD_LABEL_UNCHANGED, renderRequest } from "../src/core/llm/prompt.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { type Captured, PREVIOUS_TURN_MAX_AGE_MS, Planner } from "../src/core/planner.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { jobWorld, settle } from "./jobWorld.ts";
import type {
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  Tool,
  ToolChoice,
  ToolInput,
  ToolSchema,
} from "../src/core/types.ts";

// M36 fix (Sejal's live H4, rows 704-708). "what are the other options", asked after three font
// questions, was answered about '"idleCompaction": false' — text copied minutes before and sent
// with every one of those requests as "Selected text (clipboard):", a label that says the user
// chose it for THIS request. The planner knows, exactly, when the clipboard is the same text it
// was sent with the previous request; it now says so, as a fact, in the request's label.

const NOW = Date.parse("2026-12-04T18:31:01.000Z");
const MINUTE = 60_000;
const SETTING = '"idleCompaction": false';
const ctx = (selectedText: string | null, extra: Partial<CapturedContext> = {}): CapturedContext => ({
  selectedText,
  activeApp: null,
  activeWindowTitle: "Notepad",
  ...extra,
});

describe("the clipboard's label when it has not changed", () => {
  const render = (context: CapturedContext, previous: ActionLogEntry | null = null): string =>
    renderRequest("what are the other options", context, previous, NOW, "UTC");

  it("says the text was not copied since the previous request, and nothing about what to do", () => {
    const text = render(ctx(SETTING, { clipboardUnchanged: true }));
    expect(text).toContain(`${CLIPBOARD_LABEL_UNCHANGED}\n${SETTING}`);
    expect(text).not.toContain("Selected text");
    expect(CLIPBOARD_LABEL_UNCHANGED).toMatch(/not copied since the previous request/);
    // A fact, not an instruction: no "ignore", no "unrelated", no "use".
    expect(CLIPBOARD_LABEL_UNCHANGED).not.toMatch(/ignore|unrelated|\buse\b/i);
  });

  it("without the flag (absent or false) the request is byte for byte what it was", () => {
    const before = render(ctx(SETTING));
    expect(render(ctx(SETTING, { clipboardUnchanged: false }))).toBe(before);
    expect(before).toContain(`Selected text (clipboard):\n${SETTING}`);
  });

  it("with an email open, the email label wins", () => {
    const text = render(ctx(SETTING, { clipboardUnchanged: true, emailOpen: true }));
    expect(text).toContain(`${CLIPBOARD_LABEL_WITH_EMAIL}\n${SETTING}`);
    expect(text).not.toContain(CLIPBOARD_LABEL_UNCHANGED);
  });

  it("no clipboard, no label, flag or not", () => {
    const text = render(ctx(null, { clipboardUnchanged: true }));
    expect(text).not.toContain(CLIPBOARD_LABEL_UNCHANGED);
    expect(text).toBe(render(ctx(null)));
  });
});

// --- The planner decides it -------------------------------------------------------------------

class RecordingLLM implements LLMClient {
  public readonly contexts: CapturedContext[] = [];
  public readonly previous: (ActionLogEntry | null)[] = [];
  constructor(private readonly answers: ToolChoice[]) {}
  async chooseTool(_i: string, context: CapturedContext, _t: ToolSchema[], previousTurn: ActionLogEntry | null): Promise<ToolChoice> {
    this.contexts.push(context);
    this.previous.push(previousTurn);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const answer = this.answers[this.contexts.length - 1];
    if (answer === undefined) throw new Error("no answer scripted");
    return answer;
  }
  complete(): Promise<string> {
    return Promise.resolve("");
  }
}

const seen: { handler: CapturedContext[]; prepare: CapturedContext[] } = { handler: [], prepare: [] };
function tools(): Tool[] {
  return [
    {
      name: "readThing",
      description: "Read.",
      inputSchema: { type: "object", properties: {}, required: [] },
      risk: "safe",
      background: "ok",
      planPhrase: "run a test step",
      prepare: (input: ToolInput, deps): Promise<ToolInput> => {
        seen.prepare.push(deps.context);
        return Promise.resolve(input);
      },
      handler: (_input: ToolInput, deps): Promise<string> => {
        seen.handler.push(deps.context);
        return Promise.resolve("read done");
      },
    },
  ];
}

const READ: ToolChoice = { kind: "tool", name: "readThing", input: {} };
const ANSWER: ToolChoice = { kind: "none", text: "Font size, style and zoom." };
const MISS: ToolChoice = { kind: "none", text: null };

// The planner stamps the rows it logs with the REAL clock, so its injected clock starts there too.
function harness(answers: ToolChoice[], clock: { now: number } = { now: Date.now() }, seeded: ActionLogEntry[] = []) {
  seen.handler.length = 0;
  seen.prepare.length = 0;
  const llm = new RecordingLLM(answers);
  const shell = new MockShell({ context: ctx(SETTING), confirms: [] });
  const log = new InMemoryActionLog();
  for (const row of seeded) log.logAction(row);
  const planner = new Planner(
    llm,
    shell,
    tools(),
    new NoopMemoryResolver(),
    log,
    undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
    () => Promise.resolve(),
    undefined, undefined, undefined, undefined,
    () => clock.now,
  );
  // Each instruction carries its own captured context, as a job does (M23), so a test can say
  // exactly what the clipboard held at each one.
  const run = (instruction: string, selectedText: string | null, extra: Partial<CapturedContext> = {}): Promise<unknown> => {
    const captured: Captured = {
      context: ctx(selectedText, extra),
      planning: { emailHint: false, emailCheckMs: 0, clipboardChars: selectedText?.length ?? 0, screenBytes: 0 },
    };
    return planner.run(instruction, captured);
  };
  return { llm, log, run };
}

const flagged = (context: CapturedContext | undefined): boolean => context?.clipboardUnchanged === true;

// M37b fix, found reproducing Sejal's live H1. Everything above reuses ONE planner. The app builds a
// planner PER JOB (M23), and through M36 the memory lived on the planner, so the label was never
// sent in the app. These run through the real JobRunner (tests/jobWorld.ts), which builds a planner
// per job exactly as main.ts does, and shares the runner's one ClipboardMemory.
describe("as the app runs it: a planner per job, one clipboard memory for the runner (M37b fix)", () => {
  const ANSWERED: ToolChoice = { kind: "none", text: "The capital of India is New Delhi." };

  it("the same text at the next job's request is flagged", async () => {
    const w = jobWorld({ script: { "what is the capital of india": ANSWERED, "and of france": ANSWERED }, tools: [], shell: { clipboard: SETTING } });
    await w.run("what is the capital of india");
    await settle();
    await w.run("and of france");
    await settle();

    // Preconditions: two jobs, so two planners were built; the second sent a previous turn.
    expect(w.chains).toHaveLength(2);
    expect(w.llm.previousTurns[1]).toMatchObject({ instruction: "what is the capital of india" });
    expect(flagged(w.llm.contexts[0])).toBe(false);
    expect(flagged(w.llm.contexts[1])).toBe(true);
  });

  it("the outcome says the label was sent, so the console can (the first request's does not)", async () => {
    const h = harness([READ, ANSWER]);
    const first = (await h.run("where do i change the font", SETTING)) as { planning?: { clipboardUnchanged?: true } };
    const second = (await h.run("what are the other options", SETTING)) as { planning?: { clipboardUnchanged?: true } };
    expect(first.planning?.clipboardUnchanged).toBeUndefined();
    expect(second.planning?.clipboardUnchanged).toBe(true);
  });

  it("a text copied between the two jobs is not flagged", async () => {
    const w = jobWorld({ script: { "what is the capital of india": ANSWERED, "and of france": ANSWERED }, tools: [], shell: { clipboard: SETTING } });
    await w.run("what is the capital of india");
    await settle();
    w.shell.clipboard = "something copied since";
    await w.run("and of france");
    await settle();

    expect(w.llm.previousTurns[1]).not.toBeNull();
    expect(flagged(w.llm.contexts[1])).toBe(false);
  });

  it("two planners that do NOT share a memory cannot flag it (the M36 shape, and why the fix is the runner's)", async () => {
    const llm = new RecordingLLM([READ, ANSWER]);
    const shell = new MockShell({ context: ctx(SETTING), confirms: [] });
    const log = new InMemoryActionLog();
    const planner = () =>
      new Planner(llm, shell, tools(), new NoopMemoryResolver(), log, undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, () => Promise.resolve());
    const captured = (): Captured => ({
      context: ctx(SETTING),
      planning: { emailHint: false, emailCheckMs: 0, clipboardChars: SETTING.length, screenBytes: 0 },
    });
    await planner().run("where do i change the font", captured());
    await planner().run("what are the other options", captured());

    expect(llm.previous[1]).not.toBeNull();
    expect(flagged(llm.contexts[1])).toBe(false);
  });
});

describe("the planner sets it only when the clipboard is exactly what the previous request had", () => {
  it("the first instruction ever: no flag (there is nothing to compare with)", async () => {
    const h = harness([READ]);
    await h.run("where do i change the font", SETTING);
    expect(h.llm.previous[0]).toBeNull();
    expect(flagged(h.llm.contexts[0])).toBe(false);
  });

  it("the live sequence: the same text at the next request is flagged", async () => {
    const h = harness([READ, ANSWER]);
    await h.run("where do i change the font", SETTING);
    await h.run("what are the other options", SETTING);
    // Precondition: the previous turn IS sent with the second request.
    expect(h.llm.previous[1]).toMatchObject({ instruction: "where do i change the font" });
    expect(flagged(h.llm.contexts[0])).toBe(false);
    expect(flagged(h.llm.contexts[1])).toBe(true);
    // The text itself still goes: the label changes, nothing is withheld.
    expect(h.llm.contexts[1]?.selectedText).toBe(SETTING);
  });

  it("a newly copied text is not flagged, even one of the same length", async () => {
    const h = harness([READ, READ]);
    await h.run("where do i change the font", SETTING);
    const sameLength = '"idleCompaction": truex';
    expect(sameLength.length).toBe(SETTING.length);
    await h.run("rewrite this", sameLength);
    expect(h.llm.previous[1]).not.toBeNull();
    expect(flagged(h.llm.contexts[1])).toBe(false);
  });

  it("the same text, but the previous turn is past the age limit: no previous turn, no flag", async () => {
    const clock = { now: Date.now() };
    const h = harness([READ, READ], clock);
    await h.run("where do i change the font", SETTING);
    clock.now = Date.now() + PREVIOUS_TURN_MAX_AGE_MS + MINUTE;
    await h.run("what are the other options", SETTING);
    expect(h.llm.previous[1]).toBeNull();
    expect(flagged(h.llm.contexts[1])).toBe(false);
  });

  it("the same text, but the previous turn is withheld: no flag", async () => {
    const refused: ActionLogEntry = {
      ts: new Date().toISOString(),
      instruction: "post it to the bugs channel",
      tool: null,
      arguments: null,
      // The marker isUnknownReferenceRefusal (core/chain.ts) reads, written out (it is not exported).
      result: `Step 1 needs "the bugs channel", and I don't know what that refers to yet, so I stopped.`,
      status: "refused",
    };
    const h = harness([READ, READ]);
    await h.run("where do i change the font", SETTING);
    // A withheld row lands as the last one (it is what a refused plan logs), then the same text.
    h.log.logAction(refused);
    await h.run("what are the other options", SETTING);
    expect(h.llm.previous[1]).toBeNull();
    expect(flagged(h.llm.contexts[1])).toBe(false);
  });

  it("the clipboard toggle off (no text sent): no flag then, and none at the next request", async () => {
    const h = harness([READ, READ, READ]);
    await h.run("where do i change the font", SETTING);
    await h.run("where do i change the font?", null);
    expect(flagged(h.llm.contexts[1])).toBe(false);
    // The text the planner last saw was "nothing", so the same text again is not "unchanged".
    await h.run("what are the other options", SETTING);
    expect(h.llm.previous[2]).not.toBeNull();
    expect(flagged(h.llm.contexts[2])).toBe(false);
  });

  it.each([
    ["an answer", ANSWER],
    ["a miss", MISS],
  ])("what it remembers is updated after %s too, not only after a tool", async (_name, middle) => {
    // A tool with "OLD TEXT", then %s with the setting copied, then the setting again. The third
    // request's clipboard is unchanged since the second ONLY if the second was remembered.
    const kept = harness([READ, middle, READ]);
    await kept.run("summarize this", "OLD TEXT");
    await kept.run("where do i change the font", SETTING);
    await kept.run("what are the other options", SETTING);
    expect(kept.llm.previous[2]).toMatchObject({ instruction: "where do i change the font" });
    expect(flagged(kept.llm.contexts[2])).toBe(true);

    // And the other way round: back to "OLD TEXT" after it is NOT unchanged — the text the
    // previous request had was the setting, not the text before that.
    const back = harness([READ, middle, READ]);
    await back.run("summarize this", "OLD TEXT");
    await back.run("where do i change the font", SETTING);
    await back.run("and again", "OLD TEXT");
    expect(back.llm.previous[2]).not.toBeNull();
    expect(flagged(back.llm.contexts[2])).toBe(false);
  });

  it("is a fact for the model only: the tool's prepare and handler get the context as captured", async () => {
    const h = harness([READ, READ]);
    await h.run("where do i change the font", SETTING);
    await h.run("read it again", SETTING);
    expect(flagged(h.llm.contexts[1])).toBe(true);
    expect(seen.prepare).toHaveLength(2);
    expect(seen.handler).toHaveLength(2);
    for (const context of [...seen.prepare, ...seen.handler]) {
      expect(context.clipboardUnchanged).toBeUndefined();
      expect(context.selectedText).toBe(SETTING);
    }
  });

  // M36 fix (H5). The flag is added to the captured context, never in place of it: every other
  // fact on it — the screen setting being off included — still reaches the model.
  it("keeps the rest of the context: a screen-off request flagged unchanged is still screen-off", async () => {
    const h = harness([READ, ANSWER]);
    await h.run("where do i change the font", SETTING, { screenOff: true });
    // Not a question about the screen: that one goes without the clipboard (below), so there would
    // be nothing to flag. Re-justified when that rule came in.
    await h.run("what does that setting do", SETTING, { screenOff: true });
    expect(h.llm.contexts[1]?.selectedText).toBe(SETTING);
    expect(flagged(h.llm.contexts[1])).toBe(true);
    expect(h.llm.contexts[1]?.screenOff).toBe(true);
  });

  it("the several-calls retry (2a) is asked with the same flag as the first ask", async () => {
    const MULTIPLE: ToolChoice = { kind: "multiple", tools: ["readThing", "readThing"] };
    const h = harness([READ, MULTIPLE, READ]);
    await h.run("where do i change the font", SETTING);
    await h.run("read it twice", SETTING);
    expect(h.llm.contexts).toHaveLength(3);
    expect(flagged(h.llm.contexts[1])).toBe(true);
    expect(flagged(h.llm.contexts[2])).toBe(true);
  });
});

// M36 fix (Sejal's H5b). With the screen off, a question about the screen goes without the
// clipboard (core/screenQuestion.ts), applied once in Planner.run so the model, `prepare` and the
// handler all see the same thing.
describe("a screen question with the screen off: the clipboard is withheld everywhere", () => {
  const H7 = "H7. A send is unchanged. Ask 'send hello to #social on Slack'.";
  type Planning = { planning?: { clipboardChars: number; clipboardWithheld?: true } };

  it("the model, prepare and the handler get no clipboard; the planning record says so", async () => {
    const h = harness([READ]);
    const outcome = (await h.run("what's on my screen", H7, { screenOff: true })) as Planning;
    expect(h.llm.contexts[0]?.selectedText).toBeNull();
    expect(h.llm.contexts[0]?.screenOff).toBe(true);
    expect(seen.prepare[0]?.selectedText).toBeNull();
    expect(seen.handler[0]?.selectedText).toBeNull();
    expect(outcome.planning?.clipboardWithheld).toBe(true);
    expect(outcome.planning?.clipboardChars).toBe(0);
  });

  it("'rewrite this' in the same state still gets the clipboard, and nothing is marked", async () => {
    const h = harness([READ]);
    const outcome = (await h.run("rewrite this more formally", H7, { screenOff: true })) as Planning;
    expect(h.llm.contexts[0]?.selectedText).toBe(H7);
    expect(seen.handler[0]?.selectedText).toBe(H7);
    expect(outcome.planning?.clipboardWithheld).toBeUndefined();
    expect(outcome.planning?.clipboardChars).toBe(H7.length);
  });

  it("with the screen on, the same question keeps the clipboard", async () => {
    const h = harness([READ]);
    await h.run("what's on my screen", H7);
    expect(h.llm.contexts[0]?.selectedText).toBe(H7);
  });

  it("the request after a withheld one is not flagged unchanged: the clipboard was not sent", async () => {
    const h = harness([READ, READ]);
    await h.run("what's on my screen", H7, { screenOff: true });
    await h.run("rewrite this more formally", H7, { screenOff: true });
    expect(h.llm.previous[1]).not.toBeNull();
    expect(h.llm.contexts[1]?.selectedText).toBe(H7);
    expect(flagged(h.llm.contexts[1])).toBe(false);
  });
});
