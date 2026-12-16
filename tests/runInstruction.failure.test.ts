import { afterEach, describe, expect, it, vi } from "vitest";
import OpenAI from "openai";
import { RUN_FAILED, createRunInstruction, describeFailure } from "../src/main/runInstruction.ts";
import { KEY_REJECTED, NO_CREDIT, RealtimeError } from "../src/core/errors.ts";
import { FIRST_RUN_TEXT, type ResultLook } from "../src/core/notch/look.ts";
import type { PlannerOutcome } from "../src/core/types.ts";

// M22 prompt 11, live finding: with the model unreachable, `Planner.decide` threw an OpenAI
// "Connection error"; the hotkey runs the instruction fire-and-forget, so the rejection was lost —
// an UnhandledPromiseRejectionWarning in the console and NOTHING in the bar. A run that throws is
// now reported in fixed words, and the console names the error's class only.

const TOKEN = "xoxb-test-OFFLINE-SECRET-6060";

// Shaped like the real OpenAI SDK error, which is a subclass with its own name.
class APIConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "APIConnectionError";
  }
}

function shell() {
  const results: string[] = [];
  const looks: (ResultLook | undefined)[] = [];
  const thinking: boolean[] = [];
  return {
    results,
    looks,
    thinking,
    showThinking: (on: boolean): void => {
      thinking.push(on);
    },
    showResult: (text: string, look?: ResultLook): void => {
      results.push(text);
      looks.push(look);
    },
  };
}

