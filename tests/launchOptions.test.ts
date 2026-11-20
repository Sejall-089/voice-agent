import { describe, expect, it } from "vitest";
import { parseLaunchOptions } from "../src/main/launchOptions.ts";

// M35. The two from-source switches behind the throwaway first-run launch
// (docs/M35-release-checklist.md). Arguments written as Electron receives them.

const ELECTRON = ["C:\\x\\electron.exe", "."];

describe("parseLaunchOptions", () => {
  it("nothing passed: the real data folder and .env, as before", () => {
    expect(parseLaunchOptions(ELECTRON, false)).toEqual({ dataDir: null, ignoreEnv: false });
  });

  it("reads the data folder and --ignore-env", () => {
    expect(
      parseLaunchOptions([...ELECTRON, "--data-dir=C:\\Users\\me\\AppData\\Local\\Temp\\va-first-run", "--ignore-env"], false),
    ).toEqual({ dataDir: "C:\\Users\\me\\AppData\\Local\\Temp\\va-first-run", ignoreEnv: true });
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
    });
  });
});
