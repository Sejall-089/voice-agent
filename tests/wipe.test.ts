import * as fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WIPE_MARKER, markWipe, runPendingWipe, wipePending, wipeSentence, type WipeFs } from "../src/main/data/wipe.ts";

// M35 (B5). "Delete all my data", the half that runs at the next start (src/main/data/wipe.ts),
// against a REAL temporary folder laid out like the app's data folder.
//
// The "Chrome still has it open" failure is the REAL shape, measured 2026-11-20 by running rmSync on
// the profile folder of a running Chrome 157: an Error with code EPERM, syscall "rm", thrown after
// deleting part of it (34 of 41 entries left). After that Chrome was stopped, the delete
// succeeded on the second try, ~540 ms later.

let userData: string;
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), "va-wipe-"));
  // The app's own data…
  for (const name of ["memory.db", "memory.db-wal", "memory.db-shm"]) writeFileSync(join(userData, name), "data");
  mkdirSync(join(userData, "logs"));
  writeFileSync(join(userData, "logs", "voice-agent.log"), "a line");
  writeFileSync(join(userData, "crash-state.json"), "{}");
  mkdirSync(join(userData, "chrome-profile", "Default"), { recursive: true });
  writeFileSync(join(userData, "chrome-profile", "Default", "Cookies"), "cookies");
  // …and Electron's own housekeeping, which is not the app's to delete.
  writeFileSync(join(userData, "Local State"), "{}");
  writeFileSync(join(userData, "Preferences"), "{}");
});
afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

const chromeStillOpen = (): Error => Object.assign(new Error("EPERM: operation not permitted, rm"), { code: "EPERM", syscall: "rm" });

describe("without the marker", () => {
  it("touches nothing", () => {
    expect(wipePending(userData, fs)).toBe(false);
    expect(runPendingWipe(userData, fs)).toBeNull();
    expect(existsSync(join(userData, "memory.db"))).toBe(true);
  });
});

// M35 (B7): the downloaded voice files are KEPT (Sejal, 2026-11-20) — and the sentence says where.
describe("the voice files", () => {
  it("survive a wipe, and the sentence says they were kept and where", () => {
    mkdirSync(join(userData, "speech", "voices"), { recursive: true });
    writeFileSync(join(userData, "speech", "installed.json"), "{}");
    writeFileSync(join(userData, "speech", "voices", "en_US-ljspeech-medium.onnx"), "voice");
    markWipe(userData, fs);
    const result = runPendingWipe(userData, fs)!;
    expect(result.kept).toEqual(["speech"]);
    expect(existsSync(join(userData, "speech", "voices", "en_US-ljspeech-medium.onnx"))).toBe(true);
    expect(existsSync(join(userData, "memory.db"))).toBe(false);
    expect(wipeSentence(result)).toBe(
      "Your data was deleted. The downloaded voice files were kept, in the speech folder inside your data folder.",
    );
  });
});

describe("with the marker", () => {
  it("deletes the app's data — database, logs, the agent's Chrome profile — and keeps Electron's files", () => {
    markWipe(userData, fs);
    expect(wipePending(userData, fs)).toBe(true);
    const result = runPendingWipe(userData, fs);
    expect(result).toEqual({
      deleted: ["memory.db", "memory.db-wal", "memory.db-shm", "logs", "crash-state.json", "chrome-profile"],
      failed: [],
      kept: [],
    });
    expect(readdirSync(userData).sort()).toEqual(["Local State", "Preferences"]);
    expect(wipeSentence(result!)).toBe("Your data was deleted.");
  });

  it("removes the marker, so the next start deletes nothing more", () => {
    markWipe(userData, fs);
    runPendingWipe(userData, fs);
    expect(existsSync(join(userData, WIPE_MARKER))).toBe(false);
    expect(runPendingWipe(userData, fs)).toBeNull();
  });

  it("a target that is already gone is not an error", () => {
    rmSync(join(userData, "chrome-profile"), { recursive: true });
    rmSync(join(userData, "memory.db-shm"));
    markWipe(userData, fs);
    expect(runPendingWipe(userData, fs)).toEqual({ deleted: ["memory.db", "memory.db-wal", "logs", "crash-state.json"], failed: [], kept: [] });
  });

  it("Chrome let go late: retried, and deleted on a later try", () => {
    markWipe(userData, fs);
    let refusals = 2;
    const pauses: number[] = [];
    const slow: WipeFs = {
      ...fs,
      rmSync: (path, options) => {
        if (path.endsWith("chrome-profile") && refusals-- > 0) throw chromeStillOpen();
        fs.rmSync(path, options);
      },
    } as WipeFs;
    const result = runPendingWipe(userData, slow, { pause: (ms) => void pauses.push(ms) });
    expect(result?.failed).toEqual([]);
    expect(pauses).toEqual([200, 200]);
    expect(existsSync(join(userData, "chrome-profile"))).toBe(false);
  });

  it("a Chrome that is STILL open: everything else deleted, the profile reported, in plain words", () => {
    markWipe(userData, fs);
    const held: WipeFs = {
      ...fs,
      rmSync: (path, options) => {
        if (path.endsWith("chrome-profile")) throw chromeStillOpen();
        fs.rmSync(path, options);
      },
    } as WipeFs;
    const result = runPendingWipe(userData, held, { tries: 3 })!;
    expect(result.failed).toEqual([{ name: "chrome-profile", code: "EPERM" }]);
    expect(existsSync(join(userData, "memory.db"))).toBe(false);
    expect(existsSync(join(userData, WIPE_MARKER))).toBe(false);
    expect(wipeSentence(result)).toBe(
      "Your data was deleted, except the agent's Chrome profile: that Chrome was still open. Close it and press Delete all my data again.",
    );
  });

  it("an error that is not 'in use' is not retried", () => {
    markWipe(userData, fs);
    let calls = 0;
    const broken: WipeFs = {
      ...fs,
      rmSync: (path, options) => {
        if (path.endsWith("logs")) {
          calls++;
          throw Object.assign(new Error("EIO: i/o error, rm"), { code: "EIO", syscall: "rm" });
        }
        fs.rmSync(path, options);
      },
    } as WipeFs;
    const result = runPendingWipe(userData, broken)!;
    expect(calls).toBe(1);
    expect(result.failed).toEqual([{ name: "logs", code: "EIO" }]);
  });

  it("the database not deleted is said plainly — the keys are in it", () => {
    const sentence = wipeSentence({ deleted: ["logs"], failed: [{ name: "memory.db", code: "EBUSY" }, { name: "memory.db-wal", code: "EBUSY" }], kept: [] });
    expect(sentence).toBe(
      "Not everything was deleted: the memory database (with your saved keys) could not be removed, because another program had it open. " +
        "Close other programs using it (the agent's Chrome, another copy of this app) and press Delete all my data again.",
    );
  });
});
