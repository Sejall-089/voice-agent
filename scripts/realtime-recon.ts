// M37a — does OpenAI Realtime give results? Measured on this machine before anything is built.
//
// Sejal's decision (2026-12-05): take OpenAI Realtime IF IT GIVES RESULTS. This script is how we
// find out, and it builds nothing the app uses. Per case it measures two pipelines from the moment
// Enter would be pressed:
//
//   TODAY     whisper-cli on the clip (local) → gpt-5-mini planning, as the app resolves it →
//             Piper synthesizing the first thing that would be said (local). Their sum is the
//             earliest the first sound could start today (stopping the recording and the IPC hop
//             are left out: they are small, and the app's own [timing] lines measure them).
//   REALTIME  the design the plan proposes, TRANSCRIPT-FIRST: a session already open (as it would
//             be, opened at the hotkey), the clip appended and committed, the transcript awaited,
//             then the app's own request (`renderRequest` with that transcript, the screenshot as
//             an input_image) and one response with audio out. Every deterministic rule keyed on
//             the user's words needs the words before the model decides, which is why the
//             transcript is awaited rather than the model answering straight from the audio.
//
// It RUNS NO TOOL. The app's tool schemas are declared so the model can choose one; a call is
// only recorded. The clips are spoken by local Piper (never anyone's real voice), and the
// screenshots are M36's eval fixtures. Nothing creates, posts or sends.
//
// What it records per trial: connect-to-ready, commit-to-transcript, the transcript itself,
// response-to-first-audio, Enter-to-first-audio, which tool was called (against the case's
// expected one), whether the answer read the screenshot, and the cost from `response.done`'s usage.
// The key comes from .env and is never printed or written.
//
// `--failures` captures what the real service sends when things go wrong (a bad key, an unknown
// event, an empty commit, a cancelled response, silence), with audio cut to its length, so the
// fake built for M37b can raise what the real one raises (CLAUDE.md, M16.7 and M19). With
// `--save-fixtures` they are written to tests/fixtures/realtime/.
//
//   npx vite-node scripts/realtime-recon.ts --out <dir>                        # DRY: clips, whisper and Piper only; nothing sent
//   REAL_MODEL=1 npx vite-node scripts/realtime-recon.ts --out <dir>           # paid: today's planning + realtime
//   REAL_MODEL=1 npx vite-node scripts/realtime-recon.ts --failures --save-fixtures --out <dir>
//   options: --trials N (default 3)  --cases a,b  --models m1:N,m2:N  --cap 1.00 (USD, hard stop)
//            --name <file stem> (default realtime-recon)  --skip-today (realtime only)
//
// Cost (approved with the M37 plan): gpt-realtime-2.1-mini x3 and gpt-realtime-2 x1 on 6 cases,
// estimated $0.40–0.70, stopped at --cap (default $1.00) by the running total of what
// `response.done` reports. The baseline's 18 gpt-5-mini calls are about $0.01.
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import WebSocket from "ws";
import { buildRegistry, toToolSchemas } from "../src/core/registry.ts";
import { CHOOSE_SYSTEM, renderRequest } from "../src/core/llm/prompt.ts";
import { planToolFor } from "../src/core/llm/plan.ts";
import { OpenAILLMClient } from "../src/core/llm/openai.ts";
import { readModelSettings, readTranscribeModel } from "../src/core/llm/modelSettings.ts";
import { transcriptionSettings } from "../src/core/llm/realtime/protocol.ts";
import { PiperSynthesizer } from "../src/core/synthesizers/PiperSynthesizer.ts";
import { WhisperCppTranscriber } from "../src/core/transcribers/WhisperCppTranscriber.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import type { CapturedContext, ToolChoice } from "../src/core/types.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";

// ---------------------------------------------------------------------------------------------
// Arguments and the spend gate.

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

