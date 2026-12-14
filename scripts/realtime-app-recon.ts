// M37b: THE BUILT PATH, AGAINST THE REAL THING. scripts/realtime-recon.ts measured the protocol
// with its own socket code; this drives the app's own classes, in the order a press does:
//
//   the hotkey   RealtimePress over RealtimeSession.start(openRealtime)  — src/main's `ws`
//   Enter        RealtimeTranscriber.transcribe(a 16 kHz WAV, as the renderer makes)
//   planning     RealtimePlanningClient.chooseTool(the transcript, M36's contexts)
//   first sound  Piper on the first sentence the app would say (splitForSpeech)
//
// What a fixture cannot show: that the real server accepts what the app sends, that the real
// transcript comes back on the event the session waits for, and how long each stage takes. It
// executes no tool: a choice is printed, never run. The clips are spoken by local Piper, never a
// person's voice. Nothing of the API's error text is printed: a failure prints its name and code.
//
//   npx vite-node scripts/realtime-app-recon.ts --out <dir>                  # DRY: clips and Piper only
//   REAL_MODEL=1 npx vite-node scripts/realtime-app-recon.ts --out <dir>     # PAID
//   options: --trials N (default 2)  --cases a,b  --cap 0.10 (USD, hard stop)
//
// Cost (approved with the M37b plan as "the recon re-run through the built client and
// connection"): 6 cases x 2 trials, one transcription and one planning response each, about
// $0.005 a trial, ~$0.06, stopped at --cap by a pessimistic running total.
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildRegistry, toToolSchemas } from "../src/core/registry.ts";
import { ownKeys } from "../src/core/credentials.ts";
import { realtimeAvailability } from "../src/core/llm/realtime/availability.ts";
import { RealtimePress } from "../src/core/llm/realtime/press.ts";
import { CONNECT_TIMEOUT_MS, RealtimeSession } from "../src/core/llm/realtime/session.ts";
import { RealtimePlanningClient } from "../src/core/llm/realtime/RealtimePlanningClient.ts";
import { RealtimeTranscriber } from "../src/core/llm/realtime/RealtimeTranscriber.ts";
import { readPcm16Wav, resampleLinear } from "../src/core/llm/realtime/resample.ts";
import type { LLMUsage } from "../src/core/llm/usage.ts";
import { splitForSpeech, toSpokenResult } from "../src/core/speech.ts";
import { PiperSynthesizer } from "../src/core/synthesizers/PiperSynthesizer.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import type { CapturedContext, LLMClient, ToolChoice } from "../src/core/types.ts";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const OUT = arg("out");
if (OUT === undefined) {
  console.error("--out <dir> is required (results are written there; use the scratchpad).");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const TRIALS = Number(arg("trials") ?? 2);
const CAP_USD = Number(arg("cap") ?? 0.1);
const env = asTheAppResolves(process.env as Record<string, string | undefined>);

// The cases: realtime-recon.ts's six, on M36's eval contexts.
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
  expect: "answer" | string;
  reads?: RegExp;
  // What the app would say first for a tool.
  firstLine: string;
}
const CASES: Case[] = [
  { key: "error", said: "What's this error?", context: ERROR_SCREEN, expect: "answer", reads: /permission|access|denied|administrator/i, firstLine: "" },
  { key: "font", said: "Where do I change the font?", context: NOTEPAD11, expect: "pointAt", firstLine: "Pointing at More options." },
  { key: "chart", said: "What does this chart say?", context: CHART_COPIED, expect: "answer", reads: /sign.?ups?|week|grow|rise|increase/i, firstLine: "" },
  { key: "rewrite", said: "Rewrite this more formally.", context: NOTEPAD_COPIED, expect: "rewrite", firstLine: "Rewritten and copied to your clipboard." },
  { key: "send", said: "Send hello to #social on Slack.", context: NOTHING, expect: "sendMessage", firstLine: "Send hello to hash social? Check the dialog." },
  { key: "fact", said: "What's the capital of France?", context: NOTHING, expect: "answer", reads: /paris/i, firstLine: "" },
];
const ONLY = arg("cases")?.split(",");
const RUN_CASES = ONLY === undefined ? CASES : CASES.filter((c) => ONLY.includes(c.key));

