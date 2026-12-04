import { describe, expect, it } from "vitest";
import { Planner } from "../src/core/planner.ts";
import { registry } from "../src/core/registry.ts";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import {
  isScreenQuestion,
  isScreenQuestionRefusal,
  rewritesForAScreenQuestion,
  SCREEN_QUESTION_NOT_REWRITE,
} from "../src/core/screenQuestion.ts";
import { rewriteTool } from "../src/core/tools/rewrite.ts";
import type { CapturedContext, ToolChoice } from "../src/core/types.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import { FakeLLM } from "./FakeLLM.ts";

// M36 fix. Live: "what does this chart say?" with a chart on screen and text on the clipboard was
// planned as `rewrite`, which replaced the clipboard. These pin the deterministic guard; the prompt
// half is measured by tests/eval/screenTalk.eval.test.ts.

const SHOT: Screenshot = { mime: "image/jpeg", base64: "QUJDRA==", width: 1280, height: 720 };
// The live clipboard, verbatim in length and shape.
const COPIED = "i want to build an app like google map that have top view like drone view of the city with real structure.";

describe("isScreenQuestion: a question by its first word", () => {
  it.each([
    "what does this chart say?",
    "what does this chart say",
    "What's this error?",
    "whats this",
    "what’s on my screen",
    "where do I change the font",
    "why is this greyed out?",
    "which button saves it?",
    "who sent this?",
    "how do I fix it?",
    "  how's this look",
  ])("yes: %s", (instruction) => {
    expect(isScreenQuestion(instruction)).toBe(true);
  });

  it.each([
    "rewrite this more formally",
    "can you rewrite this?",
    "summarize this",
    "make this punchier",
    "whatever, rewrite it",
    "somewhere nice",
    "",
  ])("no: %s", (instruction) => {
    expect(isScreenQuestion(instruction)).toBe(false);
  });
});

describe("rewritesForAScreenQuestion: all three conditions, and only for rewrite", () => {
  const withShot = { screen: SHOT };
  const noShot = {};

  it("fires on the live case", () => {
    expect(rewritesForAScreenQuestion("what does this chart say?", withShot, rewriteTool)).toBe(true);
  });

  it("not without a screenshot: then the clipboard is the only 'this' there is", () => {
    expect(rewritesForAScreenQuestion("what does this chart say?", noShot, rewriteTool)).toBe(false);
  });

  it("not when the instruction is not a question", () => {
    expect(rewritesForAScreenQuestion("make this sound friendlier", withShot, rewriteTool)).toBe(false);
  });

  it("not when the question says a word rewrite is asked for by", () => {
    expect(rewritesForAScreenQuestion("how would you reword this?", withShot, rewriteTool)).toBe(false);
    expect(rewritesForAScreenQuestion("what if you rephrase this?", withShot, rewriteTool)).toBe(false);
    expect(rewritesForAScreenQuestion("how would this read more formal?", withShot, rewriteTool)).toBe(false);
  });

  it("never for another tool, even one that reads the clipboard", () => {
    expect(rewritesForAScreenQuestion("what does this chart say?", withShot, { name: "summarize", askedForBy: [] })).toBe(false);
  });
});

// Through the real planner, on MockShell, so a clipboard write would be visible as an action.
function world(choice: ToolChoice, screen: Screenshot | null) {
  const context: CapturedContext = {
    selectedText: COPIED,
    activeApp: null,
    activeWindowTitle: "Signups dashboard - Microsoft Edge",
    ...(screen ? { screen } : {}),
  };
  const shell = new MockShell({ context });
  const llm = new FakeLLM(choice, "REWRITTEN");
  const log = new InMemoryActionLog();
  const planner = new Planner(llm, shell, registry, new NoopMemoryResolver(), log);
  const run = (instruction: string) =>
    planner.run(instruction, {
      context,
      planning: { emailHint: false, emailCheckMs: 0, clipboardChars: COPIED.length, screenBytes: screen ? 4 : 0 },
    });
  return { shell, llm, log, run };
}

const REWRITE: ToolChoice = { kind: "tool", name: "rewrite", input: { tone: "clear and professional" } };
const copies = (shell: MockShell) => shell.actions.filter((a) => a.kind === "copyToClipboard");

describe("the planner refuses a screen question planned as a clipboard rewrite", () => {
  it("the live case: refused with the fixed sentence, the clipboard untouched, no model call to rewrite", async () => {
    const w = world(REWRITE, SHOT);
    const outcome = await w.run("what does this chart say?");
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe(
      "I didn't change your clipboard — that sounded like a question about your screen. Ask again, " +
        'or say "rewrite" if you meant the text you copied.',
    );
    expect(copies(w.shell)).toEqual([]);
    expect(w.llm.completeCalls).toBe(0);
    expect(w.log.entries.at(-1)).toMatchObject({ status: "refused", tool: null });
    expect(w.log.misses).toEqual([]);
  });

  it("the refusal is kept out of the next planning call, like the other advice-only refusals", async () => {
    const w = world(REWRITE, SHOT);
    await w.run("what does this chart say?");
    expect(isScreenQuestionRefusal(w.log.entries.at(-1)!)).toBe(true);
    await w.run("what does this chart say?");
    expect(w.llm.lastPreviousTurnOffered).toBeNull();
  });

  it("runs, as before, without a screenshot", async () => {
    const w = world(REWRITE, null);
    const outcome = await w.run("what does this chart say?");
    expect(outcome.status).toBe("ok");
    expect(copies(w.shell)).toEqual([{ kind: "copyToClipboard", payload: "REWRITTEN" }]);
  });

  it("runs when the question asks for a rewrite in so many words", async () => {
    const w = world(REWRITE, SHOT);
    const outcome = await w.run("how would you rewrite this more formally?");
    expect(outcome.status).toBe("ok");
    expect(copies(w.shell)).toHaveLength(1);
  });

  it("runs when the instruction is not a question", async () => {
    const w = world(REWRITE, SHOT);
    const outcome = await w.run("make this sound friendlier");
    expect(outcome.status).toBe("ok");
    expect(copies(w.shell)).toHaveLength(1);
  });

  it("does not judge a chain: a chained rewrite never touches the clipboard (M29)", async () => {
    const w = world(
      {
        kind: "plan",
        steps: [
          { tool: "rewrite", arguments: { tone: "formal" }, describe: "" },
          { tool: "summarize", arguments: { text: "{step1}" }, describe: "" },
        ],
      },
      SHOT,
    );
    const outcome = await w.run("what does this chart say?");
    expect(outcome.result).not.toBe(SCREEN_QUESTION_NOT_REWRITE);
    expect(copies(w.shell)).toEqual([]);
  });

  it("an answer is still an answer: the guard only ever sees a rewrite", async () => {
    const w = world({ kind: "none", text: "Signups rose every week except week 9." }, SHOT);
    const outcome = await w.run("what does this chart say?");
    expect(outcome).toMatchObject({ status: "answered", result: "Signups rose every week except week 9." });
    expect(copies(w.shell)).toEqual([]);
  });
});
