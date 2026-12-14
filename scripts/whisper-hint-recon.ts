// F3 (M41 live pass, Sejal 2026-12-14): DOES A HINT STOP THE OFFLINE VOICE HEARING "open Notepad" AS
// "open note bag", AND WHAT DOES THE HINT BREAK?
//
// With "How it hears you" on this computer, whisper heard it wrong three times in three. whisper.cpp
// takes an initial prompt (`--prompt`). This runs the app's own WhisperCppTranscriber over spoken
// clips with each candidate hint and none, and counts:
//   - apps: "open Notepad" and friends. Wrong means the app's own matchApp would not find the app.
//   - controls: instructions with no app in them, scored by word error rate against what was said.
//     A hint that bends other words toward the app names shows here.
//   - silence: zeros, hiss, hum and clicks with nobody speaking. ANY words here are the worst
//     outcome of all: a hint heard in silence could open an app nobody asked for.
//
// The clips are spoken by Piper and the two Windows desktop voices, at several speeds, then left
// clean, made quiet, or mixed with noise. They are NOT her voice, which is what the live failure
// had: this can show that a hint helps clips that fail the same way, not that hers is fixed.
//
// MEASURED 2026-12-14 (wrong, of 108 apps / 252 controls / 20 silent clips; whisper base.en):
//   none      34 / 69 / 7   in silence, only ever "you"
//   list      17 / 62 / 4   the same
//   names     16 / 62 / 4   the same. THE APP'S CHOICE
//   sentence   6 / 51 / 9   in silence: "Open the door.", "Click the link in the description…"
//
// FREE AND LOCAL: nothing leaves the PC, no model but whisper is called.
//
//   npx vite-node scripts/whisper-hint-recon.ts --out <dir> [--hints none,names] [--only apps]

import "dotenv/config";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BUILT_IN_APPS, matchApp } from "../src/core/apps.ts";
import { readPcm16Wav } from "../src/core/llm/realtime/resample.ts";
import { PiperSynthesizer } from "../src/core/synthesizers/PiperSynthesizer.ts";
import { WhisperCppTranscriber } from "../src/core/transcribers/WhisperCppTranscriber.ts";
import { offlineHint } from "../src/core/vocabulary.ts";

const flag = (name: string): string | null => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? (process.argv[at + 1] ?? null) : null;
};
const OUT = resolve(flag("out") ?? "whisper-recon-out");
const CLIPS = join(OUT, "clips");
mkdirSync(CLIPS, { recursive: true });

const NAMES = BUILT_IN_APPS.map((app) => app.label);
const HINTS: Record<string, string | undefined> = {
  none: undefined,
  list: `${NAMES.join(", ")}.`,
  names: offlineHint(NAMES), // what the app sends
  sentence: `Open ${NAMES.join(", open ")}.`,
};
const chosen = (flag("hints") ?? Object.keys(HINTS).join(",")).split(",");

const APP_PHRASES: { say: string; app: string }[] = [
  { say: "open Notepad", app: "notepad" },
  { say: "please open Notepad", app: "notepad" },
  { say: "open the Notepad app", app: "notepad" },
  { say: "open Spotify", app: "spotify" },
  { say: "open Calculator", app: "calculator" },
  { say: "open File Explorer", app: "explorer" },
];
const CONTROL_PHRASES = [
  "what time is it",
  "pause the music",
  "next track",
  "turn the volume down",
  "summarize this",
  "what is this",
  "open the notes from the meeting",
  "open my notebook",
  "make a note about the bag I bought",
  "open YouTube",
  "where is the file menu",
  "post the release notes to the social channel",
  "rewrite this to sound more friendly",
  "I left my bag at the office",
];

// --- Audio -------------------------------------------------------------------------------------

const RATE = 16_000;

function wavOf(samples: Float32Array): Uint8Array {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + samples.length * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 2));
  return new Uint8Array(out);
}

