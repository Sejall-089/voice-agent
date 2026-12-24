// Two switches for running the app FROM SOURCE as a stranger would see it (M35):
//
//   --data-dir=<folder>   use this folder for everything the app keeps (memory, settings, keys,
//                         Chromium's own storage) instead of %APPDATA%\voice-agent. A different
//                         folder is also a different single-instance lock, so it runs beside the
//                         real app without disturbing it.
//   --ignore-env          read no .env, and resolve settings exactly as the installed app does
//                         (the environment is ignored). The first-run flow, without your keys.
//
//   --clock=<date time>   start the app's routines clock there ("2026-12-28T08:59:30", this PC's own time) and let it run
//                         on from it (M47c). Only with --data-dir: a moved clock writes runs into the routines table.
//
//   --at-login            Windows started the app at sign-in (src/main/loginItem.ts): no window opens.
//
// All but the last are ignored in the installed app: none is something a user should be able to pass to
// it by accident, and the installed app already reads no .env. Pure, so it is tested
// (tests/launchOptions.test.ts); src/main/loadEnv.ts and main.ts read it.
import { AT_LOGIN } from "./loginItem.ts";

export interface LaunchOptions {
  dataDir: string | null;
  ignoreEnv: boolean;
  // Milliseconds to add to the real clock. 0: the real one.
  clockOffsetMs: number;
  atLogin: boolean;
}

export function parseLaunchOptions(argv: readonly string[], packaged: boolean, now: number = Date.now()): LaunchOptions {
  const atLogin = argv.includes(AT_LOGIN);
  if (packaged) return { dataDir: null, ignoreEnv: false, clockOffsetMs: 0, atLogin };
  let dataDir: string | null = null;
  for (const arg of argv) {
    const match = /^--data-dir=(.+)$/.exec(arg);
    if (match !== null) dataDir = match[1]!.replace(/^"(.*)"$/, "$1").trim() || null;
  }
  const clock = argv.map((arg) => /^--clock=(.+)$/.exec(arg)?.[1]).find((given) => given !== undefined);
  const at = clock === undefined || dataDir === null ? Number.NaN : new Date(clock).getTime();
  return { dataDir, ignoreEnv: argv.includes("--ignore-env"), clockOffsetMs: Number.isNaN(at) ? 0 : at - now, atLogin };
}
