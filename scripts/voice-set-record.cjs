// M41b step 4 (plan approved by Sejal, 2026-12-10): RECORD HER VOICE SET, ONCE.
//
// M40 and M41 measured the transcription models on Piper's voice, never hers, and F7's live failure
// was her voice and microphone. This records about 20 of her real commands, one WAV each, the way
// the app records: getUserMedia mono with echo cancellation and noise suppression, a 4096-frame
// ScriptProcessor at the device rate, box-averaged down to 16 kHz PCM16 (the same maths as
// src/renderer/audio/wav.ts, copied here because this window is not the app's bundle).
// `scripts/transcribe-language-recon.ts --clips voice-set` then runs them through the models.
//
// THE RECORDINGS ARE HER VOICE. They are written only to `voice-set/` in this repo, which
// .gitignore keeps out of git, and are never sent anywhere by this script. The scoring run
// sends them to OpenAI on her say, as the app does with every press.
//
//   npx electron scripts/voice-set-record.cjs         (with ELECTRON_RUN_AS_NODE cleared)
//
// The list is `voice-set/phrases.json`, written with the defaults below on the first run. Edit it
// first to use your own channel, contact and app names: write each line the way you will SAY it
// ("the social channel", not "#social"), since that is what the score compares against.
//
// In the window: Space starts, Space stops and saves; R records the current phrase again;
// N skips it; Esc quits. A phrase already recorded is skipped, so a run can be resumed.
const { app, BrowserWindow, session } = require("electron");
const { existsSync, mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const DIR = join(__dirname, "..", "voice-set");
const LIST = join(DIR, "phrases.json");

const DEFAULT_PHRASES = [
  "what's on my screen right now?",
  "what's this?",
  "post the release notes to the social channel",
  "send the summary to the bugs channel in Slack",
  "summarize the email from Priya",
  "draft a reply to the latest email saying I'll join at four",
  "open Spotify and play lo-fi beats",
  "pause the music",
  "next track",
  "turn the volume down to thirty percent",
  "where do I change the font in Notepad?",
  "point at the Wi-Fi icon",
  "file a Linear bug saying the notch flickers on startup",
  "create a GitHub issue for the hotkey not working over elevated windows",
  "remember that the dashboard is at grafana dot internal",
  "what did I ask you to remember about the dashboard?",
  "add this to my Notion page called meeting notes",
  "rewrite this to sound more friendly",
  "what time is it?",
  "open YouTube",
  "summarize the email from Priya about the quarterly budget review, then post the three main points to the social channel in Slack, and remind me tomorrow at nine to follow up with the finance team",
];

mkdirSync(DIR, { recursive: true });
if (!existsSync(LIST)) writeFileSync(LIST, `${JSON.stringify(DEFAULT_PHRASES, null, 2)}\n`);

const PAGE = String.raw`<!doctype html><meta charset="utf-8">
<style>
 body{font:18px system-ui;background:#111;color:#eee;margin:32px}
 #phrase{font-size:28px;margin:24px 0;line-height:1.35}
 #state{color:#9cf} .rec{color:#f66!important} small{color:#888}
</style>
<div id="count"></div><div id="phrase"></div><div id="state"></div>
<p><small>Space: start / stop and save · R: again · N: skip · Esc: quit</small></p>
<script>
const fs = require("node:fs"), path = require("node:path");
const DIR = ${JSON.stringify(DIR)};
const phrases = JSON.parse(fs.readFileSync(path.join(DIR, "phrases.json"), "utf8"));
const fileOf = (i) => path.join(DIR, String(i + 1).padStart(2, "0") + ".wav");
let i = phrases.findIndex((_, k) => !fs.existsSync(fileOf(k)));
let stream = null, ctx = null, proc = null, chunks = [];
const $ = (id) => document.getElementById(id);

function show(msg) {
  if (i === -1 || i >= phrases.length) { $("count").textContent = "All " + phrases.length + " recorded."; $("phrase").textContent = "Done. You can close this window."; $("state").textContent = ""; return; }
  $("count").textContent = "Phrase " + (i + 1) + " of " + phrases.length + (fs.existsSync(fileOf(i)) ? " (recorded)" : "");
  $("phrase").textContent = phrases[i];
  $("state").textContent = msg; $("state").className = stream ? "rec" : "";
}
// Same maths as src/renderer/audio/wav.ts downsampleTo16k / encodeWav.
function down(input, rate) {
  if (rate === 16000 || input.length === 0) return input;
  const ratio = rate / 16000, n = Math.max(1, Math.round(input.length / ratio)), out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const s = Math.floor(k * ratio), e = Math.min(Math.floor((k + 1) * ratio), input.length);
    if (e <= s) { out[k] = input[Math.min(s, input.length - 1)]; continue; }
    let sum = 0; for (let j = s; j < e; j++) sum += input[j]; out[k] = sum / (e - s);
  }
  return out;
}
function wav(samples) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24); buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, k) => { const c = Math.max(-1, Math.min(1, v)); buf.writeInt16LE(Math.round(c < 0 ? c * 0x8000 : c * 0x7fff), 44 + k * 2); });
  return buf;
}
async function start() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  ctx = new AudioContext(); chunks = [];
  const src = ctx.createMediaStreamSource(stream); proc = ctx.createScriptProcessor(4096, 1, 1);
  proc.onaudioprocess = (ev) => chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
  const mute = ctx.createGain(); mute.gain.value = 0; src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
  show("Recording… say the phrase, then press Space.");
}
async function stop() {
  const rate = ctx.sampleRate, all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0; for (const c of chunks) { all.set(c, at); at += c.length; }
  stream.getTracks().forEach((t) => t.stop()); await ctx.close(); stream = null; ctx = null; proc = null;
  const seconds = all.length / rate;
  if (seconds < 0.3) { show("Too short (" + seconds.toFixed(1) + " s). Press Space to try again."); return; }
  fs.writeFileSync(fileOf(i), wav(down(all, rate)));
  const saved = i + 1;
  i = phrases.findIndex((_, k) => k > i && !fs.existsSync(fileOf(k)));
  show("Saved phrase " + saved + " (" + seconds.toFixed(1) + " s). Press Space for the next one.");
}
document.addEventListener("keydown", async (e) => {
  if (e.repeat) return;
  if (e.key === "Escape") { window.close(); return; }
  if (i === -1 || i >= phrases.length) return;
  if (e.code === "Space") { e.preventDefault(); if (stream) await stop(); else await start(); }
  else if (!stream && (e.key === "r" || e.key === "R")) { if (fs.existsSync(fileOf(i))) fs.unlinkSync(fileOf(i)); show("Press Space to record it again."); }
  else if (!stream && (e.key === "n" || e.key === "N")) { const k = phrases.findIndex((_, j) => j > i); i = k; show("Skipped. Press Space to record."); }
});
show("Press Space to start recording.");
</script>`;

app.whenReady().then(() => {
  // The microphone only; this window asks for nothing else.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(permission === "media"));
  // --check: load the page hidden, confirm it can read the list, and quit (no microphone).
  const check = process.argv.includes("--check");
  const win = new BrowserWindow({
    width: 820,
    height: 420,
    show: !check,
    title: "Voice set: recording to voice-set/ (never committed)",
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  win.setMenu(null);
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
  if (check) {
    win.webContents.on("did-finish-load", async () => {
      const text = await win.webContents.executeJavaScript('document.getElementById("count").textContent + " | " + document.getElementById("phrase").textContent');
      console.log(`check: ${text}`);
      app.quit();
    });
  }
  win.on("closed", () => app.quit());
  console.log(`Recording to ${DIR} (git-ignored). The list is ${LIST}.`);
});
