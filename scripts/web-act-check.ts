// M45c: "Do it" in a web page, end to end, on the REAL pieces: PortTransport, the page's read (core/web/read.ts), the
// numbered list, CdpTaskHands with its judges, the dialog watch, the settle wait and the download stop. Tests run the
// same hands on a fake page; only a real Chrome can say whether a click lands and a frame's box is where it says.
//
//   node node_modules/vite-node/vite-node.mjs scripts/web-act-check.ts
//
// IT ACTS, but only in its OWN headless throwaway Chrome (a temporary profile, deleted after) and only on the local test
// site, which counts what reached it. It never touches her browsers, her mouse, her keyboard or her clipboard, and what
// it downloads to show that downloads work again goes into the temporary folder. Nothing of hers is read.
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listPages } from "../src/core/browser/CdpClient.ts";
import { CdpTaskHands } from "../src/core/browser/CdpTaskHands.ts";
import { PortTransport } from "../src/core/browser/PortTransport.ts";
import { parseKeys, type KeyCombo } from "../src/core/task/keys.ts";
import type { ActOutcome, ActRequest, KeysOutcome } from "../src/core/task/act.ts";
import type { TaskControl, TaskWindow } from "../src/core/task/types.ts";
import { stopDownloads, type StoppedDownloads } from "../src/core/web/downloads.ts";
import { readWebPage } from "../src/core/web/read.ts";
import { PageWatch } from "../src/core/web/watch.ts";
import { webWindow } from "../src/core/web/webControls.ts";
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

const downloadsTo = mkdtempSync(join(tmpdir(), "va-web-downloads-"));
const site = await startTestSite({ port: 0, other: 0 });
const chrome = await throwawayChrome({
  headless: true,
  extra: ["--window-size=1100,820", "--force-device-scale-factor=1.5"],
  prefs: { download: { default_directory: downloadsTo, prompt_for_download: false } },
});

type Counts = { submits: number; presses: Record<string, number>; downloads: number };
const counts = async (): Promise<Counts> => (await (await fetch(`${site.origin}/__counts`)).json()) as Counts;
const reset = (): Promise<unknown> => fetch(`${site.origin}/__reset`, { method: "POST" });

