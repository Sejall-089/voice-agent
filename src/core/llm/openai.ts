import OpenAI from "openai";
import type {
  ActionLogEntry,
  CapturedContext,
  LLMClient,
  ToolChoice,
  ToolSchema,
  WebSearchSurface,
} from "../types.ts";
import { ownKey, type CredentialSource, type OpenAICredentials } from "../credentials.ts";
import { CHOOSE_SYSTEM, renderRequest } from "./prompt.ts";
import { openAiUserContent, type ImageDetail } from "./userContent.ts";
import type { Screenshot } from "../screen/screenshot.ts";
import { planToolFor } from "./plan.ts";
import { TASK_SYSTEM } from "../task/request.ts";
import type { TaskModel, TaskModelReply } from "../task/types.ts";
import { OpenAIWebSearch, type SearchCall, type SearchLocation } from "./openaiSearch.ts";
import { classifyToolCalls, decodeArgumentStrings, type RawToolCall } from "./toolChoice.ts";
import { reportUsage, usageFromOpenAI, type LLMPurpose, type UsageSink } from "./usage.ts";
import {
  PROVIDER_MODELS,
  defaultModelSettings,
  settingsFor,
  type ModelSettings,
} from "./modelSettings.ts";

// The default model for this provider (spec.md §3). Provider itself is chosen via LLM_PROVIDER —
// see factory.ts; a different model or a reasoning effort per kind of call via modelSettings.ts.
export const PLANNER_MODEL = PROVIDER_MODELS.openai.defaultModel;

// Reasoning tokens come out of the same allowance as the tool call itself (§3a).
//
// Raised 4096 → 8192 at M17 live testing. A reasoning model's reasoning tokens are the primary pressure on
// this budget, and a `plan` response asks for materially more of them than a single tool call:
// the model has to decide WHETHER to chain at all against a prompt deliberately weighted toward
// not doing so, then work out step order, then keep to the plan tool's own stated 3-step cap —
// on top of a structurally bigger JSON output (several steps, each its own tool/arguments/
// describe). Confirmed live: six varied attempts at a 4-step chain (already over that cap) all
// exhausted the budget before a complete `plan` tool call ever formed. Never misclassified —
// `finish_reason === "length"` still catches it cleanly as `incomplete`, the same distinct
// outcome the original M9 budget fix produced — but `validatePlan`'s own step-cap refusal was
// never reached, which left that refusal path provably safe from fixtures but genuinely
// unexercised by a real model. Whether 8192 is enough headroom is itself a live-only fact —
// request shaping, not classification, per CLAUDE.md — so this is a considered raise, not a
// proven-sufficient one; re-test live before trusting it.
const CHOOSE_MAX_TOKENS = 8192;

// A reply that came back (HTTP 200) saying the request FAILED. The Responses API reports some
// failures this way and the SDK throws nothing, so without this a server error would read as "the
// model decided nothing". The provider's own message is never carried: only its short code, which
// is all the log prints (runInstruction.ts `describeFailure`).
export class OpenAIResponseFailed extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`OpenAI could not finish the request (${code})`);
    this.name = "OpenAIResponseFailed";
    this.code = code;
  }
}

// What a finished reply says, read from its `output` items. `cutOff` is why it stopped early, or
// null when it finished.
interface ReadReply {
  text: string | null;
  calls: { name: string; arguments: string }[];
  cutOff: string | null;
}

// Pure, and the only reader of the Responses API's shape. Throws on a reply that failed.
export function readReply(
  response: Pick<OpenAI.Responses.Response, "status" | "error" | "incomplete_details" | "output">,
): ReadReply {
  const { status } = response;
  // Only a reply that finished, or ran out of room, says anything. Failed, cancelled or a status
  // nobody expected throws, as Realtime's reader does (realtime/parseResponse.ts).
  if (status !== "completed" && status !== "incomplete") {
    throw new OpenAIResponseFailed(response.error?.code ?? status ?? "unknown");
  }
  const calls: ReadReply["calls"] = [];
  const spoken: { text: string; commentary: boolean }[] = [];
  for (const item of response.output) {
    if (item.type === "function_call") {
      calls.push({ name: item.name, arguments: item.arguments });
    } else if (item.type === "message") {
      const text = item.content.map((part) => (part.type === "output_text" ? part.text : "")).join("");
      spoken.push({ text, commentary: item.phase === "commentary" });
    }
  }
  // A message marked `commentary` is the model talking to itself on the way to its answer. It is
  // left out when there is an answer beside it, and is the answer only when it is all there is.
  const answer = spoken.some((m) => !m.commentary) ? spoken.filter((m) => !m.commentary) : spoken;
  const text = answer.map((m) => m.text).join("");
  return {
    text: text === "" ? null : text,
    calls,
    cutOff: status === "incomplete" ? (response.incomplete_details?.reason ?? "unknown") : null,
  };
}

