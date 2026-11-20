// B7 recon: the tts-recon gate, decided WITHOUT ears, through the app's REAL classes.
//
//   npx vite-node scripts/voice-gate-recon.ts -- <voice-pack folder>
//
// The folder holds what scripts/voice-pack-recon downloaded and extracted:
//   whisper-bin-x64/Release/whisper-cli.exe, ggml-base.en.bin,
//   piper_windows_amd64/piper/piper.exe, en_US-ljspeech-medium.onnx (+ .onnx.json).
//
// 1. PiperSynthesizer in legacy (1.2.0) mode says the SAME sentence three ways:
//      accented  — real UTF-8: "café", "naïve", an en dash;
//      ascii     — the same words without accents;
//      garbled   — what a codepage misreading of those UTF-8 bytes looks like ("cafÃ©"…).
//    If 1.2.0 reads stdin as UTF-8, `accented` sounds like `ascii`, not like `garbled`.
// 2. WhisperCppTranscriber (the downloaded v1.9.2 build, the app's own flags) transcribes each.
//    That is also the proof that this whisper build works with the arguments the app passes.
// Prints durations and transcripts; exits 0 when the gate passes, 1 otherwise.
import { join } from "node:path";
import { PiperSynthesizer } from "../src/core/synthesizers/PiperSynthesizer.ts";
import { WhisperCppTranscriber } from "../src/core/transcribers/WhisperCppTranscriber.ts";

const folder = process.argv[process.argv.length - 1] as string;
const piper = new PiperSynthesizer({
  exePath: join(folder, "piper_windows_amd64", "piper", "piper.exe"),
  modelPath: join(folder, "en_US-ljspeech-medium.onnx"),
  legacyFlags: true,
});
const whisper = new WhisperCppTranscriber({
  exePath: join(folder, "whisper-bin-x64", "Release", "whisper-cli.exe"),
  modelPath: join(folder, "ggml-base.en.bin"),
});

const SENTENCES = {
  accented: "We met at the café – a naïve plan, said Zoë.",
  ascii: "We met at the cafe - a naive plan, said Zoe.",
  garbled: Buffer.from("We met at the café – a naïve plan, said Zoë.", "utf8").toString("latin1"),
};

// A RIFF WAV's duration from its header (16-bit PCM, as Piper writes).
function durationMs(wav: Uint8Array): number {
  const view = Buffer.from(wav);
  const rate = view.readUInt32LE(24);
  const channels = view.readUInt16LE(22);
  const dataAt = view.indexOf("data", 12);
  const bytes = view.readUInt32LE(dataAt + 4);
  return Math.round((bytes / (rate * channels * 2)) * 1000);
}

const results: Record<string, { ms: number; text: string }> = {};
for (const [name, sentence] of Object.entries(SENTENCES)) {
  const wav = await piper.synthesize(sentence);
  const ms = durationMs(wav);
  const text = await whisper.transcribe({ wav, durationMs: ms });
  results[name] = { ms, text };
  console.log(`${name.padEnd(9)} ${String(ms).padStart(5)} ms  whisper: ${JSON.stringify(text)}`);
}
piper.dispose?.();

const a = results["accented"]!;
const b = results["ascii"]!;
const g = results["garbled"]!;
const closeToAscii = Math.abs(a.ms - b.ms) < Math.abs(a.ms - g.ms);
const words = (t: string): boolean => /caf/i.test(t) && /na[iï]ve/i.test(t);
const gate = closeToAscii && words(a.text);
console.log(`\naccented vs ascii: ${a.ms - b.ms} ms; accented vs garbled: ${a.ms - g.ms} ms`);
console.log(`GATE ${gate ? "PASS" : "FAIL"}: 1.2.0 ${gate ? "reads UTF-8 correctly" : "does NOT read UTF-8 correctly"}`);
process.exit(gate ? 0 : 1);
