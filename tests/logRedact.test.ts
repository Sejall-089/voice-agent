import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONTENT_MARK,
  CONTENT_OMITTED,
  buildExport,
  content,
  exportLine,
  redactSecrets,
} from "../src/core/logRedact.ts";
import { createRunInstruction } from "../src/main/runInstruction.ts";
import type { PlannerOutcome } from "../src/core/types.ts";
import { deferred, jobWorld, settle, tool } from "./jobWorld.ts";
import type { Tool } from "../src/core/types.ts";

// M35 (B5). What may reach the log file, and what may leave the machine in an exported log
// (src/core/logRedact.ts). Token shapes are written to look like the real ones; none is real.

const OPENAI = "sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const ANTHROPIC = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx";
// These three are BUILT at run time, at the real lengths, so no literal in the repo has the shape a
// secret scanner (gitleaks, checklist C2) looks for — a fake must never read as a leak.
const SLACK = `xoxb-${"1".repeat(12)}-${"2".repeat(13)}-${"Ab".repeat(12)}`;
const GITHUB = `ghp_${"Ab".repeat(18)}`;
const GITHUB_FINE = "github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz";
const LINEAR = "lin_api_AbCdEfGhIjKlMnOpQrStUvWxYz012345";
const WEBHOOK = "https://hooks.slack.com/services/T0000/B0000/AbCdEfGhIjKlMnOp";
const GOOGLE_SECRET = "GOCSPX-AbCdEfGhIjKlMnOp";
const GOOGLE_REFRESH = "1//0gAbCdEfGhIjKlMnOpQrStUvWxYz";
const GOOGLE_KEY = `AIza${"Sy".repeat(1)}${"Ab".repeat(16)}x`;

describe("redactSecrets — before anything is written to disk", () => {
  it.each([OPENAI, ANTHROPIC, SLACK, GITHUB, GITHUB_FINE, LINEAR, WEBHOOK, GOOGLE_SECRET, GOOGLE_REFRESH, GOOGLE_KEY])(
    "masks %s",
    (secret) => {
      const line = redactSecrets(`[main] something used ${secret} here`);
      expect(line).not.toContain(secret);
      expect(line).toContain("[redacted]");
      expect(line.startsWith("[main] something used ")).toBe(true);
    },
  );

  it("masks a Bearer token but keeps the word", () => {
    expect(redactSecrets("Authorization: Bearer abc.DEF-123_xyz=")).toBe("Authorization: Bearer [redacted]");
  });

  it("masks this run's own key values whatever their shape (8+ characters only)", () => {
    expect(redactSecrets("team=Engineering key=plainvalue-12345", ["plainvalue-12345"])).toBe("team=Engineering key=[redacted]");
    expect(redactSecrets("a short one: abc", ["abc"])).toBe("a short one: abc");
  });

  it("leaves ordinary words alone — 'ask-recon', 'task-list', a masked key fragment", () => {
    for (const line of [
      "node scripts/ask-recon/run.mjs settings-window",
      "the task-list-for-the-whole-quarter is long",
      "Incorrect API key provided: sk-proj-****abcd",
      "[main] ok [plan: summarize \"summarize the text\"]: done",
    ]) {
      expect(redactSecrets(line), line).toBe(line);
    }
  });

  it("does not touch email addresses or folders — those are the export's job", () => {
    const line = "jo@example.com in C:\\Users\\Jo\\x";
    expect(redactSecrets(line)).toBe(line);
  });
});

describe("exportLine — what may leave the machine", () => {
  const off = { includeContent: false };
  const on = { includeContent: true };

  it("masks email addresses", () => {
    expect(exportLine("sent to jo.doe+work@example.co.uk today", off)).toBe("sent to [email] today");
  });

  it.each([
    ["C:\\Users\\Jo Doe\\AppData\\Roaming\\voice-agent", "%USERPROFILE%\\AppData\\Roaming\\voice-agent"],
    ["c:/users/jo/AppData/x", "%USERPROFILE%/AppData/x"],
    ["file:///C:/Users/jo/AppData/x.html", "file:///%USERPROFILE%/AppData/x.html"],
    ['{"path":"C:\\\\Users\\\\jo\\\\x"}', '{"path":"%USERPROFILE%\\\\x"}'],
  ])("masks the Windows user folder in %s", (raw, masked) => {
    expect(exportLine(raw, off)).toBe(masked);
  });

  it("leaves the content out by default, and keeps the app's own words before the mark", () => {
    const line = `[main] ok [email hint: sent, check 8ms; clipboard: 0 chars]: ${content("Dear Jo, the numbers")}`;
    expect(exportLine(line, off)).toBe(`[main] ok [email hint: sent, check 8ms; clipboard: 0 chars]: ${CONTENT_OMITTED}`);
  });

  it("with the box ticked: the content stays, the mark goes, and the masks still apply", () => {
    const line = `[main] ok: ${content(`mail jo@example.com the key ${OPENAI}`)}`;
    expect(exportLine(line, on)).toBe("[main] ok: mail [email] the key [redacted]");
  });

  it("only the FIRST mark counts: content that itself holds a mark is all content", () => {
    const line = `[main] ok: ${content(`one ${CONTENT_MARK}two`)}`;
    expect(exportLine(line, off)).toBe(`[main] ok: ${CONTENT_OMITTED}`);
    expect(exportLine(line, on)).toBe("[main] ok: one two");
  });

  it("is idempotent", () => {
    const line = `x ${OPENAI} jo@example.com C:\\Users\\Jo\\y: ${content("c")}`;
    const once = exportLine(line, off);
    expect(exportLine(once, off)).toBe(once);
  });
});

