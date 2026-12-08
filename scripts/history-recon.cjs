// M38b: THE HISTORY THREAD AS DRAWN — the built command bar page, its real preload, in a real
// window, with a stand-in main answering `history:page` from fixture turns.
//
//   npx electron-vite build --outDir <dir>
//   npx electron scripts/history-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS A WINDOW FOR A FEW SECONDS, without focus (showInactive), at the top centre of the
// primary display. No mouse, no keys: "Earlier" and an answer are clicked from inside the page
// (element.click()), which never reaches the OS. Nothing is read from or written to memory.db.
//
// WHY THIS EXISTS (CLAUDE.md M16.11): src/renderer/HistoryThread.test.tsx runs in jsdom, which
// does no layout. Only a real window can say that the preload's `historyPage` reaches main's
// handler, that a long answer is really clamped to three lines and opens on a click, that a long
// thread scrolls inside the card instead of pushing the input out of the island, and that the
// island reports its new height. With a png dir it saves pictures for a person.

// M39b: THE THREAD HAS LEFT THE ISLAND. History moves into the Voice Agent window in M39g, and this
// recon is re-pointed at that window then. Until it is, it stops here: run against the notch it
// would measure a page that no longer draws the thread, and could only fail or, worse, pass on
// nothing.
console.log("[history] skipped: the history thread left the island in M39b; this recon is re-pointed at the Voice Agent window in M39g");
process.exit(0);