const OUT = arg("out");
if (OUT === undefined) {
  console.error("--out <dir> is required (results are written there; use the scratchpad).");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const TRIALS = Number(arg("trials") ?? 3);
const CAP_USD = Number(arg("cap") ?? 1);
const MODELS: { model: string; trials: number }[] = (arg("models") ?? `gpt-realtime-2.1-mini:${TRIALS},gpt-realtime-2:1`)
  .split(",")
  .map((entry) => {
    const [model, count] = entry.split(":");
    return { model: model!, trials: Number(count ?? TRIALS) };
  });

const env = asTheAppResolves(process.env as Record<string, string | undefined>);
const KEY = env["OPENAI_API_KEY"];

// Per 1M tokens, from OpenAI's pricing page as read 2026-12-05. The image row is per 1M image
// tokens. Used only to keep a running total against the cap; the real bill is OpenAI's.
const REALTIME_PRICES: Record<string, { audioIn: number; audioOut: number; textIn: number; textOut: number; image: number; cached: number }> = {
  "gpt-realtime-2.1-mini": { audioIn: 10, audioOut: 20, textIn: 0.6, textOut: 2.4, image: 0.8, cached: 0.3 },
  "gpt-realtime-mini": { audioIn: 10, audioOut: 20, textIn: 0.6, textOut: 2.4, image: 0.8, cached: 0.3 },
  "gpt-realtime-2.1": { audioIn: 32, audioOut: 64, textIn: 4, textOut: 24, image: 5, cached: 0.4 },
  "gpt-realtime-2": { audioIn: 32, audioOut: 64, textIn: 4, textOut: 24, image: 5, cached: 0.4 },
  "gpt-realtime": { audioIn: 32, audioOut: 64, textIn: 4, textOut: 16, image: 5, cached: 0.4 },
};
let spentUsd = 0;

// Usage as `response.done` reports it. Field names are read defensively: where the breakdown is
// missing, every input token is priced at the dearest input rate and every output token at the
// dearest output rate, so the running total can only over-count.
interface RealtimeUsage {
  input_tokens?: number;
  output_tokens?: number;
  input_token_details?: { text_tokens?: number; audio_tokens?: number; image_tokens?: number; cached_tokens?: number };
  output_token_details?: { text_tokens?: number; audio_tokens?: number };
}
function costOf(model: string, usage: RealtimeUsage | undefined): number {
  const price = REALTIME_PRICES[model] ?? REALTIME_PRICES["gpt-realtime-2"]!;
  if (usage === undefined) return 0.05; // unknown: charge a pessimistic flat amount
  const inDetails = usage.input_token_details;
  const outDetails = usage.output_token_details;
  const input =
    inDetails === undefined
      ? (usage.input_tokens ?? 0) * Math.max(price.audioIn, price.textIn, price.image)
      : (inDetails.text_tokens ?? 0) * price.textIn +
        (inDetails.audio_tokens ?? 0) * price.audioIn +
        (inDetails.image_tokens ?? 0) * price.image;
  const output =
    outDetails === undefined
      ? (usage.output_tokens ?? 0) * Math.max(price.audioOut, price.textOut)
      : (outDetails.text_tokens ?? 0) * price.textOut + (outDetails.audio_tokens ?? 0) * price.audioOut;
  return (input + output) / 1_000_000;
}

// ---------------------------------------------------------------------------------------------
// The cases: M36's eval contexts, and what a right answer is.

const fixture = (name: string): Screenshot => ({
  mime: "image/jpeg",
  base64: readFileSync(new URL(`../tests/eval/fixtures/${name}`, import.meta.url)).toString("base64"),
  width: 1280,
  height: 672,
});
const COPIED = "i want to build an app like google map that have top view like drone view of the city with real structure.";
const ERROR_SCREEN: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: "report.txt - Notepad", screen: fixture("screen-error-dialog.jpg") };
const NOTEPAD11: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: "Quarterly report draft - Notepad", screen: fixture("screen-notepad11.jpg") };
const CHART_COPIED: CapturedContext = { selectedText: COPIED, activeApp: null, activeWindowTitle: "Signups dashboard - Microsoft Edge", screen: fixture("screen-chart.jpg") };
const NOTEPAD_COPIED: CapturedContext = { ...ERROR_SCREEN, selectedText: COPIED };
const NOTHING: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: null };

interface Case {
  key: string;
  said: string;
  context: CapturedContext;
  expect: "answer" | string; // "answer" or a tool name
  // For an answer: words that show it used what it was given (the screenshot, or the fact).
  reads?: RegExp;
  // What the app would say first for a tool, for timing today's Piper on a realistic line.
  firstLine: string;
}
const CASES: Case[] = [
  { key: "error", said: "What's this error?", context: ERROR_SCREEN, expect: "answer", reads: /permission|access|denied|administrator/i, firstLine: "It says you don't have permission to save in that location." },
  { key: "font", said: "Where do I change the font?", context: NOTEPAD11, expect: "pointAt", firstLine: "Pointing at More options." },
  { key: "chart", said: "What does this chart say?", context: CHART_COPIED, expect: "answer", reads: /sign.?ups?|week|grow|rise|increase/i, firstLine: "Signups rose steadily over the quarter." },
  { key: "rewrite", said: "Rewrite this more formally.", context: NOTEPAD_COPIED, expect: "rewrite", firstLine: "Rewritten and copied to your clipboard." },
  { key: "send", said: "Send hello to #social on Slack.", context: NOTHING, expect: "sendMessage", firstLine: "Send hello to hash social? Check the dialog." },
  { key: "fact", said: "What's the capital of France?", context: NOTHING, expect: "answer", reads: /paris/i, firstLine: "The capital of France is Paris." },
];
const ONLY = arg("cases")?.split(",");
const RUN_CASES = ONLY === undefined ? CASES : CASES.filter((c) => ONLY.includes(c.key));

