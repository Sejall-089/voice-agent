// F7 (M38 live pass, Sejal 2026-12-07): DOES OPENAI REALTIME'S TRANSCRIPTION COME BACK IN ANOTHER
// LANGUAGE, THOUGH THE APP ASKS FOR ENGLISH?
//
// Sejal's spoken "what is this?" became "これは何ですか?" in the thread and was answered in Japanese.
// The app's session asks gpt-4o-mini-transcribe for `language: "en"` (protocol.ts); others report
// the model ignoring that on short clips. This script measures it on this machine, through the
// app's OWN code: its socket (openRealtime), its session.update (transcriptionSession), its audio
// events (audioEvents) and its resampler (wavToRealtimePcm), one FRESH session per trial as the
// app opens one per hotkey press. What is varied:
//   - the condition: the app's session.update as it is (`app`), and the same with an English hint
//     in the transcription prompt (`hint`), to learn whether a hint is worth adding;
//   - the clip: as Piper speaks it (`plain`), with 1.5 s of silence either side (the app's
//     recording runs from the press to Enter), and at a fifth of the volume (`quiet`).
// Also recorded, once per condition: what `session.updated` says the transcription config is, so
// we know whether the server kept `language: "en"` at all.
//
// The clips are spoken by local Piper, never anyone's real voice: a gap. Sejal's own voice and
// microphone are what the live failure had, and no recording of it exists. Local whisper hears
// every clip too (free), as the guard's fallback would.
//
// IT SENDS AUDIO TO OPENAI (paid; Sejal approved this run on 2026-12-07): transcription only, no
// response is ever asked for, so the realtime model generates nothing. About 3 s of audio per
// trial at gpt-4o-mini-transcribe's price; the estimate is printed before anything is sent.
// Nothing creates, posts or sends anywhere else. The key comes from .env and is never printed.
//
//   npx vite-node scripts/transcribe-language-recon.ts --out <dir>               # DRY: clips and whisper only
//   REAL_MODEL=1 npx vite-node scripts/transcribe-language-recon.ts --out <dir>  # paid
//   options: --trials N (default 5)  --cap 0.10 (USD, hard stop on the estimate)
//
// Sending goes through the repo's real-model gate (tests/eval/realModel.ts): no REAL_MODEL=1, no
// audio leaves. The transcriptions are not LLMClient calls, so the gate counts 0 of them, and this
// script's own estimate stops it at --cap.

import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";
import { audioEvents, transcriptionSession, type RealtimeEvent, type RealtimeTransport } from "../src/core/llm/realtime/protocol.ts";
import { readPcm16Wav, wavToRealtimePcm } from "../src/core/llm/realtime/resample.ts";
import { readRealtimeModel } from "../src/core/llm/modelSettings.ts";
import { heardScript } from "../src/core/speech/heardScript.ts";
import { PiperSynthesizer } from "../src/core/synthesizers/PiperSynthesizer.ts";
import { WhisperCppTranscriber } from "../src/core/transcribers/WhisperCppTranscriber.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const OUT = arg("out");
const TRIALS = Number(arg("trials") ?? "5");
const CAP_USD = Number(arg("cap") ?? "0.10");
if (OUT === undefined) throw new Error("--out <dir> is required");

const env = asTheAppResolves(process.env as Record<string, string | undefined>);
const gate = realModelGate({
  name: "transcribe-language-recon",
  plannedCalls: 0,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/transcribe-language-recon.ts --out <dir>",
  env: process.env as Record<string, string | undefined>,
});
const DRY = !gate.real;

const PHRASES = ["what is this?", "what's this?", "where is the volume?", "what time is it?", "point at the clock", "summarize this"];
const HINT = "The speaker is speaking English. Transcribe in English only, exactly as said.";
// gpt-4o-mini-transcribe, per minute of audio (OpenAI's price list, 2026): an estimate only.
const USD_PER_MINUTE = 0.003;

type Variant = "plain" | "padded" | "quiet";
const VARIANTS: Variant[] = ["plain", "padded", "quiet"];
type Condition = "app" | "hint";
const CONDITIONS: Condition[] = ["app", "hint"];

// --- clips -------------------------------------------------------------------------------------

