// M44 F8: the app in front, as the planner is told it, through the app's REAL host script (WindowsElements,
// FRONTAPP), not a copy. Reads what the program in front says about itself (its file's description and product
// name) and, for a Store app's frame, the app inside it. Never the window's title. Sends no keys and no clicks.
//
//   npx vite-node scripts/front-app-recon.ts [--wait <s>] [--hwnd <handle>]
//
// With --wait, bring the window to the front during the wait. Prints the name the planner would be told, or "none",
// and the time the host took: the name is a program's product name ("Calculator"), never a title.

import { WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { frontAppName } from "../src/core/screen/frontApp.ts";

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const i = argv.indexOf(name);
  return i === -1 || argv[i + 1] === undefined ? fallback : argv[i + 1]!;
};
const WAIT = Number(flag("--wait", "0"));
let hwnd = Number(flag("--hwnd", "0"));

const reader = new WindowsElements({ target: () => (hwnd === 0 ? null : hwnd), ownWindows: () => [] });
try {
  if (WAIT > 0) {
    console.log(`Waiting ${WAIT} s: bring the window to the front now.`);
    await new Promise((r) => setTimeout(r, WAIT * 1000));
  }
  if (hwnd === 0) {
    const front = await reader.snapshotForeground();
    if (front === null) throw new Error("no window in front");
    hwnd = front;
  }
  // The first command pays the host's start-up; time a second one too.
  for (const pass of [1, 2]) {
    const t0 = performance.now();
    const facts = await reader.frontApp();
    const ms = Math.round(performance.now() - t0);
    const inside = facts?.hosted === null || facts === null ? "no app inside a frame" : "the app inside a Store frame";
    console.log(`pass ${pass}: told "${frontAppName(facts) ?? "none"}" (${inside}), ${ms} ms`);
  }
} catch (error) {
  console.log(`FAILED: ${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"}`);
  process.exitCode = 1;
} finally {
  reader.dispose();
}
