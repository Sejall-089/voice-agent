// Two switches for running the app FROM SOURCE as a stranger would see it (M35):
//
//   --data-dir=<folder>   use this folder for everything the app keeps (memory, settings, keys,
//                         Chromium's own storage) instead of %APPDATA%\voice-agent. A different
//                         folder is also a different single-instance lock, so it runs beside the
//                         real app without disturbing it.
//   --ignore-env          read no .env, and resolve settings exactly as the installed app does
//                         (the environment is ignored). The first-run flow, without your keys.
//
// Both are ignored in the installed app: neither is something a user should be able to pass to
// it by accident, and the installed app already reads no .env. Pure, so it is tested
// (tests/launchOptions.test.ts); src/main/loadEnv.ts and main.ts read it.
export interface LaunchOptions {
  dataDir: string | null;
  ignoreEnv: boolean;
}

export function parseLaunchOptions(argv: readonly string[], packaged: boolean): LaunchOptions {
  if (packaged) return { dataDir: null, ignoreEnv: false };
  let dataDir: string | null = null;
  for (const arg of argv) {
    const match = /^--data-dir=(.+)$/.exec(arg);
    if (match !== null) dataDir = match[1]!.replace(/^"(.*)"$/, "$1").trim() || null;
  }
  return { dataDir, ignoreEnv: argv.includes("--ignore-env") };
}
