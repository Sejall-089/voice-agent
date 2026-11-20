// Voice-pack recon (M35, B7): the REAL downloader against the REAL URLs (real network).
//
//   npx vite-node scripts/voice-pack-recon.ts -- --tampered
//       Fetches ONE small real file (the voice's 5 KB settings file, from Hugging Face) with its
//       pin deliberately altered. PASS = the checksum failure sentence, and nothing installed.
//
//   npx vite-node scripts/voice-pack-recon.ts -- --full <folder>
//       Downloads the WHOLE pinned pack (~242 MB; GitHub's servers can be slow — measured 5 min
//       for 22 MB once) into <folder>\speech. PASS = installed, with the pack's paths resolving.
//
// Writes only inside a temporary folder (--tampered) or the folder given (--full).
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VOICE_PACK, failureSentence } from "../src/core/speech/voicePack.ts";
import { VoiceDownloader, readSpeechDefaults } from "../src/main/speech/VoiceDownloader.ts";

async function tampered(): Promise<boolean> {
  const userData = mkdtempSync(join(tmpdir(), "va-voice-tampered-"));
  const config = VOICE_PACK.find((asset) => asset.id === "voice-config")!;
  const state = await new VoiceDownloader({ userData, pack: [{ ...config, sha256: "0".repeat(64) }] }).start();
  const expected = failureSentence({ kind: "checksum", label: config.label });
  const left = readdirSync(userData);
  const ok =
    state.state === "failed" &&
    state.sentence === expected &&
    !left.includes("speech") &&
    !existsSync(join(userData, "speech.download", config.fileName));
  console.log(`state: ${JSON.stringify(state)}`);
  console.log(`left in the folder: ${left.join(", ") || "(nothing)"}`);
  console.log(`${ok ? "PASS" : "FAIL"}  a tampered pin: the real file was fetched, did not match, was deleted, and nothing was installed`);
  rmSync(userData, { recursive: true, force: true });
  return ok;
}

async function full(userData: string): Promise<boolean> {
  const downloader = new VoiceDownloader({ userData });
  const started = Date.now();
  const timer = setInterval(() => {
    const now = downloader.status();
    if (now.state === "downloading") console.log(`  ${now.label}: ${Math.round(now.received / 1e6)} of ${Math.round(now.total / 1e6)} MB`);
  }, 10_000);
  const state = await downloader.start();
  clearInterval(timer);
  const defaults = readSpeechDefaults(userData);
  console.log(`state: ${JSON.stringify(state)} after ${Math.round((Date.now() - started) / 1000)} s`);
  console.log(`resolved: ${Object.keys(defaults).join(", ") || "(nothing)"}`);
  const ok = state.state === "installed" && Object.keys(defaults).length === 5;
  console.log(`${ok ? "PASS" : "FAIL"}  the whole pinned pack, from the real URLs`);
  return ok;
}

const args = process.argv.slice(2);
const at = args.indexOf("--full");
const ok = args.includes("--tampered")
  ? await tampered()
  : at !== -1 && args[at + 1] !== undefined
    ? await full(args[at + 1]!)
    : (console.error("usage: npx vite-node scripts/voice-pack-recon.ts -- --tampered | --full <folder>"), false);
// NOT process.exit(): on Windows it can abort Node with a libuv assertion while fetch's keep-alive
// socket is still closing (the first run PASSED, then exited -1073740791). Set the code and let the
// process end by itself.
process.exitCode = ok ? 0 : 1;