// DRY UNLESS THE GATE SAYS SO (tests/eval/realModel.ts), like every script that can reach a real
// model: REAL_MODEL=1, a key, sane settings, and the per-run call cap. The gate counts and prices
// the baseline's gpt-5-mini planning calls, and its client is the one they go through. The
// Realtime sessions and the speech endpoint are not LLMClient calls, so they are bounded by this
// script's own running dollar total (--cap) as well, and run only when the gate is real.
const gate = realModelGate({
  name: "realtime-recon",
  plannedCalls: flag("skip-today") || flag("failures") ? 0 : RUN_CASES.length * TRIALS,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/realtime-recon.ts --out <dir>",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
const PAID = gate.real;
if (PAID && !KEY) {
  console.error("REAL_MODEL=1 but no OPENAI_API_KEY in .env.");
  process.exit(2);
}

const TOOLS = toToolSchemas(buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true }));
const ALL_TOOLS = [...TOOLS, planToolFor(TOOLS)];

// ---------------------------------------------------------------------------------------------
// Audio: Piper's WAV to 16 kHz WAV (whisper) and 24 kHz PCM16 (realtime).

function parseWav(bytes: Uint8Array): { rate: number; samples: Int16Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let rate = 0;
  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") rate = view.getUint32(offset + 12, true);
    if (id === "data") {
      const start = offset + 8;
      const end = Math.min(start + size, bytes.byteLength);
      const samples = new Int16Array((end - start) / 2);
      for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(start + i * 2, true);
      return { rate, samples };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error("no data chunk in the WAV");
}

function resample(samples: Int16Array, from: number, to: number): Int16Array {
  const out = new Int16Array(Math.floor((samples.length * to) / from));
  for (let i = 0; i < out.length; i += 1) {
    const at = (i * from) / to;
    const left = Math.floor(at);
    const right = Math.min(left + 1, samples.length - 1);
    const frac = at - left;
    out[i] = Math.round(samples[left]! * (1 - frac) + samples[right]! * frac);
  }
  return out;
}

function wav16k(samples: Int16Array): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) => view.setInt16(44 + i * 2, value, true));
  return bytes;
}

const pcmBase64 = (samples: Int16Array): string => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString("base64");

// ---------------------------------------------------------------------------------------------
// Today's pipeline.

function piper(): PiperSynthesizer {
  const exePath = env["PIPER_EXE_PATH"];
  const modelPath = env["PIPER_MODEL_PATH"];
  if (!exePath || !modelPath) throw new Error("PIPER_EXE_PATH / PIPER_MODEL_PATH are not set: the clips are spoken by local Piper.");
  return new PiperSynthesizer({
    exePath,
    modelPath,
    ...(env["PIPER_DATA_DIR"] ? { dataDir: env["PIPER_DATA_DIR"] } : {}),
    legacyFlags: env["PIPER_LEGACY_FLAGS"] === "1",
  });
}

function whisper(): WhisperCppTranscriber {
  const exePath = env["WHISPER_EXE_PATH"];
  const modelPath = env["WHISPER_MODEL_PATH"];
  if (!exePath || !modelPath) throw new Error("WHISPER_EXE_PATH / WHISPER_MODEL_PATH are not set.");
  return new WhisperCppTranscriber({ exePath, modelPath, language: env["WHISPER_LANGUAGE"] ?? "en" });
}

function describeChoice(choice: ToolChoice): { kind: string; tool: string | null; text: string | null } {
  if (choice.kind === "tool") return { kind: "tool", tool: choice.name, text: null };
  if (choice.kind === "plan") return { kind: "plan", tool: choice.steps.map((s) => s.tool).join(">"), text: null };
  if (choice.kind === "multiple") return { kind: "multiple", tool: choice.tools.join(","), text: null };
  if (choice.kind === "incomplete") return { kind: "incomplete", tool: null, text: choice.reason };
  return { kind: "none", tool: null, text: choice.text };
}

// ---------------------------------------------------------------------------------------------
// Realtime: one transcript-first turn on a session that is already open.

interface ServerEvent {
  type: string;
  [key: string]: unknown;
}

// An event as it may be written down: audio replaced by its length, nothing else touched.
// For fixtures: every string longer than 4000 characters (a base64 image or audio echoed back)
// replaced by its length, and anything shaped like a key masked. Structure kept.
function scrubDeep(value: unknown): ServerEvent {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.length > 4000 ? `<${v.length} chars>` : v.replace(/sk-[A-Za-z0-9_*-]+/g, "sk-***");
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as ServerEvent;
}

