// M41d: THE APP'S OWN KEY WATCHER, AGAINST THE REAL KEYBOARD.
//
// scripts/key-hold-recon.cjs measured GetAsyncKeyState with a script of its own. This runs the
// class the app runs (src/main/shell/WindowsKeyWatcher.ts: its host script, its protocol, its
// watch ids) and prints what it reports, so a fault in the app's copy is not hidden behind the
// recon's.
//
// READS ONLY. It sends no keys and registers no hotkey, so the keys it watches still do whatever
// they normally do in the window in front. Run it with nothing important focused.
//
//   npx vite-node scripts/key-watcher-recon.ts [--keys Alt+Space] [--seconds 10]
//
// With no keys pressed it should print one first sample with mask 0, then nothing. Hold the keys
// to see the mask fill, and let go to see it empty.
import { acceleratorKeys } from "../src/core/holdToTalk.ts";
import { WindowsKeyWatcher } from "../src/main/shell/WindowsKeyWatcher.ts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : (process.argv[i + 1] ?? fallback);
}

const accelerator = arg("keys", "Alt+Space");
const seconds = Number(arg("seconds", "10"));
const keys = acceleratorKeys(accelerator);
if (keys === null) {
  console.log(`${accelerator}: not a combination the watcher can read`);
  process.exit(1);
}

const watcher = new WindowsKeyWatcher();
watcher.onFailure((reason) => console.log(`failed after start: ${reason}`));
const t0 = Date.now();
const at = (): string => `${((Date.now() - t0) / 1000).toFixed(3)} s`;
await watcher.prepare();
console.log(`${at()}  ready (${watcher.isReady() ? "isReady" : "NOT isReady"}); watching ${accelerator} = [${keys.map((k) => `0x${k.toString(16)}`).join(", ")}] for ${seconds} s`);
const full = (1 << keys.length) - 1;
watcher.watch(keys, (sample) => {
  const state = sample.down === full ? "all down" : sample.down === 0 ? "all up" : "some down";
  console.log(`${at()}  sample${sample.first ? " (first)" : ""}: mask ${sample.down} (${state})`);
});
await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
watcher.stop();
watcher.dispose();
console.log(`${at()}  stopped`);
