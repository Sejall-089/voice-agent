// M44 F11. Reads the hotkey's snapshot from the REAL UIA host twice and prints only whether skipping "our own"
// windows moved the target, and whether the window skipped was reported as passed over. Handles only, never a title
// or a name; no keys, no clicks, no window opened.
//
// Run: npx vite-node scripts/fg-front-recon.ts
//   pass 1 names nothing as ours: nothing is passed over.
//   pass 2 names the window in front as "ours": the target moves down to another window, and the one in front is
//   reported as passed over.
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";

let ours: number[] = [];
const reader = new WindowsElements({ target: () => null, ownWindows: () => ours });
try {
  const first = await reader.snapshotForegroundWithFront();
  console.log(`pass 1 (none ours): target read ${first.target !== null}, passed over ${first.passed.length} (expect 0)`);
  if (first.target === null) throw new Error("no window in front");
  ours = [first.target];
  const second = await reader.snapshotForegroundWithFront();
  console.log(
    `pass 2 (front named ours): target moved ${second.target !== null && second.target !== first.target}, ` +
      `passed over the front ${second.passed.includes(first.target)} (${second.passed.length} passed)`,
  );
} finally {
  reader.dispose();
  process.exit(0);
}
