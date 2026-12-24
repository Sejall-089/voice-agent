// M45f: a task's page in a browser WITHOUT the extension, through the app's own UI Automation host (WEBLOOK, WEBENUM,
// WEBFIND, DOACT, READBACK, WEBFOCUS) and the real core (core/web/plainPages.ts), on the local test site.
//
//   node node_modules/vite-node/vite-node.mjs scripts/plain-task-check.ts [--browser <path to brave.exe or chrome.exe>]
//
// On a THROWAWAY browser of its own (a temporary profile, deleted after; Edge only as a guest, because a new ordinary Edge
// profile signs in and copies from the other browsers). It acts in that window's page through UI Automation patterns only
// (Invoke, Toggle, Select, SetValue): no key, no mouse, no click, and nothing is typed. It brings no window forward: the
// acts run only if the new window came to the front by itself. It prints counts and outcomes, never a name from her
// screen; the other windows on the screen are only counted. What a page did is read back from the page itself over the
// throwaway browser's own port.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { actOutcomeOf } from "../src/main/task/WindowsTaskHands.ts";
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { judgeLook } from "../src/core/web/plain.ts";
import { judgePlainFocus, PLAIN_TAB, PlainPages, type PlainHost } from "../src/core/web/plainPages.ts";
import { PageAsked } from "../src/core/web/watch.ts";
import { fixedEndpoint } from "../src/core/browser/chromeEndpoint.ts";
import { pickBrowser } from "../src/core/browser/pickBrowser.ts";
import { PortBrowser } from "../src/core/browser/PortBrowser.ts";
import { TaskPages } from "../src/core/web/taskPages.ts";
import type { ActRequest } from "../src/core/task/act.ts";
import type { TaskControl, TaskWindow } from "../src/core/task/types.ts";
// @ts-expect-error a plain script with no types
import { connect, findChrome, freePort, json, sleep, waitFor } from "./recon-cdp.mjs";
// @ts-expect-error a plain script with no types
import { startTestSite } from "./test-site.mjs";

interface Cdp {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  once(event: string, ms: number): Promise<unknown>;
}

let failures = 0;
function check(what: string, ok: boolean, detail = ""): void {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail === "" ? "" : `: ${detail}`}`);
}

const at = process.argv.indexOf("--browser");
const program: string = at > 0 ? process.argv[at + 1]! : (findChrome() as string);
const exe = basename(program).replace(/\.exe$/i, "").toLowerCase();
const guest = exe === "msedge";

const site = await startTestSite({ port: 0, other: 0 });
const profile = mkdtempSync(join(tmpdir(), "va-plain-check-"));
const port: number = await freePort();
const child = spawn(
  program,
  [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check", "--window-position=40,40", "--window-size=1100,820", ...(guest ? ["--guest"] : []), "about:blank"],
  { stdio: "ignore" },
);
const base = `http://127.0.0.1:${port}`;
let pid = child.pid ?? 0;
const elements = new WindowsElements({ target: () => null });

