// M45d: the Windows half of a task in a page, on the app's own host scripts: TASKWINDOWS (is the browser's window found by
// its bounds and title?), PAGERECT (is the page where recon W2 found it?) and the box a control gets from both.
//
//   node node_modules/vite-node/vite-node.mjs scripts/task-windows-check.ts
//
// READ-ONLY, on a THROWAWAY Chrome window of its own (a temporary profile and the local test site), which shows for a few
// seconds. No key, no click, and no window is brought forward. The other windows on the screen are only counted.
import { fixedEndpoint } from "../src/core/browser/chromeEndpoint.ts";
import { CdpTaskHands } from "../src/core/browser/CdpTaskHands.ts";
import { PortBrowser } from "../src/core/browser/PortBrowser.ts";
import { stopDownloads } from "../src/core/web/downloads.ts";
import { readWebPage } from "../src/core/web/read.ts";
import { tabsThatFit } from "../src/core/web/tabs.ts";
import { PageWatch } from "../src/core/web/watch.ts";
import { webWindow } from "../src/core/web/webControls.ts";
import type { NativeRect } from "../src/core/types.ts";
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { WindowsInputInjector } from "../src/main/shell/WindowsInputInjector.ts";
// @ts-expect-error a plain script with no types
import { startTestSite } from "./test-site.mjs";
// @ts-expect-error a plain script with no types
import { throwawayChrome } from "./recon-cdp.mjs";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(what: string, ok: boolean, detail = ""): void {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail === "" ? "" : `: ${detail}`}`);
}
const apart = (a: NativeRect, b: NativeRect): number =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));

const site = await startTestSite({ port: 0, other: 0 });
const chrome = await throwawayChrome({ headless: false, extra: ["--window-position=40,40", "--window-size=1100,820"] });
const elements = new WindowsElements({ target: () => null });
const injector = new WindowsInputInjector();
try {
  const browser = await PortBrowser.connect(fixedEndpoint(chrome.base));
  const tab = (await browser.tabs())[0]!;
  const cdp = await browser.attach(tab.id);
  const watch = await PageWatch.start(cdp);
  await cdp.send("Page.navigate", { url: `${site.origin}/form.html` });
  await sleep(1500);
  const evaluate = async (expression: string): Promise<unknown> =>
    ((await cdp.send("Runtime.evaluate", { expression, returnByValue: true })) as { result: { value?: unknown } }).result.value;
  const scale = Number(await evaluate("devicePixelRatio"));

  let began = Date.now();
  const windows = await elements.openWindows();
  const own = windows.filter(({ pid }) => pid === browser.pid);
  check("the browser's window is listed, by its process", own.length === 1, `${own.length} of ${windows.length} windows, ${Date.now() - began} ms`);
  const window = own[0]!;
  const dip = { x: window.rect.x / scale, y: window.rect.y / scale, width: window.rect.width / scale, height: window.rect.height / scale };
  const tabs = await browser.tabs();
  check("its bounds are the browser's own", apart(dip, tabs[0]!.bounds) <= 2, `at most ${apart(dip, tabs[0]!.bounds).toFixed(1)} apart, scale ${scale}`);
  check("exactly one tab fits it", tabsThatFit(tabs, { title: window.title, bounds: dip }).length === 1);
  check("its program is read", window.image.toLowerCase().endsWith("chrome.exe"));

  const pageRect = (handle: number): Promise<NativeRect | null> => elements.pageRect(handle);
  began = Date.now();
  const rect = await pageRect(window.handle);
  const first = Date.now() - began;
  began = Date.now();
  await pageRect(window.handle);
  console.log(`     the page's rectangle took ${first} ms, then ${Date.now() - began} ms`);
  const [width, height] = (await evaluate("[innerWidth, innerHeight]")) as [number, number];
  check("the page is found, and is its whole view", rect !== null && Math.abs(rect.width - width * scale) <= 3 && Math.abs(rect.height - height * scale) <= 3);

  const hands = new CdpTaskHands({ cdp, watch, downloads: await stopDownloads(cdp).catch(() => ({ count: () => 0, putBack: async () => undefined })), inFront: async () => true, pageRect, sleep, now: Date.now });
  const page = webWindow(await readWebPage(cdp, { privateWindow: false, sleep }), { handle: window.handle, target: "browser", app: "Chrome", windowRect: window.rect, wanted: "" });
  const named = new Map<string, NativeRect>();
  // UI Automation's own rectangles for the same controls: what the box must land on.
  const tree = await elements.readTaskWindow(window.handle);
  for (const { name, rect: at } of tree.elements) named.set(name, at);
  let compared = 0;
  let worst = 0;
  for (const control of page.controls) {
    const theirs = named.get(control.name);
    if (theirs === undefined || control.controlType === "Option") continue;
    began = Date.now();
    const ours = await hands.boxOf(page, control);
    if (ours === null) continue;
    compared += 1;
    worst = Math.max(worst, apart(ours, theirs));
  }
  check("the boxes land on the controls", compared >= 4 && worst <= 2, `${compared} compared, at most ${worst} px apart, the last took ${Date.now() - began} ms`);

  // BRINGFORWARD is told of a window that is not in front, so it must answer that and do nothing.
  check("bringing forward is refused when another window is in front", (await injector.bringForward(window.handle, 1)) !== "sent");
  watch.stop();
  cdp.close();
  browser.close();
} finally {
  elements.dispose();
  injector.dispose();
  await chrome.close();
  await site.close();
}
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
