import type { Screenshot } from "../../screen/screenshot.ts";
import type { ActionLogEntry, CapturedContext, LLMClient, ToolChoice, ToolSchema } from "../../types.ts";
import { reportUsage, usageFromRealtime, type LLMPurpose, type UsageSink } from "../usage.ts";
import { choiceFromRealtime } from "./parseResponse.ts";
import type { RealtimePress } from "./press.ts";
import { planningResponse } from "./protocol.ts";

// The planning model for ONE instruction, over its press's Realtime session (M37b).
//
// It is only the model. Everything that decides what happens — the registry check, validation,
// rule B, the clipboard withheld for a screen question, the confirm gate — is the planner's, and
// the planner does not know which client it was given. That is the whole safety argument: the
// LLM proposes, the planner disposes, whichever LLM it is.
//
//   chooseTool  asks Realtime (text out, out-of-band). With no session to ask — the connection
//               failed or timed out, or the transcription failed and the press was given up —
//               it asks the ordinary chat client instead (core/llm/openai.ts), exactly as before M37.
//               A session that fails DURING the request throws (RealtimeError, phase `plan`),
//               and the run ends with RUN_FAILED: nothing ran.
//   complete    summarize, rewrite, the pointing chooser: always the ordinary chat client.

export interface RealtimePlanningOptions {
  model: string;
  onUsage?: UsageSink;
  // One line when a press had no session and the chat client planned instead.
  log?: (line: string) => void;
  // The screenshot at "low" detail; only the planning speed check sets it (realtime/protocol.ts).
  imageDetail?: "low";
}

export class RealtimePlanningClient implements LLMClient {
  constructor(
    private readonly press: RealtimePress,
    private readonly chat: LLMClient,
    private readonly options: RealtimePlanningOptions,
  ) {}

  async chooseTool(
    instruction: string,
    context: CapturedContext,
    tools: ToolSchema[],
    previousTurn: ActionLogEntry | null,
    purpose: LLMPurpose = "planning",
    earlierTurns: readonly ActionLogEntry[] = [],
  ): Promise<ToolChoice> {
    const session = await this.press.ready();
    if (session === null) {
      this.options.log?.("[realtime] no session for this instruction: planned with the chat model");
      return this.chat.chooseTool(instruction, context, tools, previousTurn, purpose, earlierTurns);
    }
    const response = await session.respond(planningResponse(instruction, context, tools, previousTurn, earlierTurns, this.options.imageDetail));
    reportUsage(this.options.onUsage, usageFromRealtime(purpose, this.options.model, response.usage));
    return choiceFromRealtime(response);
  }

  complete(system: string, user: string, purpose?: LLMPurpose, image?: Screenshot | null): Promise<string> {
    return this.chat.complete(system, user, purpose, image);
  }
}