function captureConsole(): string[] {
  const lines: string[] = [];
  for (const method of ["log", "warn", "error", "info", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ""}` : String(a))).join(" "));
    });
  }
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a run that throws is reported, not lost", () => {
  it.each([
    { label: "an SDK connection error", error: new APIConnectionError(`Connection error. Bearer ${TOKEN} https://api.openai.com/v1`), cls: "APIConnectionError" },
    { label: "a plain TypeError", error: new TypeError(`fetch failed for https://slack.com/api with Bearer ${TOKEN}`), cls: "TypeError" },
    { label: "a thrown string", error: `raw ${TOKEN}`, cls: "string" },
  ])("$label: the fixed message in the bar, the class name on the console, no token", async ({ error, cls }) => {
    const lines = captureConsole();
    const s = shell();
    const planner = { run: (): Promise<PlannerOutcome> => Promise.reject(error) };

    await expect(createRunInstruction(planner, s)("send it")).resolves.toBeUndefined();

    expect(s.results).toEqual([RUN_FAILED]);
    expect(RUN_FAILED).toBe(
      "I couldn't finish that: something went wrong before anything was done. Check your connection and try again.",
    );
    // M35: the class, then only the safe structured cause (see describeFailure below).
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`^\\[main\\] error: ${cls}( |$)`));
    // The indicator still goes off.
    expect(s.thinking).toEqual([true, false]);
    // Nothing of the error's own text anywhere.
    for (const text of [...s.results, ...lines]) {
      for (const forbidden of [TOKEN, "Bearer", "https://", "Connection error", "fetch failed"]) {
        expect(text).not.toContain(forbidden);
      }
    }
  });

  // M39b: drawn red, as something that broke.
  it("is drawn as an error", async () => {
    captureConsole();
    const s = shell();
    await createRunInstruction({ run: () => Promise.reject(new TypeError("fetch failed")) }, s)("send it");
    expect(s.looks).toEqual([{ kind: "error" }]);
  });

  // M39b: with no OpenAI key nothing can be planned, so a throw is not "check your connection": the
  // first-run look, whose button opens Settings at the key. Logged with the text that was shown.
  it("with NO OpenAI key yet: the first-run sentence and look instead, and the log row says so", async () => {
    captureConsole();
    const s = shell();
    const rows: { result: string; status: string }[] = [];
    const log = { logAction: (row: { result: string; status: string }) => void rows.push(row) };
    await createRunInstruction({ run: () => Promise.reject(new Error("401")) }, s, log as never, undefined, () => true)("hello");
    expect(s.results).toEqual([FIRST_RUN_TEXT]);
    expect(s.looks).toEqual([{ kind: "firstRun" }]);
    expect(rows.map((row) => [row.result, row.status])).toEqual([[FIRST_RUN_TEXT, "error"]]);
  });

  it("with a key: the fixed failure, as before", async () => {
    captureConsole();
    const s = shell();
    await createRunInstruction({ run: () => Promise.reject(new Error("x")) }, s, undefined, undefined, () => false)("hello");
    expect(s.results).toEqual([RUN_FAILED]);
  });

  // M42c: the likeliest first failure of a new person, and a key that stopped working. With the real SDK's
  // error, whose message and body must not be shown.
  it.each([
    { status: 429, code: "insufficient_quota", shown: NO_CREDIT },
    { status: 401, code: "invalid_api_key", shown: KEY_REJECTED },
    { status: 429, code: "rate_limit_exceeded", shown: RUN_FAILED },
    // What OpenAI really sent on an empty account (2026-12-16): this code, with type insufficient_quota.
    { status: 429, code: "credit_balance_exhausted", type: "insufficient_quota", shown: NO_CREDIT },
    // Either field alone is enough.
    { status: 429, code: "credit_balance_exhausted", shown: NO_CREDIT },
    { status: 429, code: undefined, type: "insufficient_quota", shown: NO_CREDIT },
    { status: 429, code: "rate_limit_exceeded", type: "requests", shown: RUN_FAILED },
  ])("$code $type: what to do about it, or the fixed failure", async ({ status, code, type, shown }) => {
    const lines = captureConsole();
    const s = shell();
    const error = OpenAI.APIError.generate(status, { error: { message: `quoting ${TOKEN}`, code, type } }, undefined, new Headers());
    await createRunInstruction({ run: () => Promise.reject(error) }, s)("what time is it");
    expect(s.results).toEqual([shown]);
    expect([...s.results, ...lines].join()).not.toContain(TOKEN);
  });

  // A streamed request's failure has no status: the SDK builds a bare APIError from the error event.
  it("no credit from a streamed request (no status) is told the same", async () => {
    captureConsole();
    const s = shell();
    const error = new OpenAI.APIError(undefined, { message: `quoting ${TOKEN}`, code: "credit_balance_exhausted", type: "insufficient_quota" }, undefined, new Headers());
    expect(error.status).toBeUndefined();
    await createRunInstruction({ run: () => Promise.reject(error) }, s)("what time is it");
    expect(s.results).toEqual([NO_CREDIT]);
    expect(new RealtimeError("plan", "credit_balance_exhausted").message).toBe(NO_CREDIT);
  });

  it("the same from a Realtime session, whose own message says it too", async () => {
    captureConsole();
    const s = shell();
    const error = new RealtimeError("transcribe", "insufficient_quota");
    await createRunInstruction({ run: () => Promise.reject(error) }, s)("what time is it");
    expect(s.results).toEqual([NO_CREDIT]);
    // What the notch shows when the words themselves couldn't be heard and there is no whisper.
    expect(error.message).toBe(NO_CREDIT);
    expect(new RealtimeError("transcribe", "timeout").message).toBe("OpenAI Realtime failed while transcribing (timeout).");
  });

  it("shows nothing extra when the run succeeds", async () => {
    const lines = captureConsole();
    const s = shell();
    const outcome: PlannerOutcome = { status: "ok", tool: "summarize", result: "SUMMARY" };
    await createRunInstruction({ run: () => Promise.resolve(outcome) }, s)("summarize");
    expect(s.results).toEqual([]);
    expect(lines.some((line) => line.startsWith("[main] error:"))).toBe(false);
  });
});

