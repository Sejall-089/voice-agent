import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import { injectCsp } from "./src/main/csp.ts";

// Build targets map to spec.md §3's directory layout:
//   main    -> src/main/main.ts
//   preload -> src/preload/preload.ts
//   renderer-> src/renderer (React + Vite)
//
// externalizeDepsPlugin keeps `dependencies` out of the bundle and requires them at
// runtime. This is REQUIRED for native modules — better-sqlite3 loads a .node binary and
// cannot be bundled by rollup.
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // M47 part 2. The app's own Google sign-in, from the repository's secrets when GitHub builds the installer; empty
    // anywhere else (src/main/google/appGoogle.ts).
    define: {
      __GOOGLE_CLIENT_ID__: JSON.stringify(process.env["VOICE_AGENT_GOOGLE_CLIENT_ID"] ?? ""),
      __GOOGLE_CLIENT_SECRET__: JSON.stringify(process.env["VOICE_AGENT_GOOGLE_CLIENT_SECRET"] ?? ""),
    },
    build: {
      lib: { entry: resolve("src/main/main.ts") },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      // Two preloads (M23): the command bar's, and the status pill's own — a different window
      // with a much smaller bridge. Named entries, so the outputs are `preload.js` (the name
      // main.ts has always loaded) and `pill.js`.
      lib: {
        entry: {
          preload: resolve("src/preload/preload.ts"),
          pill: resolve("src/preload/pill.ts"),
          // M35: the settings window's own bridge.
          settings: resolve("src/preload/settings.ts"),
          // M39e: the confirm window's own bridge.
          confirm: resolve("src/preload/confirm.ts"),
        },
      },
    },
  },
  renderer: {
    root: resolve("src/renderer"),
    build: {
      rollupOptions: {
        // Two pages, not one (M15). `overlay.html` is the pointing marker — a separate top-level
        // entry rather than a route inside the command bar, because it is a separate WINDOW with
        // opposite requirements: transparent, click-through, never focused, and carrying no
        // preload or bridge at all. It is plain HTML with no React, so it adds an entry here and
        // nothing to the bundle.
        input: {
          index: resolve("src/renderer/index.html"),
          overlay: resolve("src/renderer/overlay.html"),
          // M23: the status pill. Plain DOM, no React; its own preload.
          pill: resolve("src/renderer/pill.html"),
          // M35: the settings window (first run and later).
          settings: resolve("src/renderer/settings.html"),
          // M39e: the app's own confirm window. Plain DOM, no React; its own preload.
          confirm: resolve("src/renderer/confirm.html"),
        },
      },
    },
    // M35: every built page carries the renderer Content-Security-Policy (src/main/csp.ts).
    // `apply: "build"` — the dev server's React-refresh preamble is an inline script the policy
    // would block, and the dev server is never what a user runs.
    plugins: [
      react(),
      {
        name: "voice-agent-csp",
        apply: "build",
        transformIndexHtml: { order: "post", handler: (html: string) => injectCsp(html) },
      },
    ],
  },
});
