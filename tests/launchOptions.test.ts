import { describe, expect, it } from "vitest";
import { parseLaunchOptions } from "../src/main/launchOptions.ts";

// M35. The two from-source switches behind the throwaway first-run launch
// (docs/M35-release-checklist.md). Arguments written as Electron receives them.

const ELECTRON = ["C:\\x\\electron.exe", "."];

describe("parseLaunchOptions", () => {
  it("nothing passed: the real data folder and .env, as before", () => {
    expect(parseLaunchOptions(ELECTRON, false)).toEqual({ dataDir: null, ignoreEnv: false, clockOffsetMs: 0 });
  });

  it("reads the data folder and --ignore-env", () => {
    expect(
      parseLaunchOptions([...ELECTRON, "--data-dir=C:\\Users\\me\\AppData\\Local\\Temp\\va-first-run", "--ignore-env"], false),
    ).toEqual({ dataDir: "C:\\Users\\me\\AppData\\Local\\Temp\\va-first-run", ignoreEnv: true, clockOffsetMs: 0 });
  });

  it("keeps a folder with spaces, and drops quotes that reached it", () => {
    expect(parseLaunchOptions([...ELECTRON, '--data-dir="C:\\My Temp\\va"'], false).dataDir).toBe("C:\\My Temp\\va");
    expect(parseLaunchOptions([...ELECTRON, "--data-dir=C:\\My Temp\\va"], false).dataDir).toBe("C:\\My Temp\\va");
  });

  it("ignores an empty folder", () => {
    expect(parseLaunchOptions([...ELECTRON, "--data-dir="], false).dataDir).toBeNull();
  });

  it("is ignored entirely by the installed app", () => {
    expect(parseLaunchOptions([...ELECTRON, "--data-dir=C:\\elsewhere", "--ignore-env"], true)).toEqual({
      dataDir: null,
      ignoreEnv: false,
      clockOffsetMs: 0,
    });
  });

  // M47c.
  it("moves the clock only in a throwaway data folder, and never in the installed app", () => {
    const now = new Date(2026, 11, 25, 12, 0).getTime();
    const moved = [...ELECTRON, "--clock=2026-12-25T13:00:00", "--data-dir=C:\\t"];
    expect(parseLaunchOptions(moved, false, now).clockOffsetMs).toBe(3_600_000);
    expect(parseLaunchOptions(moved, true, now).clockOffsetMs).toBe(0);
    expect(parseLaunchOptions([...ELECTRON, "--clock=2026-12-25T13:00:00"], false, now).clockOffsetMs).toBe(0);
    expect(parseLaunchOptions([...ELECTRON, "--clock=soon", "--data-dir=C:\\t"], false, now).clockOffsetMs).toBe(0);
  });
});
