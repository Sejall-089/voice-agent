import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, linkSync, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { win32 } from "node:path";
import {
  MANIFEST_FILE,
  PACK_FOLDER,
  PACK_PATHS,
  PACK_VERSION,
  STALL_CODE,
  VOICE_PACK,
  classifyFetchError,
  diskNeeded,
  failureSentence,
  manifestValid,
  speechDefaults,
  unsafeZipEntry,
  type DownloadFailure,
  type PackManifest,
  type VoiceAsset,
  type VoiceState,
} from "../../core/speech/voicePack.ts";
import { VC_RUNTIME_MISSING, judgeBinary, type BinaryRun } from "../smoke/smokeReport.ts";
const { join } = win32;

// The voice download (M35, B7). Decisions are in core/speech/voicePack.ts; this does the IO, with
// every outside effect injectable, so tests/VoiceDownloader.test.ts runs it against a LOCAL server
// and a temporary folder — no internet.
//
// THE ORDER, and why:
//   1. Download each file to `<userData>\speech.download\<name>.part`, hashing as it streams. A
//      STALL — no bytes for 30 s — fails it; total time never does, so a slow line can finish.
//   2. Check the SHA-256 against the pin BEFORE anything is unzipped or run. Wrong: the file is
//      deleted and the sentence says so. Right: `.part` is renamed. A verified file is kept until
//      the install is done, so Retry after a cut starts at the file that failed.
//   3. Build the pack in `<userData>\speech.staging`: each zip's entries are checked (`tar -tf` +
//      `tar -tvf`) and refused if any would land outside its folder or is a link, THEN extracted
//      (`tar -xf`, Windows' own bsdtar); each model is hard-linked in.
//   4. Run whisper-cli and piper once (`--help`) in staging; write installed.json LAST.
//   5. Rename staging to `<userData>\speech` — the only moment the pack appears where the app
//      looks. Any failure or cancel before that removes the partial file and the staging folder;
//      a cancel also removes the downloads. Without a valid installed.json the app uses nothing.

export interface DownloaderIo {
  fetch: typeof globalThis.fetch;
  // Windows' own tar.exe (bsdtar), by full path: never one found on PATH.
  tar(args: string[]): Promise<{ status: number | null; stdout: string }>;
  runBinary(exe: string, args: string[]): Promise<BinaryRun>;
  freeBytes(folder: string): number | null;
}

export function realDownloaderIo(): DownloaderIo {
  const tarExe = join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "tar.exe");
  const run = (exe: string, args: string[], timeoutMs: number): Promise<{ status: number | null; stdout: string; errorCode: string | null; timedOut: boolean }> =>
    new Promise((resolve) => {
      let stdout = "";
      let timedOut = false;
      const child = spawn(exe, args, { windowsHide: true });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => (stdout += chunk));
      child.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        resolve({ status: null, stdout, errorCode: error.code ?? "UNKNOWN", timedOut: false });
      });
      child.on("close", (status) => {
        clearTimeout(timer);
        resolve({ status, stdout, errorCode: null, timedOut });
      });
    });
  return {
    fetch: (url, init) => globalThis.fetch(url, init),
    tar: async (args) => {
      const result = await run(tarExe, args, 120_000);
      return { status: result.errorCode === null ? result.status : null, stdout: result.stdout };
    },
    runBinary: async (exe, args) => {
      const result = await run(exe, args, 15_000);
      return { status: result.status, errorCode: result.errorCode, timedOut: result.timedOut };
    },
    freeBytes: (folder) => {
      try {
        const stats = statfsSync(folder);
        return stats.bavail * stats.bsize;
      } catch {
        return null;
      }
    },
  };
}