const gate = realModelGate({
  name: "realtime-app-recon",
  plannedCalls: RUN_CASES.length * TRIALS,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/realtime-app-recon.ts --out <dir>",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
const PAID = gate.real;

const TOOLS = toToolSchemas(buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true }));

// Pessimistic, per kind of call (mini's rates): a transcription's input all at the audio rate
// ($10/M), a planning call's all at the image rate ($0.8/M, above text's $0.6), output at the
// dearer of its rates. The first version priced the planning prompt's ~7k text tokens as audio
// and stopped the run at two trials on a figure ten times the bill.
// M40: the new transcription models report seconds, not tokens; priced at the dearest
// per-minute rate on her key ($0.017, the streaming models).
let spentUsd = 0;
const meter = (usage: LLMUsage): void => {
  if (usage.audioSeconds !== undefined) {
    spentUsd += (usage.audioSeconds / 60) * 0.017;
    return;
  }
  const [input, output] = usage.purpose === "transcribe" ? [10, 20] : [0.8, 2.4];
  spentUsd += (usage.promptTokens * input + usage.outputTokens * output) / 1_000_000;
};

// The renderer's clip: 16 kHz mono 16-bit WAV.
function wav16k(wav: Uint8Array): { wav: Uint8Array; durationMs: number } {
  const { rate, samples } = readPcm16Wav(wav);
  const mono = resampleLinear(samples, rate, 16_000);
  const bytes = new Uint8Array(44 + mono.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string): void => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + mono.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, mono.length * 2, true);
  mono.forEach((value, i) => view.setInt16(44 + i * 2, value, true));
  return { wav: bytes, durationMs: Math.round((mono.length / 16_000) * 1000) };
}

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

class NoChat implements LLMClient {
  chooseTool(): Promise<ToolChoice> {
    return Promise.reject(new Error("no Realtime session (the app would have used the chat model)"));
  }
  complete(): Promise<string> {
    return Promise.reject(new Error("not used"));
  }
}

const failure = (error: unknown): string =>
  error instanceof Error ? `${error.name}${"code" in error ? ` ${String((error as { code: unknown }).code)}` : ""}` : "unknown";

function verdict(c: Case, choice: ToolChoice): string {
  if (c.expect === "answer") {
    if (choice.kind !== "none" || choice.text === null) return `MISS (${choice.kind})`;
    return c.reads?.test(choice.text) === false ? "MISS (did not read it)" : "ok";
  }
  return choice.kind === "tool" && choice.name === c.expect ? "ok" : `MISS (${choice.kind === "tool" ? choice.name : choice.kind})`;
}