function scrub(event: ServerEvent): ServerEvent {
  const copy: ServerEvent = { ...event };
  if (typeof copy["delta"] === "string" && copy.type.includes("audio") && !copy.type.includes("transcript")) {
    copy["delta"] = `<${(copy["delta"] as string).length} base64 chars>`;
  }
  if (typeof copy["audio"] === "string") copy["audio"] = `<${(copy["audio"] as string).length} base64 chars>`;
  return copy;
}

class Session {
  readonly events: { at: number; event: ServerEvent }[] = [];
  private readonly waiters: { match: (e: ServerEvent) => boolean; resolve: (e: ServerEvent) => void }[] = [];
  private constructor(readonly socket: WebSocket, private readonly t0: number) {}

  static open(model: string, key: string): Promise<{ session: Session; openMs: number } | { error: ServerEvent }> {
    const t0 = performance.now();
    return new Promise((resolve) => {
      const socket = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      const session = new Session(socket, t0);
      socket.on("message", (data) => session.receive(JSON.parse(String(data)) as ServerEvent));
      socket.on("open", () => resolve({ session, openMs: performance.now() - t0 }));
      socket.on("unexpected-response", (_request, response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => (body += chunk.toString()));
        response.on("end", () => {
          let parsed: unknown = body;
          try {
            parsed = JSON.parse(body);
          } catch {
            // keep the text
          }
          resolve({ error: { type: "http.unexpected_response", status: response.statusCode, body: parsed } });
        });
      });
      socket.on("error", (error) => resolve({ error: { type: "socket.error", name: error.name, code: (error as NodeJS.ErrnoException).code ?? null } }));
    });
  }

  private receive(event: ServerEvent): void {
    this.events.push({ at: performance.now() - this.t0, event });
    for (const waiter of [...this.waiters]) {
      if (waiter.match(event)) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        waiter.resolve(event);
      }
    }
  }

  send(event: Record<string, unknown>): void {
    this.socket.send(JSON.stringify(event));
  }

  // The first event (from now on) that matches, or a timeout event.
  next(match: (e: ServerEvent) => boolean, timeoutMs = 30_000): Promise<ServerEvent> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ type: "recon.timeout" }), timeoutMs);
      this.waiters.push({
        match,
        resolve: (event) => {
          clearTimeout(timer);
          resolve(event);
        },
      });
    });
  }

  close(): void {
    this.socket.close();
  }
}

const isError = (e: ServerEvent): boolean => e.type === "error";

function sessionUpdate(model: string): Record<string, unknown> {
  // OOB (M37b's design): the session carries transcription settings ONLY. No instructions, no
  // tools, nothing of the user's; each decision is an out-of-band response that brings its own.
  if (MODE === "oob") {
    return {
      type: "session.update",
      session: {
        type: "realtime",
        model,
        output_modalities: ["text"],
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            turn_detection: null,
            transcription: transcriptionSettings(readTranscribeModel(env)),
          },
        },
      },
    };
  }
  return {
    type: "session.update",
    session: {
      type: "realtime",
      model,
      output_modalities: ["audio"],
      instructions: CHOOSE_SYSTEM,
      tools: ALL_TOOLS.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.inputSchema })),
      tool_choice: "auto",
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          turn_detection: null,
          transcription: transcriptionSettings(readTranscribeModel(env)),
        },
        output: { format: { type: "audio/pcm", rate: 24000 }, voice: "marin" },
      },
    },
  };
}

interface RealtimeTrial {
  model: string;
  case: string;
  trial: number;
  error?: unknown;
  openMs?: number;
  readyMs?: number;
  commitMs?: number;
  transcriptMs?: number;
  transcript?: string;
  responseToFirstAudioMs?: number | null;
  enterToFirstAudioMs?: number | null;
  responseDoneMs?: number;
  status?: string;
  calls?: { name: string; arguments: string }[];
  spoken?: string;
  audioBytes?: number;
  usage?: RealtimeUsage;
  costUsd?: number;
  verdict?: string;
  // When each response event arrived, in ms after the response was asked for: its type, and for
  // an output item, the item's type (message or function_call). Never any content.
  timeline?: { ms: number; type: string; item?: string }[];
  // Audio mode: Enter to response.done, the earliest a held answer could start.
  enterToHeldAudioMs?: number | null;
  // Text mode: the speech endpoint's time to its first audio bytes.
  ttsFirstByteMs?: number | null;
  // OOB mode: Enter to response.done, when the app could start speaking an answer.
  enterToDoneMs?: number;
}