// A streamed reply: `onText` hears the answer as it grows, and the finished response is returned, to be read like any other. A message marked
// `commentary` is not the answer (`readReply`) and is not heard. A stream that ends without its response failed, whatever text came first.
export async function readTextStream(
  events: AsyncIterable<OpenAI.Responses.ResponseStreamEvent>,
  onText: (soFar: string) => void,
): Promise<OpenAI.Responses.Response> {
  const commentary = new Set<number>();
  let soFar = "";
  for await (const event of events) {
    if (event.type === "response.output_item.added") {
      if (event.item.type === "message" && event.item.phase === "commentary") commentary.add(event.output_index);
    } else if (event.type === "response.output_text.delta") {
      if (commentary.has(event.output_index)) continue;
      soFar += event.delta;
      onText(soFar);
    } else if (event.type === "response.completed" || event.type === "response.incomplete" || event.type === "response.failed") {
      return event.response;
    } else if (event.type === "error") {
      throw new OpenAIResponseFailed(event.code ?? "error");
    }
  }
  throw new OpenAIResponseFailed("the answer stopped coming");
}

// Real LLM client. The planner and handlers only see the LLMClient interface, so tests
// swap in a fake with no network/API key.
//
// THE RESPONSES API, NOT CHAT COMPLETIONS (2026-12-14). OpenAI shut gpt-5 and gpt-5-mini down on
// 2026-12-11. Their replacement, gpt-6.1-terra, refuses tools on /v1/chat/completions unless its
// reasoning is switched off: "Function tools with reasoning_effort are not supported ... To use
// function tools, use /v1/responses". Both calls below go there, so there is one transport.
//
// `store: false` on every request: this API otherwise keeps each one for at least 30 days, and a
// request can hold the clipboard, an email and a screenshot.
// M44b. The cap on one task round's answer. A round is one tool call; reasoning spends from the same budget.
export const TASK_MAX_TOKENS = 4096;

// M44b. One task round's request body (the Responses API), built apart from the transport so it can be tested:
// the task system prompt, the round's request with the screenshot when there is one, the round's menu, and a tool
// call required. `store: false`, like every call this app makes.
export function taskRoundBody(
  fields: { model: string; reasoning?: { effort: NonNullable<OpenAI.ReasoningEffort> } },
  request: string,
  menu: readonly ToolSchema[],
  image: Screenshot | null,
  detail: ImageDetail,
): OpenAI.Responses.ResponseCreateParamsNonStreaming {
  return {
    ...fields,
    store: false,
    max_output_tokens: TASK_MAX_TOKENS,
    input: [
      { role: "system", content: TASK_SYSTEM },
      { role: "user", content: openAiUserContent(request, image, detail) },
    ],
    tools: menu.map((t) => ({
      type: "function" as const,
      name: t.name,
      description: t.description,
      parameters: t.inputSchema as unknown as Record<string, unknown>,
      strict: false,
    })),
    tool_choice: "required",
  };
}

// M44b. The reply as the engine reads it. Arguments that are not JSON come through as null (core/task/answer.ts
// calls that unreadable), never as a throw.
export function taskReplyFrom(reply: ReadReply): TaskModelReply {
  return {
    calls: reply.calls.map((call) => {
      let input: unknown = null;
      try {
        input = JSON.parse(call.arguments || "{}");
      } catch {
        input = null;
      }
      return { name: call.name, input };
    }),
    text: reply.text,
    cutOff: reply.cutOff,
  };
}

export class OpenAILLMClient implements LLMClient, TaskModel {
  private readonly credentials: CredentialSource;
  private client: { sdk: OpenAI; builtWith: OpenAICredentials } | null = null;