const { app, BrowserWindow, ipcMain, screen } = require("electron");
const { writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const buildDir = resolve(process.argv[2] ?? "out");
const pngDir = process.argv[3] ? resolve(process.argv[3]) : null;

const NOW = Date.now();
const MIN = 60_000;
const LONG =
  "Here is the summary of the thread. Priya asked whether the launch can move to Thursday because the design review slipped. " +
  "Arjun said the API work is done but the docs are not. Meera wants a decision by tomorrow noon. " +
  "Nobody has replied about the budget line yet, and the vendor contract still needs a signature.";
const turn = (id, minutesAgo, over = {}) => ({
  id,
  instruction: `instruction ${id}`,
  result: `answer ${id}`,
  state: "done",
  input: "typed",
  createdAt: NOW - minutesAgo * MIN,
  followUp: false,
  recent: minutesAgo <= 10,
  ...over,
});
// Newest first, as main pages them: a full first page (20), so "Earlier" must ask for more.
const FIRST = [
  turn("now", 1, { instruction: "and the second one?", result: "The second email is from Arjun about the API docs.", followUp: true, input: "spoken" }),
  turn("sum", 3, { instruction: "summarize this email thread", result: LONG, followUp: true }),
  turn("link", 6, { instruction: "file a bug for the login button", result: "Created #3: Login button does nothing\nhttps://github.com/example-user/example-repo/issues/3" }),
  turn("fail", 8, { instruction: "send it to #bugs", result: "That didn't go through: Slack said the webhook is not set.", state: "failed" }),
  ...Array.from({ length: 16 }, (_, n) => turn(`old${n}`, 30 + n * 20, { recent: false })),
];
const OLDER = [turn("oldest", 24 * 60, { recent: false, instruction: "what's the weather like?", result: "I can't check the weather." })];

const results = [];
const check = (name, ok, detail) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined || detail === null ? "" : `  (${JSON.stringify(detail)})`}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const work = screen.getPrimaryDisplay().workArea;
  const asked = [];
  const heights = [];
  ipcMain.handle("history:page", (_event, before) => {
    asked.push(before);
    return before === undefined ? FIRST : OLDER;
  });
  ipcMain.on("commandbar:height", (_event, height) => heights.push(height));
  // M38 F3: what the page sends on Enter. The stand-in main runs nothing; it records the line.
  const submits = [];
  ipcMain.on("commandbar:submit", (_event, text) => submits.push(text));

  const height = Math.floor(work.height * 0.7);
  const win = new BrowserWindow({
    x: work.x + Math.round((work.width - 640) / 2),
    y: work.y + 8,
    width: 640,
    height,
    frame: false,
    transparent: true,
    resizable: false,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    webPreferences: {
      preload: join(buildDir, "preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  await win.loadFile(join(buildDir, "renderer/index.html"));
  win.showInactive();
  win.webContents.send("commandbar:show");
  await sleep(800);

  const read = () =>
    win.webContents.executeJavaScript(`(() => {
      const thread = document.querySelector(".history-thread");
      const answers = [...document.querySelectorAll(".turn-answer")];
      const sum = answers.find((el) => el.textContent.startsWith("Here is the summary"));
      const line = sum ? parseFloat(getComputedStyle(sum).lineHeight) : 0;
      const input = document.querySelector(".command-input").getBoundingClientRect();
      const card = document.querySelector(".command-bar").getBoundingClientRect();
      return {
        instructions: [...document.querySelectorAll(".turn-instruction")].map((el) => el.textContent),
        links: [...document.querySelectorAll(".history-thread a")].map((a) => a.textContent),
        cues: [...document.querySelectorAll(".turn")].map((el) => el.querySelector(".turn-followup") !== null),
        states: [...document.querySelectorAll(".turn-state")].map((el) => el.textContent),
        sumLines: sum ? Math.round(sum.clientHeight / line) : null,
        sumClamped: sum ? sum.scrollHeight > sum.clientHeight + 1 : null,
        divider: document.querySelector(".history-divider")?.textContent ?? null,
        threadScrolls: thread ? thread.scrollHeight > thread.clientHeight + 1 : null,
        threadAtBottom: thread ? Math.abs(thread.scrollTop + thread.clientHeight - thread.scrollHeight) <= 2 : null,
        inputInside: input.bottom <= card.bottom && input.top >= card.top,
        cardBottom: Math.round(card.bottom),
      };
    })()`);

  const first = await read();
  // The page reads once as it mounts and again on show; both ask for the first page. `undefined`
  // crosses IPC as null, which readHistoryBefore takes as the first page too.
  const readsAtOpen = asked.length;
  check("only first pages were asked for (no `before`)", readsAtOpen >= 1 && asked.every((b) => b === null || b === undefined), asked);
  check(
    "only the recent turns on open, oldest first, newest last",
    JSON.stringify(first.instructions) ===
      JSON.stringify(["send it to #bugs", "file a bug for the login button", "summarize this email thread", "and the second one?"]),
    first.instructions,
  );
  check("the GitHub link is a link", JSON.stringify(first.links) === JSON.stringify(["https://github.com/example-user/example-repo/issues/3"]), first.links);
  check("follow-up cue on the two marked turns only", JSON.stringify(first.cues) === JSON.stringify([false, false, true, true]), first.cues);
  check("the failed turn says so", JSON.stringify(first.states) === JSON.stringify(["didn't work"]), first.states);
  check("the long answer is clamped to three lines", first.sumLines === 3 && first.sumClamped === true, { lines: first.sumLines, clamped: first.sumClamped });
  check("the input is inside the card", first.inputInside, null);
  const reported = heights.at(-1);
  check("the island reported a height, and it is the card plus the room around it", typeof reported === "number" && Math.abs(reported - (first.cardBottom + 72)) <= 2, { reported, cardBottom: first.cardBottom });
  if (pngDir) writeFileSync(join(pngDir, "history-open.png"), (await win.webContents.capturePage()).toPNG());

  await win.webContents.executeJavaScript(`[...document.querySelectorAll(".turn-answer")].find((el) => el.textContent.startsWith("Here is the summary")).click()`);
  await sleep(200);
  const opened = await read();
  check("a click opens the long answer past three lines", opened.sumLines > 3 && opened.sumClamped === false, { lines: opened.sumLines });

  await win.webContents.executeJavaScript(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Earlier").click()`);
  await sleep(300);
  const older = await read();
  check("Earlier reveals the 16 older turns already read, under the divider, without asking main", older.instructions.length === 20 && asked.length === readsAtOpen && older.divider === "Older — not used for follow-ups", { count: older.instructions.length, asked: asked.length, divider: older.divider });
  check("a long thread scrolls inside the card; the input stays inside it", older.threadScrolls === true && older.inputInside, { scrolls: older.threadScrolls, inputInside: older.inputInside });

  await win.webContents.executeJavaScript(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Earlier").click()`);
  await sleep(300);
  const more = await read();
  const oldestShown = FIRST.at(-1).createdAt;
  check("a second Earlier asks main for the page before the oldest shown", asked.length === readsAtOpen + 1 && asked.at(-1) === oldestShown, asked);
  check("and draws it at the top", more.instructions[0] === "what's the weather like?", more.instructions[0]);
  if (pngDir) writeFileSync(join(pngDir, "history-earlier.png"), (await win.webContents.capturePage()).toPNG());

  // M38 F3 (live box 3.4): the island takes the next typed instruction. Typed from INSIDE the page
  // (the value setter and an input event, then a keydown), so no key reaches the OS.
  const typeAndEnter = (text) =>
    win.webContents.executeJavaScript(`(() => {
      const box = document.querySelector(".command-input");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, ${JSON.stringify(text)});
      box.dispatchEvent(new Event("input", { bubbles: true }));
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    })()`);
  const box = () =>
    win.webContents.executeJavaScript(`(() => {
      const box = document.querySelector(".command-input");
      return {
        value: box.value,
        selected: box.value.slice(box.selectionStart, box.selectionEnd),
        grey: box.classList.contains("answered"),
        colour: getComputedStyle(box).color,
        echo: document.querySelector(".command-echo")?.textContent ?? null,
      };
    })()`);
  win.webContents.send("commandbar:show");
  await sleep(300);
  await typeAndEnter("what time is it?");
  await sleep(100);
  win.webContents.send("commandbar:echo", "It's 2:51 PM.");
  await sleep(200);
  const answered = await box();
  check("the first instruction was sent, and its answer is shown", JSON.stringify(submits) === JSON.stringify(["what time is it?"]) && answered.echo === "It's 2:51 PM.", { submits, echo: answered.echo });
  // Sejal, 2026-12-07: a blue selection here "doesn't look good". The answered line is GREY now,
  // nothing selected, and the first key that types replaces it.
  check("when the answer came, the instruction it answers is grey, with nothing selected", answered.grey && answered.selected === "", answered);
  // A REAL key, sent to the page by electron (sendInputEvent: it goes to this window's page, never
  // to the OS), so the browser's own default action is what replaces the line, as it would be for
  // a person typing. jsdom cannot run that default; this can.
  win.webContents.sendInputEvent({ type: "keyDown", keyCode: "w" });
  win.webContents.sendInputEvent({ type: "char", keyCode: "w" });
  win.webContents.sendInputEvent({ type: "keyUp", keyCode: "w" });
  await sleep(200);
  const typed = await box();
  check("a real key typed over it REPLACES the whole line, and it is ordinary text again", typed.value === "w" && !typed.grey, typed);
  const readsBefore = asked.length;
  await typeAndEnter("what's the date?");
  await sleep(200);
  const second = await box();
  check("a second line typed into the open island is SENT (main routes it: tests/WindowsShell.capture.test.ts)", JSON.stringify(submits) === JSON.stringify(["what time is it?", "what's the date?"]), submits);
  check("the first answer leaves the result line, and the thread is read again", second.echo === null && asked.length === readsBefore + 1, { echo: second.echo, reads: asked.length - readsBefore });
  if (pngDir) writeFileSync(join(pngDir, "island-second.png"), (await win.webContents.capturePage()).toPNG());

  win.destroy();
  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed} of ${results.length} passed`);
  app.exit(failed === 0 ? 0 : 1);
});