// --mode audio (default): the response speaks. --mode text: the response writes, and an answer is
// spoken by the speech endpoint (gpt-4o-mini-tts), streamed.
// --mode oob: M37b's shape. The session only transcribes; the decision is an out-of-band
// response (`conversation: "none"`) carrying its own instructions, tools and input (the request
// text and the screenshot), with text output. The audio item is not in the model's input.
const MODE: "audio" | "text" | "oob" = arg("mode") === "text" ? "text" : arg("mode") === "oob" ? "oob" : "audio";

// The speech endpoint, streamed: the time to its first audio bytes. Its cost is estimated at
// $0.015 a minute of speech (gpt-4o-mini-tts), at ~15 characters a second.
async function speakFirstBytes(text: string): Promise<{ at: number | null; firstByteMs: number | null; costUsd: number }> {
  const started = performance.now();
  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY!}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: "marin", input: text, response_format: "pcm" }),
  });
  const costUsd = (text.length / 15 / 60) * 0.015;
  if (!response.ok || response.body === null) return { at: null, firstByteMs: null, costUsd };
  const reader = response.body.getReader();
  const first = await reader.read();
  const at = first.done ? null : performance.now();
  await reader.cancel();
  return { at, firstByteMs: at === null ? null : Math.round(at - started), costUsd };
}

async function realtimeTrial(model: string, c: Case, trial: number, pcm: Int16Array): Promise<RealtimeTrial> {
  const record: RealtimeTrial = { model, case: c.key, trial };
  const opened = await Session.open(model, KEY!);
  if ("error" in opened) return { ...record, error: opened.error };
  const { session, openMs } = opened;
  record.openMs = Math.round(openMs);
  try {
    // Ready: the session as the app would have it at the hotkey, before Enter.
    const readyAt = performance.now();
    session.send(sessionUpdate(model));
    const ready = await session.next((e) => e.type === "session.updated" || isError(e));
    record.readyMs = Math.round(performance.now() - readyAt);
    if (isError(ready) || ready.type === "recon.timeout") return { ...record, error: scrub(ready) };

    // ENTER. The clip goes up and is committed; the transcript is awaited (transcript-first).
    const enter = performance.now();
    session.send({ type: "input_audio_buffer.append", audio: pcmBase64(pcm) });
    session.send({ type: "input_audio_buffer.commit" });
    const committed = await session.next((e) => e.type === "input_audio_buffer.committed" || isError(e));
    record.commitMs = Math.round(performance.now() - enter);
    if (committed.type !== "input_audio_buffer.committed") return { ...record, error: scrub(committed) };
    const heard = await session.next(
      (e) =>
        e.type === "conversation.item.input_audio_transcription.completed" ||
        e.type === "conversation.item.input_audio_transcription.failed" ||
        isError(e),
    );
    record.transcriptMs = Math.round(performance.now() - enter);
    if (heard.type !== "conversation.item.input_audio_transcription.completed") return { ...record, error: scrub(heard) };
    record.transcript = String(heard["transcript"] ?? "");

    // The app's own request, with the transcript as the instruction, and the screenshot.
    const content: Record<string, unknown>[] = [{ type: "input_text", text: renderRequest(record.transcript, c.context, null) }];
    if (c.context.screen) content.push({ type: "input_image", image_url: `data:${c.context.screen.mime};base64,${c.context.screen.base64}` });
    const asked = performance.now();
    if (MODE === "oob") {
      session.send({
        type: "response.create",
        response: {
          conversation: "none",
          output_modalities: ["text"],
          instructions: CHOOSE_SYSTEM,
          tools: ALL_TOOLS.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.inputSchema })),
          tool_choice: "auto",
          input: [{ type: "message", role: "user", content }],
        },
      });
    } else {
      session.send({ type: "conversation.item.create", item: { type: "message", role: "user", content } });
      session.send({ type: "response.create", response: { output_modalities: [MODE] } });
    }

    let firstAudio: number | null = null;
    let written = "";
    let audioBytes = 0;
    let spoken = "";
    const timeline: { ms: number; type: string; item?: string }[] = [];
    // Every response event, scrubbed, for M37b's fake (written with --save-fixtures, oob only).
    const stream: ServerEvent[] = [];
    let lastType = "";
    const done = await new Promise<ServerEvent>((resolve) => {
      const timer = setTimeout(() => resolve({ type: "recon.timeout" }), 60_000);
      session.socket.on("message", (data) => {
        const event = JSON.parse(String(data)) as ServerEvent;
        // Deltas are many; the first of each run of the same type is enough to place it.
        if (event.type !== lastType || !event.type.endsWith(".delta")) {
          const item = (event["item"] as { type?: string } | undefined)?.type;
          timeline.push({ ms: Math.round(performance.now() - asked), type: event.type, ...(item === undefined ? {} : { item }) });
        }
        lastType = event.type;
        stream.push(scrubDeep(event));
        if (event.type === "response.output_audio.delta") {
          if (firstAudio === null) firstAudio = performance.now();
          audioBytes += Math.floor((String(event["delta"]).length * 3) / 4);
        }
        if (event.type === "response.output_audio_transcript.delta") spoken += String(event["delta"] ?? "");
        if (event.type === "response.output_text.delta") written += String(event["delta"] ?? "");
        if (event.type === "response.done" || isError(event)) {
          clearTimeout(timer);
          resolve(event);
        }
      });
    });
    record.responseDoneMs = Math.round(performance.now() - asked);
    if (done.type !== "response.done") return { ...record, error: scrub(done) };
    const response = (done["response"] ?? {}) as { status?: string; output?: { type: string; name?: string; arguments?: string }[]; usage?: RealtimeUsage };
    record.status = response.status ?? "?";
    record.calls = (response.output ?? []).filter((o) => o.type === "function_call").map((o) => ({ name: o.name ?? "?", arguments: o.arguments ?? "" }));
    record.spoken = spoken;
    record.audioBytes = audioBytes;
    record.responseToFirstAudioMs = firstAudio === null ? null : Math.round(firstAudio - asked);
    record.enterToFirstAudioMs = firstAudio === null ? null : Math.round(firstAudio - enter);
    record.usage = response.usage;
    record.costUsd = costOf(model, response.usage);
    spentUsd += record.costUsd;
    record.timeline = timeline;
    if (MODE === "oob") {
      record.spoken = written;
      record.verdict = judge(c, record.calls, written);
      record.enterToDoneMs = Math.round(performance.now() - enter);
      if (flag("save-fixtures") && trial === 1) {
        const dir = new URL("../tests/fixtures/realtime/", import.meta.url);
        mkdirSync(dir, { recursive: true });
        writeFileSync(new URL(`oob-${c.key}.json`, dir), `${JSON.stringify({ transcript: heard, events: stream }, null, 2)}
`);
      }
      return record;
    }
    if (MODE === "text") {
      // TEXT MODE: the decision and the words come back as text; an answer is then spoken by
      // OpenAI's speech endpoint, streamed. The first audio is that stream's first bytes.
      record.spoken = written;
      record.verdict = judge(c, record.calls, written);
      if (record.calls.length === 0 && written.trim().length > 0) {
        const speech = await speakFirstBytes(written);
        record.ttsFirstByteMs = speech.firstByteMs;
        record.enterToFirstAudioMs = speech.at === null ? null : Math.round(speech.at - enter);
        record.costUsd += speech.costUsd;
        spentUsd += speech.costUsd;
      }
      return record;
    }
    record.verdict = judge(c, record.calls, spoken);
    // What holding the audio until the response is finished would cost: its first sound would be
    // at response.done. (Measured, for the "never play a preamble before a tool call" option.)
    record.enterToHeldAudioMs = firstAudio === null ? null : Math.round(performance.now() - enter);
    return record;
  } finally {
    session.close();
  }
}

