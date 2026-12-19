import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { BUILT_IN_APPS } from "../src/core/apps.ts";
import { WhisperCppTranscriber } from "../src/core/transcribers/WhisperCppTranscriber.ts";
import { offlineHint } from "../src/core/vocabulary.ts";

// F3 (M41 live pass, 2026-12-14): the offline voice heard "open Notepad" as "open note bag". It is
// now told the names of the apps it can open. These pin WHAT it is told and that whisper is really
// given it; that the hint helps is measured by scripts/whisper-hint-recon.ts, not here.

const SCRIPT = fileURLToPath(new URL("./fixtures/fakeWhisper.mjs", import.meta.url));
const clip = { wav: new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]), durationMs: 1200 };

async function argsFor(prompt?: string): Promise<{ flags: string; prompt: string | null }> {
  process.env["FAKE_WHISPER_ECHO_ARGS"] = "1";
  const whisper = new WhisperCppTranscriber({
    exePath: process.execPath,
    argsPrefix: [SCRIPT],
    modelPath: "ggml-base.en.bin",
    timeoutMs: 10_000,
    prompt,
  });
  return JSON.parse(await whisper.transcribe(clip)) as { flags: string; prompt: string | null };
}

afterEach(() => {
  delete process.env["FAKE_WHISPER_ECHO_ARGS"];
});

describe("what the offline voice is told (F3)", () => {
  it("the apps it can open, as the measured list", () => {
    expect(offlineHint(BUILT_IN_APPS.map((app) => app.label))).toBe(
      "Names and words that may come up: Spotify, Notepad, Calculator, File Explorer, Settings.",
    );
  });

  // Worded as a command it heard "Open the door." in hiss, with nobody speaking.
  it("never a command, only names", () => {
    expect(offlineHint(BUILT_IN_APPS.map((app) => app.label))).not.toMatch(/\bopen\b/iu);
  });

  it("an APPS_EXTRA app is added, and a name that is not a name is left out", () => {
    expect(offlineHint(["Notepad", "Paint", "--model evil.bin", "open the thing that I use every day"])).toBe(
      "Names and words that may come up: Notepad, Paint.",
    );
  });

  it("no apps: no hint at all", () => {
    expect(offlineHint([])).toBeUndefined();
  });
});

describe("whisper is given it (F3)", () => {
  it("as one --prompt argument, whole, beside the flags it always had", async () => {
    const hint = "Names and words that may come up: Notepad, File Explorer.";
    expect(await argsFor(hint)).toEqual({ flags: "-m -f -l -nt -np --prompt", prompt: hint });
  });

  it.each([undefined, "", "   "])("none when there is none (%j): exactly the old command", async (prompt) => {
    expect(await argsFor(prompt)).toEqual({ flags: "-m -f -l -nt -np", prompt: null });
  });
});
