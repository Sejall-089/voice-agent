import { RealtimeError } from "../../errors.ts";
import type { ToolChoice } from "../../types.ts";
import { classifyToolCalls, decodeArgumentStrings } from "../toolChoice.ts";
import type { RealtimeUsageBlock } from "../usage.ts";

// What a Realtime response MEANS (M37b) — classification, so tested on its own against the
// responses recon recorded (tests/fixtures/realtime/), not left inside the transport.
//
// THE RULE THIS FILE EXISTS FOR: text that comes with a function call is DROPPED. M37a found the
// realtime model announcing an action before calling it — "Okay, let me send that quick hello to
// the Slack channel for you." beside a `sendMessage` call. Shown or spoken, that is the app
// saying it is sending before the gate and the confirm dialog have run (CLAUDE.md M21: a dialog,
// and so everything around it, must describe what will actually happen). The model marks such a
// message `phase: "commentary"`, but that marking is the model's word; this rule does not read it.
// A call present means the words are not the answer, whatever they are labelled.
//
// And a response that did not COMPLETE is never acted on: `incomplete` becomes the planner's own
// "ran out before choosing" outcome, and `cancelled`, `failed` or anything unknown throws.

export interface RealtimeOutputItem {
  type: string;
  name?: string;
  arguments?: string;
  content?: { type: string; text?: string }[];
}

export interface RealtimeResponse {
  status?: string;
  status_details?: { type?: string; reason?: string; error?: { code?: string; type?: string } | null } | null;
  output?: RealtimeOutputItem[];
  usage?: RealtimeUsageBlock;
}

export function choiceFromRealtime(response: RealtimeResponse): ToolChoice {
  const status = response.status ?? "unknown";
  if (status === "incomplete") {
    const reason = response.status_details?.reason;
    return {
      kind: "incomplete",
      reason: `the realtime model stopped before it finished choosing${reason ? ` (${reason})` : ""}`,
    };
  }
  if (status !== "completed") {
    const details = response.status_details;
    throw new RealtimeError("plan", details?.error?.code ?? details?.reason ?? status);
  }

  const output = response.output ?? [];
  const calls = output
    .filter((item) => item.type === "function_call")
    .map((item) => ({ name: item.name ?? "", arguments: item.arguments ?? "" }));
  const classified = classifyToolCalls(decodeArgumentStrings(calls));
  if (classified !== null) return classified;

  const text = output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === "output_text" && typeof part.text === "string")
    .map((part) => part.text!)
    .join("")
    .trim();
  return { kind: "none", text: text.length > 0 ? text : null };
}