  // Told what each call used, after its response is read (core/llm/usage.ts). Optional, and
  // absent in every test that does not ask for it.
  private readonly onUsage: UsageSink | undefined;

  // Which model, at which effort, answers each kind of call. Defaults to what every call has
  // always sent: PLANNER_MODEL, and no effort field at all.
  private readonly settings: ModelSettings;

  constructor(
    // M42e. Where the key and address come from (core/credentials.ts). A bare key is a test's or a
    // script's: that key, at OpenAI's own address.
    credentials: CredentialSource | string | undefined = process.env["OPENAI_API_KEY"],
    onUsage?: UsageSink,
    settings: ModelSettings = defaultModelSettings("openai"),
    // The screenshot's detail when planning (core/llm/userContent.ts). Only the planning speed check
    // passes anything else; the app keeps "auto".
    private readonly planImageDetail: ImageDetail = "auto",
  ) {
    // Read (but never log) the key. Missing key is surfaced later as a friendly error
    // inside chooseTool/complete, so the app doesn't crash at startup (spec.md §10).
    this.credentials = typeof credentials === "object" ? credentials : { openai: () => ownKey(credentials) };
    this.onUsage = onUsage;
    this.settings = settings;
  }

  // The model and, ONLY when one is set, the effort. An unset effort is left out of the request
  // entirely rather than sent as null, so the default request is byte-for-byte what it was.
  private modelFields(purpose: LLMPurpose): {
    model: string;
    reasoning?: { effort: NonNullable<OpenAI.ReasoningEffort> };
  } {
    const { model, reasoningEffort } = settingsFor(this.settings, purpose);
    return reasoningEffort === null ? { model } : { model, reasoning: { effort: reasoningEffort } };
  }

  private getClient(): OpenAI {
    const now = this.credentials.openai();
    if (now.apiKey.length === 0) {
      throw new Error(
        "No OpenAI API key is set — add it in Settings (or OPENAI_API_KEY in .env when running from source).",
      );
    }
    const had = this.client?.builtWith;
    if (this.client === null || had?.apiKey !== now.apiKey || had.baseURL !== now.baseURL) {
      this.client = {
        sdk: new OpenAI({
          apiKey: now.apiKey,
          // Everything the library would otherwise read from Windows' environment by itself. Only this
          // app's settings decide where a request goes and whose account it is on, as for the key (M35).
          // logLevel: OPENAI_LOG=debug prints whole requests, the clipboard included.
          baseURL: now.baseURL,
          organization: null,
          project: null,
          adminAPIKey: null,
          logLevel: "warn",
        }),
        builtWith: now,
      };
    }
    return this.client.sdk;
  }

