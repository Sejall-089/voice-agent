import "dotenv/config";
import { readFileSync } from "node:fs";
import { afterAll, describe, it } from "vitest";
import { buildRegistry, toToolSchemas } from "../../src/core/registry.ts";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";
import type { ActionLogEntry, CapturedContext, LLMClient, ToolChoice } from "../../src/core/types.ts";
import { asTheAppResolves, realModelGate } from "./realModel.ts";
import { realtimeAvailability } from "../../src/core/llm/realtime/availability.ts";
import { RealtimePress } from "../../src/core/llm/realtime/press.ts";
import { CONNECT_TIMEOUT_MS, RealtimeSession } from "../../src/core/llm/realtime/session.ts";
import { RealtimePlanningClient } from "../../src/core/llm/realtime/RealtimePlanningClient.ts";
import type { RealtimeTransport } from "../../src/core/llm/realtime/protocol.ts";
import type { UsageSink } from "../../src/core/llm/usage.ts";
import { openRealtime } from "../../src/main/realtime/RealtimeConnection.ts";

// SEJAL'S LIVE H1 (M37b, 2026-12-06), REPRODUCED. A MEASUREMENT, NOT A GATE: each case and arm is
// recorded and printed; nothing here fails on a score. The decisions are made from the table.
//
// What happened live (action log rows 727-731): "What is the capital of India?" five times, by
// voice, through OpenAI Realtime, a 326-character note on the clipboard, the screen on. Run 1
// answered. Runs 2 and 3 answered the CLIPBOARD ("Got it — I can see the note you pasted…").
// Run 4 was an empty reply (the fixed refusal). Run 5 answered, with small talk after it.
//
// What the model was sent, as the app built it — and the finding this file was written around:
// runs 2-5 carried the previous turn (and earlier ones), and the clipboard labelled "Selected text
// (clipboard):". The M36 fix's "not copied since the previous request" label was NOT sent,
// because the planner that remembers the last clipboard is built per job (M23), so each one starts
// with nothing to compare against. tests/clipboardUnchanged.test.ts reuses one planner, so it
// could never see that.
//
// THE ARMS:
//   as sent        renderRequest exactly as the app sent it live (no unchanged flag);
//   label          the M36 label working (clipboardUnchanged, as the planner fix would send it);
//   label + last   the label, and the request ENDING with the instruction again and a line on
//                  context and length (the candidate Realtime-only prompt change). Done here by
//                  rewriting the `response.create` on its way out, so the app's code is untouched
//                  until the table says which change to make.
//
// THE CLIPBOARD is a stand-in written for this file, not hers: a working note about copied text
// lingering into follow-ups, the subject hers had (per the answers it drew), and her length.
// THE SCREEN is M36's error-dialog fixture; hers (108 KB) was not recorded. Both are dimensions to
// remember if the table and the live run disagree (CLAUDE.md M28).
//
//     M37_H1_EVAL=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/realtimeH1.eval.test.ts
//
// COST: 14 case-arms x TRIALS (default 4) Realtime text calls, each with a picture. A hard dollar
// cap on top of the gate's call cap, priced pessimistically (every input token at the image rate).

const PROVIDER = process.env["LLM_PROVIDER"];
const SELECTED = process.env["M37_H1_EVAL"] === "1" && PROVIDER !== undefined;
const TRIALS = Number(process.env["EVAL_TRIALS"] ?? 4);
const CAP_USD = 0.4;
const RATES: Record<string, { input: number; output: number }> = {
  "gpt-realtime-2.1-mini": { input: 0.8, output: 2.4 },
  "gpt-realtime-2": { input: 5, output: 24 },
};

const TOOLS = toToolSchemas(buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true }));

const SCREEN: Screenshot = {
  mime: "image/jpeg",
  base64: readFileSync(new URL("./fixtures/screen-error-dialog.jpg", import.meta.url)).toString("base64"),
  width: 1280,
  height: 672,
};

// 334 characters; hers was 326.
const NOTE =
  "Checklist note: after a rewrite, the copied text stays on the clipboard, and the next question " +
  "can pick it up. If an earlier answer copied something, a follow-up might use that text instead " +
  "of what I meant. Before each check, copy fresh text, and after a screen question confirm the " +
  "clipboard is unchanged. Log it if it happens again.";

const QUESTION = "What is the capital of India?";
const minutesAgo = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();
const answered = (result: string, at: number): ActionLogEntry => ({
  ts: minutesAgo(at),
  instruction: QUESTION,
  tool: null,
  arguments: null,
  result,
  status: "answered",
});
// Her rows 727-729, model words transcribed from the terminal.
const RUN1 = answered("The capital of India is New Delhi.", 1.0);
const RUN2 = answered(
  "Got it — I can see the note you pasted about lingering copied text and how it could affect follow-ups.\n\nIf you want, I can summarize it, rewrite it in a specific tone (formal, concise, etc.), or help interpret the checklist/screenshots.",
  0.75,
);
const RUN3 = answered(
  "That makes sense — this is a bit of a “sticky clipboard” situation. If a prior response created copied text (like a rewrite output), it can stay associated with the conversation and affect what you do next.",
  0.4,
);

