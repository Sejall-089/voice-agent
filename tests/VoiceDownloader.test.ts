import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MANIFEST_FILE, failureSentence, manifestValid, speechDefaults, type VoiceAsset } from "../src/core/speech/voicePack.ts";
import { VC_SENTENCE, VoiceDownloader, realDownloaderIo, type DownloaderIo } from "../src/main/speech/VoiceDownloader.ts";
import type { BinaryRun } from "../src/main/smoke/smokeReport.ts";
import { craftZip } from "./zipCraft.ts";

// M35 (B7). The downloader against a LOCAL HTTP server and a temporary folder — no internet — with
// the REAL fetch, the REAL Windows tar and the real fs. Faults are the shapes measured on 2026-11-20:
// a cut is the server destroying the socket mid-body (fetch then throws TypeError "terminated"); a
// stall is a server that stops sending; a 404 is a 404. Only `--help` on the programs is faked
// (the measured exit codes: 0, and 0xC0000135 = 3221225781 for a missing VC++ runtime).

type Behaviour = "ok" | "404" | "cut" | "cut-once" | "slow" | "stall" | "wrong";

let server: Server;
let base: string;
let userData: string;
const behaviour = new Map<string, Behaviour>();
const requests: string[] = [];
const bodies = new Map<string, Buffer>();

const sha = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

function serve(req: IncomingMessage, res: ServerResponse): void {
  const path = req.url ?? "/";
  requests.push(path);
  const body = bodies.get(path);
  const mode = behaviour.get(path) ?? "ok";
  if (body === undefined || mode === "404") {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "content-length": String(body.length) });
  if (mode === "ok") return void res.end(body);
  if (mode === "wrong") return void res.end(Buffer.from(body).fill(0x41, 0, 1));
  if (mode === "cut" || mode === "cut-once") {
    if (mode === "cut-once") behaviour.set(path, "ok");
    res.write(body.subarray(0, Math.floor(body.length / 2)));
    setTimeout(() => req.socket.destroy(), 20);
    return;
  }
  // slow: 8 chunks, one every 60 ms (~0.5 s in all, well past the 150 ms stall limit used below,
  // but never a gap longer than it). stall: half, then nothing.
  const chunks = mode === "slow" ? 8 : 2;
  const size = Math.ceil(body.length / chunks);
  let i = 0;
  const tick = (): void => {
    if (res.destroyed) return;
    if (mode === "stall" && i === 1) return; // never sends the rest
    if (i >= chunks) return void res.end();
    res.write(body.subarray(i * size, (i + 1) * size));
    i++;
    setTimeout(tick, 60);
  };
  tick();
}

// A small pack with the REAL ids and layout: zips whose entries start "Release/" and "piper/".
function makePack(overrides: Partial<Record<VoiceAsset["id"], Buffer>> = {}): VoiceAsset[] {
  const content: Record<VoiceAsset["id"], Buffer> = {
    "whisper-bin": craftZip([{ name: "Release/whisper-cli.exe", data: "MZ whisper" }, { name: "Release/whisper.dll", data: "dll" }]),
    "whisper-model": Buffer.alloc(40_000, 7),
    "piper-bin": craftZip([{ name: "piper/piper.exe", data: "MZ piper" }, { name: "piper/espeak-ng-data/en_dict", data: "dict" }]),
    "voice-model": Buffer.alloc(30_000, 9),
    "voice-config": Buffer.from('{"audio":{"sample_rate":22050}}'),
    ...overrides,
  };
  const names: Record<VoiceAsset["id"], [string, string, "zip" | "file"]> = {
    "whisper-bin": ["whisper-bin-x64.zip", "whisper", "zip"],
    "whisper-model": ["ggml-base.en.bin", "whisper", "file"],
    "piper-bin": ["piper_windows_amd64.zip", "piper", "zip"],
    "voice-model": ["en_US-ljspeech-medium.onnx", "voices", "file"],
    "voice-config": ["en_US-ljspeech-medium.onnx.json", "voices", "file"],
  };
  return (Object.keys(names) as VoiceAsset["id"][]).map((id) => {
    const [fileName, into, kind] = names[id];
    const body = content[id];
    bodies.set(`/${fileName}`, body);
    return { id, label: `the ${id}`, url: `${base}/${fileName}`, sha256: sha(body), bytes: body.length, kind, into, fileName };
  });
}

function io(overrides: { runBinary?: (exe: string) => BinaryRun; freeBytes?: number | null } = {}): DownloaderIo & { ran: string[] } {
  const real = realDownloaderIo();
  const ran: string[] = [];
  return {
    ...real,
    ran,
    runBinary: (exe) => {
      ran.push(exe.split("\\").pop() ?? exe);
      return Promise.resolve(overrides.runBinary?.(exe) ?? { status: 0, errorCode: null, timedOut: false });
    },
    freeBytes: () => (overrides.freeBytes === undefined ? null : overrides.freeBytes),
  };
}

