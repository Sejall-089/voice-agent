import { PLAN_TOOL_NAME, PLAN_UNREADABLE, parsePlan } from "./plan.ts";
import { TASK_TOOL_NAME, TASK_UNREADABLE, parseTask } from "../task/meta.ts";
import type { ToolChoice, ToolInput } from "../types.ts";

// Turning a provider's raw tool-call answer into a ToolChoice — pulled OUT of anthropic.ts and
// openai.ts so it is TESTED directly rather than left inside the transport. Per CLAUDE.md: "only
// a live run can prove it" excuses request SHAPING, not error/outcome CLASSIFICATION — and
// deciding what a chooseTool response MEANS is classification, with no excuse to go untested.
// (This file exists because that lesson was learned the expensive way a second time: M17 live
// testing found a real bug living in exactly this untested gap — see MULTIPLE_TOOL_CALLS below.)
//
// Vendor-neutral by construction: Anthropic's `response.content` tool_use blocks and OpenAI's
// `message.tool_calls` array are each flattened to `RawToolCall[]` in their own file, so one
// function classifies both providers' answers identically and the two can never drift apart on
// what "the model answered with more than one thing" means.
export interface RawToolCall {
  name: string;
  // Already decoded to a usable value. Anthropic hands this over pre-parsed; OpenAI must
  // JSON.parse a string first, and how a decoding FAILURE is handled deliberately differs by
  // whether the call is `plan` or an ordinary tool (see openai.ts's own comment) — so that
  // decision stays in each provider file, and only an already-decoded value reaches here.
  input: unknown;
}

// What the user is told when a single chooseTool response tried to decide more than one thing.
//
// A REAL, OBSERVED failure, not a hypothetical: M17 live testing hit it twice on one repeated
// instruction. Once, the model wrapped everything correctly through `plan` but put a bogus
// `multi_tool_use.parallel` tool name INSIDE one of the plan's steps — caught cleanly by
// `validatePlan`'s ordinary unknown-tool check, exactly as designed. The other time, the model
// answered with the real `readSchedule` call ALONGSIDE something else in the same response —
// most likely that same hallucinated wrapper, or a genuine native parallel tool call — and the
// two provider clients used to just keep the FIRST call and silently discard the rest with no
// signal anywhere: no refusal, no narration, no log line, nothing. The spinner just stopped.
//
// That silent-drop is the actual bug. This app's whole contract is "one chooseTool call produces
// exactly one decision" (a single tool, or — since M17 — a single `plan`), and it is enforced
// everywhere else in this codebase by refusing loudly the moment that contract is violated. A
// second (or third) tool call arriving in the same response violates it just as much as an
// unregistered tool name does, and must be refused the same way — never truncated to "whichever
// one happened to come first."
export const MULTIPLE_TOOL_CALLS =
  "I tried to decide more than one thing in a single step, and I don't run that safely. " +
  "Ask for one thing, or say it as a single request I can plan as steps.";

// What the model is told when it is asked ONCE more after a multi-call answer.
//
// A FIXED STRING, written here and appended by code. Nothing in it comes from a model, from the
// answer being rejected, or from the user's clipboard — it restates the rule the system prompt
// already gives, at the moment the model has just broken it.
//
// Why a retry at all (found live, then measured: 1 of 3 on "create an issue on github for body
// format and send these notes to fun channel"): when the halves of a request are INDEPENDENT,
// a provider's native parallel batch is a natural answer and the same model plans it correctly
// on the next attempt. The retry happens before any step has run and the model has seen no
// result, so the fixed-plan rule of spec §5b is intact: one accepted answer, decided up front.
export const PLAN_RETRY_INSTRUCTION =
  "(Your previous answer made several separate tool calls at once, which cannot be run. If " +
  "this request needs more than one tool, its parts are separate steps or depend on each " +
  "other: answer with ONE call to the `plan` tool that lists every step in order. If it needs " +
  "only one tool, call that one tool. Never make more than one tool call.)";

// The provider's own parallel-call wrapper, leaking out as if it were a tool (live finding after
// M23, and twice in M17). The action log holds `{"plan": ["functions.summarize",
// "multi_tool_use.parallel"]}` for "summarize this and send to fun then create a issue of body in
// linear and write in notion": four actions, three of them packed into one "step" named this.
export const PARALLEL_WRAPPER = "multi_tool_use.parallel";