  async chooseTool(
    instruction: string,
    context: CapturedContext,
    tools: ToolSchema[],
    previousTurn: ActionLogEntry | null,
    purpose: LLMPurpose = "planning",
    earlierTurns: readonly ActionLogEntry[] = [],
  ): Promise<ToolChoice> {
    const fields = this.modelFields(purpose);
    const response = await this.getClient().responses.create({
      ...fields,
      store: false,
      // Headroom, not a target: this is a reasoning model and its reasoning tokens are
      // spent from THIS budget before any tool call is emitted. At 1024 a long reasoning
      // pass could consume the lot and return no tool call at all, which used to be
      // indistinguishable from the model declining. The model does not spend to fill a
      // cap, so raising it costs nothing on a normal run.
      max_output_tokens: CHOOSE_MAX_TOKENS,
      input: [
        { role: "system", content: CHOOSE_SYSTEM },
        // M36: with the screenshot attached when the context has one.
        { role: "user", content: openAiUserContent(renderRequest(instruction, context, previousTurn, undefined, undefined, earlierTurns), context.screen, this.planImageDetail) },
      ],
      // The registry's tools, plus the `plan` meta-tool (M17) — see the note in anthropic.ts
      // for why it is appended here and never added to the registry.
      tools: [...tools, planToolFor(tools)].map((t) => ({
        type: "function" as const,
        name: t.name,
        description: t.description,
        // Adapt the vendor-neutral JSONSchema to the SDK's function schema at this boundary.
        parameters: t.inputSchema as unknown as Record<string, unknown>,
        // Said out loud: left out, this API tries to make each schema strict, which would turn
        // every optional argument into a required one. The app's own validation is the check.
        strict: false,
      })),
      // `parallel_tool_calls` is NOT set to false. It never was here, and with several calls the
      // classification below refuses them by name and the planner asks once more (M17, M23), so
      // nothing is dropped. Turning it off is a change to measure, not one to slip in.
      tool_choice: "auto",
    });
    reportUsage(this.onUsage, usageFromOpenAI(purpose, fields.model, response.usage));

    const reply = readReply(response);

    // Cut off before it finished: the model ran out of budget rather than deciding anything.
    // Reported as its own outcome so the planner can say so honestly instead of claiming there is
    // no tool for the job. Checked BEFORE the calls: a reply that was cut short may hold half a
    // call, or one whole call of the several it was about to make, and running what happened to
    // arrive would drop the rest without a word. (Realtime's reader has the same order.)
    if (reply.cutOff !== null) {
      const reasoning = response.usage?.output_tokens_details?.reasoning_tokens;
      return {
        kind: "incomplete",
        reason:
          reply.cutOff === "max_output_tokens"
            ? `the model hit its ${CHOOSE_MAX_TOKENS}-token limit before choosing a tool` +
              (reasoning ? ` (${reasoning} spent on reasoning)` : "")
            : `the model was stopped before choosing a tool (${reply.cutOff})`,
      };
    }

    // M17 LIVE-TESTING BUG, FIXED: this used to read the first call only, silently dropping any
    // further ones in the same response. See core/llm/toolChoice.ts for the full account.
    // Decoding (and how a decoding FAILURE is handled, which differs by call name) lives in
    // `decodeArgumentStrings` since M37b, shared with the Realtime client.
    const calls: RawToolCall[] = decodeArgumentStrings(reply.calls);
    return classifyToolCalls(calls) ?? { kind: "none", text: reply.text };
  }

  async complete(
    system: string,
    user: string,
    purpose: LLMPurpose = "complete",
    image?: Screenshot | null,
    onText?: (soFar: string) => void,
  ): Promise<string> {
    const fields = this.modelFields(purpose);
    const body: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
      ...fields,
      store: false,
      max_output_tokens: 4096,
      input: [
        { role: "system", content: system },
        { role: "user", content: openAiUserContent(user, image) },
      ],
    };
    const responses = this.getClient().responses;
    // The same request either way. As a stream it ends with the same whole response, and that is what is read: the pieces are only for the voice.
    const response =
      onText === undefined ? await responses.create(body) : await readTextStream(await responses.create({ ...body, stream: true }), onText);
    reportUsage(this.onUsage, usageFromOpenAI(purpose, fields.model, response.usage));
    return (readReply(response).text ?? "").trim();
  }

  // M43a. Web search through this client: the same key, address, model settings (the task model) and
  // usage sink as every other call (core/llm/openaiSearch.ts).
  // M44b. One round of a task (core/task/engine.ts). Aborted by `signal` when the user stops the task.
  async nextTaskStep(
    request: string,
    menu: readonly ToolSchema[],
    signal: AbortSignal,
    image: Screenshot | null,
  ): Promise<TaskModelReply> {
    const fields = this.modelFields("task");
    const response = await this.getClient().responses.create(
      taskRoundBody(fields, request, menu, image, this.planImageDetail),
      { signal },
    );
    reportUsage(this.onUsage, usageFromOpenAI("task", fields.model, response.usage));
    return taskReplyFrom(readReply(response));
  }

  webSearch(location: () => SearchLocation): WebSearchSurface {
    return new OpenAIWebSearch({
      // Cast both ways: the body is built by `searchRequest` (tested field by field), and the reply is
      // read structurally by `readSearchReply`, so neither leans on the SDK's own types.
      call: async (body) =>
        (await this.getClient().responses.create(body as unknown as OpenAI.Responses.ResponseCreateParamsNonStreaming)) as unknown as Awaited<ReturnType<SearchCall>>,
      fields: () => this.modelFields("search"),
      location,
      ...(this.onUsage === undefined ? {} : { onUsage: this.onUsage }),
    });
  }
}
