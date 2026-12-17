// Runner for the ask recon scripts in this folder.
//
//   node scripts/ask-recon/run.mjs hotkey-during-question [typed|dictated]
//   node scripts/ask-recon/run.mjs dismissed-then-again
//   node scripts/ask-recon/run.mjs result-links          (flashes a window; sends no OS keys)
//   node scripts/ask-recon/run.mjs pill-collapse [png dir]   (MOVES THE MOUSE AND CLICKS, ~45 s; no keys)
//   node scripts/ask-recon/run.mjs pill-outside-click [png dir]   (MOUSE, CLICKS on its own windows, F24 once, ~30 s)
//   node scripts/ask-recon/run.mjs focus-after-dialog [png dir]   (MOUSE, CLICKS, and keys into its own windows only, ~40 s)
//   node scripts/ask-recon/run.mjs confirm-waiting-line [png dir] (MOUSE, CLICKS, its own hotkey, Enter into its own confirm window, ~25 s)
//   node scripts/ask-recon/run.mjs settings-window   (HIDDEN Voice Agent window, no keys or mouse; phase 3 opens a VISIBLE Chrome briefly, ~30 s; SKIP_CHROME=1 skips it)
//   node scripts/ask-recon/run.mjs task-press   (M44a: two windows of its own; YOU click 10 times; no keys, no mouse moves; up to 90 s)
//   node scripts/ask-recon/run.mjs task-step    (M44c: one window of its own and the app's marker; YOU click 3 times; no keys, no mouse moves; about 1 min)
//   node scripts/ask-recon/run.mjs task-act     (M44d: ACTS AND SENDS KEYS, but only into one window of its own, each act checked in front; hands off for ~15 s)
//   node scripts/ask-recon/run.mjs focus-handback [rounds] (M44e: sends no keys or clicks; YOU press Ctrl+Shift+F9 9 times and click "Yes" 9 times, in its own windows; ~2 min)
//
// !! THESE SEND REAL KEYSTROKES TO YOUR DESKTOP AND FLASH WINDOWS. !!
//
// Each script opens a real 640x640 always-on-top Electron window in the middle of the screen for
// several seconds and presses keys through the OS with SendKeys: Ctrl+Alt+Shift+F9 (a combo
// registered only by the script) and, in some, Escape. Whatever has focus when a key lands
// receives it — so do not type while one runs, and close anything where a stray Escape would
// cost you something. They register their own hotkey and never touch the app's; the app can
// stay running.
//
// `dismissed-then-again` additionally makes two real planning calls on the API key in .env —
// but only with REAL_MODEL=1; without it, it prints what it would call and exits before opening
// anything (tests/eval/realModel.ts). It executes no tool: both questions are dismissed, so no
// email is read and nothing is created.
//
// WHY A RUNNER. The scripts are TypeScript that import the app's real WindowsShell and hotkey
// handler, and they have to run inside Electron's MAIN process (a real BrowserWindow, real
// global shortcuts). So each is bundled with esbuild into out/ask-recon/ — inside the repo, so
// `electron` and `better-sqlite3` resolve — and launched with ELECTRON_RUN_AS_NODE cleared,
// which some shells set and which would otherwise run it as plain node.
//
// PREREQUISITE: `npm run build` once (the scripts load out/preload and out/renderer).
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const [name, ...args] = process.argv.slice(2);

const entry = join(here, `${name}.ts`);
if (!name || !existsSync(entry)) {
  console.error("usage: node scripts/ask-recon/run.mjs <hotkey-during-question|dismissed-then-again|result-links|pill-collapse|pill-outside-click|focus-after-dialog|confirm-waiting-line|settings-window> [args]");
  process.exit(2);
}
// `pill-collapse` and `pill-outside-click` load the status pill's page and preload instead of the bar's;
// `focus-after-dialog` and `confirm-waiting-line` load both, and the app's own confirm window
// (M39e). Those, and `settings-window` (since M39h), also honour BUILD_DIR — a build somewhere
// other than out/ (`electron-vite build --outDir <dir>`) — so they can be run without rebuilding
// out/ under a running `npm run dev`. The other three scripts read out/ directly.
const buildDir = process.env.BUILD_DIR ?? join(repo, "out");
// `task-press` (M44a), `task-act` (M44d) and `focus-handback` (M44e) draw their own pages from data URLs and need no build.
const needed =
  name === "task-press" || name === "task-act" || name === "focus-handback"
    ? []
    : name === "task-step"
    ? ["renderer/overlay.html"]
    : name === "pill-collapse" || name === "pill-outside-click"
    ? ["preload/pill.js", "renderer/pill.html"]
    : name === "settings-window"
      ? ["preload/settings.js", "renderer/settings.html"]
      : name === "focus-after-dialog" || name === "confirm-waiting-line"
      ? ["preload/pill.js", "renderer/pill.html", "preload/preload.js", "renderer/index.html", "preload/confirm.js", "renderer/confirm.html"]
      : ["preload/preload.js", "renderer/index.html"];
for (const built of needed) {
  if (!existsSync(join(buildDir, built))) {
    console.error(`missing ${built} - run \`npm run build\` first`);
    process.exit(2);
  }
}

const outfile = join(repo, "out", "ask-recon", `${name}.cjs`);
await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["electron", "better-sqlite3"],
  logLevel: "warning",
});

const electron = createRequire(import.meta.url)("electron"); // the path to electron.exe
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(electron, [outfile, ...args, repo], { cwd: repo, env, stdio: "inherit" });
process.exit(result.status ?? 1);
