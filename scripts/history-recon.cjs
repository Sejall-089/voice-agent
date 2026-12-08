// M39g: HISTORY IN THE VOICE AGENT WINDOW, AS DRAWN. The built settings page, its real preload, in a
// real window shaped as the app makes it, with a stand-in main answering the History channels from
// fixture entries. (M38b's version measured the thread in the island; M39b took the thread out of
// the island, and M39g put History here.)
//
//   npx electron-vite build --outDir <dir>
//   npx electron scripts/history-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS A WINDOW FOR ABOUT TEN SECONDS, without focus (showInactive), in the middle of the
// primary display. No mouse, no keys reach the OS: buttons are clicked and keys dispatched from
// inside the page (element.click(), a KeyboardEvent), which the page handles as its own. Nothing is
// read from or written to memory.db, the clipboard or the island: main here only records what the
// page asked for.
//
// WHY THIS EXISTS (CLAUDE.md M16.11): src/renderer/settings/VoiceAgent.test.tsx runs in jsdom, which
// does no layout. Only a real window can say that the preload's calls reach main with the right
// arguments, that a long answer is really held to three lines and fades while a short one does not,
// that a click opens it past three, that the pane scrolls while the sidebar stays, and that "Show
// older" asks for the page before the oldest entry shown. With a png dir it saves pictures.