const downloader = (pack: VoiceAsset[], ioImpl: DownloaderIo, stallMs = 150) => new VoiceDownloader({ userData, io: ioImpl, pack, stallMs });

// Nothing half-installed anywhere: no pack (unless one was there before), no staging, no .part.
function leftovers(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) walk(path);
      else found.push(path.slice(userData.length + 1));
    }
  };
  if (existsSync(userData)) walk(userData);
  return found;
}

beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), "va-voice-dl-"));
  behaviour.clear();
  bodies.clear();
  requests.length = 0;
  server = createServer(serve);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(userData, { recursive: true, force: true });
});

describe("a good download", () => {
  it("verifies, unpacks, checks the programs, writes the manifest LAST, and only then appears in place", async () => {
    const pack = makePack();
    const ioImpl = io();
    const d = downloader(pack, ioImpl);
    expect(await d.start()).toEqual({ state: "installed", restartToApply: true });
    const packDir = join(userData, "speech");
    for (const file of ["whisper\\Release\\whisper-cli.exe", "whisper\\ggml-base.en.bin", "piper\\piper\\piper.exe", "voices\\en_US-ljspeech-medium.onnx", "voices\\en_US-ljspeech-medium.onnx.json", MANIFEST_FILE]) {
      expect(existsSync(join(packDir, file)), file).toBe(true);
    }
    const manifest = JSON.parse(readFileSync(join(packDir, MANIFEST_FILE), "utf8")) as unknown;
    expect(manifestValid(manifest, pack)).toBe(true);
    expect(ioImpl.ran).toEqual(["whisper-cli.exe", "piper.exe"]);
    // The staging folder and the downloads are gone; only the pack remains.
    expect(readdirSync(userData)).toEqual(["speech"]);
    expect(Object.keys(speechDefaults(packDir, manifest, existsSync))).toHaveLength(0); // the real pins differ from this test pack
  });

  it("a SLOW server that never pauses longer than the stall limit finishes (no total-time limit)", async () => {
    const pack = makePack();
    behaviour.set("/ggml-base.en.bin", "slow");
    const started = Date.now();
    expect((await downloader(pack, io()).start()).state).toBe("installed");
    expect(Date.now() - started).toBeGreaterThan(150 * 2); // took longer than the stall limit, more than once over
  });
});

