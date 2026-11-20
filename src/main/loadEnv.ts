import { app } from "electron";
import { config } from "dotenv";
import { parseLaunchOptions } from "./launchOptions.ts";

// `.env` is a DEVELOPER override (M35), read only when running from source. main.ts imports this
// module FIRST, so it runs before any other module is evaluated — the same moment the old
// `import "dotenv/config"` ran, which matters for the one value read at import time
// (WindowsInputInjector's INPUT_HOST_DEBUG).
//
// Installed, nothing is read from a `.env`: a stranger has none, a stray one beside the exe or in
// whatever folder the app was started from must not be picked up, and the app's keys come from
// its own encrypted settings (core/config.ts) — never from process.env, so no child process
// (whisper, piper, PowerShell) inherits one. From source, `--ignore-env` skips it too
// (src/main/launchOptions.ts): the first-run flow, seen without the developer's keys.
if (!app.isPackaged && !parseLaunchOptions(process.argv, app.isPackaged).ignoreEnv) config();