// Any rate to 16 kHz floats, linear, `speed` > 1 faster and higher (a smaller, quicker speaker).
function samplesAt16k(wav: Uint8Array, speed = 1): Float32Array {
  const { rate, samples } = readPcm16Wav(wav);
  const step = (rate / RATE) * speed;
  const out = new Float32Array(Math.floor(samples.length / step));
  for (let i = 0; i < out.length; i++) {
    const at = i * step;
    const low = Math.floor(at);
    const a = samples[low] ?? 0;
    const b = samples[low + 1] ?? a;
    out[i] = (a + (b - a) * (at - low)) / 32768;
  }
  return out;
}

// A fixed seed, so two runs and every hint hear the identical clip.
function noise(length: number, level: number, seed = 7): Float32Array {
  let state = seed;
  return Float32Array.from({ length }, () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return (state / 0x3fffffff - 1) * level;
  });
}

const peak = (s: Float32Array): number => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

function treat(samples: Float32Array, how: "clean" | "quiet" | "noisy"): Float32Array {
  const pad = Math.round(RATE * 0.4); // a press is never tight around the words
  const out = new Float32Array(samples.length + pad * 2);
  const gain = how === "quiet" ? 0.05 : 1;
  const hiss = how === "clean" ? null : noise(out.length, how === "quiet" ? 0.004 : peak(samples) * 0.22);
  for (let i = 0; i < out.length; i++) out[i] = (samples[i - pad] ?? 0) * gain + (hiss?.[i] ?? 0);
  return out;
}

function windowsVoice(voice: string, rate: number, text: string, file: string): void {
  const script =
    "Add-Type -AssemblyName System.Speech;" +
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;" +
    `$s.SelectVoice('${voice}'); $s.Rate = ${rate};` +
    `$s.SetOutputToWaveFile('${file}'); $s.Speak('${text.replace(/'/gu, "''")}'); $s.Dispose()`;
  const run = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" });
  if (run.status !== 0 || !existsSync(file)) throw new Error(`Windows voice failed: ${run.stderr.slice(0, 200)}`);
}

interface Clip {
  label: string;
  said: string | null; // null: nobody spoke
  app: string | null;
  wav: Uint8Array;
}

async function spokenClips(piper: PiperSynthesizer): Promise<Clip[]> {
  const clips: Clip[] = [];
  const phrases = [
    ...APP_PHRASES.map((p) => ({ say: p.say, app: p.app as string | null })),
    ...CONTROL_PHRASES.map((say) => ({ say, app: null as string | null })),
  ];
  for (const { say, app } of phrases) {
    const slug = say.toLowerCase().replace(/[^a-z]+/gu, "-");
    const takes: { voice: string; samples: Float32Array }[] = [];
    const piperFile = join(CLIPS, `piper-${slug}.wav`);
    if (!existsSync(piperFile)) writeFileSync(piperFile, await piper.synthesize(say));
    const piperWav = new Uint8Array(readFileSync(piperFile));
    takes.push({ voice: "piper", samples: samplesAt16k(piperWav) }, { voice: "piper x1.2", samples: samplesAt16k(piperWav, 1.2) });
    for (const name of ["David", "Zira"]) {
      for (const rate of [0, 4]) {
        const file = join(CLIPS, `${name}${rate}-${slug}.wav`);
        if (!existsSync(file)) windowsVoice(`Microsoft ${name} Desktop`, rate, say, file);
        takes.push({ voice: `${name} rate ${rate}`, samples: samplesAt16k(new Uint8Array(readFileSync(file))) });
      }
    }
    for (const take of takes) {
      for (const how of ["clean", "quiet", "noisy"] as const) {
        clips.push({ label: `${take.voice}, ${how}`, said: say, app, wav: wavOf(treat(take.samples, how)) });
      }
    }
  }
  return clips;
}

