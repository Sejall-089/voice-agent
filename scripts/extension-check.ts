// M45e: the Voice Agent extension for REAL: the app's own setup puts it and the bridge program in place, a browser loads
// it and starts the bridge, and a task's page is found, read, acted in and followed through it. Tests run the same classes
// on fakes; only this can say that the browser, the extension, the bridge and the app understand each other.
//
//   node node_modules/vite-node/vite-node.mjs scripts/extension-check.ts             headless
//   node node_modules/vite-node/vite-node.mjs scripts/extension-check.ts --window    also in a window that shows for a few
//       seconds: Windows' rectangles against the extension's, and Cancel on the browser's bar
//
// It runs its OWN throwaway Chrome (a temporary profile, deleted after) on the local test site, and nothing of hers is read.
// For the length of the check it writes the one registry key that tells Chrome where the bridge is; if the key is already
// there (she has added the extension), it does nothing at all. No key is sent and no mouse is moved: Cancel is pressed
// through UI Automation, in that window only.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixedEndpoint } from "../src/core/browser/chromeEndpoint.ts";
import { pickBrowser } from "../src/core/browser/pickBrowser.ts";
import { PortBrowser } from "../src/core/browser/PortBrowser.ts";
import { PortTransport } from "../src/core/browser/PortTransport.ts";
import type { OpenWindow } from "../src/core/task/open.ts";
import type { TaskWindow } from "../src/core/task/types.ts";
import { sameBounds } from "../src/core/web/tabs.ts";
import { TaskPages } from "../src/core/web/taskPages.ts";
import { Browsers } from "../src/main/browser/Browsers.ts";
import { BrowserSetup, HOST_NAME } from "../src/main/browser/BrowserSetup.ts";
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";
// @ts-expect-error a plain script with no types
import { buildBridge } from "./build-bridge.mjs";
// @ts-expect-error a plain script with no types
import { startTestSite } from "./test-site.mjs";
// @ts-expect-error a plain script with no types
import { throwawayChrome } from "./recon-cdp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const inWindow = process.argv.includes("--window");
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(what: string, got: unknown, wanted: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(wanted);
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: got ${JSON.stringify(got)}, wanted ${JSON.stringify(wanted)}`}`);
}
async function until(what: () => boolean | Promise<boolean>, ms = 10_000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await what()) return true;
  return false;
}