describe("buildExport", () => {
  it("says in its header what was masked and whether content is in it, then every line, oldest first", () => {
    const text = buildExport(["a INFO first\nb INFO second\n", "c INFO third\n"], {
      includeContent: false,
      header: { App: "Voice Agent 1.0.0", Windows: "10.0.26300" },
    });
    const lines = text.split("\r\n");
    expect(lines.slice(0, 3)).toEqual(["Voice Agent log export", "App: Voice Agent 1.0.0", "Windows: 10.0.26300"]);
    expect(text).toContain("Masked: keys and tokens, email addresses, your Windows user folder.");
    expect(text).toContain(`Content: left out`);
    expect(lines.slice(lines.indexOf("---") + 1, -1)).toEqual(["a INFO first", "b INFO second", "c INFO third"]);
  });

  it("with content: the header says so, and says to read it first", () => {
    expect(buildExport([], { includeContent: true, header: {} })).toContain(
      "Content: INCLUDED (what instructions returned and what the model wrote). Read it before you share it.",
    );
  });
});

// The lines are made by the REAL producers, never typed here: if someone later prints content
// outside the mark, these fail. The sentinels stand for the user's own words.
describe("the real log lines, exported", () => {
  afterEach(() => vi.restoreAllMocks());

  const capture = (): string[] => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    return lines;
  };
  const shell = { showThinking: (): void => undefined, showResult: (): void => undefined };
  const exportAll = (lines: string[], includeContent: boolean): string =>
    lines.map((line) => exportLine(line, { includeContent })).join("\n");

  it("runInstruction's outcome line: the result is content; status, plan, counts are not", async () => {
    const RESULT = "SENTINEL-RESULT the summary of Jo's private email";
    const lines = capture();
    const outcome: PlannerOutcome = {
      status: "ok",
      tool: "summarize",
      result: RESULT,
      reply: "model prose",
      plan: [{ tool: "summarize", phrase: "summarize the text" }],
      planning: { emailHint: true, emailCheckMs: 12, clipboardChars: 900, screenBytes: 204800 },
    };
    await createRunInstruction({ run: () => Promise.resolve(outcome) }, shell)("summarize this");
    expect(lines).toHaveLength(1);
    const out = exportAll(lines, false);
    expect(out).not.toContain("SENTINEL-RESULT");
    expect(out).toContain('[main] ok [plan: summarize "summarize the text"]');
    expect(out).toContain("[reply: model prose]");
    expect(out).toContain("[email hint: sent, check 12ms; clipboard: 900 chars; screen: 200 KB]");
    expect(out).toContain(CONTENT_OMITTED);
    expect(exportAll(lines, true)).toContain(RESULT);
  });

  it("the refused-plan line: the plan the model sent is content", async () => {
    const lines = capture();
    const outcome: PlannerOutcome = {
      status: "refused",
      tool: null,
      result: "I can't do that yet",
      proposed: { plan: [{ tool: "functions.nope", arguments: { title: "SENTINEL-PLAN Jo's diagnosis" }, describe: "x" }] },
    };
    await createRunInstruction({ run: () => Promise.resolve(outcome) }, shell)("file it");
    const out = exportAll(lines, false);
    expect(out).not.toContain("SENTINEL-PLAN");
    expect(out).toContain(`[main] refused plan, as sent: ${CONTENT_OMITTED}`);
    expect(exportAll(lines, true)).toContain("SENTINEL-PLAN");
  });

  it("a run that threw: the error line carries no content at all", async () => {
    const lines = capture();
    const error = new Error("SENTINEL-ERROR message quoting Jo's text");
    await createRunInstruction({ run: () => Promise.reject(error) }, shell)("send it");
    expect(exportAll(lines, true)).not.toContain("SENTINEL-ERROR");
  });

  it("JobRunner's detach line: the instruction excerpt is content; the state and step are kept", async () => {
    const lines = capture();
    const gate = deferred<string>();
    const slow: Tool = {
      name: "slowThing",
      description: "Do a slow thing.",
      inputSchema: { type: "object", properties: {}, required: [] },
      risk: "safe",
      background: "ok",
      planPhrase: "run a test step",
      handler: () => gate.promise,
    };
    const instruction = "SENTINEL-WORDS summarize Jo's medical letter";
    const w = jobWorld({ script: { [instruction]: tool("slowThing") }, tools: [slow] });
    const running = w.run(instruction);
    await settle();
    expect(w.manager.detachAttached("outside-click")).toBe(true);
    gate.resolve("done");
    await running;
    const detach = lines.filter((line) => / detached by /.test(line));
    expect(detach).toHaveLength(1);
    const out = exportAll(detach, false);
    expect(out).not.toContain("SENTINEL-WORDS");
    expect(out).toBe(`[main] job job1 detached by outside-click (running, step 1/1): ${CONTENT_OMITTED}`);
    expect(exportAll(detach, true)).toContain("SENTINEL-WORDS");
  });
});
