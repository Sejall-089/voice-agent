import type OpenAI from "openai";

// What OpenAI's Responses API sends back, for tests that mock the SDK (2026-12-14).
//
// Built from the SDK's own types, so a field that does not exist, or a status the API never
// sends, is a type error here rather than a fake more lenient than the real thing. Reasoning comes
// first, as it does on a reasoning model, so a reader that looks only at `output[0]` fails.

type Response = OpenAI.Responses.Response;
type Item = Response["output"][number];
export type Reply = Pick<Response, "status" | "error" | "incomplete_details" | "output"> & { usage?: Response["usage"] };

const REASONING: Item = { type: "reasoning", id: "rs_1", summary: [] };

// `args` is the raw JSON STRING the API returns, so a cut-off one can be written too.
export const call = (name: string, args = "{}", status: "completed" | "incomplete" = "completed"): Item => ({
  type: "function_call",
  id: `fc_${name}`,
  call_id: `call_${name}`,
  name,
  arguments: args,
  status,
});

export const says = (text: string, phase?: "commentary" | "final_answer"): Item => ({
  type: "message",
  id: "msg_1",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text, annotations: [], logprobs: [] }],
  ...(phase === undefined ? {} : { phase }),
});

export const usage = (t: { input: number; output: number; cached?: number; reasoning?: number }): NonNullable<Response["usage"]> => ({
  input_tokens: t.input,
  input_tokens_details: { cached_tokens: t.cached ?? 0, cache_write_tokens: 0 },
  output_tokens: t.output,
  output_tokens_details: { reasoning_tokens: t.reasoning ?? 0 },
  total_tokens: t.input + t.output,
});

export const reply = (items: Item[], rest: Partial<Reply> = {}): Reply => ({
  status: "completed",
  error: null,
  incomplete_details: null,
  output: [REASONING, ...items],
  ...rest,
});
