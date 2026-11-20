// win32 explicitly: a Windows-only app, so paths do not depend on the OS the tests run on.
import { win32 } from "node:path";
const { join, resolve, sep } = win32;

// The optional voice download (M35, B7): every decision, pure, tested in tests/voicePack.test.ts.
// src/main/speech/VoiceDownloader.ts does the IO.
//
// THE PINS were transcribed from a real download (2026-11-20, scripts in B7's recon), never typed
// from documentation: each URL is an IMMUTABLE ref (a GitHub release tag, a Hugging Face commit),
// and the two Hugging Face hashes are also the ones Hugging Face publishes. The hash is the guard:
// whatever a server sends, nothing is unzipped, run or installed unless it matches.
//
// Piper 1.2.0 passed the UTF-8 gate (scripts/voice-gate-recon.ts: an accented sentence sounded
// like its ASCII twin, not like its codepage-garbled twin, through the app's own PiperSynthesizer
// and WhisperCppTranscriber), so spoken replies are in the pack.

export interface VoiceAsset {
  id: "whisper-bin" | "whisper-model" | "piper-bin" | "voice-model" | "voice-config";
  label: string; // what the window and the sentences call it
  url: string;
  sha256: string;
  bytes: number;
  kind: "zip" | "file";
  // The folder inside the pack this lands in (a zip is extracted there; a file is placed there).
  into: string;
  fileName: string;
  // For a zip: the size once extracted (measured), for the disk-space check.
  extractedBytes?: number;
}

const HF_WHISPER = "5359861c739e955e79d9a303bcbc70fb988958b1";
const HF_VOICES = "42301ec547bc2939386cf0ae9f9050ca05b1d3af";

export const VOICE_PACK: readonly VoiceAsset[] = [
  {
    id: "whisper-bin",
    label: "the speech recognizer (whisper.cpp 1.9.2)",
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip",
    sha256: "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a",
    bytes: 8_194_445,
    kind: "zip",
    into: "whisper",
    fileName: "whisper-bin-x64.zip",
    extractedBytes: 20_848_640,
  },
  {
    id: "whisper-model",
    label: "the speech recognition model (base.en)",
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${HF_WHISPER}/ggml-base.en.bin`,
    sha256: "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002",
    bytes: 147_964_211,
    kind: "file",
    into: "whisper",
    fileName: "ggml-base.en.bin",
  },
  {
    id: "piper-bin",
    label: "the voice engine (Piper 1.2.0)",
    url: "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip",
    sha256: "f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea",
    bytes: 22_477_236,
    kind: "zip",
    into: "piper",
    fileName: "piper_windows_amd64.zip",
    extractedBytes: 38_846_222,
  },
  {
    id: "voice-model",
    label: "the voice (ljspeech)",
    url: `https://huggingface.co/rhasspy/piper-voices/resolve/${HF_VOICES}/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx`,
    sha256: "6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22",
    bytes: 63_531_379,
    kind: "file",
    into: "voices",
    fileName: "en_US-ljspeech-medium.onnx",
  },
  {
    id: "voice-config",
    label: "the voice's settings file",
    url: `https://huggingface.co/rhasspy/piper-voices/resolve/${HF_VOICES}/en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx.json`,
    sha256: "141d612cc0a95ed7efc1ca936b845c2364967f2e9217c5dbfcf69fc4d6c65860",
    bytes: 4_972,
    kind: "file",
    into: "voices",
    fileName: "en_US-ljspeech-medium.onnx.json",
  },
];

// Where things are inside the installed pack, relative to it (measured zip layouts: whisper's
// entries are "Release/…", Piper's are "piper/…").
export const PACK_PATHS = {
  whisperExe: join("whisper", "Release", "whisper-cli.exe"),
  whisperModel: join("whisper", "ggml-base.en.bin"),
  piperExe: join("piper", "piper", "piper.exe"),
  piperModel: join("voices", "en_US-ljspeech-medium.onnx"),
} as const;

export const PACK_FOLDER = "speech";
export const MANIFEST_FILE = "installed.json";
export const PACK_VERSION = 1;