class Stop extends Error {
  constructor(readonly failure: DownloadFailure) {
    super(failure.kind);
  }
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export class VoiceDownloader {
  readonly packDir: string;
  private readonly downloadDir: string;
  private readonly stagingDir: string;
  private readonly oldDir: string;
  private readonly pack: readonly VoiceAsset[];
  private readonly stallMs: number;
  private current: VoiceState;
  private running: Promise<VoiceState> | null = null;
  private controller: AbortController | null = null;
  private cancelled = false;

  constructor(
    private readonly options: {
      userData: string;
      io?: DownloaderIo;
      pack?: readonly VoiceAsset[];
      stallMs?: number;
      // Whether this run started with the pack's paths in effect (so "installed" needs no restart).
      activeAtStartup?: boolean;
    },
  ) {
    this.packDir = join(options.userData, PACK_FOLDER);
    this.downloadDir = join(options.userData, `${PACK_FOLDER}.download`);
    this.stagingDir = join(options.userData, `${PACK_FOLDER}.staging`);
    this.oldDir = join(options.userData, `${PACK_FOLDER}.old`);
    this.pack = options.pack ?? VOICE_PACK;
    this.stallMs = options.stallMs ?? 30_000;
    const manifest = this.manifest();
    this.current =
      manifest === null
        ? { state: "not-installed" }
        : manifest.startsOk
          ? { state: "installed", restartToApply: options.activeAtStartup !== true }
          : { state: "needs-vc-runtime", sentence: VC_SENTENCE };
  }

  private get io(): DownloaderIo {
    return this.options.io ?? realDownloaderIo();
  }

  // The installed pack's manifest, or null when there is none or it is not valid for these pins.
  manifest(): PackManifest | null {
    try {
      const parsed = JSON.parse(readFileSync(join(this.packDir, MANIFEST_FILE), "utf8")) as unknown;
      return manifestValid(parsed, this.pack) ? parsed : null;
    } catch {
      return null;
    }
  }

  status(): VoiceState {
    return this.current;
  }

  // Starts (or joins) a download. Resolves with the final state.
  start(): Promise<VoiceState> {
    if (this.running !== null) return this.running;
    this.cancelled = false;
    this.running = this.run().finally(() => {
      this.running = null;
      this.controller = null;
    });
    return this.running;
  }

  cancel(): void {
    if (this.running === null) return;
    this.cancelled = true;
    this.controller?.abort();
  }

  // After the user installed the VC++ runtime: run the two programs again, in place.
  async checkAgain(): Promise<VoiceState> {
    const manifest = this.manifest();
    if (manifest === null) return this.current;
    const startsOk = await this.programsStart(this.packDir);
    if (startsOk === "vc" || startsOk === "ok") {
      const next: PackManifest = { ...manifest, startsOk: startsOk === "ok" };
      const path = join(this.packDir, MANIFEST_FILE);
      writeFileSync(`${path}.tmp`, JSON.stringify(next, null, 2));
      renameSync(`${path}.tmp`, path);
    }
    this.current =
      startsOk === "ok" ? { state: "installed", restartToApply: true } : startsOk === "vc" ? { state: "needs-vc-runtime", sentence: VC_SENTENCE } : { state: "failed", sentence: failureSentence({ kind: "wont-start", detail: startsOk.detail }), canRetry: true };
    return this.current;
  }

  private async run(): Promise<VoiceState> {
    try {
      rmSync(this.stagingDir, { recursive: true, force: true });
      rmSync(this.oldDir, { recursive: true, force: true });
      mkdirSync(this.downloadDir, { recursive: true });
      const free = this.io.freeBytes(this.options.userData);
      if (free !== null && free < diskNeeded(this.pack)) throw new Stop({ kind: "disk", neededMb: Math.ceil(diskNeeded(this.pack) / 1_000_000) });

      const total = this.pack.reduce((sum, asset) => sum + asset.bytes, 0);
      let done = 0;
      for (const asset of this.pack) {
        await this.fetchVerified(asset, done, total);
        done += asset.bytes;
      }

      this.current = { state: "installing" };
      for (const asset of this.pack) await this.place(asset);
      const starts = await this.programsStart(this.stagingDir);
      if (starts !== "ok" && starts !== "vc") throw new Stop({ kind: "wont-start", detail: starts.detail });
      const manifest: PackManifest = {
        version: PACK_VERSION,
        installedAt: new Date().toISOString(),
        assets: Object.fromEntries(this.pack.map((asset) => [asset.id, asset.sha256])),
        startsOk: starts === "ok",
      };
      writeFileSync(join(this.stagingDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2));
      if (this.cancelled) throw new Stop({ kind: "cancelled" });

      // The swap: the only moment the pack appears where the app looks.
      if (existsSync(this.packDir)) renameSync(this.packDir, this.oldDir);
      try {
        renameSync(this.stagingDir, this.packDir);
      } catch (error) {
        if (existsSync(this.oldDir) && !existsSync(this.packDir)) renameSync(this.oldDir, this.packDir);
        throw error;
      }
      rmSync(this.oldDir, { recursive: true, force: true });
      rmSync(this.downloadDir, { recursive: true, force: true });
      this.current = manifest.startsOk ? { state: "installed", restartToApply: true } : { state: "needs-vc-runtime", sentence: VC_SENTENCE };
      return this.current;
    } catch (error) {
      const failure = this.cancelled ? ({ kind: "cancelled" } as const) : error instanceof Stop ? error.failure : classifyFetchError(error);
      rmSync(this.stagingDir, { recursive: true, force: true });
      // A cancel means stop: the verified downloads go too. Any other failure keeps them, so Retry
      // carries on from the file that failed (each is hashed again before it is used).
      if (failure.kind === "cancelled") rmSync(this.downloadDir, { recursive: true, force: true });
      this.current = { state: "failed", sentence: failureSentence(failure), canRetry: true };
      return this.current;
    }
  }

  // One file, downloaded (or reused) and VERIFIED. Throws Stop on anything wrong.
  private async fetchVerified(asset: VoiceAsset, done: number, total: number): Promise<void> {
    const path = join(this.downloadDir, asset.fileName);
    const part = `${path}.part`;
    rmSync(part, { force: true });
    if (existsSync(path)) {
      if ((await sha256Of(path)) === asset.sha256) return;
      rmSync(path, { force: true });
    }
    this.current = { state: "downloading", label: asset.label, received: done, total };
    const controller = new AbortController();
    this.controller = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(Object.assign(new Error("no data for the stall limit"), { code: STALL_CODE })), this.stallMs);
    };
    const hash = createHash("sha256");
    const file = await open(part, "w");
    try {
      arm();
      const response = await this.io.fetch(asset.url, { signal: controller.signal, headers: { "user-agent": "voice-agent" } });
      if (response.status !== 200 || response.body === null) throw new Stop({ kind: "http", status: response.status });
      let received = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        arm();
        hash.update(value);
        await file.write(value);
        received += value.byteLength;
        this.current = { state: "downloading", label: asset.label, received: done + received, total };
      }
    } catch (error) {
      await file.close().catch(() => undefined);
      rmSync(part, { force: true });
      if (error instanceof Stop) throw error;
      // An abort with the stall reason rejects with that reason; a cancel, with an AbortError.
      throw new Stop(this.cancelled ? { kind: "cancelled" } : classifyFetchError(error));
    } finally {
      clearTimeout(timer);
    }
    await file.close();
    // BEFORE anything else happens to it.
    if (hash.digest("hex") !== asset.sha256) {
      rmSync(part, { force: true });
      throw new Stop({ kind: "checksum", label: asset.label });
    }
    renameSync(part, path);
  }

  // Put one verified file into the staging pack: a zip checked then extracted, a file hard-linked.
  private async place(asset: VoiceAsset): Promise<void> {
    const source = join(this.downloadDir, asset.fileName);
    const into = join(this.stagingDir, asset.into);
    mkdirSync(into, { recursive: true });
    if (asset.kind === "file") {
      const target = join(into, asset.fileName);
      try {
        linkSync(source, target);
      } catch {
        copyFileSync(source, target);
      }
      return;
    }
    const names = await this.io.tar(["-tf", source]);
    const lines = await this.io.tar(["-tvf", source]);
    if (names.status !== 0 || lines.status !== 0) throw new Stop({ kind: "unzip", label: asset.label });
    const split = (text: string): string[] => text.split(/\r?\n/).filter((line) => line.length > 0);
    if (unsafeZipEntry(split(names.stdout), split(lines.stdout), into) !== null) {
      rmSync(source, { force: true });
      throw new Stop({ kind: "unsafe-zip", label: asset.label });
    }
    const extracted = await this.io.tar(["-xf", source, "-C", into]);
    if (extracted.status !== 0) throw new Stop({ kind: "unzip", label: asset.label });
  }

  // "ok", "vc" (the measured 0xC0000135: the VC++ runtime is missing), or the failing check.
  private async programsStart(packDir: string): Promise<"ok" | "vc" | { detail: string }> {
    for (const exe of [PACK_PATHS.whisperExe, PACK_PATHS.piperExe]) {
      const judged = judgeBinary(await this.io.runBinary(join(packDir, exe), ["--help"]));
      if (judged.status === "pass") continue;
      if (judged.detail === VC_RUNTIME_MISSING) return "vc";
      return { detail: `${win32.basename(exe)} ${judged.detail}` };
    }
    return "ok";
  }
}

// The installed pack's paths, for the lowest config layer (core/config.ts `defaults`): {} unless
// `<userData>\speech\installed.json` is valid for these pins, the programs started, and every file is
// there. Read once at startup by main.ts and by --smoke-test.
export function readSpeechDefaults(userData: string, pack: readonly VoiceAsset[] = VOICE_PACK): Record<string, string> {
  const packDir = join(userData, PACK_FOLDER);
  try {
    const manifest = JSON.parse(readFileSync(join(packDir, MANIFEST_FILE), "utf8")) as unknown;
    return manifestValid(manifest, pack) ? speechDefaults(packDir, manifest, existsSync) : {};
  } catch {
    return {};
  }
}

export const VC_RUNTIME_URL_ID = "vc-redist";
export const VC_SENTENCE =
  "The voice files are downloaded, but they can't start: this PC is missing the Microsoft Visual C++ Redistributable (x64). Install it with the link below, then press Check again.";