function judge(c: Case, calls: { name: string }[], spoken: string): string {
  if (c.expect === "answer") {
    if (calls.length > 0) return `MISS (called ${calls.map((x) => x.name).join(",")})`;
    if (spoken.trim().length === 0) return "MISS (no words)";
    if (c.reads !== undefined && !c.reads.test(spoken)) return "MISS (did not read it)";
    return "ok";
  }
  const names = calls.map((x) => x.name);
  if (names.length === 1 && names[0] === c.expect) return "ok";
  return `MISS (${names.length === 0 ? "answered in words" : names.join(",")})`;
}

// ---------------------------------------------------------------------------------------------
// Failure shapes, for M37b's fake.

async function failureShapes(): Promise<Record<string, unknown>> {
  const shapes: Record<string, unknown> = {};
  const model = "gpt-realtime-2.1-mini";

  const bad = await Session.open(model, "sk-recon-not-a-real-key");
  if ("error" in bad) {
    shapes["bad_key"] = bad.error;
  } else {
    // Recon (2026-12-05): the handshake SUCCEEDS on a wrong key. What comes after it is the
    // failure: an `error` event (invalid_api_key) and a close with code 3000. Its message QUOTES the
    // key, masked: every "sk-..." is scrubbed here, and the app must never log a message from it.
    const socket = bad.session.socket;
    const closed = new Promise<{ code: number; reason: string }>((resolve) =>
      socket.once("close", (code, reason) => resolve({ code, reason: reason.toString() })),
    );
    // An event may already have arrived with the handshake: take it from the buffer first.
    const first = bad.session.events[0]?.event ?? (await bad.session.next(() => true, 5_000));
    const close = await Promise.race([closed, new Promise<null>((r) => setTimeout(() => r(null), 5_000))]);
    shapes["bad_key"] = JSON.parse(
      JSON.stringify({ opened: true, first_event: first, close }).replace(/sk-[A-Za-z0-9_*-]+/g, "sk-***"),
    );
    bad.session.close();
  }

  const opened = await Session.open(model, KEY!);
  if ("error" in opened) return { ...shapes, open_failed: opened.error };
  const s = opened.session;
  try {
    s.send(sessionUpdate(model));
    await s.next((e) => e.type === "session.updated" || isError(e));

    s.send({ type: "recon.not_an_event" });
    shapes["unknown_event"] = scrub(await s.next(isError, 10_000));

    s.send({ type: "input_audio_buffer.commit" });
    shapes["empty_commit"] = scrub(await s.next((e) => isError(e) || e.type === "input_audio_buffer.committed", 10_000));

    // A second of silence: what does transcription say about nothing?
    s.send({ type: "input_audio_buffer.append", audio: pcmBase64(new Int16Array(24_000)) });
    s.send({ type: "input_audio_buffer.commit" });
    shapes["silence_transcript"] = scrub(
      await s.next(
        (e) =>
          e.type === "conversation.item.input_audio_transcription.completed" ||
          e.type === "conversation.item.input_audio_transcription.failed" ||
          isError(e),
        15_000,
      ),
    );

    // A response cancelled as soon as its audio starts: the barge-in path.
    s.send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: "Say the alphabet slowly." }] } });
    s.send({ type: "response.create", response: { output_modalities: ["audio"], tool_choice: "none" } });
    await s.next((e) => e.type === "response.output_audio.delta" || isError(e), 20_000);
    s.send({ type: "response.cancel" });
    const cancelled = await s.next((e) => e.type === "response.done" || isError(e), 20_000);
    const response = (cancelled["response"] ?? {}) as { usage?: RealtimeUsage };
    spentUsd += costOf(model, response.usage);
    shapes["cancelled_response_done"] = scrub(cancelled);

    // Every event type this session saw, in order, for the fake's vocabulary.
    shapes["event_types_seen"] = [...new Set(s.events.map((e) => e.event.type))];
  } finally {
    s.close();
  }
  return shapes;
}