function wavOf(rate: number, samples: Int16Array): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const put = (at: number, text: string): void => {
    for (let i = 0; i < 4; i += 1) bytes[at + i] = text.charCodeAt(i);
  };
  put(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  put(8, "WAVE");
  put(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  put(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) => view.setInt16(44 + i * 2, value, true));
  return bytes;
}

function variantOf(wav: Uint8Array, variant: Variant): Uint8Array {
  const { rate, samples } = readPcm16Wav(wav);
  if (variant === "plain") return wav;
  if (variant === "quiet") return wavOf(rate, samples.map((s) => Math.round(s / 5)));
  const pad = Math.round(rate * 1.5);
  const out = new Int16Array(samples.length + pad * 2);
  out.set(samples, pad);
  return wavOf(rate, out);
}

// --- one fresh session per trial, as the app opens one per press --------------------------------

function waitFor(transport: RealtimeTransport, match: (e: RealtimeEvent) => boolean, ms: number): Promise<RealtimeEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    transport.onEvent((event) => {
      if (event.type === "error") {
        clearTimeout(timer);
        const code = (event["error"] as { code?: unknown } | undefined)?.code;
        reject(new Error(`error event (${typeof code === "string" ? code : "no code"})`));
      } else if (match(event)) {
        clearTimeout(timer);
        resolve(event);
      }
    });
  });
}

function sessionUpdate(model: string, condition: Condition): Record<string, unknown> {
  const update = transcriptionSession(model);
  if (condition === "app") return update;
  const session = update["session"] as { audio: { input: { transcription: Record<string, unknown> } } };
  session.audio.input.transcription["prompt"] = HINT;
  return update;
}

async function trial(model: string, apiKey: string, condition: Condition, pcm: Int16Array) {
  const transport = await openRealtime(model, apiKey);
  try {
    const updated = waitFor(transport, (e) => e.type === "session.updated", 10_000);
    transport.send(sessionUpdate(model, condition));
    const echo = await updated;
    const done = waitFor(
      transport,
      (e) =>
        e.type === "conversation.item.input_audio_transcription.completed" ||
        e.type === "conversation.item.input_audio_transcription.failed",
      20_000,
    );
    for (const event of audioEvents(pcm)) transport.send(event);
    const result = await done;
    const transcript = typeof result["transcript"] === "string" ? result["transcript"] : null;
    const session = echo["session"] as { audio?: { input?: { transcription?: unknown } } } | undefined;
    return { echo: session?.audio?.input?.transcription ?? null, failed: result.type.endsWith("failed"), transcript };
  } finally {
    transport.close();
  }
}

// --- main ----------------------------------------------------------------------------------------

let voice: PiperSynthesizer | null = null;

