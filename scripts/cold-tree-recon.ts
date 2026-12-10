// M39 live pass 2, the second "point me to the microphone button" (Sejal, 2026-12-10).
//
// READ-ONLY. It reads one window's UI Automation tree by handle and sends nothing to the
// desktop: no keys, no clicks, no focus change.
//
// The question: is the first read of a Chromium window that nothing has read for a while (an
// Electron app such as Claude desktop) a near-empty tree that the settle check accepts? Live,
// one read of the window in front came back as 2 elements (`[pointing] probe 30 ms (2 elements)`,
// twice, then 17 candidates with the taskbar), and the answer pointed at the taskbar's volume
// icon. Fifty seconds later the same window read 245 elements and the answer pointed at Claude's
// microphone.
//
// It runs the app's own settle loop on the first read (core/screen/settle.ts `decide`), prints
// what that loop would have done with it, then keeps probing for a few seconds to show whether
// the tree grows.
//
//   npx vite-node scripts/cold-tree-recon.ts --hwnd <handle> [--seconds 4]
//
// A run is only meaningful when nothing has read the window for several minutes: Chromium turns
// its accessibility tree back off a while after the last reader goes. The first line says how
// many elements the first probe saw; a large number there means the tree was already warm.
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { buildCandidates } from "../src/core/screen/elements.ts";
import { afterEnumerate, afterProbe, afterWait, classify, decide, initialState, SETTLE_MS } from "../src/core/screen/settle.ts";

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const i = argv.indexOf(name);
  return i === -1 || argv[i + 1] === undefined ? fallback : argv[i + 1]!;
};
const HWND = Number(flag("--hwnd", "0"));
const SECONDS = Number(flag("--seconds", "4"));
if (!Number.isSafeInteger(HWND) || HWND === 0) {
  console.error("give --hwnd <handle> (0 would read whatever is in front)");
  process.exit(2);
}

const host = new WindowsElements({ target: () => HWND, ownWindows: () => [] });
const t0 = performance.now();
const at = (): string => `${String(Math.round(performance.now() - t0)).padStart(5)} ms`;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// 1. The app's own settle loop, as the pointing path runs it.
let state = initialState();
for (let guard = 0; guard < 20; guard += 1) {
  const step = decide(state);
  if (step.do === "probe") {
    const p = await host.probe();
    console.log(`${at()}  probe: ${p.count} elements, class ${p.windowClass}`);
    state = afterProbe(state, p.count, p.windowClass);
  } else if (step.do === "wait") {
    console.log(`${at()}  wait (${step.trigger})`);
    await sleep(SETTLE_MS);
    state = afterWait(state);
    const p = await host.probe();
    console.log(`${at()}  probe: ${p.count} elements`);
    state = afterProbe(state, p.count, p.windowClass);
  } else if (step.do === "enumerate") {
    const w = await host.enumerate();
    const candidates = buildCandidates(w);
    console.log(`${at()}  enumerate: ${w.elements.length} raw, ${candidates.length} candidates, ${classify(candidates)}`);
    for (const c of candidates.slice(0, 12)) console.log(`           ${c.controlType} ${JSON.stringify(c.name)}`);
    state = afterEnumerate(state, candidates);
  } else {
    console.log(`${at()}  SETTLE VERDICT: ${JSON.stringify(step)}`);
    break;
  }
}

// 2. What the tree does over the next few seconds.
const until = performance.now() + SECONDS * 1000;
while (performance.now() < until) {
  await sleep(300);
  const p = await host.probe();
  console.log(`${at()}  later probe: ${p.count} elements`);
}
host.dispose();