try {
  const target = (await listPages(chrome.base))[0]!;
  const tab = await PortTransport.toTab(target);
  let inFront = true;

  // What the page says, for checking only: the app never asks these.
  const page = async (expression: string): Promise<unknown> =>
    ((await tab.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as { result: { value?: unknown } }).result.value;
  const read = async (wanted = ""): Promise<TaskWindow> =>
    webWindow(await readWebPage(tab, { privateWindow: false, sleep }), {
      handle: 1, target: "browser", app: "Chrome", windowRect: { x: 0, y: 0, width: 1100, height: 820 }, wanted,
    });
  const go = async (path: string, wanted = ""): Promise<TaskWindow> => {
    await tab.send("Page.enable");
    const loaded = new Promise<void>((resolve) => {
      const off = tab.on("Page.loadEventFired", () => {
        off();
        resolve();
      });
    });
    await tab.send("Page.navigate", { url: `${site.origin}/${path}` });
    await loaded;
    await sleep(150);
    return await read(wanted);
  };
  const named = (window: TaskWindow, name: string): TaskControl => {
    const found = window.controls.filter((control) => control.name === name);
    if (found.length !== 1) throw new Error(`${found.length} controls called ${name}`);
    return found[0]!;
  };
  // A fresh watch for each act, as a run has one.
  const doing = async <T>(stopped: StoppedDownloads, work: (hands: CdpTaskHands) => Promise<T>): Promise<T> => {
    const watch = await PageWatch.start(tab);
    try {
      return await work(new CdpTaskHands({ cdp: tab, watch, downloads: stopped, inFront: async () => inFront, pageRect: async () => null, sleep, now: Date.now }));
    } finally {
      watch.stop();
    }
  };

  const browser = await PortTransport.toBrowser(chrome.base);
  const stopped = await stopDownloads(browser);
  {
    const act = (window: TaskWindow, name: string, request: ActRequest = { action: "invoke" }): Promise<ActOutcome> =>
      doing(stopped, (hands) => hands.act(window, named(window, name), request));
    const type = (window: TaskWindow, text: string): Promise<KeysOutcome> => doing(stopped, (hands) => hands.typeText(window, text));
    // As after her yes, or as a key she was not asked about.
    const press = (window: TaskWindow, keys: string, confirmed = true): Promise<KeysOutcome> =>
      doing(stopped, (hands) => hands.pressKeys(window, parseKeys(keys) as KeyCombo, { confirmed, keyboard: null }));
    const keyboard = (window: TaskWindow): Promise<unknown> => doing(stopped, async (hands) => {
      const at = await hands.keyboardAt(window);
      return at === null ? null : [at.kind, at.name, at.does];
    });

    // Pressing.
    let window = await go("widgets.html");
    check("a menu button opens", [await act(window, "Options", { action: "expand", open: true }), await page("document.getElementById('menu').hidden")], ["ok", false]);
    check("already open: left alone", [await act(await read(), "Options", { action: "expand", open: true }), await page("document.getElementById('menu').hidden")], ["ok", false]);
    check("a tab is chosen, then the switch in it turned on", [
      await act(await read(), "Appearance", { action: "select" }), await act(await read(), "Dark mode", { action: "toggle" }), await page("document.body.classList.contains('dark')"),
    ], ["ok", "ok", true]);

    // M45g: scrollTo, over CDP. The row is listed out of view, scrolled into the view with nothing pressed, then pressed.
    window = await go("long.html", "open the archive");
    const inView = "(() => { const r = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open the archive').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()";
    check("a button far out of view is listed as such", [named(window, "Open the archive").web?.outOfView ?? null, await page(inView)], ["below", false]);
    check("scrollTo brings it into view and presses nothing", [
      await doing(stopped, (hands) => hands.scroll(window, named(window, "Open the archive"))), await page(inView), await page("document.getElementById('chosen').textContent"),
    ], ["ok", true, ""]);
    window = await go("long.html", "open the archive");
    check("a button far out of view is scrolled to and pressed", [await act(window, "Open the archive"), await page("document.getElementById('chosen').textContent")], ["ok", "Opened Open the archive."]);

    await reset();
    window = await go("overlay.html");
    check("a covered button is not pressed", [await act(window, "Show the answer"), (await counts()).presses], ["covered", {}]);

    await reset();
    window = await go("frames.html");
    const inner = window.controls.filter((control) => control.name === "Press me in the frame");
    check("only this site's frame is in the list, and its button is pressed", [
      inner.length, await doing(stopped, (hands) => hands.act(window, inner[0]!, { action: "invoke" })), (await counts()).presses,
    ], [1, "ok", { frame: 1 }]);

    // The awkward page.
    await reset();
    window = await go("acts.html");
    check("a card with a Delete button in the middle: not pressed", [await act(window, "Open the card"), (await counts()).presses], ["covered", {}]);
    check("a link over several lines", [await act(window, "Read all of it, every line"), (await counts()).presses], ["ok", { read: 1 }]);
    check("a check box with no size, through its label", [await act(window, "Email me offers", { action: "toggle" }), await page("document.getElementById('offers').checked")], ["ok", true]);
    check("a check box behind its own label's switch", [await act(window, "Dark mode", { action: "toggle" }), await page("document.getElementById('dark').checked")], ["ok", true]);
    check("a form that hides its own properties", [await act(window, "Keep typing"), (await counts()).presses["keep"]], ["ok", 1]);
    const running = `${await act(window, "Running")}, pressed ${(await counts()).presses["running"] ?? 0}`;
    check("a button that never stops moving is pressed itself, or not at all", ["ok, pressed 1", "moving, pressed 0"].includes(running), true);
    check("something opens over it under the pointer", [await act(window, "Opens on hover"), (await counts()).presses["hover"] ?? 0], ["covered", 0]);
    check("below the view on a page that scrolls smoothly", [await act(window, "Far down"), (await counts()).presses["far"]], ["ok", 1]);
    window = await read();
    await page("document.getElementById('clobber').append(document.getElementById('joins'))");
    check("a button that became a send after it was read", [await act(window, "Joins the form"), (await counts()).submits], ["unconfirmed", 0]);
    inFront = false;
    check("her window not in front", [await act(window, "Keep typing"), (await counts()).presses["keep"]], ["not-front", 1]);
    inFront = true;

    // Text.
    check("a field that turns into a password field on focus", [await act(window, "Trick field", { action: "value", text: "hello" }), await page("document.getElementById('trick').value")], ["password", ""]);
    check("a field that keeps less than it was given", await act(window, "Short code", { action: "value", text: "123456" }), "different");
    check("an editable box is replaced whole", [await act(window, "Note", { action: "value", text: "A new note" }), await page("document.getElementById('note').textContent")], ["ok", "A new note"]);
    check("several lines", [await act(window, "Notes", { action: "value", text: "one\ntwo" }), await page("document.getElementById('notes').value")], ["ok", "one\ntwo"]);
    check("a field cleared", [await act(window, "Notes", { action: "value", text: "" }), await page("document.getElementById('notes').value")], ["ok", ""]);
    check("a slow page is waited for", [await act(window, "Slow page"), await page("document.title")], ["ok", "Slow page"]);
    check("a control of the page before", await act(window, "Keep typing"), "page-changed");
    check("typing meant for the page before", await type(window, "x"), "page-changed");

    // Keys K6: as Google's results do. The picture takes 5 s.
    await go("acts.html");
    await page("document.querySelector('a[href^=\"/__slow\"]').href = '/__busy'");
    window = await read();
    const pressedBusy = Date.now();
    const busy = await act(window, "Slow page");
    const busyMs = Date.now() - pressedBusy;
    check(`a page that goes on loading is read once it is quiet (${busyMs} ms)`, [busy, await page("document.title + ' ' + document.readyState"), busyMs < 4000], ["ok", "Busy page interactive", true]);

    await reset();
    window = await go("form.html");
    check("nothing has the keyboard", await type(window, "x"), "no-focus");
    check("text set in a field, and a line break in it sends nothing", [
      await act(window, "Your name", { action: "value", text: "Test\nname" }), await page("document.getElementById('name').value"), (await counts()).submits,
    ], ["ok", "Test name", 0]);
    check("typed where the keyboard is", [await type(window, " two"), await page("document.getElementById('name').value")], ["ok", "Test name two"]);
    check("Ctrl+A, then Backspace", [await press(window, "Ctrl+A"), await press(window, "Backspace"), await page("document.getElementById('name').value")], ["ok", "ok", ""]);
    check("Tab moves on", [await press(window, "Tab"), await page("document.activeElement.id")], ["ok", "email"]);
    check("an option chosen, and the page told", [
      await page("window.told = []; for (const t of ['input', 'change']) document.getElementById('topic').addEventListener(t, (e) => told.push(t + ':' + e.target.value))"),
      await act(window, "A bug", { action: "select" }), await page("told"),
    ], [null, "ok", ["input:bug", "change:bug"]].map((v) => v ?? undefined));
    check("a send is waited for, page load and all", [await act(window, "Send it"), (await counts()).submits, await page("document.title")], ["ok", 1, "Sent"]);
    window = await go("form.html");
    check("Enter in a field sends", [await act(window, "Your name", { action: "value", text: "x" }), await press(window, "Enter"), (await counts()).submits], ["ok", "ok", 2]);

    // M45's live pass, F3, F4 and F7.
    const facts = (name: string): unknown => {
      const { submits, searches, waits } = named(window, name).web!;
      return { submits, searches, waits };
    };
    window = await go("form.html");
    check("a tick in a form waits for its send, and is made", [
      facts("Send me the newsletter"), await act(window, "Send me the newsletter", { action: "toggle" }), await page("document.querySelector('[name=news]').checked"),
    ], [{ submits: false, searches: false, waits: true }, "ok", true]);
    window = await go("form.html");
    await page("document.querySelector('form').setAttribute('onchange', 'this.submit()')");
    check("...one that has come to act by itself is not", [await act(window, "Send me the newsletter", { action: "toggle" }), await page("document.querySelector('[name=news]').checked"), (await counts()).submits], ["unconfirmed", false, 2]);
    check("a form that sends is no search", [facts("Send it"), await act(window, "Send it"), (await counts()).submits], [{ submits: true, searches: false, waits: false }, "ok", 3]);
    window = await go("search.html");
    check("a search is one, and is sent", [
      facts("Search"), await act(window, "Search for", { action: "value", text: "otters" }), await act(window, "Search"), await page("location.pathname + location.search"),
    ], [{ submits: true, searches: true, waits: false }, "ok", "ok", "/results.html?q=otters"]);
    for (const [what, change] of [
      ["POST", "document.querySelector('form').method = 'post'"],
      ["another address", "document.querySelector('form button').setAttribute('formaction', '/__submit')"],
      ["a password beside it", "document.querySelector('form').insertAdjacentHTML('beforeend', '<input type=password>')"],
      ["a field called method", "document.querySelector('form').method = 'post'; document.querySelector('form').insertAdjacentHTML('beforeend', '<input type=hidden name=method value=get>')"],
    ] as const) {
      window = await go("search.html");
      await page(change);
      check(`...one that turned into something else is not: ${what}`, [await act(window, "Search"), await page("location.pathname"), (await counts()).submits], ["unconfirmed", "/search.html", 3]);
    }
    // docs/keys-plan.md: Enter by where the keyboard is, not asked about. In the real browser's own reading of the page.
    window = await go("search.html");
    check("nothing has the keyboard", [await keyboard(window), await press(window, "Enter", false)], [null, "unconfirmed"]);
    await act(window, "Search for", { action: "value", text: "seals" });
    check("Enter in the search box searches, unasked", [await keyboard(window), await press(window, "Enter", false), await page("location.pathname + location.search")], [["INPUT", "Search for", "search"], "ok", "/results.html?q=seals"]);
    window = await go("search.html");
    await page("document.querySelector('form button').setAttribute('formmethod', 'post'); document.getElementById('q').focus()");
    check("...not when its button sends (docs/keys-plan.md)", [await press(window, "Enter", false), await page("location.pathname")], ["unconfirmed", "/search.html"]);
    window = await go("search.html");
    // Google's form has a file picker in it, for searching by picture (her live look, 1.3).
    await page("document.querySelector('form').insertAdjacentHTML('afterbegin', '<input type=file id=picture>'); document.getElementById('q').focus()");
    check("a search with an empty file picker is a search", ((await keyboard(window)) as string[])[2], "search");
    const { root } = (await tab.send("DOM.getDocument")) as { root: { nodeId: number } };
    const { nodeId } = (await tab.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#picture" })) as { nodeId: number };
    await tab.send("DOM.setFileInputFiles", { nodeId, files: [join(process.cwd(), "package.json")] });
    check("...and with a file in it is not", [((await keyboard(window)) as string[])[2], await press(window, "Enter", false)], ["text", "unconfirmed"]);
    window = await go("search.html");
    await page(`document.body.innerHTML = '<input id=a aria-label="Search GitHub"><textarea id=b aria-label="Message Priya"></textarea><form action="/results.html"><textarea id=c name=q role=combobox aria-label=Search></textarea></form><div id=d contenteditable aria-label="Search or write"></div><a id=e href="/form.html">Docs</a>'; window.keys = []; document.addEventListener('keydown', (e) => keys.push(e.target.id))`);
    const places: unknown[] = [];
    for (const id of ["a", "b", "c", "d", "e"]) {
      await page(`document.getElementById('${id}').focus()`);
      places.push(((await keyboard(window)) as string[] | null)?.[2]);
    }
    check("a search box in no form, a chat box, Google's textarea, an editable box, a link", places, ["search", "text", "search", "text", "press"]);
    await page("document.getElementById('b').focus()");
    check("Enter in the chat box is not pressed unasked; Space is", [await press(window, "Enter", false), await press(window, "Space", false), await page("keys.join() + '|' + document.getElementById('b').value")], ["unconfirmed", "ok", "b| "]);
    await page("window.pasted = 0; document.addEventListener('paste', (e) => { e.preventDefault(); pasted += 1; })");
    check("Ctrl+V reaches the page as a paste (stopped there: no clipboard is read)", [await press(window, "Ctrl+V", false), await page("pasted")], ["ok", 1]);
    window = await go("form.html");
    await page("document.querySelector('[name=name], #name').focus()");
    const sent = (await counts()).submits;
    check("Enter in a form's field is not pressed unasked", [await press(window, "Enter", false), (await counts()).submits - sent], ["unconfirmed", 0]);
    window = await go("acts.html");
    const pressedAt = Date.now();
    let toldAfter = -1;
    const slow = await doing(stopped, (hands) => hands.act(window, named(window, "Slow page"), { action: "invoke" }, () => void (toldAfter = Date.now() - pressedAt)));
    const wholeAct = Date.now() - pressedAt;
    check("the act says it was sent well before a slow page has settled", [slow, toldAfter >= 0 && wholeAct - toldAfter > 300], ["ok", true]);
    console.log(`     sent after ${toldAfter} ms; settled after ${wholeAct} ms`);

    window = await go("fields.html");
    await page("document.getElementById('pw').focus()");
    check("typing with the keyboard in a password field", [await type(window, "x"), await press(window, "Enter"), await press(window, "Tab"), (await counts()).submits], ["password", "password", "ok", 3]);
    window = await go("frames.html");
    await page("document.querySelectorAll('iframe')[1].focus()");
    check("the keyboard in another site's frame", [await type(window, "x"), await press(window, "Space")], ["another-site", "another-site"]);

    // Downloads and dialogs.
    window = await go("links.html");
    check("a download link", [await act(window, "Get the notes"), readdirSync(downloadsTo)], ["downloaded", []]);
    check("a link the server answers with a download", [await act(window, "Get the report (the server says it is a download)"), readdirSync(downloadsTo)], ["downloaded", []]);

    window = await go("dialogs.html");
    const watch = await PageWatch.start(tab);
    const hands = new CdpTaskHands({ cdp: tab, watch, downloads: stopped, inFront: async () => true, pageRect: async () => null, sleep, now: Date.now });
    const began = Date.now();
    check("the page's own message ends it", await hands.act(window, named(window, "Show a message"), { action: "invoke" }), "asked");
    check("...at once, not at a timeout", Date.now() - began < 3000, true);
    await tab.send("Page.handleJavaScriptDialog", { accept: false });
    check("nothing more is sent after she closes it", [await hands.act(window, named(window, "Ask me"), { action: "invoke" }), await page("document.getElementById('said').textContent")], ["asked", ""]);
    watch.stop();
  }
  await stopped.putBack();

  // Put back: by the work's end, and by the connection closing alone (an app that stops mid-task).
  const saved = async (what: string): Promise<void> => {
    await go("links.html");
    await page("document.querySelector('a[download]').click()");
    for (let waited = 0; waited < 5000 && readdirSync(downloadsTo).length === 0; waited += 100) await sleep(100);
    check(what, readdirSync(downloadsTo).length, 1);
    for (const file of readdirSync(downloadsTo)) rmSync(join(downloadsTo, file), { force: true });
  };
  await saved("downloads work again after the task");
  const second = await PortTransport.toBrowser(chrome.base);
  await second.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true });
  second.close();
  await sleep(500);
  await saved("downloads work again when the connection just closed");
  browser.close();
  tab.close();
} finally {
  await chrome.close();
  await site.close();
  if (existsSync(downloadsTo)) rmSync(downloadsTo, { recursive: true, force: true });
}
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
