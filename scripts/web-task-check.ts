// M45d: the page a task is in, on a REAL Chrome: PortBrowser's tabs, windows and openers, TaskPages finding and reading
// her tab, following what it opens, opening a site, and putting the downloads back. Tests run the same class on a fake
// Chrome; only the real one can say who opened a tab, which tab shows, and what a failed address comes to.
//
//   node node_modules/vite-node/vite-node.mjs scripts/web-task-check.ts
//
// It runs its OWN headless throwaway Chrome (a temporary profile, deleted after) on the local test site, and nothing
// else: no window, no key, no click on her desktop, and nothing of hers is read. Headless means there are no Windows
// windows either, so those are made up here from the tab each browser window shows; which window is in front, the real
// rectangles and bringing one forward are for a person to see (docs/M45-live-checklist.md).
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listPages } from "../src/core/browser/CdpClient.ts";
import { fixedEndpoint } from "../src/core/browser/chromeEndpoint.ts";
import { PortBrowser, tabIsShowing } from "../src/core/browser/PortBrowser.ts";
import { PortTransport } from "../src/core/browser/PortTransport.ts";
import { SwitchedAway } from "../src/core/task/follow.ts";
import type { OpenWindow } from "../src/core/task/open.ts";
import type { TaskWindow } from "../src/core/task/types.ts";
import { PageRefused } from "../src/core/web/pages.ts";
import { TaskPages } from "../src/core/web/taskPages.ts";
// @ts-expect-error a plain script with no types
import { startTestSite } from "./test-site.mjs";
// @ts-expect-error a plain script with no types
import { throwawayChrome } from "./recon-cdp.mjs";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(what: string, got: unknown, wanted: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(wanted);
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(wanted)}`}`);
}

const downloadsTo = mkdtempSync(join(tmpdir(), "va-web-task-"));
const site = await startTestSite({ port: 0, other: 0 });
const chrome = await throwawayChrome({
  headless: true,
  extra: ["--window-size=1100,820"],
  prefs: { download: { default_directory: downloadsTo, prompt_for_download: false } },
});

