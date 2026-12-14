// F7 (M38 live pass, Sejal 2026-12-07): DOES OPENAI REALTIME'S TRANSCRIPTION COME BACK IN ANOTHER
// LANGUAGE, THOUGH THE APP ASKS FOR ENGLISH? And since M40b (Sejal, 2026-12-10: "Yes, run it"):
// HOW DO THE REPLACEMENTS FOR gpt-4o-mini-transcribe COMPARE, IN THE APP'S OWN SESSION?
//
// Sejal's spoken "what is this?" became "これは何ですか?" in the thread and was answered in Japanese.
// This script measures it on this machine, through the app's OWN code: its socket (openRealtime),
// its session.update (transcriptionSession, with only the transcription object swapped per model),
// its audio events (audioEvents) and its resampler (wavToRealtimePcm), one FRESH session per trial
// as the app opens one per hotkey press. What is varied:
//   - the transcription model (`--transcribe`, repeatable; default: today's model only), each sent
//     the language field it takes (M40b step 1: the new models `languages`, the older `language`);
//   - the condition: the app's session.update as it is (`app`), and, with `--conditions app,hint`,
//     the same with an English hint in the transcription prompt (F7 found it changed nothing);
//   - the clip: as Piper speaks it (`plain`), with 1.5 s of silence either side (the app's
//     recording runs from the press to Enter), at a fifth of the volume (`quiet`), and one long
//     instruction (`long`, about 15-20 s, a real instruction's length).
// Recorded per trial (M40b): the script of the words (F7's question), whether they match what was
// said (word error rate after lower-casing and dropping punctuation), the time from the commit to
// the first completed event, the time to open and set up the session, how many completed events
// ONE commit produced (a grace wait after the first, since the app takes only the first), whether
// `usage` came back and its fields, and the detected `languages` when the model returns them.
//
// The clips are spoken by local Piper, never anyone's real voice: a gap. Sejal's own voice and
// microphone are what the live failure had, and no recording of it exists. Local whisper hears
// every clip too (free), as the guard's fallback would.
//
// IT SENDS AUDIO TO OPENAI (paid; Sejal approved F7's run on 2026-12-07 and M40b's on 2026-12-10):
// transcription only, no response is ever asked for, so the realtime model generates nothing. The
// estimate is printed before anything is sent and `--cap` stops it. Nothing creates, posts or
// sends anywhere else. The key comes from .env and is never printed.
//
//   npx vite-node scripts/transcribe-language-recon.ts --out <dir>               # DRY: clips and whisper only
//   REAL_MODEL=1 npx vite-node scripts/transcribe-language-recon.ts --out <dir>  # paid
//   options: --trials N (default 5)  --cap 0.10 (USD, hard stop on the estimate)
//            --transcribe <model> (repeatable)  --conditions app[,hint][,vocab]  --no-long
//            --pace burst|stream (M41b)  --clips voice-set (her recorded voice set, M41b)
//
// M41b (Sejal, 2026-12-10: "Yes, run it"): `--pace stream` sends each clip as the app will once
// "Send while I speak" is built. The app's own append events go out in 100 ms chunks at speaking
// pace, each chunk when its audio would have been recorded. The commit goes the moment the last
// chunk is sent: that is Enter. Recorded besides the above: how many transcription deltas arrived
// before the commit, and the time from the commit to the words, which is what a person waits for
// after Enter. The default `--pace burst` is M40's: the whole clip sent at once, at Enter.
//
// Sending goes through the repo's real-model gate (tests/eval/realModel.ts): no REAL_MODEL=1, no
// audio leaves. The transcriptions are not LLMClient calls, so the gate counts 0 of them, and this
// script's own estimate stops it at --cap.

