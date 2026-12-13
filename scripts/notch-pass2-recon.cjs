// M39i pass 2 (2026-12-10): FOUR THINGS SEJAL SAW ON HER SCREEN, checked in the built page.
//
//   npm run build            (or electron-vite build --outDir <dir>)
//   npx electron scripts/notch-pass2-recon.cjs [build dir, default "out"]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS A SMALL WINDOW FOR ABOUT FORTY SECONDS, without focus (showInactive), sound muted. Mouse
// moves are sent to THAT WINDOW ONLY (webContents.sendInputEvent), never to the desktop; no keys,
// no clicks, no microphone. Main's messages are the app's own channels, sent by this script.
// Nothing is read from or written to memory.db; nothing is sent anywhere.
//
// WHY THIS EXISTS: jsdom does no layout and no hit testing, so CommandBar.test.tsx cannot see any
// of these, and each was invisible to it:
//   GEAR   (finding B) the gear over the listening bars took the pointer on only 31% of its face:
//          the bars, faded to opacity 0 under it, were stacked above it and took the rest, the dead
//          part moving with the voice. Pass: every point of the round gear hits the gear, while
//          listening and while thinking.
//   ROLL   (finding 1.5) a long answer did not roll as it was read: no word lit at all, because the
//          voice says a sentence with its punctuation rewritten ("time—two" said "time, two") and
//          the words were not found. Pass: with the live answer and the captions the app makes for
//          it, words light, the text rolls up as the voice passes line 3, and the app's own
//          "There's more." lights nothing (it once matched the "s" of "word's" and rolled to the end).
//   WAIT   (finding A) a long question looked cut off above "Waiting for your OK". Pass: in the
//          waiting state no question hides text, in the box or past the window. (Her case was the
//          transcript itself ending early; this shows the notch is not the cause.)
//   SENT   (finding P2) "Sent to #social." and the summary sent read as one muddle. Built on her
//          call: the outcome as a status line with a check, the text sent quoted under it. Pass:
//          both drawn, inside the window, and a long quote rolls in three lines.
const { app, BrowserWindow, ipcMain, screen } = require("electron");
const { join, resolve } = require("node:path");
app.commandLine.appendSwitch("mute-audio");
const buildDir = resolve(process.argv[2] ?? "out");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The live answer (job store, 2026-12-10) and the captions core/speech.ts made for it: the spoken
// text is cut for speech, so the first caption is the spoken form, then the fixed offer.
const LIVE =
  "Tests: 5080 pass (143 skipped) and the typecheck is clean; mutation pass broke 15 new rules one at a time—two unnoticed were covered by added tests and one redundant check was removed; Notch page script updated for M39i ran on a test build passing 432 of 434 checks and its pictures prompted four fixes (listening first 280 px wide, folded row showed a scrollbar, a result with no question had a blank band, an old status line stayed under the pointer icon) while the two failures stem from how the script sends messages not the app; and reading the word inside a control was tested on a throwaway window returning the word’s rectangle but couldn’t be tried in Notepad to avoid driving the desktop (re-watch box 9.7 covers it).";
const CAPTIONS = [
  ["Tests: 5080 pass, 143 skipped and the typecheck is clean; mutation pass broke 15 new rules one at a time, two unnoticed were covered by added tests and one redundant check was removed; Notch page script updated for M39i ran on a test build.", 6000],
  ["There's more.", 900],
  ["Want me to read the rest?", 1200],
];
const QUESTIONS = [
  "Can you send my message to social channel on Slack?",
  "Summarize my content and post it on social channel on Slack",
  "post the notes from my clipboard to the design channel on Slack right now",
  "file a bug in Linear about the login page crashing when the password is empty and the button stays grey",
];