describe("faults — and nothing half-installed after any of them", () => {
  it("a STALL (no bytes for the limit) fails, says so, and leaves no partial file", async () => {
    const pack = makePack();
    behaviour.set("/ggml-base.en.bin", "stall");
    const state = await downloader(pack, io()).start();
    expect(state).toEqual({ state: "failed", sentence: failureSentence({ kind: "stalled" }), canRetry: true });
    expect(leftovers().some((path) => path.includes(".part") || path.startsWith("speech\\") || path.includes("staging"))).toBe(false);
  });

  it("a connection CUT mid-file fails as a cut; Retry carries on and succeeds, without fetching verified files again", async () => {
    const pack = makePack();
    behaviour.set("/en_US-ljspeech-medium.onnx", "cut-once");
    const d = downloader(pack, io());
    expect(await d.start()).toEqual({ state: "failed", sentence: failureSentence({ kind: "cut" }), canRetry: true });
    expect(existsSync(join(userData, "speech"))).toBe(false);
    expect(leftovers().some((path) => path.endsWith(".part"))).toBe(false);
    const before = requests.length;
    expect((await d.start()).state).toBe("installed");
    expect(requests.slice(before)).toEqual(["/en_US-ljspeech-medium.onnx", "/en_US-ljspeech-medium.onnx.json"]);
  });

  it("a 404 says the server's answer; nothing is installed", async () => {
    const pack = makePack();
    behaviour.set("/piper_windows_amd64.zip", "404");
    expect(await downloader(pack, io()).start()).toEqual({ state: "failed", sentence: failureSentence({ kind: "http", status: 404 }), canRetry: true });
    expect(existsSync(join(userData, "speech"))).toBe(false);
  });

  it("a WRONG HASH deletes the file before anything is unzipped or run, and says which", async () => {
    const pack = makePack();
    behaviour.set("/whisper-bin-x64.zip", "wrong");
    const ioImpl = io();
    const state = await downloader(pack, ioImpl).start();
    expect(state).toEqual({ state: "failed", sentence: failureSentence({ kind: "checksum", label: "the whisper-bin" }), canRetry: true });
    expect(ioImpl.ran).toEqual([]);
    expect(leftovers().some((path) => path.includes("whisper-bin-x64.zip"))).toBe(false);
    expect(existsSync(join(userData, "speech.staging"))).toBe(false);
  });

  it("CANCEL mid-download stops, removes the partial file AND the downloads", async () => {
    const pack = makePack();
    behaviour.set("/ggml-base.en.bin", "slow");
    const d = downloader(pack, io(), 2_000);
    const running = d.start();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(d.status().state).toBe("downloading");
    d.cancel();
    expect(await running).toEqual({ state: "failed", sentence: "Download cancelled. Nothing was installed.", canRetry: true });
    expect(leftovers()).toEqual([]);
  });

  it("not enough disk space: says how much is needed, downloads nothing", async () => {
    const pack = makePack();
    const state = await downloader(pack, io({ freeBytes: 10 })).start();
    expect(state.state === "failed" && state.sentence).toMatch(/isn't enough free disk space/);
    expect(requests).toEqual([]);
  });
});

describe("crafted zips — refused before extraction, and deleted", () => {
  it.each([
    ["an entry climbing out with ..", [{ name: "piper/piper.exe", data: "MZ" }, { name: "../outside.txt", data: "escaped" }]],
    ["an absolute path", [{ name: "/abs.txt" }]],
    ["a drive letter", [{ name: "C:/drive.txt" }]],
    ["a symbolic link", [{ name: "piper/link", data: "C:/Windows", unixMode: 0o120777 }]],
  ])("%s", async (_name, entries) => {
    const pack = makePack({ "piper-bin": craftZip(entries) });
    const ioImpl = io();
    const state = await downloader(pack, ioImpl).start();
    expect(state).toEqual({ state: "failed", sentence: failureSentence({ kind: "unsafe-zip", label: "the piper-bin" }), canRetry: true });
    expect(existsSync(join(userData, "outside.txt"))).toBe(false);
    expect(existsSync(join(userData, "speech.staging"))).toBe(false);
    expect(existsSync(join(userData, "speech"))).toBe(false);
    expect(existsSync(join(userData, "speech.download", "piper_windows_amd64.zip"))).toBe(false);
    expect(ioImpl.ran).toEqual([]);
  });
});

describe("the Visual C++ runtime (detect and guide)", () => {
  const vcMissing = (exe: string): BinaryRun => ({ status: exe.endsWith("whisper-cli.exe") ? 3221225781 : 0, errorCode: null, timedOut: false });

  it("the files install, nothing is turned on, and the window says what to install; Check again turns it on", async () => {
    const pack = makePack();
    let runtimeInstalled = false;
    const d = downloader(pack, io({ runBinary: (exe) => (runtimeInstalled ? { status: 0, errorCode: null, timedOut: false } : vcMissing(exe)) }));
    expect(await d.start()).toEqual({ state: "needs-vc-runtime", sentence: VC_SENTENCE });
    const manifestPath = join(userData, "speech", MANIFEST_FILE);
    expect((JSON.parse(readFileSync(manifestPath, "utf8")) as { startsOk: boolean }).startsOk).toBe(false);
    expect(VC_SENTENCE).toContain("Microsoft Visual C++ Redistributable (x64)");
    expect(await d.checkAgain()).toEqual({ state: "needs-vc-runtime", sentence: VC_SENTENCE });
    runtimeInstalled = true;
    expect(await d.checkAgain()).toEqual({ state: "installed", restartToApply: true });
    expect((JSON.parse(readFileSync(manifestPath, "utf8")) as { startsOk: boolean }).startsOk).toBe(true);
  });

  it("a program that fails another way: nothing installed, and the reason said", async () => {
    const pack = makePack();
    const state = await downloader(pack, io({ runBinary: () => ({ status: 1, errorCode: null, timedOut: false }) })).start();
    expect(state).toEqual({
      state: "failed",
      sentence: failureSentence({ kind: "wont-start", detail: "whisper-cli.exe it exited with code 0x1." }),
      canRetry: true,
    });
    expect(existsSync(join(userData, "speech"))).toBe(false);
  });
});

describe("an existing pack", () => {
  it("is left exactly as it was when a new download fails", async () => {
    const pack = makePack();
    expect((await downloader(pack, io()).start()).state).toBe("installed");
    const manifestBefore = readFileSync(join(userData, "speech", MANIFEST_FILE), "utf8");
    behaviour.set("/whisper-bin-x64.zip", "wrong");
    expect((await downloader(pack, io()).start()).state).toBe("failed");
    expect(readFileSync(join(userData, "speech", MANIFEST_FILE), "utf8")).toBe(manifestBefore);
  });

  it("is reported at startup: installed, needing no restart when this run already uses it", () => {
    const packDir = join(userData, "speech");
    mkdirSync(packDir, { recursive: true });
    const pack = makePack();
    writeFileSync(join(packDir, MANIFEST_FILE), JSON.stringify({ version: 1, installedAt: "x", assets: Object.fromEntries(pack.map((a) => [a.id, a.sha256])), startsOk: true }));
    expect(new VoiceDownloader({ userData, io: io(), pack, activeAtStartup: true }).status()).toEqual({ state: "installed", restartToApply: false });
    expect(new VoiceDownloader({ userData, io: io(), pack: makePack({ "voice-config": Buffer.from("other") }) }).status()).toEqual({ state: "not-installed" });
  });
});