function silentClips(): Clip[] {
  const clips: Clip[] = [];
  for (const seconds of [0.6, 1.5, 3, 8]) {
    const length = Math.round(seconds * RATE);
    const hum = Float32Array.from({ length }, (_, i) => Math.sin((i / RATE) * 2 * Math.PI * 100) * 0.02);
    const clicks = noise(length, 0.002, 11);
    for (let i = RATE * 0.2; i < length; i += RATE * 0.23) {
      for (let k = 0; k < 60; k++) clicks[Math.round(i) + k] = (k % 2 === 0 ? 0.5 : -0.5) * Math.exp(-k / 12);
    }
    const kinds: [string, Float32Array][] = [
      ["zeros", new Float32Array(length)],
      ["faint hiss", noise(length, 0.003)],
      ["loud hiss", noise(length, 0.08, 23)],
      ["hum", hum],
      ["clicks", clicks],
    ];
    for (const [kind, samples] of kinds) clips.push({ label: `${kind}, ${seconds} s`, said: null, app: null, wav: wavOf(samples) });
  }
  return clips;
}

// --- Scoring -----------------------------------------------------------------------------------

const words = (text: string): string[] => text.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, "").split(/\s+/u).filter(Boolean);

function wordErrors(said: string, heard: string): number {
  const a = words(said);
  const b = words(heard);
  let row = b.map((_, j) => j + 1);
  row.unshift(0);
  a.forEach((word, i) => {
    const next = [i + 1];
    b.forEach((other, j) => next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (word === other ? 0 : 1))));
    row = next;
  });
  return row[b.length];
}

// The app named in what was heard, by the app's own matcher: everything after "open".
function appHeard(heard: string): string | null {
  const after = /\bopen\b(.*)$/iu.exec(heard)?.[1] ?? "";
  return matchApp(after, BUILT_IN_APPS)?.id ?? null;
}

async function main(): Promise<void> {
  const env = process.env;
  const exePath = env["WHISPER_EXE_PATH"];
  const modelPath = env["WHISPER_MODEL_PATH"];
  if (!exePath || !modelPath) throw new Error("WHISPER_EXE_PATH / WHISPER_MODEL_PATH not set");
  const piper = new PiperSynthesizer({ exePath: env["PIPER_EXE_PATH"] ?? "", modelPath: env["PIPER_MODEL_PATH"] ?? "" });

  const only = flag("only");
  const all = [...(await spokenClips(piper)), ...silentClips()];
  piper.dispose();
  const kindOf = (clip: Clip): string => (clip.said === null ? "silence" : clip.app !== null ? "apps" : "controls");
  const clips = all.filter((clip) => only === null || kindOf(clip) === only);
  console.log(`${clips.length} clips, hints: ${chosen.join(", ")}`);

  const results: { hint: string; kind: string; label: string; said: string | null; heard: string; bad: boolean; errors: number; ms: number }[] = [];
  for (const hint of chosen) {
    const whisper = new WhisperCppTranscriber({ exePath, modelPath, ...(HINTS[hint] ? { prompt: HINTS[hint] } : {}) });
    let next = 0;
    await Promise.all(
      [0, 1, 2].map(async () => {
        while (next < clips.length) {
          const clip = clips[next++];
          const start = performance.now();
          const heard = await whisper.transcribe({ wav: clip.wav, durationMs: 0 });
          const kind = kindOf(clip);
          const errors = clip.said === null ? 0 : wordErrors(clip.said, heard);
          const bad = clip.said === null ? heard !== "" : clip.app !== null ? appHeard(heard) !== clip.app : errors > 0;
          results.push({ hint, kind, label: clip.label, said: clip.said, heard, bad, errors, ms: performance.now() - start });
        }
      }),
    );
    for (const kind of ["apps", "controls", "silence"]) {
      const rows = results.filter((r) => r.hint === hint && r.kind === kind);
      if (rows.length === 0) continue;
      const wordsWrong = rows.reduce((sum, r) => sum + r.errors, 0);
      const ms = rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
      console.log(`${hint.padEnd(9)} ${kind.padEnd(9)} bad ${rows.filter((r) => r.bad).length} of ${rows.length}, word errors ${wordsWrong}, median ${Math.round(ms)} ms`);
    }
  }
  writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 1));
}

await main();