import "dotenv/config";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ownKey } from "../src/core/credentials.ts";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";
import { audioEvents, transcriptionSession, transcriptionSettings, type RealtimeEvent, type RealtimeTransport } from "../src/core/llm/realtime/protocol.ts";
import { readPcm16Wav, wavToRealtimePcm } from "../src/core/llm/realtime/resample.ts";
import { readRealtimeModel } from "../src/core/llm/modelSettings.ts";
import { heardScript } from "../src/core/speech/heardScript.ts";
import { PiperSynthesizer } from "../src/core/synthesizers/PiperSynthesizer.ts";
import { WhisperCppTranscriber } from "../src/core/transcribers/WhisperCppTranscriber.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";
import { vocabularyPrompt, vocabularyTerm } from "../src/core/vocabulary.ts";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((value, i) => {
    if (value === `--${name}` && process.argv[i + 1] !== undefined) out.push(process.argv[i + 1]!);
  });
  return out;
}
const OUT = arg("out");
const TRIALS = Number(arg("trials") ?? "5");
const CAP_USD = Number(arg("cap") ?? "0.10");
const LONG = !process.argv.includes("--no-long");
const PACE = arg("pace") ?? "burst";
if (PACE !== "burst" && PACE !== "stream") throw new Error(`--pace ${PACE}: burst or stream`);
// One streamed chunk: 100 ms at the session's 24 kHz.
const STREAM_CHUNK_SAMPLES = 2_400;
const STREAM_CHUNK_MS = 100;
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
const LONG_PHRASE =
  "Summarize the email from Priya about the quarterly budget review, then post the three main points " +
  "to the social channel in Slack, and remind me tomorrow at nine to follow up with the finance team " +
  "about the travel costs and the new laptop order.";
const HINT = "The speaker is speaking English. Transcribe in English only, exactly as said.";

// Per model: its price per minute of audio (OpenAI's model pages, read 2026-12-10). gpt-4o-mini-transcribe is priced
// per token; 0.003 a minute is F7's estimate. An estimate only.
const MODELS: Record<string, { usdPerMinute: number }> = {
  "gpt-transcribe": { usdPerMinute: 0.0045 },
  "gpt-live-transcribe": { usdPerMinute: 0.017 },
  "gpt-realtime-whisper": { usdPerMinute: 0.017 },
  "gpt-4o-mini-transcribe": { usdPerMinute: 0.003 },
};
const TRANSCRIBERS = args("transcribe").length > 0 ? args("transcribe") : ["gpt-4o-mini-transcribe"];
for (const m of TRANSCRIBERS) if (!(m in MODELS)) throw new Error(`--transcribe ${m}: not one of ${Object.keys(MODELS).join(", ")}`);

type Variant = "plain" | "padded" | "quiet" | "long" | "voice";
const SHORT_VARIANTS: Variant[] = ["plain", "padded", "quiet"];
// M41b step 4: `--clips <dir>` uses her recorded voice set (scripts/voice-set-record.cjs:
// phrases.json and 01.wav, 02.wav, ...) in place of Piper's clips, and the `vocab` condition sends
// the vocabulary prompt M41e will build, read from <dir>/vocab.txt (one term per line) or, without
// it, the fixed list below. Nothing in it comes from a clipboard, a screen or a history.
const CLIPS_DIR = arg("clips");
type Condition = "app" | "hint" | "vocab";
const CONDITIONS = (arg("conditions") ?? "app").split(",") as Condition[];
for (const c of CONDITIONS) if (c !== "app" && c !== "hint" && c !== "vocab") throw new Error(`--conditions: ${c} is not app, hint or vocab`);
const DEFAULT_VOCAB = ["Slack", "Linear", "GitHub", "Notion", "Gmail", "Spotify", "Notepad", "YouTube", "Priya", "social", "bugs", "notch", "lo-fi", "Grafana"];
function vocabPrompt(): string {
  const file = CLIPS_DIR === undefined ? null : join(CLIPS_DIR, "vocab.txt");
  const terms =
    file !== null && existsSync(file)
      ? readFileSync(file, "utf8").split(/\r?\n/).map((t) => t.trim()).filter((t) => t.length > 0)
      : DEFAULT_VOCAB;
  // M41e: the app's own wording and filter, so the voice test sends what the app sends.
  return vocabularyPrompt(terms.flatMap((t) => vocabularyTerm(t) ?? []));
}