const { app, BrowserWindow, ipcMain, nativeTheme, screen } = require("electron");
const { existsSync, mkdirSync, writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { SETTINGS, VOICE_AGENT_OPTIONS } = require("./voice-agent-fixture.cjs");

const buildDir = resolve(process.argv[2] ?? "out");
const pngDir = process.argv[3] ? resolve(process.argv[3]) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NOW = Date.now();
const MIN = 60_000;
const PAGE_SIZE = 20; // core/historyPageSize.ts HISTORY_PAGE_SIZE (keep in step)
const GITHUB = "https://github.com/example-user/example-repo/issues/3";
const LONG =
  "Here is the summary of the thread. Priya asked whether the launch can move to Thursday because the design review slipped. " +
  "Arjun said the API work is done but the docs are not. Meera wants a decision by tomorrow noon. " +
  "Nobody has replied about the budget line yet, and the vendor contract still needs a signature.";
const entry = (id, minutesAgo, over = {}) => ({
  id,
  instruction: `instruction ${id}`,
  result: `answer ${id}`,
  state: "done",
  input: "typed",
  createdAt: NOW - minutesAgo * MIN,
  followUp: false,
  recent: false,
  ...over,
});
// The first page is full, so "Show older" shows; the older page is short, so it then goes.
const FIRST = [
  entry("link", 2, { instruction: "file the search bug", result: `Filed as ${GITHUB}`, followUp: true, recent: true }),
  entry("sum", 6, { instruction: "summarise the launch thread", result: LONG, input: "spoken", followUp: true }),
  entry("failed", 9, { instruction: "send the notes to #standup", result: "Slack said the webhook was not found, so nothing was sent.", state: "failed" }),
  ...Array.from({ length: PAGE_SIZE - 3 }, (_, i) => entry(`e${i}`, 30 + i * 40)),
];
const OLDER = [entry("weather", 60 * 30, { instruction: "what's the weather like?" }), ...Array.from({ length: 4 }, (_, i) => entry(`o${i}`, 60 * 31 + i * 10))];

const checks = [];
const check = (label, ok, detail) => checks.push([label, ok, detail]);
const asked = { page: [], delete: [], undo: [], copy: [], askAgain: [], links: [] };
const hidden = new Set();

function pageFor(query, before) {
  const visible = (list) => list.filter((e) => !hidden.has(e.id));
  if (typeof query === "string" && query.trim() !== "") {
    // core/historySearch.ts decides this in the app; the recon needs only "a tag's word lists that tag".
    if (query.trim() === "didn't work") return visible(FIRST).filter((e) => e.state === "failed");
    return visible([...FIRST, ...OLDER]).filter((e) => e.instruction.includes(query) || (e.result ?? "").includes(query));
  }
  if (before === undefined || before === null) return visible(FIRST);
  return visible(OLDER).filter((e) => e.createdAt < before);
}

async function shot(win, name) {
  if (pngDir === null) return;
  const image = await win.webContents.capturePage();
  writeFileSync(join(pngDir, `history-${name}.png`), image.toPNG());
}

// What the page shows, read from the live DOM.
const READ = `(() => {
  const answer = (id) => document.querySelector('.entry[data-id="' + id + '"] .entry-answer');
  const lines = (el) => el === null ? null : Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
  const mask = (el) => el === null ? null : (getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage);
  const pane = document.querySelector(".pane");
  return {
    ids: [...document.querySelectorAll(".entry")].map((e) => e.dataset.id),
    sumLines: lines(answer("sum")), sumCut: answer("sum")?.classList.contains("cut") ?? null, sumMask: mask(answer("sum")),
    linkLines: lines(answer("link")), linkMask: mask(answer("link")),
    links: [...document.querySelectorAll(".entry a")].map((a) => a.textContent),
    cues: [...document.querySelectorAll(".entry")].filter((e) => e.querySelector(".followup") !== null).map((e) => e.dataset.id),
    tags: [...document.querySelectorAll(".entry .tag")].map((t) => t.textContent),
    older: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Show older"),
    toast: document.querySelector(".toast")?.textContent ?? null,
    paneScrolls: pane.scrollHeight > pane.clientHeight + 4,
    docScrolls: document.scrollingElement.scrollHeight > document.scrollingElement.clientHeight + 1,
    search: document.querySelector(".history-search input")?.value ?? null,
    searchFocused: document.activeElement === document.querySelector(".history-search input"),
  };
})()`;

const click = (win, js) => win.webContents.executeJavaScript(`(() => { const el = ${js}; if (el) el.click(); return el !== null; })()`);
const button = (id, label) => `document.querySelector('.entry[data-id="${id}"] button[aria-label="${label}"]')`;

app.on("window-all-closed", () => undefined);
process.on("unhandledRejection", (error) => {
  console.log(`[history] FAIL  the recon stopped: ${error instanceof Error ? error.message : String(error)}`);
  app.exit(1);
});

app.whenReady().then(async () => {
  for (const file of ["preload/settings.js", "renderer/settings.html"]) {
    if (!existsSync(join(buildDir, file))) {
      console.log(`[history] no build at ${buildDir} (missing ${file}) - run electron-vite build`);
      app.exit(1);
      return;
    }
  }
  if (pngDir !== null) mkdirSync(pngDir, { recursive: true });
  nativeTheme.themeSource = "light";

  ipcMain.handle("settings:get", () => ({ ...SETTINGS, firstRun: false }));
  ipcMain.handle("settings:take-target", () => null);
  ipcMain.handle("settings:history-page", (_event, query, before) => {
    asked.page.push({ query, before: before ?? null });
    return pageFor(query, before);
  });
  ipcMain.handle("settings:history-delete", (_event, id) => {
    asked.delete.push(id);
    hidden.add(id);
    return { deleted: true };
  });
  ipcMain.handle("settings:history-undo", (_event, id) => {
    asked.undo.push(id);
    return { restored: hidden.delete(id) };
  });
  ipcMain.handle("settings:history-copy", (_event, id) => {
    asked.copy.push(id);
    return { copied: true };
  });
  ipcMain.handle("settings:history-ask-again", (_event, id) => {
    asked.askAgain.push(id);
    return { opened: true };
  });
  ipcMain.handle("settings:open-link", (_event, url) => {
    asked.links.push(url);
    return null;
  });
  for (const channel of ["settings:voice-status", "settings:voice-check", "settings:chrome-check"]) ipcMain.handle(channel, () => null);

  const { workArea } = screen.getPrimaryDisplay();
  const options = VOICE_AGENT_OPTIONS(false);
  const win = new BrowserWindow({
    ...options,
    x: Math.round(workArea.x + (workArea.width - options.width) / 2),
    y: Math.round(workArea.y + (workArea.height - options.height) / 2),
    focusable: false,
    webPreferences: { preload: join(buildDir, "preload", "settings.js"), contextIsolation: true, nodeIntegration: false },
  });
  await win.loadFile(join(buildDir, "renderer", "settings.html"));
  win.showInactive();
  await sleep(900);
  // A page-side error comes back as text, so a failed run names its own cause.
  const read = async () => {
    const state = await win.webContents.executeJavaScript(`(() => { try { return ${READ}; } catch (e) { return { error: String(e && e.stack || e) }; } })()`);
    if (state.error !== undefined) throw new Error(`reading the page: ${state.error}`);
    return state;
  };

  // 1. As it opens.
  const first = await read();
  await shot(win, "1-open");
  check("History opens with one read of the first page, no search, no `before`",
    asked.page.length === 1 && asked.page[0].query === "" && asked.page[0].before === null, asked.page);
  check("the first page is drawn, newest first", JSON.stringify(first.ids) === JSON.stringify(FIRST.map((e) => e.id)), first.ids.length);
  check("the long answer is held to three lines and fades", first.sumLines === 3 && first.sumCut === true && first.sumMask !== "none", first);
  check("the one-line answer is one line and does not fade", first.linkLines === 1 && first.linkMask === "none", { lines: first.linkLines, mask: first.linkMask });
  check("the GitHub link is a link", JSON.stringify(first.links) === JSON.stringify([GITHUB]), first.links);
  check("the follow-up mark is on the two marked entries only", JSON.stringify(first.cues) === JSON.stringify(["link", "sum"]), first.cues);
  check("the failed entry says so", JSON.stringify(first.tags) === JSON.stringify(["didn't work"]), first.tags);
  check("the pane scrolls; the page itself does not (the sidebar stays)", first.paneScrolls && !first.docScrolls, { pane: first.paneScrolls, doc: first.docScrolls });

  // 2. A click on the long answer opens it past three lines; a click on the link opens the link.
  await click(win, `document.querySelector('.entry[data-id="sum"] .entry-answer')`);
  await sleep(200);
  const opened = await read();
  await shot(win, "2-long-open");
  check("a click opens the long answer past three lines, with no fade", opened.sumLines > 3 && opened.sumMask === "none", { lines: opened.sumLines, mask: opened.sumMask });
  await click(win, `document.querySelector('.entry[data-id="link"] a')`);
  await sleep(150);
  check("a click on the link goes to main's check", JSON.stringify(asked.links) === JSON.stringify([GITHUB]), asked.links);

  // 3. Show older asks for the page before the oldest entry shown, and draws it below.
  const oldest = FIRST.at(-1).createdAt;
  await win.webContents.executeJavaScript(`document.querySelector(".pane").scrollTop = 1e6`);
  await click(win, `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Show older")`);
  await sleep(300);
  const more = await read();
  await shot(win, "3-older");
  check("Show older asks for the page before the oldest entry shown", asked.page.at(-1)?.before === oldest && asked.page.at(-1)?.query === "", asked.page.at(-1));
  check("and draws it below; a short page ends Show older", more.ids.length === PAGE_SIZE + OLDER.length && more.ids[PAGE_SIZE] === "weather" && !more.older, { count: more.ids.length, older: more.older });

  // 4. Copy: main is asked by id, and the icon turns into a green check.
  await click(win, button("failed", "Copy the answer"));
  await sleep(150);
  const copied = await win.webContents.executeJavaScript(`(() => {
    const b = document.querySelector('.entry[data-id="failed"] .icon-button.copied');
    if (b === null) return null;
    const [r, g, bl] = getComputedStyle(b).color.match(/[\\d.]+/g).map(Number);
    return { label: b.getAttribute("aria-label"), green: g > r && g > bl };
  })()`);
  check("copy asks main by id, and shows a green check named Copied", JSON.stringify(asked.copy) === JSON.stringify(["failed"]) && copied?.label === "Copied" && copied.green, { asked: asked.copy, copied });

  // 5. Ask again: main is asked by id (it reads the instruction itself).
  await click(win, button("sum", "Ask again"));
  await sleep(150);
  check("ask again asks main by id", JSON.stringify(asked.askAgain) === JSON.stringify(["sum"]), asked.askAgain);

  // 6. Delete, then Undo.
  await click(win, button("e0", "Delete"));
  await sleep(200);
  const deleted = await read();
  await shot(win, "4-deleted");
  check("delete asks main by id; the entry leaves at once and Undo is offered",
    JSON.stringify(asked.delete) === JSON.stringify(["e0"]) && !deleted.ids.includes("e0") && (deleted.toast ?? "").includes("Undo"), { toast: deleted.toast });
  const readsBeforeUndo = asked.page.length;
  await click(win, `[...document.querySelectorAll(".toast button")].find((b) => b.textContent === "Undo")`);
  await sleep(300);
  const undone = await read();
  check("Undo asks main by id, reads the page again, and the entry is back",
    JSON.stringify(asked.undo) === JSON.stringify(["e0"]) && asked.page.length === readsBeforeUndo + 1 && undone.ids.includes("e0"), { reads: asked.page.length - readsBeforeUndo });

  // 7. The search: a tag's word, after the pause; Esc clears it; Ctrl+F focuses it.
  await win.webContents.executeJavaScript(`(() => {
    const box = document.querySelector(".history-search input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, "didn't work");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await sleep(500);
  const searched = await read();
  await shot(win, "5-search");
  check("a status word is sent as typed, once, after the pause, and lists that tag",
    asked.page.at(-1)?.query === "didn't work" && asked.page.filter((a) => a.query === "didn't work").length === 1 && JSON.stringify(searched.ids) === JSON.stringify(["failed"]), { asked: asked.page.at(-1), ids: searched.ids });
  await win.webContents.executeJavaScript(`document.querySelector(".history-search input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await sleep(500);
  const cleared = await read();
  check("Esc clears the search and reads the first page again", cleared.search === "" && asked.page.at(-1)?.query === "" && cleared.ids.length === PAGE_SIZE, { search: cleared.search, asked: asked.page.at(-1) });
  await win.webContents.executeJavaScript(`document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }))`);
  await sleep(100);
  check("Ctrl+F focuses the search", (await read()).searchFocused, null);

  win.destroy();
  for (const [label, ok, detail] of checks) console.log(`[history] ${ok ? "PASS" : "FAIL"}  ${label}${ok || detail === null ? "" : `  (${JSON.stringify(detail)})`}`);
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(`[history] ${checks.length - failed}/${checks.length} passed${pngDir ? `; pictures in ${pngDir}` : ""}`);
  app.exit(failed === 0 ? 0 : 1);
});