let failed = 0;
const verdict = (ok, line) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${line}`);
};

app.whenReady().then(async () => {
  const { workArea } = screen.getPrimaryDisplay();
  const place = (w, h) => ({ x: workArea.x + Math.round((workArea.width - w) / 2), y: workArea.y, width: w, height: h });
  const win = new BrowserWindow({
    ...place(400, 100), show: false, frame: false, transparent: true, focusable: false, alwaysOnTop: true, skipTaskbar: true,
    webPreferences: { preload: join(buildDir, "preload/preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  ipcMain.handle("commandbar:size", (_e, s) => win.setBounds(place(Math.ceil(s.width), Math.ceil(s.height))));
  for (const c of ["commandbar:submit", "commandbar:typing", "commandbar:close", "settings:open"]) ipcMain.on(c, () => undefined);
  await win.loadFile(join(buildDir, "renderer/index.html"));
  win.showInactive();
  win.webContents.send("commandbar:opened"); // M41 F1: it draws nothing until it hears this
  await sleep(400);
  const send = (...a) => win.webContents.send(...a);
  const js = (code) => win.webContents.executeJavaScript(code);

  // GEAR
  for (const state of ["listening", "thinking"]) {
    send("commandbar:reset"); send("commandbar:opened");
    if (state === "listening") send("voice:state", "recording");
    else { send("voice:state", "idle", "what time is it"); send("commandbar:thinking", true); }
    await sleep(700);
    const g = await js(`(() => { const r = document.querySelector('.settings-gear')?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
    if (g === null) { verdict(false, `GEAR ${state}: no gear drawn`); continue; }
    win.webContents.sendInputEvent({ type: "mouseEnter", x: Math.round(g[0]), y: Math.round(g[1]) });
    win.webContents.sendInputEvent({ type: "mouseMove", x: Math.round(g[0]), y: Math.round(g[1]) });
    let worst = 1;
    for (let round = 0; round < 5; round += 1) {
      await sleep(250);
      const r = await js(`(() => {
        const g = document.querySelector('.settings-gear'); const b = g.getBoundingClientRect();
        const cx = b.left + b.width / 2, cy = b.top + b.height / 2, rad = b.width / 2 - 1;
        let hit = 0, all = 0;
        for (let x = b.left + 1; x < b.right; x += 2) for (let y = b.top + 1; y < b.bottom; y += 2) {
          if ((x - cx) ** 2 + (y - cy) ** 2 > rad * rad) continue;
          all += 1; const e = document.elementFromPoint(x, y); if (e !== null && g.contains(e)) hit += 1;
        }
        return { hit, all, hover: document.querySelector('.notch-stage').matches(':hover') };
      })()`);
      if (!r.hover) { verdict(false, `GEAR ${state}: the pointer is not on the notch (the run is invalid)`); break; }
      worst = Math.min(worst, r.hit / r.all);
    }
    verdict(worst === 1, `GEAR ${state}: ${Math.round(worst * 100)}% of the gear takes the pointer at worst (5 reads)`);
    win.webContents.sendInputEvent({ type: "mouseLeave", x: 0, y: 0 });
  }

  // ROLL
  send("commandbar:reset"); send("commandbar:opened");
  send("voice:state", "idle", "summarize my content");
  send("commandbar:echo", { text: LIVE, look: { kind: "answer" }, willSpeak: true, button: null });
  send("commandbar:speech-queued");
  await sleep(500);
  const read = () => js(`(() => { const i = document.querySelector('.rolling-inner'); if (!i) return null; const m = /translateY\\((-?[\\d.]+)px\\)/.exec(i.style.transform); return { offset: m ? -Number(m[1]) : 0, lit: document.querySelectorAll('.rolling .w.lit').length }; })()`);
  const start = await read();
  if (start === null) verdict(false, "ROLL: the answer is not a rolling answer");
  else {
    send("commandbar:caption", { text: CAPTIONS[0][0], clipMs: CAPTIONS[0][1] });
    await sleep(CAPTIONS[0][1] + 400);
    const said = await read();
    verdict(said.lit >= 35, `ROLL: the first spoken sentence lit ${said.lit} words (it has about 40)`);
    verdict(said.offset > 0, `ROLL: it rolled ${said.offset}px as the voice passed the third line`);
    for (const [text, clipMs] of CAPTIONS.slice(1)) {
      send("commandbar:caption", { text, clipMs });
      await sleep(clipMs + 200);
    }
    const after = await read();
    verdict(after.lit === said.lit && after.offset === said.offset, `ROLL: "There's more." lit nothing (lit ${said.lit} → ${after.lit}, offset ${said.offset} → ${after.offset})`);
    send("commandbar:caption", null);
    await sleep(200);
  }

  // WAIT
  let hidden = 0;
  for (const q of QUESTIONS) {
    send("commandbar:reset"); send("commandbar:opened");
    send("voice:state", "idle", q);
    send("commandbar:thinking", true);
    await sleep(300);
    send("commandbar:confirm-waiting", true);
    await sleep(800);
    const m = await js(`(() => { const t = document.querySelector('.command-input'); const r = t.getBoundingClientRect(); const row = document.querySelector('.waiting-row')?.getBoundingClientRect(); return { kind: document.querySelector('.notch-content')?.getAttribute('data-kind'), scroll: t.scrollHeight, client: t.clientHeight, right: r.right, bottom: r.bottom, iw: innerWidth, ih: innerHeight, rowTop: row ? row.top : null }; })()`);
    const cut = m.kind !== "waiting" || m.scroll > m.client + 1 || m.right > m.iw || m.bottom > m.ih || (m.rowTop !== null && m.bottom > m.rowTop + 1);
    if (cut) hidden += 1;
    console.log(`  ${cut ? "cut" : "ok "} ${m.kind} box ${m.client}/${m.scroll} high, window ${m.iw}x${m.ih}  "${q}"`);
    send("commandbar:confirm-waiting", false);
  }
  verdict(hidden === 0, `WAIT: ${hidden} of ${QUESTIONS.length} long questions hide text above "Waiting for your OK"`);

  // SENT (finding P2, built on her call): a send's result is the outcome with a check, then the
  // text sent, quoted, inside the window; a long one rolls in three lines like any long answer.
  for (const [name, text, rolls] of [
    ["short", "Sent to #social.\n\nShip the notch on Friday: the roll and the gear are fixed.", false],
    ["long", `Sent to #social.\n\n${LIVE}`, true],
  ]) {
    send("commandbar:reset"); send("commandbar:opened");
    send("voice:state", "idle", "Summarize my clipboard and post it on Slack channel social.");
    send("commandbar:echo", { text, look: { kind: "answer", sent: true }, willSpeak: false, button: null });
    await sleep(1200);
    const m = await js(`(() => { const o = document.querySelector('.sent-outcome'); const q = document.querySelector('.sent-quote'); return { outcome: o ? o.textContent : null, check: !!document.querySelector('.sent-check svg'), quote: q ? q.textContent.slice(0, 20) : null, bottom: q ? q.getBoundingClientRect().bottom : null, ih: innerHeight, rolling: !!document.querySelector('.sent-quote .rolling.more') }; })()`);
    const ok = m.outcome === "Sent to #social." && m.check && m.quote !== null && !m.quote.startsWith("Sent") && m.bottom <= m.ih && m.rolling === rolls;
    verdict(ok, `SENT ${name}: outcome ${JSON.stringify(m.outcome)} with a check, quote "${m.quote}…" inside the window (${Math.round(m.bottom)} of ${m.ih})${rolls ? ", rolling" : ""}`);
  }

  console.log(failed === 0 ? "\nall passed" : `\n${failed} failed`);
  app.exit(failed === 0 ? 0 : 1);
});