// How long after the first completed event to keep counting more for the same commit.
const GRACE_MS = 1_500;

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
  if (variant === "plain" || variant === "long") return wav;
  if (variant === "quiet") return wavOf(rate, samples.map((s) => Math.round(s / 5)));
  const pad = Math.round(rate * 1.5);
  const out = new Int16Array(samples.length + pad * 2);
  out.set(samples, pad);
  return wavOf(rate, out);
}

// --- matching ----------------------------------------------------------------------------------

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);

// Word error rate: word-level edit distance over the length of what was said.
function wer(said: string, heard: string): number {
  const a = words(said);
  const b = words(heard);
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return a.length === 0 ? 0 : d[a.length]![b.length]! / a.length;
}

// --- one fresh session per trial, as the app opens one per press --------------------------------

const SAFE = /^[A-Za-z0-9_.\-[\]]{1,120}$/;
const safe = (value: unknown): string | null => (typeof value === "string" && SAFE.test(value) ? value : null);

function sessionUpdate(realtimeModel: string, transcribeModel: string, condition: Condition): Record<string, unknown> {
  // Since M40c the app's own transcriptionSession carries the model's language field.
  const update = transcriptionSession(realtimeModel, transcribeModel);
  if (condition === "hint") {
    const session = update["session"] as { audio: { input: { transcription: Record<string, unknown> } } };
    session.audio.input.transcription = { ...transcriptionSettings(transcribeModel), prompt: HINT };
  }
  // M41e: the app's own builder, which drops the prompt for a model that takes none.
  if (condition === "vocab") return transcriptionSession(realtimeModel, transcribeModel, vocabPrompt());
  return update;
}

interface TrialResult {
  echo: unknown;
  connectMs: number;
  failed: boolean;
  failCode: string | null;
  transcript: string | null;
  firstDeltaMs: number | null;
  deltasBeforeCommit: number;
  completedMs: number | null;
  completedCount: number;
  extraTranscripts: string[];
  usage: unknown;
  languages: unknown;
}

async function trial(realtimeModel: string, transcribeModel: string, apiKey: string, condition: Condition, pcm: Int16Array): Promise<TrialResult> {
  const opened = Date.now();
  const transport: RealtimeTransport = await openRealtime(realtimeModel, ownKey(apiKey));
  const events: { at: number; event: RealtimeEvent }[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  transport.onEvent((event) => {
    events.push({ at: Date.now(), event });
    wake?.();
  });
  transport.onClose(() => {
    closed = true;
    wake?.();
  });
  const until = async (match: (e: RealtimeEvent) => boolean, ms: number): Promise<RealtimeEvent> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const err = events.find((e) => e.event.type === "error");
      if (err) {
        const code = (err.event["error"] as { code?: unknown } | undefined)?.code;
        throw new Error(`error event (${safe(code) ?? "no code"})`);
      }
      const hit = events.find((e) => match(e.event));
      if (hit) return hit.event;
      if (closed) throw new Error("closed");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("timeout");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = null;
    }
  };
  try {
    transport.send(sessionUpdate(realtimeModel, transcribeModel, condition));
    const echo = await until((e) => e.type === "session.updated", 10_000);
    const connectMs = Date.now() - opened;
    const sent = events.length;
    if (PACE === "stream") {
      // Each chunk goes when its 100 ms of audio would have been recorded; the app's own events
      // (audioEvents) build the appends, and each slice's trailing commit is dropped.
      const audioStart = Date.now();
      const chunks = Math.ceil(pcm.length / STREAM_CHUNK_SAMPLES);
      for (let i = 0; i < chunks; i += 1) {
        const due = audioStart + (i + 1) * STREAM_CHUNK_MS;
        const wait = due - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        const slice = pcm.subarray(i * STREAM_CHUNK_SAMPLES, (i + 1) * STREAM_CHUNK_SAMPLES);
        for (const event of audioEvents(slice)) if (event["type"] !== "input_audio_buffer.commit") transport.send(event);
      }
      transport.send({ type: "input_audio_buffer.commit" });
    } else {
      for (const event of audioEvents(pcm)) transport.send(event);
    }
    const committed = Date.now();
    const isDone = (e: RealtimeEvent): boolean =>
      e.type === "conversation.item.input_audio_transcription.completed" || e.type === "conversation.item.input_audio_transcription.failed";
    const first = await until(isDone, 30_000);
    await new Promise((resolve) => setTimeout(resolve, GRACE_MS));
    const after = events.slice(sent);
    const done = after.filter((e) => isDone(e.event));
    const firstDone = done[0]!;
    const delta = after.find((e) => e.event.type === "conversation.item.input_audio_transcription.delta");
    const failed = first.type.endsWith("failed");
    const failCode = failed ? safe((first["error"] as { code?: unknown } | undefined)?.code) : null;
    const transcript = typeof first["transcript"] === "string" ? first["transcript"] : null;
    const session = echo["session"] as { audio?: { input?: { transcription?: unknown } } } | undefined;
    return {
      echo: session?.audio?.input?.transcription ?? null,
      connectMs,
      failed,
      failCode,
      transcript,
      firstDeltaMs: delta ? delta.at - committed : null,
      deltasBeforeCommit: after.filter((e) => e.event.type === "conversation.item.input_audio_transcription.delta" && e.at < committed).length,
      completedMs: firstDone.at - committed,
      completedCount: done.length,
      extraTranscripts: done.slice(1).map((e) => (typeof e.event["transcript"] === "string" ? e.event["transcript"] : "")),
      usage: first["usage"] ?? null,
      languages: first["languages"] ?? null,
    };
  } finally {
    transport.close();
  }
}

