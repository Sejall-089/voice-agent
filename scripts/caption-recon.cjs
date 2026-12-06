// M37b: THE CAPTION AS DRAWN, while a reply really plays — the built command bar page, its real
// preload, in a real window.
//
//   npm run build            (or electron-vite build --outDir <dir>)
//   npx electron scripts/caption-recon.cjs [build dir, default "out"] [png dir]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// IT SHOWS THE BAR'S WINDOW FOR ABOUT TWELVE SECONDS, without focus (showInactive), with audio
// MUTED (Chromium's --mute-audio: the clips play and end as usual, and nothing is heard). No
// mouse, no keys. Main here is a stand-in for WindowsShell + SpeechSession: it sends the result,
// then for each sentence the caption and the clip, over the same channels, and waits for the
// renderer's `speech:ended` before the next — the order SpeechSession keeps.
//
// WHY THIS EXISTS (CLAUDE.md M16.11): a log line proves what main decided, not what the person
// saw. src/renderer/CommandBar.test.tsx checks the caption in jsdom; only the built page in a real
// window can say that the preload's channel is the one the page listens on, that the caption is
// actually drawn (size, colour) beside a result, that it follows the clip being played, and that
// it goes when the voice stops. With a png dir it saves a picture mid-sentence for a person.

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

const READ = `(() => {
  const el = document.querySelector(".command-caption");
  if (el === null) return null;
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  return { text: el.textContent, width: Math.round(box.width), height: Math.round(box.height), color: style.color, visibility: style.visibility, display: style.display, opacity: style.opacity };
})()`;
const ECHO = `document.querySelector(".command-echo")?.textContent ?? null`;

app.whenReady().then(async () => {
  const checks = [];
  const check = (name, ok, saw) => {
    checks.push({ name, ok, saw });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(saw)}`);
  };

  const win = new BrowserWindow({
    width: 640,
    height: 640,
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
  await win.loadFile(join(buildDir, "renderer/index.html"));
  win.showInactive();
  await sleep(500);

  const ended = new Map();
  ipcMain.on("speech:ended", (_event, id, error) => {
    const done = ended.get(id);
    if (done) done(error ?? null);
  });

  win.webContents.send("commandbar:echo", RESULT);
  await sleep(300);
  check("before the voice: the result, and no caption", (await win.webContents.executeJavaScript(READ)) === null, null);

  let id = 0;
  for (const sentence of SENTENCES) {
    id += 1;
    const finished = new Promise((r) => ended.set(id, r));
    win.webContents.send("commandbar:caption", sentence); // SpeechSession: onSpeaking, then play
    win.webContents.send("speech:play", wav(CLIP_MS), id);
    await sleep(CLIP_MS / 2);
    const mid = await win.webContents.executeJavaScript(READ);
    check(
      `mid-clip ${id}: the caption is this sentence, drawn and visible`,
      mid !== null && mid.text === sentence && mid.height > 0 && mid.width > 0 && mid.visibility === "visible" && mid.display !== "none" && mid.opacity !== "0",
      mid,
    );
    if (pngDir !== null && id === 1) {
      const image = await win.webContents.capturePage();
      writeFileSync(join(pngDir, "caption-mid-sentence.png"), image.toPNG());
    }
    const error = await Promise.race([finished, sleep(CLIP_MS + 3000).then(() => "no speech:ended")]);
    check(`clip ${id} played to its end through the page's player`, error === null, error);
  }

  win.webContents.send("commandbar:caption", null); // the queue ran dry
  await sleep(300);
  check("after the voice: the caption is gone", (await win.webContents.executeJavaScript(READ)) === null, null);
  check("after the voice: the result is still there", (await win.webContents.executeJavaScript(ECHO)) === RESULT, await win.webContents.executeJavaScript(ECHO));

  // Sejal's live H1 (2026-12-06): a one-sentence answer was drawn twice while it was spoken, as
  // the caption and as the result. Now the caption is left out when it is the whole result again.
  const ONE = "The capital of Maharashtra is Mumbai.";
  win.webContents.send("commandbar:echo", ONE);
  await sleep(300);
  id += 1;
  const oneFinished = new Promise((r) => ended.set(id, r));
  win.webContents.send("commandbar:caption", ONE);
  win.webContents.send("speech:play", wav(CLIP_MS), id);
  await sleep(CLIP_MS / 2);
  check("one-sentence answer, mid-clip: no caption repeating it", (await win.webContents.executeJavaScript(READ)) === null, await win.webContents.executeJavaScript(READ));
  const echoes = await win.webContents.executeJavaScript(`[...document.querySelectorAll(".command-echo")].map((el) => el.textContent)`);
  check("one-sentence answer, mid-clip: the result drawn once", JSON.stringify(echoes) === JSON.stringify([ONE]), echoes);
  if (pngDir !== null) writeFileSync(join(pngDir, "caption-one-sentence.png"), (await win.webContents.capturePage()).toPNG());
  const oneError = await Promise.race([oneFinished, sleep(CLIP_MS + 3000).then(() => "no speech:ended")]);
  check("one-sentence clip played to its end", oneError === null, oneError);
  win.webContents.send("commandbar:caption", null);

  const failed = checks.filter((c) => !c.ok).length;
  console.log(`${checks.length - failed} of ${checks.length} passed`);
  win.destroy();
  app.exit(failed === 0 ? 0 : 1);
});
