import Anthropic from "@anthropic-ai/sdk";
import type {
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  ToolChoice,
  ToolSchema,
} from "../types.ts";
import { CHOOSE_SYSTEM, renderRequest } from "./prompt.ts";
import { anthropicUserContent } from "./userContent.ts";
import type { Screenshot } from "../screen/screenshot.ts";
import { planToolFor } from "./plan.ts";
import { classifyToolCalls } from "./toolChoice.ts";
import { reportUsage, usageFromAnthropic, type LLMPurpose, type UsageSink } from "./usage.ts";
import {
  PROVIDER_MODELS,
  defaultModelSettings,
  settingsFor,
  type ModelSettings,
} from "./modelSettings.ts";

// The default model for this provider (spec.md §3). Provider itself is chosen via LLM_PROVIDER —
// see factory.ts. No reasoning effort is ever sent here: modelSettings.ts refuses one for this
// provider at startup.
export const PLANNER_MODEL = PROVIDER_MODELS.anthropic.defaultModel;

// Headroom for any preamble the model writes before the tool_use block (§3a). A cap the
// model does not reach costs nothing — raising it does not cost more unless the model actually
// USES the extra room, which is exactly the case a truncated response means it needed to.
//
// Raised 4096 → 8192 at M17 live testing. A `plan` response is structurally bigger than a single
// tool call — several steps, each its own tool name, arguments object, and describe phrase — so
// the SAME "a cap the model does not reach costs nothing" reasoning that set 4096 originally
// argued for more headroom the moment the plan mechanism existed to be attempted. Confirmed live:
// every attempt at a 4-step chain (which the plan tool's own description already says not to
// exceed) was truncated before a complete `plan` tool_use block ever formed — never
// misclassified, always caught cleanly as `incomplete` (see the stop_reason check below), but
// never reaching `validatePlan`'s own step-cap refusal either, which left that refusal path
// provably safe from fixtures but genuinely unexercised by a real model. Whether 8192 is enough
// headroom is itself a live-only fact — request shaping, not classification, per CLAUDE.md — so
// this number is a considered raise, not a proven-sufficient one; re-test live before trusting it.
const CHOOSE_MAX_TOKENS = 8192;

// Real LLM client. The planner and handlers only see the LLMClient interface, so tests
// swap in a fake with no network/API key.
export class AnthropicLLMClient implements LLMClient {
  private readonly apiKey: string | undefined;
  private client: Anthropic | null = null;

  // Told what each call used, after its response is read (core/llm/usage.ts).
  private readonly onUsage: UsageSink | undefined;

  // Which model answers each kind of call (core/llm/modelSettings.ts).
  private readonly settings: ModelSettings;

  constructor(
    apiKey: string | undefined = process.env["ANTHROPIC_API_KEY"],
    onUsage?: UsageSink,
    settings: ModelSettings = defaultModelSettings("anthropic"),
  ) {
    // Read (but never log) the key. Missing key is surfaced later as a friendly error
    // inside chooseTool/complete, so the app doesn't crash at startup (spec.md §10).
    this.apiKey = apiKey;
    this.onUsage = onUsage;
    this.settings = settings;
  }

  private getClient(): Anthropic {
    if (!this.apiKey) {
      throw new Error(
        "No Anthropic API key is set — ANTHROPIC_API_KEY in .env (Anthropic is available when running from source).",
      );
    }
    if (!this.client) {
      this.client = new Anthropic({ apiKey: this.apiKey });
    }
    return this.client;
  }

  async chooseTool(
    instruction: string,
    context: CapturedContext,
    tools: ToolSchema[],
    previousTurn: ActionLogEntry | null,
    purpose: LLMPurpose = "planning",
    earlierTurns: readonly ActionLogEntry[] = [],
  ): Promise<ToolChoice> {
    const { model } = settingsFor(this.settings, purpose);
    const response = await this.getClient().messages.create({
      model,
      max_tokens: CHOOSE_MAX_TOKENS,
      system: CHOOSE_SYSTEM,
      // The registry's tools, plus the `plan` meta-tool (M17). Appended HERE rather than in the
      // registry because it has no handler and no risk tier — keeping it out of `registry` is
      // what stops `plan` ever resolving as a step inside a plan.
      tools: [...tools, planToolFor(tools)].map((t) => ({
        name: t.name,
        description: t.description,
        // Adapt the vendor-neutral JSONSchema to the SDK's InputSchema at this boundary.
        input_schema: t.inputSchema as unknown as Anthropic.Tool.InputSchema,
      })),
      tool_choice: {
        type: "auto",
        // Ask the API not to hand back more than one tool_use block at all. A model that
        // decides several things at once should use `plan`, not native parallel tool use — and
        // this is a request-level ask, not a guarantee (a model can still name a bogus tool
        // INSIDE a `plan` step, which `core/chain.ts`'s `validatePlan` already catches). The
        // `classifyToolCalls` check below is what actually enforces the contract regardless of
        // whether the API honours this flag.
        disable_parallel_tool_use: true,
      },
      // M36: with the screenshot attached when the context has one.
      messages: [
        { role: "user", content: anthropicUserContent(renderRequest(instruction, context, previousTurn, undefined, undefined, earlierTurns), context.screen) },
      ],
    });
    reportUsage(this.onUsage, usageFromAnthropic(purpose, model, response.usage));

    // M17 LIVE-TESTING BUG, FIXED: this used to `return` on the FIRST tool_use block found,
    // silently discarding any further blocks in the same response. A model that answered with a
    // real tool call ALONGSIDE something else — a hallucinated wrapper, or a genuine second
    // parallel call `disable_parallel_tool_use` didn't prevent — had the extra call vanish with
    // no refusal, no narration, no log line: the first tool ran, and the run just ended. See
    // core/llm/toolChoice.ts for the fix and why it lives there rather than here.
    const toolUseBlocks = response.content.filter(
      (block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use",
    );
    const classified = classifyToolCalls(
      toolUseBlocks.map((block) => ({ name: block.name, input: block.input ?? {} })),
    );
    if (classified !== null) return classified;

    // Truncated before it got to a tool_use block — a budget failure, not a decision.
    // Same distinction as the OpenAI client; the planner treats both identically.
    if (response.stop_reason === "max_tokens") {
      return {
        kind: "incomplete",
        reason: `the model hit its ${CHOOSE_MAX_TOKENS}-token limit before choosing a tool`,
      };
    }

    return { kind: "none", text: joinText(response.content) };
  }

  async complete(
    system: string,
    user: string,
    purpose: LLMPurpose = "complete",
    image?: Screenshot | null,
  ): Promise<string> {
    const { model } = settingsFor(this.settings, purpose);
    const response = await this.getClient().messages.create({
      model,
      max_tokens: 4096,
      system,
      messages: [{ role: "user", content: anthropicUserContent(user, image) }],
    });
    reportUsage(this.onUsage, usageFromAnthropic(purpose, model, response.usage));
    return joinText(response.content);
  }
}

// Concatenate all text blocks of a response into a single string.
function joinText(content: Anthropic.Messages.ContentBlock[]): string {
  return content
    .filter((block): block is Anthropic.Messages.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
}
