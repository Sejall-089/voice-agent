// M44 F11. Reads the hotkey's snapshot from the REAL UIA host twice and prints only whether the window truly in front
// was reported, and whether skipping "our own" windows moved the target. Handles only, never a title or a name; no
// keys, no clicks, no window opened.
//
// Run: npx vite-node scripts/fg-front-recon.ts
//   pass 1 names nothing as ours: target and front should be the same window.
//   pass 2 names the window in front as "ours": the target should move down to another window, the front stay.
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";

let ours: number[] = [];
const reader = new WindowsElements({ target: () => null, ownWindows: () => ours });
try {
  const first = await reader.snapshotForegroundWithFront();
  console.log(`pass 1 (none ours): front reported ${first.front !== null}, target = front ${first.target === first.front}`);
  if (first.front === null) throw new Error("no window in front");
  ours = [first.front];
  const second = await reader.snapshotForegroundWithFront();
  console.log(
    `pass 2 (front named ours): front unchanged ${second.front === first.front}, target moved ${second.target !== null && second.target !== first.front}`,
  );
} finally {
  reader.dispose();
  process.exit(0);
}