try {
  if (!(await waitFor(base, 20_000))) throw new Error("the browser did not start");
  const root = await connect((await json(base, "/json/version")).webSocketDebuggerUrl);
  pid = ((await root.send("SystemInfo.getProcessInfo")) as { processInfo: { type: string; id: number }[] }).processInfo.find(({ type }) => type === "browser")!.id;
  let page: { webSocketDebuggerUrl: string } | undefined;
  for (let tries = 0; page === undefined && tries < 50; tries += 1) {
    if (tries > 0) await sleep(200);
    page = ((await json(base, "/json/list")) as { type: string; webSocketDebuggerUrl: string }[]).find((entry) => entry.type === "page");
  }
  const cdp: Cdp = await connect(page!.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  const go = async (path: string): Promise<void> => {
    const loaded = cdp.once("Page.loadEventFired", 8000);
    await cdp.send("Page.navigate", { url: `${site.origin}/${path}` });
    await loaded;
    await sleep(500);
  };
  const run = async (expression: string): Promise<unknown> =>
    ((await cdp.send("Runtime.evaluate", { expression, returnByValue: true })) as { result: { value?: unknown } }).result.value;
  await go("form.html");

  const windows = await elements.openWindows();
  const own = windows.filter((window) => window.pid === pid);
  check("the browser's window is found by its process", own.length === 1, `${own.length} of ${windows.length} windows`);
  const handle = own[0]!.handle;

  const host: PlainHost = {
    look: (h) => elements.webLook(h),
    read: (h, id) => elements.webRead(h, id),
    find: (h, query) => elements.webFind(h, query),
    focus: (h, id) => elements.webFocus(h, id),
    doAct: async (index, request) => actOutcomeOf(await elements.doAct(index, request)),
    readBack: () => elements.readBack(),
    typeInto: () => Promise.reject(new Error("nothing is typed in this check")),
    pressCombo: () => Promise.reject(new Error("no key is pressed in this check")),
    sleep,
    now: Date.now,
  };
  const pages = new PlainPages(host);

  let began = Date.now();
  const first = await elements.webLook(handle);
  const lookMs = Date.now() - began;
  const seen = judgeLook(first, exe);
  console.log(`(one look: ${lookMs} ms; ${first.tabs.length} tab(s), ${first.pages.length} page(s))`);
  // A guest window is worked in as an ordinary one (her call, 2026-12-23).
  if (guest) check("a guest window is read as an ordinary one", first.name?.endsWith(" (Guest)") === true);
  check("the page is the test site's, in the one tab showing", typeof seen === "object" && "page" in seen && seen.host === new URL(site.origin).host);
  const before = await pages.look(handle, exe);
  check("before a task: done this way, from its tab", before.browser === "plain" && before.tab?.startsWith(PLAIN_TAB) === true);

  // M45 F1. The step before this tier: the app first asks whether the window is the agent's Chrome's, at an address from
  // .env where nothing listens. It must say "not mine", so that the round goes on to UI Automation.
  const closed = await freePort();
  const list = (): ReturnType<typeof elements.openWindows> => elements.openWindows();
  const linked = new TaskPages({
    connect: (at) =>
      pickBrowser(at, {
        links: { forProcess: () => [], usable: () => [] },
        agent: () => PortBrowser.connect(fixedEndpoint(`http://127.0.0.1:${closed}`)),
        windows: list,
        toDip: (rect) => rect,
      }),
    windows: list,
    toDip: (rect) => rect,
    inFront: () => Promise.resolve(true),
    pageRect: () => Promise.resolve(null),
    sleep,
    now: Date.now,
  });
  linked.start(before.tab);
  const passed = await linked.read(handle, { app: "Browser", wanted: "" }).catch((error: unknown) => error);
  await linked.finish();
  check("with the agent's Chrome closed, the window is left to this reader", passed === null, passed instanceof Error ? passed.message.slice(0, 80) : "");

  const front = (await elements.taskFront()).handle;
  const inFront = front === handle;
  console.log(inFront ? "(the throwaway window is in front: the acts run)" : "(the throwaway window is NOT in front: only the reads run, and nothing is brought forward)");

  pages.start(before.tab);
  const about = { app: "Browser", wanted: "", program: exe };
  const named = (window: TaskWindow, name: string): TaskControl | undefined => window.controls.find((control) => control.name === name);
  const where = (window: TaskWindow) => ({ handle: window.handle, windowRect: window.windowRect, ...(window.plain === undefined ? {} : { plain: window.plain }) });
  const act = (window: TaskWindow, name: string, request: ActRequest, sent?: () => void) => pages.hands.act(where(window), named(window, name)!, request, sent);

  began = Date.now();
  let window = (await pages.read(handle, handle, about))!;
  console.log(`(the form page: ${window.controls.length} controls, read in ${Date.now() - began} ms)`);
  const types = new Map(window.controls.map((control) => [control.name, control.controlType]));
  check("the form's own controls are listed", ["Your name", "Email", "By phone", "Send me the newsletter", "Send it", "Preview"].every((name) => types.has(name)));
  check("none of the browser's own controls is", !window.controls.some(({ name }) => /address|reload|bookmark|extension|minimi[sz]e|maximi[sz]e|new tab|tab search|customi[sz]e and control|view site information/i.test(name)));
  check("nothing in the list is off the page", window.controls.every(({ rect }) => rect.y >= first.pages[0]!.rect.y - 1));

  if (inFront) {
    check("a tick: Toggle", (await act(window, "Send me the newsletter", { action: "toggle" })) === "ok" && (await run(`document.querySelector('[name=news]').checked`)) === true);
    check("an option: Select", (await act(window, "By phone", { action: "select" })) === "ok" && (await run(`document.querySelector('[value=phone]').checked`)) === true);
    check("text: SetValue, read back", (await act(window, "Your name", { action: "value", text: "Test" })) === "ok" && (await run(`document.getElementById('name').value`)) === "Test");
    check("a button that sends nothing: Invoke", (await act(window, "Preview", { action: "invoke" })) === "ok" && String(await run(`document.getElementById('previewed').textContent`)).length > 0);
    await run(`document.getElementById('email').focus()`);
    const focus = await elements.webFocus(handle, window.plain!.page);
    const seenPage = first.pages[0]!;
    check("where the keyboard is: a field of the page's own", judgePlainFocus(focus, { handle, tab: before.tab, page: { ...seenPage, id: window.plain!.page } }, "text") === "ok");
  }

  await go("fields.html");
  window = (await pages.read(handle, handle, about))!;
  const field = (name: string): string | null | undefined => named(window, name)?.plain?.field;
  check("a password field, by UI Automation", field("Password") === "password");
  check("a password field marked only by autocomplete, by its words", field("New password (text type, marked by autocomplete only)") === "password");
  check("a code field", field("Code from your phone") === "code");
  check("an ordinary field is none of them", field("Username") === null);
  // Lower down the page, read in view: the field's kind is judged the same either way.
  await run(`document.getElementById('upload').scrollIntoView({ block: 'center' })`);
  await sleep(300);
  const lower = (await pages.read(handle, handle, about))!;
  check("a file field", (lower.controls.find(({ name }) => name.startsWith("Attach a file"))?.plain?.field ?? null) === "file");
  // A browser with a taller bar shows less of the page: each is judged in whichever read lists it.
  const either = (name: string): string | null | undefined => field(name) ?? named(lower, name)?.plain?.field;
  check("card fields", ["Card number", "Expiry", "Security code"].every((name) => either(name) === "card"),
    ["Card number", "Expiry", "Security code"].map((name) => `${name}: ${either(name) === undefined ? "not listed" : either(name)}`).join(", "));
  await run(`window.scrollTo(0, 0)`);
  await sleep(300);
  window = (await pages.read(handle, handle, about))!;
  if (inFront) {
    check("a card field is never set", (await act(window, "Card number", { action: "value", text: "4111" })) === "card" && (await run(`document.getElementById('cc').value`)) === "");
    await run(`document.getElementById('pw').focus()`);
    const focus = await elements.webFocus(handle, window.plain!.page);
    check("the keyboard in a password field: no text, no key but the ones that leave it",
      judgePlainFocus(focus, { handle, tab: before.tab, page: { ...first.pages[0]!, id: window.plain!.page } }, "text") === "password");
  }

  await go("frames.html");
  window = (await pages.read(handle, handle, about))!;
  check("another site's frame is not read, and is counted", window.plain!.framesNotRead === 1, `${window.plain!.framesNotRead}`);

  console.log("\n== a long page (M45g)");
  await go("long.html");
  const longAbout = { ...about, wanted: "open the archive" };
  began = Date.now();
  window = (await pages.read(handle, handle, longAbout))!;
  const away = window.controls.filter((control) => control.outOfView !== undefined).length;
  console.log(`(the long page: ${window.controls.length} controls, ${away} out of view, ${window.outOfViewNotListed ?? 0} more not listed, read in ${Date.now() - began} ms)`);
  const archive = named(window, "Open the archive");
  check("a row far below the fold is listed, out of view, as her words name it", archive?.outOfView === "below", archive === undefined ? "not listed" : String(archive.outOfView));
  check("at most 50 out of view, the rest counted", away <= 50 && (window.outOfViewNotListed ?? 0) > 0, `${away}, ${window.outOfViewNotListed ?? 0}`);
  if (inFront && archive !== undefined) {
    const inPage = `(() => { const r = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open the archive').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`;
    check("before: it is not in the page", (await run(inPage)) === false);
    const scrolled = await pages.hands.scroll!(where(window), archive);
    check("scrollTo: ScrollItem, and it is in the page", scrolled === "ok" && (await run(inPage)) === true, scrolled);
    check("a scroll pressed nothing", (await run(`document.getElementById('chosen').textContent`)) === "");
    window = (await pages.read(handle, handle, longAbout))!;
    const now = named(window, "Open the archive");
    check("the next read lists it in view", now !== undefined && now.outOfView === undefined);
    check("and it is pressed as usual", (await act(window, "Open the archive", { action: "invoke" })) === "ok"
      && String(await run(`document.getElementById('chosen').textContent`)).endsWith("archive."));
  }

  if (inFront) {
    await go("dialogs.html");
    window = (await pages.read(handle, handle, about))!;
    const shown = cdp.once("Page.javascriptDialogOpening", 5000).catch(() => null);
    const outcome = await act(window, "Show a message", { action: "invoke" });
    check("a page's dialog after a press: the run hears of it", outcome === "asked", outcome);
    let stopped = false;
    try {
      await pages.read(handle, (await elements.taskFront()).handle, about);
    } catch (error) {
      stopped = error instanceof PageAsked;
    }
    check("and the next round stops", stopped);
    await shown;
    await cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => undefined);
    await sleep(500);

    await go("links.html");
    window = (await pages.read(handle, handle, about))!;
    const linkPage = window.plain!.page;
    const pressedAt = Date.now();
    let sentAfter = -1;
    check("a link: Invoke, and the page goes", (await act(window, "Go to the widgets page", { action: "invoke" }, () => void (sentAfter = Date.now() - pressedAt))) === "ok");
    const wholeAct = Date.now() - pressedAt;
    check("...said before it is pressed, not once the page is there (the box goes then)", sentAfter >= 0 && sentAfter < 50 && wholeAct > sentAfter + 50);
    console.log(`     sent after ${sentAfter} ms; over after ${wholeAct} ms`);
    window = (await pages.read(handle, handle, about))!;
    check("the next round is the new page, in the same tab", window.plain!.page !== linkPage && named(window, "Options") !== undefined);

    await go("links.html");
    window = (await pages.read(handle, handle, about))!;
    check("a link to a new tab: Invoke", (await act(window, "Open results in a new tab", { action: "invoke" })) === "ok");
    window = (await pages.read(handle, handle, about))!;
    check("the tab it opened is followed", window.title.length > 0 && (await pages.showing()));
  }

  console.log("\n== a private window");
  // Edge opens no InPrivate window from a guest one, and this check runs Edge only as a guest.
  if (guest) console.log("(not checked in Edge: a guest window can't open an InPrivate one)");
  else spawn(program, [`--user-data-dir=${profile}`, exe === "msedge" ? "--inprivate" : "--incognito", `${site.origin}/form.html`], { stdio: "ignore" });
  await sleep(guest ? 0 : 3000);
  const others = guest ? [] : (await elements.openWindows()).filter((entry) => entry.pid === pid && entry.handle !== handle);
  if (!guest) check("it opened", others.length === 1, `${others.length}`);
  if (others.length === 1) check("it is refused as private, before anything on it is read", (await pages.look(others[0]!.handle, exe)).browser === "private");

  const counts = (await (await fetch(`${site.origin}/__counts`)).json()) as { submits: number; downloads: number };
  check("nothing was sent and nothing downloaded", counts.submits === 0 && counts.downloads === 0, JSON.stringify(counts));
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("done ("))) {
    failures += 1;
    console.log(`FAIL ${error instanceof Error ? error.message : String(error)}`);
  }
} finally {
  elements.dispose();
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    console.log("(the browser had already gone)");
  }
  await site.close();
  await sleep(1000);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    console.log("(the temporary profile is still in use; Windows will clear the temp folder)");
  }
  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
