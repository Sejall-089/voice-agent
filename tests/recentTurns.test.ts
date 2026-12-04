import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { renderRequest } from "../src/core/llm/prompt.ts";
import { PREVIOUS_TURN_MAX_AGE_MS, Planner } from "../src/core/planner.ts";
import { EARLIER_TURNS_MAX, selectEarlierTurns } from "../src/core/recentTurns.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import type {
  ActionLog,
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  ToolChoice,
  ToolSchema,
} from "../src/core/types.ts";

// M36. Follow-up questions: up to two turns before the previous one go to the model, oldest first.

const NOW = Date.parse("2026-12-04T12:00:00.000Z");
const MINUTE = 60_000;
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * MINUTE).toISOString();
const turn = (instruction: string, minutesAgo: number, extra: Partial<ActionLogEntry> = {}): ActionLogEntry => ({
  ts: at(minutesAgo),
  instruction,
  tool: null,
  arguments: null,
  result: `answer to ${instruction}`,
  status: "answered",
  ...extra,
});
const never = (): boolean => false;
const CONTEXT: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: "Excel" };

describe("selectEarlierTurns", () => {
  it("returns up to two turns before the previous one, oldest first", () => {
    const rows = [turn("a", 9), turn("b", 7), turn("c", 5), turn("d", 3)];
    const earlier = selectEarlierTurns(rows, rows[3]!, NOW, PREVIOUS_TURN_MAX_AGE_MS, never);
    expect(earlier.map((r) => r.instruction)).toEqual(["b", "c"]);
    expect(EARLIER_TURNS_MAX).toBe(2);
  });

  it("collapses a chain's steps into one turn, the last step standing for it", () => {
    const rows = [
      turn("summarize and post", 6, { tool: "summarize", status: "ok" }),
      turn("summarize and post", 6, { tool: "sendMessage", status: "ok", result: "Sent." }),
      turn("what's this?", 4),
      turn("and that?", 2),
    ];
    const earlier = selectEarlierTurns(rows, rows[3]!, NOW, PREVIOUS_TURN_MAX_AGE_MS, never);
    expect(earlier.map((r) => `${r.instruction}:${r.tool}`)).toEqual(["summarize and post:sendMessage", "what's this?:null"]);
  });

  it("never counts the previous instruction's own earlier steps as an earlier turn", () => {
    const rows = [
      turn("a", 8),
      turn("read and file", 2, { tool: "readEmail", status: "ok" }),
      turn("read and file", 2, { tool: "createIssue", status: "ok" }),
    ];
    const earlier = selectEarlierTurns(rows, rows[2]!, NOW, PREVIOUS_TURN_MAX_AGE_MS, never);
    expect(earlier.map((r) => r.instruction)).toEqual(["a"]);
  });

  it("leaves out turns older than ten minutes, and ones whose time cannot be read", () => {
    const rows = [turn("old", 11), { ...turn("garbled", 1), ts: "not a time" }, turn("fresh", 4), turn("prev", 1)];
    const earlier = selectEarlierTurns(rows, rows[3]!, NOW, PREVIOUS_TURN_MAX_AGE_MS, never);
    expect(earlier.map((r) => r.instruction)).toEqual(["fresh"]);
  });

  it("leaves out what `withheld` withholds", () => {
    const rows = [turn("keep", 6), turn("hide", 4), turn("prev", 1)];
    const earlier = selectEarlierTurns(rows, rows[2]!, NOW, PREVIOUS_TURN_MAX_AGE_MS, (r) => r.instruction === "hide");
    expect(earlier.map((r) => r.instruction)).toEqual(["keep"]);
  });

  it("nothing when the previous turn is not in the rows", () => {
    const rows = [turn("a", 4), turn("b", 2)];
    expect(selectEarlierTurns(rows, turn("elsewhere", 1), NOW, PREVIOUS_TURN_MAX_AGE_MS, never)).toEqual([]);
  });
});

describe("getRecent", () => {
  const logs: [string, () => ActionLog][] = [
    ["in memory", () => new InMemoryActionLog()],
    ["sqlite", () => new SqliteMemory(createDatabase(":memory:"))],
  ];

  it.each(logs)("%s: oldest first, detached rows skipped, at most `limit`", (_name, make) => {
    const log = make();
    log.logAction(turn("one", 5));
    log.logAction({ ...turn("background", 4), detached: true });
    log.logAction(turn("two", 3));
    log.logAction(turn("three", 1));
    expect(log.getRecent(10).map((r) => r.instruction)).toEqual(["one", "two", "three"]);
    expect(log.getRecent(2).map((r) => r.instruction)).toEqual(["two", "three"]);
    expect(log.getRecent(0)).toEqual([]);
    expect(log.getLast()?.instruction).toBe("three");
  });
});

