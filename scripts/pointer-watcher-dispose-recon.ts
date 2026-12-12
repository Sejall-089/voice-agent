// The app's own WindowsPointerWatcher, started and disposed for real: does dispose take the
// process down? (The key watcher's first real run crashed with EPIPE here: QUIT written to a host
// that was killed straight after, with no stdin error listener.)
//
// READS ONLY: with --watch it polls the mouse buttons for a moment, as the pill does, then stops,
// the sequence the key watcher crashed on. It clicks nothing and sends no keys.
//
//   npx vite-node scripts/pointer-watcher-dispose-recon.ts [--watch]
import { WindowsPointerWatcher } from "../src/main/shell/WindowsPointerWatcher.ts";

const watcher = new WindowsPointerWatcher();
const t0 = Date.now();
await watcher.prepare();
console.log(`ready after ${Date.now() - t0} ms`);
if (process.argv.includes("--watch")) {
  watcher.watch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 500));
  watcher.stop();
  console.log("watched 0.5 s, stopped");
}
console.log("disposing");
watcher.dispose();
await new Promise((resolve) => setTimeout(resolve, 1500));
console.log("still running 1.5 s after dispose: no crash");