// --- main ----------------------------------------------------------------------------------------

let voice: PiperSynthesizer | null = null;

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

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
  if (CLIPS_DIR !== undefined) {
    const phrases = JSON.parse(readFileSync(join(CLIPS_DIR, "phrases.json"), "utf8")) as string[];
    phrases.forEach((phrase, i) => {
      const file = join(CLIPS_DIR, `${String(i + 1).padStart(2, "0")}.wav`);
      if (!existsSync(file)) return;
      const wav = new Uint8Array(readFileSync(file));
      const { rate, samples } = readPcm16Wav(wav);
      clips.push({ phrase, variant: "voice", wav, seconds: samples.length / rate });
    });
    console.log(`her voice set: ${clips.length} of ${phrases.length} phrases recorded (${CLIPS_DIR})`);
    if (CONDITIONS.includes("vocab")) console.log(`vocabulary prompt: ${vocabPrompt()}`);
  }
  for (const phrase of CLIPS_DIR === undefined ? PHRASES : []) {
    const spoken = await speaker.synthesize(phrase);
    for (const variant of SHORT_VARIANTS) {
      const wav = variantOf(spoken, variant);
      const { rate, samples } = readPcm16Wav(wav);
      clips.push({ phrase, variant, wav, seconds: samples.length / rate });
    }
  }
  if (LONG && CLIPS_DIR === undefined) {
    const wav = await speaker.synthesize(LONG_PHRASE);
    const { rate, samples } = readPcm16Wav(wav);
    clips.push({ phrase: LONG_PHRASE, variant: "long", wav, seconds: samples.length / rate });
    console.log(`long clip: ${(samples.length / rate).toFixed(1)} s`);
  }
  const perPass = clips.reduce((sum, c) => sum + c.seconds, 0) * TRIALS * CONDITIONS.length;
  const estimate = TRANSCRIBERS.reduce((sum, m) => sum + (perPass / 60) * MODELS[m]!.usdPerMinute, 0);
  console.log(
    `${clips.length} clips; ${TRIALS} trials x ${CONDITIONS.length} condition(s) x ${TRANSCRIBERS.length} model(s) = ` +
      `${clips.length * TRIALS * CONDITIONS.length * TRANSCRIBERS.length} transcriptions`,
  );
  console.log(gate.line);
  console.log(`audio to send: ${((perPass * TRANSCRIBERS.length) / 60).toFixed(1)} min, estimated $${estimate.toFixed(3)} (cap $${CAP_USD.toFixed(2)})`);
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
  interface Tally {
    latin: number;
    other: number;
    none: number;
    failed: number;
    error: number;
    exact: number;
    wer: number[];
    completedMs: number[];
    connectMs: number[];
    multi: number;
    usage: number;
    deltasBefore: number[];
  }
  const tally = new Map<string, Tally>();
  for (const transcribeModel of TRANSCRIBERS) {
    for (const condition of CONDITIONS) {
      for (const c of clips) {
        const pcm = wavToRealtimePcm(c.wav);
        for (let t = 0; t < TRIALS; t += 1) {
          const key = `${transcribeModel} | ${condition} | ${c.variant}`;
          const n = tally.get(key) ?? { latin: 0, other: 0, none: 0, failed: 0, error: 0, exact: 0, wer: [], completedMs: [], connectMs: [], multi: 0, usage: 0, deltasBefore: [] };
          tally.set(key, n);
          try {
            const r = await trial(model, transcribeModel, apiKey, condition, pcm);
            const echoKey = `${transcribeModel} | ${condition}`;
            if (!(echoKey in echoes)) {
              echoes[echoKey] = r.echo;
              console.log(`session.updated transcription config (${echoKey}): ${JSON.stringify(r.echo)}`);
              console.log(`  first usage seen: ${JSON.stringify(r.usage)}; languages: ${JSON.stringify(r.languages)}`);
            }
            n.connectMs.push(r.connectMs);
            if (r.completedMs !== null) n.completedMs.push(r.completedMs);
            if (r.completedCount > 1) n.multi += 1;
            n.deltasBefore.push(r.deltasBeforeCommit);
            if (r.usage !== null) n.usage += 1;
            if (r.failed || r.transcript === null) n.failed += 1;
            else {
              n[heardScript(r.transcript)] += 1;
              const w = wer(c.phrase, r.transcript);
              n.wer.push(w);
              if (w === 0) n.exact += 1;
            }
            const script = r.transcript === null ? null : heardScript(r.transcript);
            rows.push({ transcribeModel, condition, phrase: c.phrase, variant: c.variant, trial: t, ...r, script, wer: r.transcript === null ? null : wer(c.phrase, r.transcript) });
            if (script === "other") console.log(`  NOT ENGLISH: ${key} | "${c.phrase}" -> ${JSON.stringify(r.transcript)}`);
            if (r.failed) console.log(`  failed: ${key} | "${c.phrase}" (${r.failCode ?? "no code"})`);
            if (c.variant === "voice" && r.transcript !== null && wer(c.phrase, r.transcript) > 0) console.log(`  miss: ${key} | "${c.phrase}" -> ${JSON.stringify(r.transcript)}`);
            if (r.completedCount > 1) console.log(`  ${r.completedCount} completed events for one commit: ${key}`);
          } catch (error) {
            n.error += 1;
            rows.push({ transcribeModel, condition, phrase: c.phrase, variant: c.variant, trial: t, error: error instanceof Error ? error.message : "error" });
            console.log(`  error: ${key} | "${c.phrase.slice(0, 30)}": ${error instanceof Error ? error.message : "error"}`);
          }
        }
      }
    }
  }

  console.log(`\npace: ${PACE}. "ms to words" is from the commit (Enter) to the first completed event.`);
  console.log("model | condition | variant: latin/other/none/failed/error | exact | mean WER | median ms to words | median ms to set up | >1 completed | usage | median deltas before commit");
  for (const [key, n] of tally) {
    const meanWer = n.wer.length === 0 ? "-" : (n.wer.reduce((a, b) => a + b, 0) / n.wer.length).toFixed(3);
    console.log(
      `  ${key}: ${n.latin}/${n.other}/${n.none}/${n.failed}/${n.error} | ${n.exact} | ${meanWer} | ${median(n.completedMs) ?? "-"} | ` +
        `${median(n.connectMs) ?? "-"} | ${n.multi} | ${n.usage} | ${median(n.deltasBefore) ?? "-"}`,
    );
  }
  writeFileSync(join(OUT!, "transcribe-language-recon.json"), `${JSON.stringify({ model, pace: PACE, transcribers: TRANSCRIBERS, echoes, whisperHeard, rows }, null, 2)}\n`);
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