async function main(): Promise<void> {
  const voice = piper();
  const clips = new Map<string, { wav: Uint8Array; durationMs: number }>();
  for (const c of RUN_CASES) clips.set(c.key, wav16k(await voice.synthesize(c.said)));
  console.log(`clips: ${[...clips].map(([k, v]) => `${k} ${(v.durationMs / 1000).toFixed(1)} s`).join(", ")}`);
  if (!PAID) {
    console.log("DRY: nothing sent. Add REAL_MODEL=1 to run it.");
    return;
  }
  const availability = realtimeAvailability(env);
  if (!availability.available) throw new Error(availability.reason);
  const { model, transcribeModel } = availability;
  console.log(`transcription model (as the app resolves it): ${transcribeModel}`);
  console.log(`model ${model}`);

  const rows: Record<string, unknown>[] = [];
  for (const c of RUN_CASES) {
    for (let trial = 1; trial <= TRIALS; trial += 1) {
      if (spentUsd >= CAP_USD) {
        console.log(`STOP: the $${CAP_USD} cap is reached (est $${spentUsd.toFixed(4)}).`);
        break;
      }
      const row: Record<string, unknown> = { case: c.key, trial };
      const notices: string[] = [];
      const pressed = performance.now();
      const press = new RealtimePress(
        () => RealtimeSession.start(() => openRealtime(model, ownKeys(env).openai()), model, transcribeModel),
        CONNECT_TIMEOUT_MS,
        (code) => notices.push(`not connected: ${code}`),
      );
      try {
        const session = await press.ready();
        row["pressToReadyMs"] = Math.round(performance.now() - pressed);
        if (session === null) throw new Error("no session");

        const transcriber = new RealtimeTranscriber({ press: () => press, transcribeModel, local: null, notify: (line) => notices.push(line), onUsage: meter });
        const enter = performance.now();
        const transcript = await transcriber.transcribe(clips.get(c.key)!);
        const heard = performance.now();
        row["transcript"] = transcript;
        row["enterToTranscriptMs"] = Math.round(heard - enter);

        const planner = new RealtimePlanningClient(press, new NoChat(), { model, onUsage: meter });
        const choice = await planner.chooseTool(transcript, c.context, TOOLS, null);
        const decided = performance.now();
        row["transcriptToDecisionMs"] = Math.round(decided - heard);
        row["enterToDecisionMs"] = Math.round(decided - enter);
        row["choice"] = choice.kind === "tool" ? `tool ${choice.name}` : choice.kind === "none" ? `words ${JSON.stringify((choice.text ?? "").slice(0, 120))}` : choice.kind;
        row["verdict"] = verdict(c, choice);

        // What the app would say first, and Piper's time on it.
        const first = c.expect === "answer" && choice.kind === "none" && choice.text !== null ? (splitForSpeech(toSpokenResult(choice.text).text)[0] ?? "") : c.firstLine;
        const synthStarted = performance.now();
        if (first.length > 0) await voice.synthesize(first);
        const synthMs = Math.round(performance.now() - synthStarted);
        row["firstSentence"] = first;
        row["piperFirstSentenceMs"] = synthMs;
        row["enterToFirstAudioEstMs"] = Math.round(decided - enter) + synthMs;
      } catch (error) {
        row["error"] = failure(error);
      } finally {
        press.close();
      }
      row["notices"] = notices;
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  }

  const median = (key: string): number | null => {
    const values = rows.map((r) => r[key]).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
    return values.length === 0 ? null : values[Math.floor(values.length / 2)]!;
  };
  const answers = rows.filter((r) => RUN_CASES.find((c) => c.key === r["case"])?.expect === "answer");
  const answerMedian = (() => {
    const values = answers.map((r) => r["enterToFirstAudioEstMs"]).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
    return values.length === 0 ? null : values[Math.floor(values.length / 2)]!;
  })();
  const summary = {
    model,
    trials: rows.length,
    right: rows.filter((r) => r["verdict"] === "ok").length,
    errors: rows.filter((r) => r["error"] !== undefined).length,
    medians: {
      pressToReadyMs: median("pressToReadyMs"),
      enterToTranscriptMs: median("enterToTranscriptMs"),
      transcriptToDecisionMs: median("transcriptToDecisionMs"),
      enterToDecisionMs: median("enterToDecisionMs"),
      piperFirstSentenceMs: median("piperFirstSentenceMs"),
      enterToFirstAudioEstMs: median("enterToFirstAudioEstMs"),
      answersEnterToFirstAudioEstMs: answerMedian,
    },
    spentUsdEstPessimistic: Number(spentUsd.toFixed(4)),
  };
  writeFileSync(join(OUT!, "realtime-app-recon.json"), `${JSON.stringify({ summary, rows }, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(`failed: ${failure(error)}`);
    process.exit(1);
  },
);
