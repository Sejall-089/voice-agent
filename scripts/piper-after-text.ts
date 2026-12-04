// M37a, free and local. The "Realtime decides in text, Piper speaks" variant: given a realtime
// recon run made with `--mode text`, time local Piper on each answer's first sentence and on the
// whole answer, and estimate Enter-to-first-audio as (transcript + response.done) + Piper.
//
//   npx vite-node scripts/piper-after-text.ts <text-mode recon json>
//
// Sends nothing anywhere. The answers' text is the model's, already in the recon output.
import "dotenv/config";
import { readFileSync } from "node:fs";
import { PiperSynthesizer } from "../src/core/synthesizers/PiperSynthesizer.ts";

const file = process.argv[2];
if (!file) throw new Error("usage: piper-after-text.ts <text-mode recon json>");
const env = process.env;
if (!env["PIPER_EXE_PATH"] || !env["PIPER_MODEL_PATH"]) throw new Error("PIPER_EXE_PATH / PIPER_MODEL_PATH are not set.");
const voice = new PiperSynthesizer({
  exePath: env["PIPER_EXE_PATH"],
  modelPath: env["PIPER_MODEL_PATH"],
  ...(env["PIPER_DATA_DIR"] ? { dataDir: env["PIPER_DATA_DIR"] } : {}),
  legacyFlags: env["PIPER_LEGACY_FLAGS"] === "1",
});

interface Row {
  case: string;
  calls?: unknown[];
  spoken?: string;
  transcriptMs?: number;
  responseDoneMs?: number;
}

const firstSentence = (text: string): string => /^.*?[.!?](\s|$)/s.exec(text)?.[0].trim() ?? text;

async function timed(text: string): Promise<number> {
  const started = performance.now();
  await voice.synthesize(text);
  return Math.round(performance.now() - started);
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
};

const rows = (JSON.parse(readFileSync(file, "utf8")) as { realtime: Row[] }).realtime.filter(
  (r) => (r.calls ?? []).length === 0 && (r.spoken ?? "").trim().length > 0,
);
await timed("Warming up."); // the app's Piper is warm after its first line
const first: number[] = [];
const whole: number[] = [];
for (const r of rows) {
  const text = r.spoken!;
  const s = await timed(firstSentence(text));
  const w = await timed(text);
  const decided = (r.transcriptMs ?? 0) + (r.responseDoneMs ?? 0);
  first.push(decided + s);
  whole.push(decided + w);
  console.log(`${r.case}: decided ${decided} ms; piper first sentence ${s} ms, whole ${w} ms (${text.length} chars)`);
}
console.log(`Enter to first audio, Piper on the first sentence: median ${median(first)} ms (${Math.min(...first)}–${Math.max(...first)})`);
console.log(`Enter to first audio, Piper on the whole answer:   median ${median(whole)} ms (${Math.min(...whole)}–${Math.max(...whole)})`);
// The synthesizer's warm Piper process would otherwise keep node alive.
process.exit(0);