const home = mkdtempSync(join(tmpdir(), "va-extension-"));
const downloadsTo = mkdtempSync(join(tmpdir(), "va-extension-dl-"));
const key = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`;
const hasKey = (): boolean => {
  try {
    execFileSync("reg.exe", ["query", key], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
if (hasKey()) throw new Error("The Voice Agent extension is already added on this PC. This check would take its registry key away, so it stops here.");
const bridge = buildBridge() as string;
const extension = join(root, "extension");
const setup = new BrowserSetup({ extension, bridge, folder: join(home, "browser"), keys: [key] });
const browsers = new Browsers({
  setup, version: (JSON.parse(readFileSync(join(extension, "manifest.json"), "utf8")) as { version: string }).version,
  folders: [], exists: existsSync, log: (line) => console.log(`     ${line}`), now: Date.now,
});
const site = await startTestSite({ port: 0, other: 0 });
check("adding it puts everything in place", [(await browsers.add()).sentence, setup.isOn(), hasKey()], [null, true, true]);
const chrome = await throwawayChrome({
  headless: !inWindow, load: setup.extension, extra: ["--window-position=40,40", "--window-size=1100,820"],
  prefs: { download: { default_directory: downloadsTo, prompt_for_download: false } },
});
const elements = inWindow ? new WindowsElements({ target: () => null }) : null;
try {
  const began = Date.now();
  check("the browser connects", await until(() => browsers.links.connected().length === 1, 20_000), true);
  console.log(`     ${Date.now() - began} ms after it answered`);
  check("...with this version, in the process that was started", [browsers.view().browsers.map(({ state }) => state), browsers.links.usable().map(({ pid }) => pid)], [["connected"], [chrome.pid]]);

  // The check's own eyes and hand, over the port: never through what is being checked.
  const eyes = await PortBrowser.connect(fixedEndpoint(chrome.base));
  const hers = await PortTransport.toBrowser(chrome.base);
  const windowIdOf = async (targetId: string): Promise<number> =>
    ((await hers.send("Browser.getWindowForTarget", { targetId })) as { windowId: number }).windowId;
  const windows = async (): Promise<OpenWindow[]> => {
    const out: OpenWindow[] = [];
    for (const tab of await eyes.tabs()) {
      if (await eyes.showing(tab.id)) out.push({ handle: await windowIdOf(tab.id), pid: eyes.pid, title: `${tab.title} - Google Chrome`, image: "chrome.exe", rect: tab.bounds });
    }
    return out;
  };
  const inPage = async (id: string, expression: string): Promise<unknown> => {
    const tab = await eyes.attach(id);
    try {
      return ((await tab.send("Runtime.evaluate", { expression, returnByValue: true, userGesture: true })) as { result: { value?: unknown } }).result.value;
    } finally {
      tab.close();
    }
  };
  const deps = { links: browsers.links, agent: null, windows, toDip: (rect: OpenWindow["rect"]) => rect };
  const pages = new TaskPages({
    connect: (at) => pickBrowser(at, deps), windows, toDip: deps.toDip, inFront: async () => true, pageRect: async () => null, sleep, now: Date.now,
  });
  const about = { app: "Chrome", wanted: "" };
  const control = (window: TaskWindow | null, name: string) => window!.controls.find((entry) => entry.name === name)!;
  const tabs = async (): Promise<string[]> => (await eyes.tabs()).map(({ id }) => id);
  const first = (await tabs())[0]!;
  const window = await windowIdOf(first);

  check("an empty tab", (await pages.look(window)).browser, "blank");
  pages.start(null);
  let time = Date.now();
  check("a site is opened in a new tab", await pages.open(`${site.origin}/form.html`), "ok");
  console.log(`     in ${Date.now() - time} ms`);
  time = Date.now();
  let page = await pages.read(window, about);
  console.log(`     and read in ${Date.now() - time} ms, ${page!.controls.length} controls`);
  check("...and its controls are read", control(page, "Send it") !== undefined, true);
  const field = page!.controls.find(({ controlType, web }) => controlType === "Edit" && web?.field === null)!;
  check("text is typed, and read back", await pages.hands.act(page!, field, { action: "value", text: "from the check" }), "ok");
  const second = (await tabs()).find((id) => id !== first)!;
  check("...and the page has it", await inPage(second, `[...document.querySelectorAll("input, textarea")].some(({ value }) => value === "from the check")`), true);

  // A link that opens a tab: followed.
  check("the next site", await pages.open(`${site.origin}/links.html`), "ok");
  page = await pages.read(window, about);
  const third = (await tabs()).find((id) => id !== first && id !== second)!;
  const opener = page!.controls.find(({ name }) => /new tab/i.test(name))!;
  check("a link is pressed", await pages.hands.act(page!, opener, { action: "invoke" }), "ok");
  await until(async () => (await eyes.tabs()).some(({ openedBy }) => openedBy === third));
  await sleep(300);
  check("...and the tab it opened is followed", [(await pages.read(window, about))!.web !== undefined, await pages.showing()], [true, true]);

  // Opening, over and over: a new tab whose empty page wasn't there yet was refused about 1 time in 20.
  let opened = 0;
  for (let time = 0; time < 40; time += 1) if ((await pages.open(`${site.origin}/links.html`)) === "ok") opened += 1;
  check("a site opens every time, 40 times", opened, 40);

  // Downloads.
  check("a download's address is refused", await pages.open(`${site.origin}/__download/report.txt`), { refused: "That address is a download, and I don't download anything during a task." });
  check("a page that downloads", await pages.open(`${site.origin}/links.html`), "ok");
  page = await pages.read(window, about);
  const download = page!.controls.find(({ web }) => web?.downloads === true)!;
  const pressed = await pages.hands.act(page!, download, { action: "invoke" });
  await sleep(1000);
  check("...saves nothing, and is not called done", [pressed === "ok", readdirSync(downloadsTo)], [false, []]);

  // A page's own dialog, which is hers.
  check("a page with a dialog", await pages.open(`${site.origin}/dialogs.html`), "ok");
  page = await pages.read(window, about);
  const asks = page!.controls.find(({ controlType, name }) => controlType === "Button" && name === "Show a message")!;
  check("...stops the act, and is not answered", await pages.hands.act(page!, asks, { action: "invoke" }), "asked");
  await pages.finish();
  // A page that a dialog holds can't say it is showing, and it can't be asked anything: the dialog is still up.
  const held = await Promise.all((await tabs()).map((id) => eyes.showing(id)));
  check("...and is still up once the task is over", held.includes(true), false);

  // After the task: downloads work, and nothing is attached.
  const last = (await tabs()).find((id) => id === third)!;
  await eyes.show(last);
  await inPage(last, `document.querySelector("a[download]").click()`);
  check("downloads work again after the task", await until(() => readdirSync(downloadsTo).length > 0, 5000), true);

  // A window the extension is told nothing of.
  const { browserContextId } = (await hers.send("Target.createBrowserContext")) as { browserContextId: string };
  const secret = ((await hers.send("Target.createTarget", { url: `${site.origin}/form.html`, browserContextId, newWindow: true })) as { targetId: string }).targetId;
  await until(() => eyes.showing(secret));
  await sleep(300);
  check("a private window is one it can't see into", (await pages.look(await windowIdOf(secret))).browser, "unseen");
  await hers.send("Target.closeTarget", { targetId: secret });

  if (elements !== null) {
    const scale = Number(await inPage(last, "devicePixelRatio"));
    const compare = async (what: string): Promise<void> => {
      const own = (await elements.openWindows()).filter(({ pid }) => pid === chrome.pid);
      const browser = await pickBrowser(own[0] ?? null, deps);
      const showing = (await browser.tabs()).filter(({ title }) => title !== "");
      browser.close();
      const { x, y, width, height } = own[0]!.rect;
      const dip = { x: x / scale, y: y / scale, width: width / scale, height: height / scale };
      check(`${what}: Windows' rectangle is the extension's`, [own.length, showing.length, sameBounds(dip, showing[0]!.bounds)], [1, 1, true]);
    };
    const windowId = await windowIdOf(last);
    await compare("a window");
    await hers.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "maximized" } });
    await sleep(800);
    await compare("maximised");
    await hers.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await sleep(800);

    pages.start(null);
    await pages.read(windowId, about);
    const stop = pages.cancelled;
    const pressCancel = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$one = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, ${chrome.pid})
$button = New-Object System.Windows.Automation.AndCondition((New-Object System.Windows.Automation.PropertyCondition($A::NameProperty, 'Cancel')), (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))
$found = 0
$seen = @()
for ($i = 0; $i -lt 20 -and $found -eq 0; $i++) {
  foreach ($w in $A::RootElement.FindAll('Children', $one)) {
    $bars = $w.FindAll('Descendants', $button)
    foreach ($b in $bars) { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $found++ }
    if ($i -eq 19) { $seen = $w.FindAll('Descendants', (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))) | % { $_.Current.Name } }
  }
  if ($found -eq 0) { Start-Sleep -Milliseconds 150 }
}
[Console]::Error.WriteLine(($seen -join '|'))
$found`;
    const found = execFileSync("powershell.exe", ["-NoProfile", "-Command", pressCancel], { stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
    check("the bar is there, with one Cancel", found, "1");
    check("Cancel on the bar stops the task", [await until(() => stop.aborted, 3000), await pages.read(windowId, about).then(() => "read", () => "ended")], [true, "ended"]);
    check("...and no site can be opened either", typeof (await pages.open(`${site.origin}/form.html`).catch(() => ({}))), "object");
    await pages.finish();
    pages.start(null);
    check("the next task works", [pages.cancelled.aborted, (await pages.read(windowId, about)) !== null], [false, true]);
    await pages.finish();
  }

  // The bridge goes and comes back (an update of the app), then the app goes for good.
  browsers.dispose();
  check("the app gone: no browser is connected", browsers.links.connected().length, 0);
  await browsers.start();
  check("...and back: connected again", await until(() => browsers.links.connected().length === 1, 15_000), true);

  // Removing it, with the browser still open.
  const removed = await browsers.remove();
  check("removed, with the browser still open", [removed.view.on, hasKey(), existsSync(join(home, "browser"))], [false, false, false]);
  eyes.close();
  hers.close();
} finally {
  browsers.dispose();
  elements?.dispose();
  await chrome.close();
  await site.close();
  if (hasKey()) execFileSync("reg.exe", ["delete", key, "/f"], { stdio: "ignore" });
  for (const folder of [home, downloadsTo]) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