// M35, H3 live finding: "reply to this mail saying thanks" failed three times in 49-100 ms, and the
// only record was the class name on a console the relaunch had closed. The console line now carries
// the cause — WITHOUT the message. These use the REAL OpenAI SDK error classes (OpenAI.APIError
// .generate is what the SDK itself calls on an HTTP error), because the fields printed are the ones
// the real classes set, and the real 401 message quotes part of the key.
describe("describeFailure — the cause, never the message", () => {
  const KEY_FRAGMENT = "sk-proj-****abcd";
  const PROMPT_TEXT = "Dear Sejal, our BIG SALE";
  const apiError = (status: number, error: Record<string, unknown>): Error =>
    OpenAI.APIError.generate(status, { error }, undefined, new Headers());

  it("a 400 from OpenAI: status, code, type and param", () => {
    const line = describeFailure(
      apiError(400, {
        message: `This model's maximum context length is 400000 tokens. ${PROMPT_TEXT}`,
        type: "invalid_request_error",
        param: "messages",
        code: "context_length_exceeded",
      }),
    );
    expect(line).toMatch(/^BadRequestError \(status 400, code context_length_exceeded, type invalid_request_error, param messages\)/);
    expect(line).not.toContain(PROMPT_TEXT);
    expect(line).not.toContain("maximum context");
  });

  it("a 401 from OpenAI: the code, and NOT the message that quotes part of the key", () => {
    const error = apiError(401, {
      message: `Incorrect API key provided: ${KEY_FRAGMENT}. You can find your API key at https://platform.openai.com/account/api-keys.`,
      type: "invalid_request_error",
      param: null,
      code: "invalid_api_key",
    });
    expect(error.message).toContain(KEY_FRAGMENT); // the real SDK's message really does
    const line = describeFailure(error);
    expect(line).toMatch(/^AuthenticationError \(status 401, code invalid_api_key, type invalid_request_error\)/);
    expect(line).not.toContain("sk-");
    expect(line).not.toContain("https://");
  });

  it("no connection: the cause chain down to the system code", () => {
    const system = Object.assign(new Error("getaddrinfo ENOTFOUND api.openai.com"), { code: "ENOTFOUND" });
    const error = new OpenAI.APIConnectionError({ cause: Object.assign(new TypeError("fetch failed"), { cause: system }) });
    const line = describeFailure(error);
    expect(line).toMatch(/^APIConnectionError \(cause TypeError, cause Error ENOTFOUND\)/);
    expect(line).not.toContain("api.openai.com");
    expect(line).not.toContain("fetch failed");
  });

  it("a bug in our own code: where it was thrown, as function (file:line), base name only", () => {
    let thrown: unknown;
    try {
      (null as unknown as { x: number }).x;
    } catch (error) {
      thrown = error;
    }
    const line = describeFailure(thrown);
    expect(line).toMatch(/^TypeError at .*\(runInstruction\.failure\.test\.ts:\d+\)$/);
    expect(line).not.toMatch(/Cannot read|null/);
    expect(line).not.toMatch(/[\\/]/); // no folders: they carry the user's name
  });

  it("a field that is not a short identifier is dropped, not printed", () => {
    const error = Object.assign(new Error("x"), { code: `has spaces ${PROMPT_TEXT}`, status: "https://evil.example/" });
    const line = describeFailure(error);
    expect(line).not.toContain(PROMPT_TEXT);
    expect(line).not.toContain("evil");
    expect(line).toMatch(/^Error( at |$)/);
  });

  it("a thrown non-Error is named by its type", () => {
    expect(describeFailure(`raw ${TOKEN}`)).toBe("string");
    expect(describeFailure(undefined)).toBe("undefined");
  });

  it("is what the console line carries", async () => {
    const lines = captureConsole();
    const error = apiError(400, { message: PROMPT_TEXT, type: "invalid_request_error", param: "tools[3]", code: "invalid_value" });
    await createRunInstruction({ run: () => Promise.reject(error) }, shell())("reply to this mail saying thanks");
    expect(lines).toEqual([`[main] error: ${describeFailure(error)}`]);
    expect(lines[0]).toContain("param tools[3]");
    expect(lines[0]).not.toContain(PROMPT_TEXT);
  });
});
