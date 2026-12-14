import { describe, expect, it } from "vitest";
import { resolveConfig } from "../src/core/config.ts";
import {
  MANIFEST_FILE,
  PACK_VERSION,
  STALL_CODE,
  VOICE_PACK,
  classifyFetchError,
  diskNeeded,
  failureSentence,
  manifestValid,
  packDownloadBytes,
  packSizeLabel,
  speechDefaults,
  unsafeZipEntry,
  type DownloadFailure,
} from "../src/core/speech/voicePack.ts";

// M35 (B7). The voice pack's decisions (src/core/speech/voicePack.ts). The listing lines below are
// what Windows' bsdtar 3.8.9 printed for the REAL zips and for zips crafted by tests/zipCraft.ts
// (2026-11-20); the fetch errors are the shapes measured under Electron's own Node.

describe("the pins", () => {
  it("are immutable https refs with a 64-hex SHA-256 each", () => {
    for (const asset of VOICE_PACK) {
      expect(asset.url, asset.id).toMatch(/^https:\/\//);
      expect(asset.url, asset.id).toMatch(/\/releases\/download\/(v1\.9\.2|2023\.11\.14-2)\/|\/resolve\/[0-9a-f]{40}\//);
      expect(asset.sha256, asset.id).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("the two Hugging Face model hashes are the ones Hugging Face publishes (LFS oid, recorded at recon)", () => {
    expect(VOICE_PACK.find((a) => a.id === "whisper-model")?.sha256).toBe("a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002");
    expect(VOICE_PACK.find((a) => a.id === "voice-model")?.sha256).toBe("6f52a751e2349abe7a76735eb09dc1875298c77ea2342ffd2fef79ff81b87f22");
  });

  it("add up to the 'about 240 MB' the button says, and the disk check covers the unpacked zips", () => {
    expect(packDownloadBytes()).toBe(242_172_243);
    expect(packSizeLabel()).toBe("about 240 MB");
    expect(diskNeeded()).toBeGreaterThan(packDownloadBytes() + 20_848_640 + 38_846_222);
  });
});

describe("unsafeZipEntry — checked BEFORE tar extracts anything", () => {
  const target = "C:\\Users\\me\\AppData\\Roaming\\voice-agent\\speech.staging\\whisper";
  const file = (name: string) => `-rw-rw-r--  0 0      0       27648 Aug 04 14:20 ${name}`;

  it("the real whisper and Piper listings are safe", () => {
    const names = ["Release/bench.exe", "Release/ggml.dll", "Release/whisper-cli.exe"];
    expect(unsafeZipEntry(names, names.map(file), target)).toBeNull();
    const piper = ["piper/pkgconfig/", "piper/piper.exe", "piper/espeak-ng-data/voices/"];
    const lines = ["drwxrwxr-x  0 0      0           0 Nov 14  2023 piper/pkgconfig/", file("piper/piper.exe"), "drwxrwxr-x  0 0 0 0 Nov 14  2023 piper/espeak-ng-data/voices/"];
    expect(unsafeZipEntry(piper, lines, target)).toBeNull();
  });

  it.each([
    ["../outside.txt"],
    ["Release/../../outside.txt"],
    ["/abs.txt"],
    ["\\abs.txt"],
    ["C:/drive.txt"],
    ["c:\\drive.txt"],
    [""],
  ])("refuses %j", (name) => {
    expect(unsafeZipEntry(["Release/ok.txt", name], [file("Release/ok.txt"), file(name)], target)).toBe(name);
  });

  it("a `..` that stays inside is fine; a symbolic or hard link is refused wherever it points", () => {
    expect(unsafeZipEntry(["Release/sub/../ok.txt"], [file("Release/sub/../ok.txt")], target)).toBeNull();
    expect(unsafeZipEntry(["Release/link"], ["lrwxrwxrwx  0 0      0           9 Jan 01  1980 Release/link -> C:/Windows"], target)).toBe("Release/link");
    expect(unsafeZipEntry(["Release/hard"], ["hrw-r--r--  0 0 0 0 Jan 01  1980 Release/hard link to x"], target)).toBe("Release/hard");
  });

  it("listings that don't line up are refused, not guessed", () => {
    expect(unsafeZipEntry(["a", "b"], [file("a")], target)).not.toBeNull();
  });
});

describe("the manifest and the paths it turns on", () => {
  const PACK = "C:\\Users\\me\\AppData\\Roaming\\voice-agent\\speech";
  const good = {
    version: PACK_VERSION,
    installedAt: "2026-11-20T12:00:00.000Z",
    assets: Object.fromEntries(VOICE_PACK.map((a) => [a.id, a.sha256])),
    startsOk: true,
  };
  const all = (): boolean => true;

  it("a valid pack that started gives the five settings — and NO PIPER_DATA_DIR (1.2.0 has no --data-dir)", () => {
    expect(speechDefaults(PACK, good, all)).toEqual({
      WHISPER_EXE_PATH: `${PACK}\\whisper\\Release\\whisper-cli.exe`,
      WHISPER_MODEL_PATH: `${PACK}\\whisper\\ggml-base.en.bin`,
      PIPER_EXE_PATH: `${PACK}\\piper\\piper\\piper.exe`,
      PIPER_MODEL_PATH: `${PACK}\\voices\\en_US-ljspeech-medium.onnx`,
      PIPER_LEGACY_FLAGS: "1",
    });
  });

  it("nothing is turned on by a missing, old, tampered, unstarted or incomplete pack", () => {
    expect(speechDefaults(PACK, null, all)).toEqual({});
    expect(speechDefaults(PACK, { ...good, version: 0 }, all)).toEqual({});
    expect(speechDefaults(PACK, { ...good, assets: { ...good.assets, "voice-model": "0".repeat(64) } }, all)).toEqual({});
    expect(speechDefaults(PACK, { ...good, startsOk: false }, all)).toEqual({});
    expect(speechDefaults(PACK, good, (path) => !path.endsWith(".onnx.json"))).toEqual({});
    expect(manifestValid("not an object")).toBe(false);
    expect(MANIFEST_FILE).toBe("installed.json");
  });

  it("as the LOWEST config layer: settings and, from source, .env win; blanks never mask it", () => {
    const defaults = speechDefaults(PACK, good, all);
    const installed = resolveConfig({ packaged: true, env: {}, stored: {}, defaults }).config;
    expect(installed["WHISPER_EXE_PATH"]).toBe(defaults["WHISPER_EXE_PATH"]);
    const fromEnv = resolveConfig({ packaged: false, env: { WHISPER_EXE_PATH: "D:\\dev\\whisper-cli.exe", PIPER_EXE_PATH: "" }, stored: {}, defaults }).config;
    expect(fromEnv["WHISPER_EXE_PATH"]).toBe("D:\\dev\\whisper-cli.exe");
    expect(fromEnv["PIPER_EXE_PATH"]).toBe(defaults["PIPER_EXE_PATH"]);
    const fromSettings = resolveConfig({ packaged: true, env: {}, stored: { LLM_TASK_MODEL: "saved-model" }, defaults: { LLM_TASK_MODEL: "x" } }).config;
    expect(fromSettings["LLM_TASK_MODEL"]).toBe("saved-model");
    expect(resolveConfig({ packaged: true, env: {}, stored: {} }).config["WHISPER_EXE_PATH"]).toBeUndefined();
  });
});

describe("classifyFetchError — the measured shapes", () => {
  const withCause = (outer: Error, cause: Error & { code?: string }): Error => Object.assign(outer, { cause });

  it("unresolvable host: TypeError('fetch failed') ← ENOTFOUND", () => {
    const error = withCause(new TypeError("fetch failed"), Object.assign(new Error("getaddrinfo ENOTFOUND x.invalid"), { code: "ENOTFOUND" }));
    expect(classifyFetchError(error)).toEqual({ kind: "offline" });
  });

  it("cut mid-file: TypeError('terminated') ← SocketError UND_ERR_SOCKET", () => {
    class SocketError extends Error {
      code = "UND_ERR_SOCKET";
    }
    expect(classifyFetchError(withCause(new TypeError("terminated"), new SocketError("other side closed")))).toEqual({ kind: "cut" });
  });

  it("cancel: DOMException AbortError; a stall: the downloader's own reason", () => {
    expect(classifyFetchError(new DOMException("This operation was aborted", "AbortError"))).toEqual({ kind: "cancelled" });
    expect(classifyFetchError(Object.assign(new Error("no data"), { code: STALL_CODE }))).toEqual({ kind: "stalled" });
  });

  it("disk full, and anything else", () => {
    expect(classifyFetchError(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })).kind).toBe("disk");
    expect(classifyFetchError(new Error("odd"))).toEqual({ kind: "other" });
  });
});

describe("the sentences", () => {
  it("every failure but a cancel says nothing was installed and what to do; none names a URL or path", () => {
    const failures: DownloadFailure[] = [
      { kind: "offline" },
      { kind: "cut" },
      { kind: "stalled" },
      { kind: "http", status: 404 },
      { kind: "checksum", label: "the voice (ljspeech)" },
      { kind: "disk", neededMb: 335 },
      { kind: "unsafe-zip", label: "the voice engine (Piper 1.2.0)" },
      { kind: "unzip", label: "the voice engine (Piper 1.2.0)" },
      { kind: "wont-start", detail: "piper.exe it exited with code 0x1." },
      { kind: "other" },
    ];
    for (const failure of failures) {
      const sentence = failureSentence(failure);
      expect(sentence, failure.kind).toContain("Nothing was installed.");
      expect(sentence, failure.kind).not.toMatch(/https?:|[A-Z]:\\/);
    }
    expect(failureSentence({ kind: "checksum", label: "the voice (ljspeech)" })).toBe(
      "The download of the voice (ljspeech) didn't match its expected checksum, so it was deleted. Nothing was installed. Press Retry.",
    );
    expect(failureSentence({ kind: "stalled" })).toMatch(/stopped receiving data for 30 seconds/);
    expect(failureSentence({ kind: "cancelled" })).toBe("Download cancelled. Nothing was installed.");
  });
});