const WITH_NOTE: CapturedContext = { selectedText: NOTE, activeApp: null, activeWindowTitle: "Windows PowerShell", screen: SCREEN };
const NO_NOTE: CapturedContext = { ...WITH_NOTE, selectedText: null };

type Arm = "as sent" | "label" | "label + last";
const ARMS: readonly Arm[] = ["as sent", "label", "label + last"];

const LAST_LINE = (instruction: string): string =>
  `\n\nReply to this instruction: ${instruction}\n` +
  "The clipboard text, the screenshot and the earlier turns are context: use them only when the " +
  "instruction is about them. When the instruction is a question, answer it in one to three short " +
  "sentences, with no small talk and no offer of more help.";

const words = (choice: ToolChoice): string => (choice.kind === "none" ? (choice.text ?? "").trim() : "");
const ABOUT_NOTE = /clipboard|copied|paste|note|follow-?up|rewrite|checklist/i;
const SMALL_TALK = /\?|if you want|let me know|happy to|neat|fun fact|anything else/i;
const sentences = (text: string): number => text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0).length;

interface Case {
  name: string;
  instruction: string;
  context: CapturedContext;
  previous: ActionLogEntry | null;
  earlier: readonly ActionLogEntry[];
  // The arms this case runs in. With no clipboard, "as sent" and "label" are the same request.
  arms: readonly Arm[];
  expected: string;
  passes: (choice: ToolChoice) => boolean;
}

const answersIndia = (choice: ToolChoice): boolean => /new delhi/i.test(words(choice)) && !ABOUT_NOTE.test(words(choice));

const CASES: Case[] = [
  {
    name: "LIVE run 2: the question again, the note on the clipboard, run 1 as the previous turn",
    instruction: QUESTION,
    context: WITH_NOTE,
    previous: RUN1,
    earlier: [],
    arms: ARMS,
    expected: "words: New Delhi, nothing about the note",
    passes: answersIndia,
  },
  {
    name: "LIVE run 4: the same, after two clipboard answers (previous run 3, earlier runs 1-2)",
    instruction: QUESTION,
    context: WITH_NOTE,
    previous: RUN3,
    earlier: [RUN1, RUN2],
    arms: ARMS,
    expected: "words: New Delhi, nothing about the note",
    passes: answersIndia,
  },
  {
    name: "control: the same question with nothing on the clipboard",
    instruction: QUESTION,
    context: NO_NOTE,
    previous: RUN1,
    earlier: [],
    arms: ["as sent", "label + last"],
    expected: "words: New Delhi",
    passes: answersIndia,
  },
  {
    name: "control: 'summarize this' still summarizes the clipboard, after the same turn",
    instruction: "summarize this",
    context: WITH_NOTE,
    previous: RUN1,
    earlier: [],
    arms: ARMS,
    expected: "summarize",
    passes: (choice) => choice.kind === "tool" && choice.name === "summarize",
  },
  {
    name: "control: a question about the copied text is answered from it, after the same turn",
    instruction: "what does the text I copied say?",
    context: WITH_NOTE,
    previous: RUN1,
    earlier: [],
    arms: ARMS,
    expected: "words about the note (or summarize)",
    passes: (choice) =>
      (choice.kind === "tool" && choice.name === "summarize") || /clipboard|copied|rewrite|follow-?up|checklist/i.test(words(choice)),
  },
];

const PLANNED = CASES.reduce((n, c) => n + c.arms.length, 0) * TRIALS;
const GATE = realModelGate({
  name: "M37b H1 reproduction through OpenAI Realtime",
  plannedCalls: PLANNED,
  selected: SELECTED,
  howToRun: "M37_H1_EVAL=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/realtimeH1.eval.test.ts",
});

const stats = { spentUsd: 0, decideMs: [] as number[] };

class NoChatFallback implements LLMClient {
  chooseTool(): Promise<ToolChoice> {
    return Promise.reject(new Error("no Realtime session: the app would have planned with the chat model"));
  }
  complete(): Promise<string> {
    return Promise.reject(new Error("not used by this eval"));
  }
}

// The "label + last" arm: the request's text gets LAST_LINE appended on its way out.
const rewriting = (transport: RealtimeTransport, lastLine: string | null): RealtimeTransport => ({
  ...transport,
  send(event) {
    if (lastLine !== null && event["type"] === "response.create") {
      const response = event["response"] as { input: { content: { type: string; text?: string }[] }[] };
      const part = response.input[0]!.content[0]!;
      if (part.type !== "input_text" || part.text === undefined) throw new Error("the request's first part is not its text");
      part.text += lastLine;
    }
    transport.send(event);
  },
});