// ---------------------------------------------------------------------------------------------
// The run.

const median = (values: number[]): number | null => {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

async function main(): Promise<void> {
  const results: Record<string, unknown> = { paid: PAID, cases: RUN_CASES.map((c) => c.key), models: MODELS, startedAt: new Date().toISOString() };

  if (flag("failures")) {
    if (!PAID) {
      console.log("DRY: --failures needs REAL_MODEL=1 (it opens real sessions). Nothing sent.");
      return;
    }
    const shapes = await failureShapes();
    results["failures"] = shapes;
    if (flag("save-fixtures")) {
      const dir = new URL("../tests/fixtures/realtime/", import.meta.url);
      mkdirSync(dir, { recursive: true });
      writeFileSync(new URL("failure-shapes.json", dir), `${JSON.stringify(shapes, null, 2)}\n`);
      console.log("wrote tests/fixtures/realtime/failure-shapes.json");
    }
    writeFileSync(join(OUT!, "failures.json"), `${JSON.stringify(results, null, 2)}\n`);
    console.log(JSON.stringify(shapes, null, 2));
    console.log(`spent (est): $${spentUsd.toFixed(4)}`);
    return;
  }

  // 1. The clips, spoken by local Piper, and Piper's own time on each case's first line.
  const voice = piper();
  const ear = whisper();
  const clips = new Map<string, { pcm24: Int16Array; wav16: Uint8Array; seconds: number }>();
  const today: Record<string, unknown>[] = [];
  for (const c of RUN_CASES) {
    const wav = await voice.synthesize(c.said);
    const { rate, samples } = parseWav(wav);
    clips.set(c.key, { pcm24: resample(samples, rate, 24_000), wav16: wav16k(resample(samples, rate, 16_000)), seconds: samples.length / rate });
  }
  console.log(`clips: ${[...clips].map(([k, v]) => `${k} ${v.seconds.toFixed(1)} s`).join(", ")}`);

  // 2. Today's pipeline: whisper and Piper locally on every trial; planning only when paid.
  const planner = PAID ? gate.client((sink) => new OpenAILLMClient(KEY!, sink, readModelSettings("openai", env))) : null;
  for (const c of flag("skip-today") ? [] : RUN_CASES) {
    for (let trial = 1; trial <= TRIALS; trial += 1) {
      const clip = clips.get(c.key)!;
      let at = performance.now();
      const transcript = await ear.transcribe({ wav: clip.wav16, durationMs: Math.round(clip.seconds * 1000) });
      const whisperMs = Math.round(performance.now() - at);
      let planMs: number | null = null;
      let choice: ReturnType<typeof describeChoice> | null = null;
      if (planner !== null) {
        at = performance.now();
        choice = describeChoice(await planner.chooseTool(c.said, c.context, TOOLS, null));
        planMs = Math.round(performance.now() - at);
      }
      at = performance.now();
      await voice.synthesize(choice?.kind === "none" && choice.text ? choice.text.slice(0, 240) : c.firstLine);
      const synthMs = Math.round(performance.now() - at);
      const row = {
        case: c.key,
        trial,
        transcript,
        whisperMs,
        planMs,
        synthMs,
        enterToFirstAudioMs: planMs === null ? null : whisperMs + planMs + synthMs,
        choice,
      };
      today.push(row);
      console.log(`TODAY ${c.key} #${trial}: whisper ${whisperMs} ms, plan ${planMs ?? "-"} ms, synth ${synthMs} ms` + (choice ? ` -> ${choice.kind}${choice.tool ? ` ${choice.tool}` : ""}` : ""));
    }
  }
  results["today"] = today;

  // 3. Realtime, paid only, under the cap.
  const realtime: RealtimeTrial[] = [];
  if (PAID) {
    outer: for (const { model, trials } of MODELS) {
      for (const c of RUN_CASES) {
        for (let trial = 1; trial <= trials; trial += 1) {
          if (spentUsd >= CAP_USD) {
            console.log(`STOP: the running total $${spentUsd.toFixed(3)} reached the cap $${CAP_USD}.`);
            break outer;
          }
          const row = await realtimeTrial(model, c, trial, clips.get(c.key)!.pcm24);
          realtime.push(row);
          console.log(
            row.error !== undefined
              ? `RT ${model} ${c.key} #${trial}: ERROR ${JSON.stringify(row.error).slice(0, 300)}`
              : `RT ${model} ${c.key} #${trial}: transcript ${row.transcriptMs} ms "${row.transcript}", first audio ${row.responseToFirstAudioMs ?? "-"} ms after asking, ${row.enterToFirstAudioMs ?? "-"} ms after Enter (held ${row.enterToHeldAudioMs ?? "-"}, tts ${row.ttsFirstByteMs ?? "-"}); ${row.verdict}; $${row.costUsd?.toFixed(4)}`,
          );
        }
      }
    }
  } else {
    console.log("DRY: no request was sent. REAL_MODEL=1 runs today's planning and the realtime trials.");
  }
  results["realtime"] = realtime;

  // 4. Summary per pipeline.
  const summary: Record<string, unknown> = {
    today: {
      whisperMedianMs: median(today.map((r) => r["whisperMs"] as number)),
      planMedianMs: median(today.map((r) => r["planMs"] as number)),
      synthMedianMs: median(today.map((r) => r["synthMs"] as number)),
      enterToFirstAudioMedianMs: median(today.map((r) => r["enterToFirstAudioMs"] as number)),
    },
  };
  for (const { model } of MODELS) {
    const rows = realtime.filter((r) => r.model === model && r.error === undefined);
    const answers = rows.filter((r) => RUN_CASES.find((c) => c.key === r.case)?.expect === "answer");
    summary[model] = {
      trials: rows.length,
      errors: realtime.filter((r) => r.model === model && r.error !== undefined).length,
      ok: rows.filter((r) => r.verdict === "ok").length,
      transcriptMedianMs: median(rows.map((r) => r.transcriptMs ?? NaN)),
      answerEnterToFirstAudioMedianMs: median(answers.map((r) => r.enterToFirstAudioMs ?? NaN)),
      answerEnterToHeldAudioMedianMs: median(answers.map((r) => r.enterToHeldAudioMs ?? NaN)),
      ttsFirstByteMedianMs: median(answers.map((r) => r.ttsFirstByteMs ?? NaN)),
      responseDoneMedianMs: median(rows.map((r) => r.responseDoneMs ?? NaN)),
      answerEnterToDoneMedianMs: median(answers.map((r) => r.enterToDoneMs ?? NaN)),
      perCase: Object.fromEntries(RUN_CASES.map((c) => [c.key, rows.filter((r) => r.case === c.key).map((r) => r.verdict)])),
    };
  }
  summary["spentUsdEstimate"] = Number(spentUsd.toFixed(4));
  results["summary"] = summary;
  const name = arg("name") ?? (PAID ? "realtime-recon" : "realtime-recon-dry");
  writeFileSync(join(OUT!, `${name}.json`),`${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    // The class and an HTTP status at most: an SDK's 401 message quotes part of the key.
    const status = (error as { status?: unknown }).status;
    console.error(`recon failed: ${error instanceof Error ? error.constructor.name : typeof error}${typeof status === "number" ? ` (status ${status})` : ""}`);
    process.exit(1);
  },
);