export function packDownloadBytes(pack: readonly VoiceAsset[] = VOICE_PACK): number {
  return pack.reduce((sum, asset) => sum + asset.bytes, 0);
}

// "about 240 MB" — what the button says, from the pins.
export function packSizeLabel(pack: readonly VoiceAsset[] = VOICE_PACK): string {
  return `about ${Math.round(packDownloadBytes(pack) / 1_000_000 / 10) * 10} MB`;
}

// Free space needed while installing: every download (kept until the install is done) plus every
// zip extracted, plus 10%. Models are hard-linked into place, not copied, so they count once.
export function diskNeeded(pack: readonly VoiceAsset[] = VOICE_PACK): number {
  const total = pack.reduce((sum, asset) => sum + asset.bytes + (asset.extractedBytes ?? 0), 0);
  return Math.ceil(total * 1.1);
}

// ZIP ENTRY VALIDATION, before anything is extracted. `names` from `tar -tf`, `lines` from
// `tar -tvf` (measured: one line each, same order; the first character is the type — "-" file,
// "d" folder, "l" symbolic link, "h" hard link). An entry is refused if it would land outside the
// target folder — absolute, a drive letter, a `..` that climbs out — or if it is a link, which
// could point anywhere. Returns the first offending entry, or null when every entry is safe.
export function unsafeZipEntry(names: readonly string[], lines: readonly string[], target: string): string | null {
  if (names.length !== lines.length) return "(the listing could not be read)";
  const root = resolve(target);
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!;
    const type = lines[i]!.charAt(0);
    if (type !== "-" && type !== "d") return name;
    if (name === "" || name.includes("\0")) return name;
    if (/^[\\/]/.test(name) || /^[A-Za-z]:/.test(name)) return name;
    const landed = resolve(root, name.replace(/\//g, "\\"));
    if (landed !== root && !landed.startsWith(root + sep)) return name;
  }
  return null;
}

// installed.json — written LAST, into the staging folder before it is renamed into place, so a
// pack folder without a valid manifest is never mistaken for a good one.
export interface PackManifest {
  version: number;
  installedAt: string;
  assets: Record<string, string>; // id -> sha256
  // Did whisper-cli and piper start (`--help`, exit 0)? False on a PC missing the VC++ runtime:
  // the files are good, but nothing is turned on until "Check again" passes.
  startsOk: boolean;
}

export function manifestValid(manifest: unknown, pack: readonly VoiceAsset[] = VOICE_PACK): manifest is PackManifest {
  if (typeof manifest !== "object" || manifest === null) return false;
  const m = manifest as Record<string, unknown>;
  if (m["version"] !== PACK_VERSION || typeof m["startsOk"] !== "boolean") return false;
  const assets = m["assets"];
  if (typeof assets !== "object" || assets === null) return false;
  return pack.every((asset) => (assets as Record<string, unknown>)[asset.id] === asset.sha256);
}

// The paths the app uses when the pack is installed, started and present — the LOWEST layer of
// the configuration (core/config.ts `defaults`): settings and, from source, .env still win.
// Piper 1.2.0 takes `--model/--output_file` (PIPER_LEGACY_FLAGS) and finds its espeak-ng data beside
// piper.exe by itself; PIPER_DATA_DIR is deliberately NOT set — 1.2.0 has no `--data-dir` and exits
// 0xC0000409 on a flag it does not know (measured by tts-recon).
export function speechDefaults(
  packDir: string,
  manifest: unknown,
  exists: (path: string) => boolean,
): Record<string, string> {
  if (!manifestValid(manifest) || !manifest.startsOk) return {};
  const paths = {
    WHISPER_EXE_PATH: join(packDir, PACK_PATHS.whisperExe),
    WHISPER_MODEL_PATH: join(packDir, PACK_PATHS.whisperModel),
    PIPER_EXE_PATH: join(packDir, PACK_PATHS.piperExe),
    PIPER_MODEL_PATH: join(packDir, PACK_PATHS.piperModel),
  };
  if (!Object.values(paths).every((path) => exists(path)) || !exists(`${paths.PIPER_MODEL_PATH}.json`)) return {};
  return { ...paths, PIPER_LEGACY_FLAGS: "1" };
}

// What went wrong, in words that say what to do. Classified from the shapes MEASURED under
// Electron's own Node (20.18.3), identical to Node 24's:
//   unresolvable host  TypeError("fetch failed") ← Error code ENOTFOUND
//   cut mid-file       TypeError("terminated")   ← SocketError code UND_ERR_SOCKET
//   cancel             DOMException name AbortError
// plus the downloader's own: an HTTP status, a stall (no bytes for 30 s), a checksum mismatch,
// disk full, a refused zip, a failed unzip.
export type DownloadFailure =
  | { kind: "offline" }
  | { kind: "cut" }
  | { kind: "stalled" }
  | { kind: "http"; status: number }
  | { kind: "cancelled" }
  | { kind: "checksum"; label: string }
  | { kind: "disk"; neededMb: number }
  | { kind: "unsafe-zip"; label: string }
  | { kind: "unzip"; label: string }
  // The files are right, but a program in them would not start for a reason other than the
  // missing VC++ runtime (that one is its own state, with its own way out).
  | { kind: "wont-start"; detail: string }
  | { kind: "other" };

export const STALL_CODE = "VOICE_STALL";

function causeCodes(error: unknown): string[] {
  const codes: string[] = [];
  let current: unknown = error;
  for (let i = 0; i < 4 && typeof current === "object" && current !== null; i++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") codes.push(code);
    current = (current as { cause?: unknown }).cause;
  }
  return codes;
}

export function classifyFetchError(error: unknown): DownloadFailure {
  const codes = causeCodes(error);
  if (codes.includes(STALL_CODE)) return { kind: "stalled" };
  if ((error as { name?: unknown } | null)?.name === "AbortError") return { kind: "cancelled" };
  if (codes.includes("ENOSPC")) return { kind: "disk", neededMb: Math.ceil(diskNeeded() / 1_000_000) };
  if (codes.some((code) => ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"].includes(code))) {
    return { kind: "offline" };
  }
  if (codes.some((code) => ["UND_ERR_SOCKET", "ECONNRESET", "EPIPE", "UND_ERR_CLOSED"].includes(code))) return { kind: "cut" };
  if (error instanceof TypeError && error.message === "terminated") return { kind: "cut" };
  return { kind: "other" };
}

const NOTHING = "Nothing was installed.";

export function failureSentence(failure: DownloadFailure): string {
  switch (failure.kind) {
    case "offline":
      return `I couldn't reach the download server. Check your internet connection, then press Retry. ${NOTHING}`;
    case "cut":
      return `The connection was cut during the download. Press Retry: it carries on from the file that failed. ${NOTHING}`;
    case "stalled":
      return `The download stopped receiving data for 30 seconds. Press Retry: it carries on from the file that failed. ${NOTHING}`;
    case "http":
      return `The download server answered ${failure.status}, so the file couldn't be fetched. Press Retry later. ${NOTHING}`;
    case "cancelled":
      return `Download cancelled. ${NOTHING}`;
    case "checksum":
      return `The download of ${failure.label} didn't match its expected checksum, so it was deleted. ${NOTHING} Press Retry.`;
    case "disk":
      return `There isn't enough free disk space: the voice files need about ${failure.neededMb} MB while installing. Free some space, then press Retry. ${NOTHING}`;
    case "unsafe-zip":
      return `${capitalise(failure.label)} contains a file path that would land outside its folder, so it was refused and deleted. ${NOTHING}`;
    case "unzip":
      return `${capitalise(failure.label)} couldn't be unpacked. Press Retry. ${NOTHING}`;
    case "wont-start":
      return `The voice files were downloaded, but ${failure.detail} ${NOTHING}`;
    case "other":
      return `The download failed. Press Retry. ${NOTHING}`;
  }
}

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// What the Settings window shows while it polls — in voiceState.ts, which the renderer can import.
export { VOICE_ACTIVE, VOICE_READY, type VoiceState } from "./voiceState.ts";