describe("renderRequest with earlier turns", () => {
  const prev = turn("what's in cell B2?", 1);

  it("lists them above the previous turn, oldest first, and calls an answer an answer", () => {
    const text = renderRequest("and B3?", CONTEXT, prev, NOW, "UTC", [turn("what is this sheet?", 5), turn("who made it?", 3)]);
    const earlier = text.indexOf("Earlier turns, oldest first");
    const first = text.indexOf('"what is this sheet?" — answered');
    const second = text.indexOf('"who made it?" — answered');
    const previous = text.indexOf("Previous turn");
    expect(earlier).toBeGreaterThan(-1);
    expect(first).toBeGreaterThan(earlier);
    expect(second).toBeGreaterThan(first);
    expect(previous).toBeGreaterThan(second);
    expect(text).toContain('Instruction: "what\'s in cell B2?" — answered → answer to what\'s in cell B2?');
    expect(text).not.toContain("found no matching tool");
  });

  it("with none, the request is byte for byte what it was before M36", () => {
    expect(renderRequest("and B3?", CONTEXT, prev, NOW, "UTC", [])).toBe(renderRequest("and B3?", CONTEXT, prev, NOW, "UTC"));
    expect(renderRequest("and B3?", CONTEXT, prev, NOW, "UTC")).not.toContain("Earlier turns");
  });

  it("never without a previous turn", () => {
    expect(renderRequest("hi", CONTEXT, null, NOW, "UTC", [turn("x", 3)])).not.toContain("Earlier turns");
  });

  it("a miss still reads as one", () => {
    const miss = { ...turn("book a flight", 1), status: "no_tool" as const, result: null };
    expect(renderRequest("ok", CONTEXT, miss, NOW, "UTC")).toContain("found no matching tool");
  });
});

class RecordingLLM implements LLMClient {
  public readonly calls: { previous: ActionLogEntry | null; earlier: readonly ActionLogEntry[] }[] = [];
  constructor(private readonly answer: ToolChoice) {}
  chooseTool(
    _instruction: string,
    _context: CapturedContext,
    _tools: ToolSchema[],
    previousTurn: ActionLogEntry | null,
    _purpose?: unknown,
    earlierTurns: readonly ActionLogEntry[] = [],
  ): Promise<ToolChoice> {
    this.calls.push({ previous: previousTurn, earlier: earlierTurns });
    return Promise.resolve(this.answer);
  }
  complete(): Promise<string> {
    return Promise.resolve("");
  }
}

function plannerOver(log: ActionLog, llm: LLMClient): Planner {
  return new Planner(
    llm,
    new MockShell({ context: CONTEXT }),
    [],
    new NoopMemoryResolver(),
    log,
    undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
    () => Promise.resolve(),
    undefined, undefined, undefined, undefined,
    () => NOW,
  );
}

describe("the planner hands earlier turns to the model", () => {
  it("the previous turn as before, and the two before it", async () => {
    const log = new InMemoryActionLog();
    for (const [name, ago] of [["a", 8], ["b", 6], ["c", 4], ["d", 2]] as const) log.logAction(turn(name, ago));
    const llm = new RecordingLLM({ kind: "none", text: "Yes." });
    await plannerOver(log, llm).run("and the other one?");
    expect(llm.calls[0]!.previous?.instruction).toBe("d");
    expect(llm.calls[0]!.earlier.map((r) => r.instruction)).toEqual(["b", "c"]);
  });

  it("a background job's rows are never among them", async () => {
    const log = new InMemoryActionLog();
    log.logAction(turn("mine", 6));
    log.logAction({ ...turn("background", 5), detached: true });
    log.logAction(turn("prev", 2));
    const llm = new RecordingLLM({ kind: "none", text: "Yes." });
    await plannerOver(log, llm).run("and?");
    expect(llm.calls[0]!.earlier.map((r) => r.instruction)).toEqual(["mine"]);
  });

  it("none at all when the previous turn is stale", async () => {
    const log = new InMemoryActionLog();
    log.logAction(turn("a", 14));
    log.logAction(turn("b", 12));
    const llm = new RecordingLLM({ kind: "none", text: "Yes." });
    await plannerOver(log, llm).run("hello");
    expect(llm.calls[0]).toEqual({ previous: null, earlier: [] });
  });
});