try {
  const endpoint = fixedEndpoint(chrome.base);
  // The check's own connection, for playing her part and Windows'.
  const hers = await PortTransport.toBrowser(chrome.base);
  const eyes = await PortBrowser.connect(endpoint);
  const windowIdOf = async (targetId: string): Promise<number> =>
    ((await hers.send("Browser.getWindowForTarget", { targetId })) as { windowId: number }).windowId;

  // Windows' list: one window for each of the browser's, with the title of the tab showing in it.
  const windows = async (): Promise<OpenWindow[]> => {
    const out: OpenWindow[] = [];
    for (const tab of await eyes.tabs()) {
      if (!(await eyes.showing(tab.id))) continue;
      out.push({ handle: await windowIdOf(tab.id), pid: eyes.pid, title: `${tab.title} - Google Chrome`, image: "chrome.exe", rect: tab.bounds });
    }
    return out;
  };
  const inPage = async (id: string, expression: string): Promise<unknown> => {
    const target = (await listPages(chrome.base)).find((page) => page.id === id)!;
    const tab = await PortTransport.toTab(target);
    try {
      const answer = (await tab.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true })) as { result: { value?: unknown } };
      return answer.result.value;
    } finally {
      tab.close();
    }
  };
  const pages = new TaskPages({
    connect: () => PortBrowser.connect(endpoint), windows, toDip: (rect) => rect, inFront: async () => true, pageRect: async () => null,
    sleep, now: Date.now,
  });
  const about = { app: "Chrome", wanted: "" };
  const has = (window: TaskWindow | null, name: string): boolean => window!.controls.some((control) => control.name === name);
  const ended = async (work: Promise<unknown>): Promise<string> => work.then(() => "went on", (error: unknown) => (error as Error).name);
  const tabs = async (): Promise<string[]> => (await eyes.tabs()).map(({ id }) => id);

  check("the browser's process is the one that was started", eyes.pid, chrome.pid);
  const first = (await tabs())[0]!;
  const window = await windowIdOf(first);
  const goTo = async (id: string, path: string): Promise<void> => {
    await inPage(id, `location.href = ${JSON.stringify(`${site.origin}/${path}`)}`);
    for (let waited = 0; waited < 5000; waited += 50) {
      if (await inPage(id, `location.pathname === "/${path}" && document.readyState === "complete"`).catch(() => false)) return;
      await sleep(50);
    }
    throw new Error(`${path} did not load`);
  };

  check("an empty tab", (await pages.look(window)).browser, "blank");
  await goTo(first, "links.html");
  check("her page, which tab, and its site (M45 F14)", await pages.look(window), { browser: "page", tab: first, site: new URL(site.origin).host });

  // From an empty tab to a site, as "go to ... and ..." starts.
  pages.start(first);
  check("the page is read", has(await pages.read(window, about), "Go to the widgets page"), true);
  const began = Date.now();
  check("a site is opened in a new tab", await pages.open(`${site.origin}/form.html`), "ok");
  console.log(`     in ${Date.now() - began} ms`);
  const second = (await tabs()).find((id) => id !== first)!;
  check("...which shows, in the same window", [await eyes.showing(second), await eyes.showing(first), (await pages.window())?.handle === window], [true, false, true]);
  check("...and is read next", has(await pages.read(window, about), "Send it"), true);

  // What doesn't open: she is back on the tab she was on, not on whichever is beside it.
  const beside = ((await hers.send("Target.createTarget", { url: `${site.origin}/widgets.html`, background: true })) as { targetId: string }).targetId;
  const count = (await tabs()).length;
  check("a name that isn't there", await pages.open("https://nowhere.invalid/"), { refused: "That site didn't open." });
  check("a download", await pages.open(`${site.origin}/__download/report.txt`), { refused: "That address is a download, and I don't download anything during a task." });
  // The browser says a tab is closed before it leaves the list: up to 555 ms after, measured 2026-12-24, and none stayed.
  for (let waited = 0; waited < 3000 && (await tabs()).length > count; waited += 50) await sleep(50);
  check("...their tabs are closed, hers shows, nothing was saved", [(await tabs()).length, await eyes.showing(second), await eyes.showing(beside), readdirSync(downloadsTo)], [count, true, false, []]);
  check("...and the task goes on there", has(await pages.read(window, about), "Send it"), true);

  // The box's signal, all the way through TaskPages (it was dropped there until M45's close-out).
  await goTo(second, "acts.html");
  const acts = (await pages.read(window, about))!;
  const pressedAt = Date.now();
  let sentAfter = -1;
  const slow = acts.controls.find(({ name }) => name === "Slow page")!;
  const answer = await pages.hands.act({ handle: acts.handle, windowRect: acts.windowRect, web: acts.web! }, slow, { action: "invoke" }, () => void (sentAfter = Date.now() - pressedAt));
  const settledAfter = Date.now() - pressedAt;
  check("a press says it is sent well before a slow page has settled", [answer, sentAfter >= 0 && settledAfter - sentAfter > 300], ["ok", true]);
  console.log(`     sent after ${sentAfter} ms; settled after ${settledAfter} ms`);

  // A tab the page opens, and one it doesn't.
  await goTo(second, "links.html");
  await pages.read(window, about);
  await inPage(second, `document.querySelector("a[target=_blank]").click()`);
  for (let waited = 0; waited < 5000 && (await eyes.showing(second)); waited += 50) await sleep(50);
  check("a tab its page opened is followed", (await pages.read(window, about))!.title.length > 0 && (await pages.showing()), true);
  const opened = (await eyes.tabs()).find(({ openedBy }) => openedBy === second)!;
  await hers.send("Target.closeTarget", { targetId: opened.id });
  for (let waited = 0; waited < 5000 && !(await eyes.showing(second)); waited += 50) {
    await hers.send("Target.activateTarget", { targetId: second });
    await sleep(50);
  }
  check("...and back, once it has closed", has(await pages.read(window, about), "Go to the widgets page"), true);

  // A pop-up window.
  await inPage(second, `void window.open("/form.html", "_blank", "popup,width=500,height=400")`);
  let popUp: string | undefined;
  for (let waited = 0; waited < 5000 && popUp === undefined; waited += 50) {
    popUp = (await eyes.tabs()).find(({ openedBy }) => openedBy === second)?.id;
    await sleep(50);
  }
  const popUpWindow = await windowIdOf(popUp!);
  check("a pop-up has its own window, and is the task's", [popUpWindow !== window, await pages.wentTo(popUpWindow)], [true, true]);
  check("...and is read", has(await pages.read(popUpWindow, about), "Send it"), true);
  await hers.send("Target.closeTarget", { targetId: popUp });
  await sleep(300);
  check("...and back, once it has closed", [await pages.wentTo(window), has(await pages.read(window, about), "Go to the widgets page")], [true, true]);

  // The browser's own page, a private window, and her going to another tab.
  await hers.send("Target.activateTarget", { targetId: beside });
  for (let waited = 0; waited < 5000 && !(await eyes.showing(beside)); waited += 50) await sleep(50);
  check("another tab of hers ends it", [await pages.showing(), await ended(pages.read(window, about))], [false, new SwitchedAway().name]);
  await pages.finish();

  const { browserContextId } = (await hers.send("Target.createBrowserContext")) as { browserContextId: string };
  const secret = ((await hers.send("Target.createTarget", { url: `${site.origin}/form.html`, browserContextId })) as { targetId: string }).targetId;
  for (let waited = 0; waited < 5000 && !(await eyes.showing(secret)); waited += 50) await sleep(50);
  await sleep(300);
  check("a window of another context is private", (await eyes.tabs()).filter(({ privateWindow }) => privateWindow).map(({ id }) => id), [secret]);
  const secretWindow = await windowIdOf(secret);
  const looked = await pages.look(secretWindow);
  check("...and nothing is done in it", [looked.browser, await ended(pages.read(secretWindow, about))], ["private", new PageRefused("private").name]);
  await pages.finish();

  // Downloads work again.
  await goTo(second, "links.html");
  await inPage(second, `document.querySelector("a[download]").click()`);
  for (let waited = 0; waited < 5000 && readdirSync(downloadsTo).length === 0; waited += 100) await sleep(100);
  check("downloads work again after the task", readdirSync(downloadsTo).length, 1);

  // Whether a tab shows is asked of the page, in the app's own world.
  const tab = await PortTransport.toTab((await listPages(chrome.base)).find((page) => page.id === second)!);
  await inPage(second, `Object.defineProperty(document, "visibilityState", { get: () => "hidden" })`);
  await hers.send("Target.activateTarget", { targetId: second });
  await sleep(200);
  check("a page can't say otherwise", await tabIsShowing(tab), true);
  tab.close();
  eyes.close();
  hers.close();
} finally {
  await chrome.close();
  await site.close();
  if (existsSync(downloadsTo)) rmSync(downloadsTo, { recursive: true, force: true });
}
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