async function main(): Promise<void> {
  mkdirSync(OUT!, { recursive: true });
  const piperExe = env["PIPER_EXE_PATH"];
  const piperModel = env["PIPER_MODEL_PATH"];
  if (!piperExe || !piperModel) throw new Error("PIPER_EXE_PATH / PIPER_MODEL_PATH are not set: the clips are spoken by local Piper.");
  const speaker = new PiperSynthesizer({
    exePath: piperExe,
    modelPath: piperModel,
    ...(env["PIPER_DATA_DIR"] ? { dataDir: env["PIPER_DATA_DIR"] } : {}),
    legacyFlags: env["PIPER_LEGACY_FLAGS"] === "1",
  });
  voice = speaker;
  const whisperExe = env["WHISPER_EXE_PATH"];
  const whisperModel = env["WHISPER_MODEL_PATH"];
  const ear =
    whisperExe && whisperModel
      ? new WhisperCppTranscriber({ exePath: whisperExe, modelPath: whisperModel, language: env["WHISPER_LANGUAGE"] ?? "en" })
      : null;

  const clips: { phrase: string; variant: Variant; wav: Uint8Array; seconds: number }[] = [];
  for (const phrase of PHRASES) {
    const spoken = await speaker.synthesize(phrase);
    for (const variant of VARIANTS) {
      const wav = variantOf(spoken, variant);
      const { rate, samples } = readPcm16Wav(wav);
      clips.push({ phrase, variant, wav, seconds: samples.length / rate });
    }
  }
  const audioSeconds = clips.reduce((sum, c) => sum + c.seconds, 0) * TRIALS * CONDITIONS.length;
  console.log(`${clips.length} clips; ${TRIALS} trials x ${CONDITIONS.length} conditions = ${clips.length * TRIALS * CONDITIONS.length} transcriptions`);
  const estimate = (audioSeconds / 60) * USD_PER_MINUTE;
  console.log(gate.line);
  console.log(`audio to send: ${audioSeconds.toFixed(0)} s, estimated $${estimate.toFixed(3)} (cap $${CAP_USD.toFixed(2)})`);
  if (!DRY && estimate > CAP_USD) throw new Error("the estimate is over --cap; nothing was sent. Lower --trials or raise --cap.");

  const whisperHeard: Record<string, string> = {};
  if (ear !== null) {
    for (const c of clips) {
      const text = await ear.transcribe({ wav: c.wav, durationMs: c.seconds * 1000 });
      whisperHeard[`${c.phrase} | ${c.variant}`] = text;
    }
    const notLatin = Object.entries(whisperHeard).filter(([, t]) => heardScript(t) === "other");
    console.log(`whisper: ${Object.keys(whisperHeard).length} clips heard, ${notLatin.length} not in Latin script`);
  } else {
    console.log("whisper: not set up, skipped");
  }
  if (DRY) {
    writeFileSync(join(OUT!, "transcribe-language-recon.json"), `${JSON.stringify({ dry: true, whisperHeard }, null, 2)}\n`);
    console.log("dry: nothing sent.");
    return;
  }

  const apiKey = (env["OPENAI_API_KEY"] ?? "").trim();
  if (apiKey.length === 0) throw new Error("no OPENAI_API_KEY in .env");
  const model = readRealtimeModel(env);
  console.log(`session model (as the app resolves it): ${model}`);

  const rows: Record<string, unknown>[] = [];
  const echoes: Record<string, unknown> = {};
  const tally = new Map<string, { latin: number; other: number; none: number; failed: number; error: number }>();
  for (const condition of CONDITIONS) {
    for (const c of clips) {
      const pcm = wavToRealtimePcm(c.wav);
      for (let t = 0; t < TRIALS; t += 1) {
        const key = `${condition} | ${c.variant}`;
        const counts = tally.get(key) ?? { latin: 0, other: 0, none: 0, failed: 0, error: 0 };
        tally.set(key, counts);
        try {
          const r = await trial(model, apiKey, condition, pcm);
          if (!(condition in echoes)) {
            echoes[condition] = r.echo;
            console.log(`session.updated transcription config (${condition}): ${JSON.stringify(r.echo)}`);
          }
          if (r.failed || r.transcript === null) counts.failed += 1;
          else counts[heardScript(r.transcript)] += 1;
          const script = r.transcript === null ? null : heardScript(r.transcript);
          rows.push({ condition, phrase: c.phrase, variant: c.variant, trial: t, failed: r.failed, transcript: r.transcript, script });
          if (script === "other") console.log(`  NOT ENGLISH: ${condition} | ${c.variant} | "${c.phrase}" -> ${JSON.stringify(r.transcript)}`);
        } catch (error) {
          counts.error += 1;
          rows.push({ condition, phrase: c.phrase, variant: c.variant, trial: t, error: error instanceof Error ? error.message : "error" });
          console.log(`  error: ${condition} | ${c.variant} | "${c.phrase}": ${error instanceof Error ? error.message : "error"}`);
        }
      }
    }
  }

  console.log("\ncondition | variant: latin / other / none / failed / error");
  for (const [key, n] of tally) console.log(`  ${key}: ${n.latin} / ${n.other} / ${n.none} / ${n.failed} / ${n.error}`);
  writeFileSync(join(OUT!, "transcribe-language-recon.json"), `${JSON.stringify({ model, echoes, whisperHeard, rows }, null, 2)}\n`);
  console.log(`\nwrote ${join(OUT!, "transcribe-language-recon.json")}`);
}

// Piper's warm process keeps node alive after main returns: dispose it and exit explicitly.
main()
  .then(() => {
    voice?.dispose();
    process.exit(0);
  })
  .catch((error: unknown) => {
    voice?.dispose();
    // A message only from our own errors; a socket error is a RealtimeError with a code, never the server's text.
    console.error(error instanceof Error ? `${error.name}: ${error.message}` : "failed");
    process.exit(1);
  });
