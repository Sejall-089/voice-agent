// M37b, rewritten for M39b: THE WORDS LIT AS THEY ARE SPOKEN, while a reply really plays — the
// built command bar page, its real preload, in a real window.
//
//   npm run build            (or electron-vite build --outDir <dir>)
//   npx electron scripts/caption-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS THE BAR'S WINDOW FOR ABOUT TEN SECONDS, without focus (showInactive), with audio MUTED
// (Chromium's --mute-audio: the clips play and end as usual, and nothing is heard). No mouse, no
// keys. Main here is a stand-in for WindowsShell + SpeechSession: it sends the result (willSpeak),
// says speech is queued, then for each sentence the caption with its clip's length and the clip,
// over the same channels, and waits for the renderer's `speech:ended` before the next — the order
// SpeechSession keeps. It answers the page's size reports and sizes the window, as main does.
//
// WHY THIS EXISTS (CLAUDE.md M16.11): a log line proves what main decided, not what the person
// saw. Until M39b the caption was a line of its own (`.command-caption`); the notch has none, and
// lights the answer's words instead (renderer/notch/useLitWords.ts). CommandBar.test.tsx checks the
// timing with fake clocks in jsdom; only the built page in a real window can say that the preload's
// channels are the ones the page listens on, that the words are really drawn grey then white
// (colour, as computed), that they keep pace with the clip being PLAYED, and that everything is lit
// when the voice stops. With a png dir it saves a picture mid-sentence for a person.
const { app, BrowserWindow, ipcMain } = require("electron");
const { writeFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
app.commandLine.appendSwitch("mute-audio");
const buildDir = resolve(process.argv[2] ?? "out");
const pngDir = process.argv[3] ? resolve(process.argv[3]) : null;

const RESULT = "The capital of France is Paris. It sits on the Seine, in the north of the country.";
// splitForSpeech(RESULT), as core/speech.ts makes it (tests/speech.test.ts pins the rule).
const SENTENCES = ["The capital of France is Paris.", "It sits on the Seine, in the north of the country."];
const CLIP_MS = 1500;

// A real 22.05 kHz mono 16-bit WAV (Piper's format) of a quiet tone, CLIP_MS long.
function wav(ms) {
  const rate = 22_050;
  const samples = Math.round((rate * ms) / 1000);
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(36 + samples * 2, 4);
  bytes.write("WAVE", 8);
  bytes.write("fmt ", 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) bytes.writeInt16LE(Math.round(800 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return new Uint8Array(bytes);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The answer's words as drawn: each word span's text, whether it is lit, and its computed colour's
// brightness (0..255), so "lit" is checked as a colour on screen, not only as a class.
const WORDS = `(() => {
  const echo = document.querySelector(".command-echo");
  if (echo === null) return null;
  const spans = [...echo.querySelectorAll(".w")];
  // Over the black notch: the colour's brightness times its alpha (grey is white at 0.42).
  const bright = (el) => { const [r, g, b, a = 1] = getComputedStyle(el).color.match(/[\\d.]+/g).map(Number); return Math.round(((r + g + b) / 3) * a); };
  return {
    text: echo.textContent,
    spans: spans.length,
    lit: spans.filter((s) => s.classList.contains("lit")).length,
    litBright: spans.filter((s) => s.classList.contains("lit")).map(bright),
    greyBright: spans.filter((s) => !s.classList.contains("lit")).map(bright),
  };
})()`;

app.whenReady().then(async () => {
  const checks = [];
  const check = (name, ok, saw) => {
    checks.push({ name, ok, saw });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(saw)}`);
  };

  const win = new BrowserWindow({
    width: 568,
    height: 44,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: join(buildDir, "preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  // Main's side of the size round trip: the window takes the size the page draws.
  ipcMain.handle("commandbar:size", (_event, size) => {
    const [x, y] = win.getPosition();
    const [w] = win.getSize();
    win.setBounds({ x: Math.round(x + (w - size.width) / 2), y, width: Math.ceil(size.width), height: Math.ceil(size.height) });
  });
  await win.loadFile(join(buildDir, "renderer/index.html"));
  win.showInactive();
  win.webContents.send("commandbar:opened"); // M41 F1: it draws nothing until it hears this
  await sleep(500);

  const ended = new Map();
  ipcMain.on("speech:ended", (_event, id, error) => {
    const done = ended.get(id);
    if (done) done(error ?? null);
  });

  win.webContents.send("commandbar:echo", { text: RESULT, look: { kind: "answer" }, willSpeak: true, button: null });
  win.webContents.send("commandbar:speech-queued");
  await sleep(1200); // past the page's wait for queued speech: it must still be grey
  const before = await win.webContents.executeJavaScript(WORDS);
  check("before the voice: the answer is drawn, every word grey", before !== null && before.spans === 17 && before.lit === 0, before);

  let id = 0;
  let firstEnd = 0;
  for (const sentence of SENTENCES) {
    id += 1;
    const finished = new Promise((r) => ended.set(id, r));
    win.webContents.send("commandbar:caption", { text: sentence, clipMs: CLIP_MS }); // SpeechSession: onSpeaking, then play
    win.webContents.send("speech:play", wav(CLIP_MS), id);
    await sleep(CLIP_MS / 2);
    const mid = await win.webContents.executeJavaScript(WORDS);
    if (id === 1) {
      // "The capital of France is Paris." is the first 6 words: about half lit at half the clip.
      check("mid-clip 1: part of the first sentence lit, none of the second", mid !== null && mid.lit >= 2 && mid.lit <= 5, mid);
      // A word fades from grey to white over 250 ms (styles.css .w), so the word or two lit in the
      // last moment are part-way: every lit word is brighter than every grey one, and the first is
      // fully bright.
      check(
        "mid-clip 1: lit words are drawn brighter than grey ones, the first fully white",
        mid !== null && Math.min(...mid.litBright) > Math.max(...mid.greyBright) && mid.litBright[0] > 240 && mid.greyBright.every((b) => b < 130),
        mid && { lit: mid.litBright, grey: mid.greyBright },
      );
      if (pngDir !== null) writeFileSync(join(pngDir, "lit-mid-sentence.png"), (await win.webContents.capturePage()).toPNG());
    } else {
      check("mid-clip 2: the first sentence all lit, the second partly", mid !== null && mid.lit > firstEnd && mid.lit < 17, mid);
    }
    const error = await Promise.race([finished, sleep(CLIP_MS + 3000).then(() => "no speech:ended")]);
    check(`clip ${id} played to its end through the page's player`, error === null, error);
    const after = await win.webContents.executeJavaScript(WORDS);
    if (id === 1) {
      firstEnd = after?.lit ?? 0;
      check("end of clip 1: exactly the first sentence lit", firstEnd === 6, after);
    }
  }

  win.webContents.send("commandbar:caption", null); // the queue ran dry
  await sleep(300);
  const done = await win.webContents.executeJavaScript(WORDS);
  check("after the voice: everything lit (drawn as plain text)", done !== null && done.spans === 0 && done.text === RESULT, done);

  // A result the voice will not read is never grey.
  win.webContents.send("commandbar:echo", { text: "Sent to #standup.", look: { kind: "answer" }, willSpeak: false, button: null });
  await sleep(200);
  const silent = await win.webContents.executeJavaScript(WORDS);
  check("an answer not spoken: drawn lit at once", silent !== null && silent.spans === 0, silent);

  // Speech expected but never queued (a result the planner does not speak): lit after the wait.
  win.webContents.send("commandbar:echo", { text: "Filed as ENG-12.", look: { kind: "answer" }, willSpeak: true, button: null });
  await sleep(150);
  const waiting = await win.webContents.executeJavaScript(WORDS);
  await sleep(1000);
  const gaveUp = await win.webContents.executeJavaScript(WORDS);
  check("speech expected and never queued: grey a moment, then lit", waiting?.lit === 0 && waiting?.spans === 3 && gaveUp?.spans === 0, { waiting, gaveUp });

  const failed = checks.filter((c) => !c.ok).length;
  console.log(`${checks.length - failed} of ${checks.length} passed`);
  win.destroy();
  app.exit(failed === 0 ? 0 : 1);
});