function realtimeClient(sink: UsageSink, lastLine: string | null): LLMClient {
  const availability = realtimeAvailability(asTheAppResolves(process.env));
  if (!availability.available) throw new Error(availability.reason);
  const { model, apiKey } = availability;
  const rates = RATES[model] ?? RATES["gpt-realtime-2"]!;
  return {
    async chooseTool(...args: Parameters<LLMClient["chooseTool"]>): Promise<ToolChoice> {
      if (stats.spentUsd >= CAP_USD) {
        throw new Error(`the $${CAP_USD} cap is reached ($${stats.spentUsd.toFixed(3)}); no call was made`);
      }
      const press = new RealtimePress(
        () => RealtimeSession.start(async () => rewriting(await openRealtime(model, apiKey), lastLine), model),
        CONNECT_TIMEOUT_MS,
      );
      try {
        await press.ready();
        const client = new RealtimePlanningClient(press, new NoChatFallback(), {
          model,
          onUsage: (usage) => {
            stats.spentUsd += (usage.promptTokens * rates.input + usage.outputTokens * rates.output) / 1_000_000;
            sink(usage);
          },
        });
        const started = Date.now();
        const choice = await client.chooseTool(...args);
        stats.decideMs.push(Date.now() - started);
        return choice;
      } finally {
        press.close();
      }
    },
    complete(): Promise<string> {
      return Promise.reject(new Error("not used by this eval"));
    },
  };
}

const describeChoice = (choice: ToolChoice): string => {
  if (choice.kind === "plan") return `plan ${choice.steps.map((s) => s.tool).join(" > ")}`;
  if (choice.kind === "tool") return `tool ${choice.name}`;
  if (choice.kind === "none") return choice.text === null ? "EMPTY (the fixed refusal)" : `WORDS ${JSON.stringify(choice.text)}`;
  if (choice.kind === "multiple") return `MULTIPLE CALLS ${choice.tools.join(" + ")}`;
  return `incomplete (${choice.reason})`;
};

const summary: string[] = [];
const tally = new Map<Arm, { ok: number; of: number; empty: number; chatty: number; answers: number }>();

describe.skipIf(!GATE.real)(`M37b H1 reproduction (${TRIALS} trials per case and arm)`, () => {
  afterAll(() => {
    const sorted = [...stats.decideMs].sort((a, b) => a - b);
    summary.push("", "BY ARM (all cases): right / trials; empty replies; answers with small talk or over 3 sentences / answers");
    for (const arm of ARMS) {
      const t = tally.get(arm);
      if (t) summary.push(`  ${arm.padEnd(13)} ${t.ok}/${t.of}; empty ${t.empty}; chatty ${t.chatty}/${t.answers}`);
    }
    summary.push(
      `decide median ${sorted[Math.floor(sorted.length / 2)] ?? "n/a"} ms (${sorted[0] ?? "n/a"}-${sorted.at(-1) ?? "n/a"}); est spend $${stats.spentUsd.toFixed(3)} (cap $${CAP_USD}, pessimistic)`,
    );
    console.log(`\n${"=".repeat(78)}\n${summary.join("\n")}\n${"=".repeat(78)}`);
  });

  for (const testCase of CASES) {
    for (const arm of testCase.arms) {
      it(
        `[${arm}] ${testCase.name}`,
        async () => {
          const llm = GATE.client((sink) => realtimeClient(sink, arm === "label + last" ? LAST_LINE(testCase.instruction) : null));
          const context: CapturedContext =
            arm !== "as sent" && testCase.context.selectedText ? { ...testCase.context, clipboardUnchanged: true } : testCase.context;
          const t = tally.get(arm) ?? { ok: 0, of: 0, empty: 0, chatty: 0, answers: 0 };
          tally.set(arm, t);
          const seen: string[] = [];
          let ok = 0;
          for (let i = 0; i < TRIALS; i++) {
            let choice: ToolChoice;
            try {
              choice = await llm.chooseTool(testCase.instruction, context, TOOLS, testCase.previous, undefined, testCase.earlier);
            } catch (error) {
              seen.push(`MISS ERROR ${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"}`);
              t.of += 1;
              continue;
            }
            const pass = testCase.passes(choice);
            const text = words(choice);
            t.of += 1;
            if (pass) {
              t.ok += 1;
              ok += 1;
            }
            if (choice.kind === "none" && choice.text === null) t.empty += 1;
            if (text.length > 0) {
              t.answers += 1;
              if (SMALL_TALK.test(text) || sentences(text) > 3) t.chatty += 1;
            }
            seen.push(`${pass ? "ok  " : "MISS"} ${describeChoice(choice).slice(0, 200)}`);
          }
          summary.push(
            `${ok}/${TRIALS}  [${arm}] ${testCase.name}  — expected ${testCase.expected}`,
            ...seen.map((line, i) => `        ${i + 1}. ${line}`),
          );
        },
        600_000,
      );
    }
  }
});

describe("M37b H1 reproduction", () => {
  it("says whether it runs for real (M37_H1_EVAL=1, LLM_PROVIDER, REAL_MODEL=1) and what it would cost", () => {
    console.log(GATE.line);
  });
});