// Is this answer the wrapper — a lone call named it, or a plan with a step named it? If so, the
// names to refuse it under (a plan's step names, as the model wrote them), else null.
//
// It is the multi-call case in another shape, and the planner treats it as one: asked once more
// with PLAN_RETRY_INSTRUCTION, then refused. It is NEVER unwrapped into steps here: what the
// wrapper bundles has no order and no dependencies anyone can trust, and running it would be
// running a plan nobody checked. EXACT string only — not "parallel", not a "functions." form,
// and not any other unknown name, which stays an ordinary unknown tool, refused with no retry.
export function parallelWrapperCalls(choice: ToolChoice): string[] | null {
  if (choice.kind === "tool" && choice.name === PARALLEL_WRAPPER) return [PARALLEL_WRAPPER];
  if (choice.kind === "plan" && choice.steps.some((step) => step.tool === PARALLEL_WRAPPER)) {
    return choice.steps.map((step) => step.tool);
  }
  return null;
}

// The instruction as it is sent on that one retry: the user's own words, untouched, then the
// fixed text.
export function withPlanRetry(instruction: string): string {
  return `${instruction}\n\n${PLAN_RETRY_INSTRUCTION}`;
}

// A JSON string that may not be JSON. Returns null rather than throwing, so the caller can
// report a malformed plan as one — `parsePlan(null)` is already null, so the two failures
// converge on one message without a second branch.
function safeParse(text: string): unknown {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return null;
  }
}

// Calls whose arguments arrive as a JSON STRING (OpenAI's chat API, and Realtime since M37b),
// decoded the way openai.ts always has — moved here so both transports share one policy:
//
//   - exactly one call: its arguments are parsed. For `plan` a malformed string becomes null
//     (and so `PLAN_UNREADABLE`); for any other tool `JSON.parse` THROWS, the behaviour every
//     milestone since M2 has shipped — quietly turning it into empty arguments would convert a
//     loud failure into a "missing required information" refusal that names the wrong problem.
//   - more than one: nothing is decoded (`input: null`), so a malformed SECOND call can never
//     throw before the multi-call refusal in `classifyToolCalls` is decided.
export function decodeArgumentStrings(raw: readonly { name: string; arguments: string }[]): RawToolCall[] {
  if (raw.length !== 1) return raw.map((call) => ({ name: call.name, input: null }));
  const only = raw[0]!;
  return [
    {
      name: only.name,
      // M44b: `task` too. A garbled task is unreadable, never a crash.
      input:
        only.name === PLAN_TOOL_NAME || only.name === TASK_TOOL_NAME
          ? safeParse(only.arguments)
          : (JSON.parse(only.arguments || "{}") as unknown),
    },
  ];
}

// null means "the model made no tool call at all" — the caller's own provider-specific
// decline/truncation handling (stop_reason, finish_reason) takes over from there, because that
// classification genuinely differs by provider and belongs in the transport, not here.
export function classifyToolCalls(calls: readonly RawToolCall[]): ToolChoice | null {
  if (calls.length === 0) return null;

  // MORE THAN ONE. Refused by name rather than truncated to the first — the fix this file
  // exists for. Checked BEFORE touching `.input` on purpose: with more than one call, a
  // provider may not even have attempted to decode the others (see openai.ts), so nothing here
  // may assume `.input` is safe to read when this branch fires.
  if (calls.length > 1) {
    return { kind: "multiple", tools: calls.map((call) => call.name) };
  }

  const call = calls[0];
  if (call === undefined) return null; // unreachable given the checks above; keeps TS satisfied

  if (call.name === PLAN_TOOL_NAME) {
    const steps = parsePlan(call.input);
    return steps === null ? { kind: "none", text: PLAN_UNREADABLE } : { kind: "plan", steps };
  }

  // M44b. A task (core/task/meta.ts): shape only here; the planner decides whether it may run.
  if (call.name === TASK_TOOL_NAME) {
    const task = parseTask(call.input);
    return task === null ? { kind: "none", text: TASK_UNREADABLE } : { kind: "task", goal: task.goal, mode: task.mode };
  }

  return { kind: "tool", name: call.name, input: (call.input ?? {}) as ToolInput };
}
