import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import type { NotchCaption, NotchEcho, SettingsTarget } from "../core/notch/look.ts";
import type { Size } from "../core/notch/shape.ts";
import type { StepsView } from "../core/notch/steps.ts";
import type { DictationView } from "../core/notch/dictation.ts";

// The only surface the renderer sees. No node/electron internals leak through
// (contextIsolation on). Channels mirror the WindowsShell IPC contract.
const api = {
  // main → renderer: the bar was opened; renderer should reset + focus its input.
  // M39g: with `prefill`, the box opens holding that text ("Ask again"), not yet run.
  // M41 F1: with `listening`, the press is a spoken one: the notch opens already listening.
  onShow(callback: (prefill?: string, listening?: boolean) => void): () => void {
    const listener = (_event: unknown, options?: { prefill?: unknown; listening?: unknown }): void =>
      callback(typeof options?.prefill === "string" ? options.prefill : undefined, options?.listening === true);
    ipcRenderer.on("commandbar:show", listener);
    return () => ipcRenderer.removeListener("commandbar:show", listener);
  },
  // main → renderer: the result to show (M0), with how it looks and whether it will be read
  // aloud (M39b: the words light as they are spoken).
  onEcho(callback: (echo: NotchEcho) => void): () => void {
    const listener = (_e: IpcRendererEvent, echo: NotchEcho): void => callback(echo);
    ipcRenderer.on("commandbar:echo", listener);
    return () => ipcRenderer.removeListener("commandbar:echo", listener);
  },
  // main → renderer: narration for a `caution` action — what the app is about to do inside
  // another app, sent before it does it (M10).
  // `null` takes the line down (a "confirmation waiting" that is no longer true).
  // M39i: `icon` "pointing" means the line is drawn as the pointer icon, not as its words.
  onStatus(callback: (text: string | null, icon?: "pointing") => void): () => void {
    const listener = (_e: IpcRendererEvent, text: string | null, icon?: "pointing"): void =>
      callback(text, icon === "pointing" ? "pointing" : undefined);
    ipcRenderer.on("commandbar:status", listener);
    return () => ipcRenderer.removeListener("commandbar:status", listener);
  },
  // main → renderer: clear the bar (it was hidden).
  onReset(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("commandbar:reset", listener);
    return () => ipcRenderer.removeListener("commandbar:reset", listener);
  },
  // main → renderer: a question to show above the input (`askUser`), or null to take it down.
  // While one is up, Enter submits the line as the ANSWER — an empty one included.
  onAsk(callback: (question: string | null) => void): () => void {
    const listener = (_e: IpcRendererEvent, question: string | null): void => callback(question);
    ipcRenderer.on("commandbar:ask", listener);
    return () => ipcRenderer.removeListener("commandbar:ask", listener);
  },
  // main → renderer: put the caret back in the input WITHOUT resetting it (the instruction
  // hotkey, pressed while a question is waiting).
  onFocusInput(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("commandbar:focus", listener);
    return () => ipcRenderer.removeListener("commandbar:focus", listener);
  },
  // renderer → main: user submitted the typed text.
  submit(text: string): void {
    ipcRenderer.send("commandbar:submit", text);
  },
  // renderer → main: the user clicked a link in the result. The ONLY way this window can cause
  // a URL to be opened — it is handed a string and nothing else, and main decides, checking the
  // URL again itself, whether it is one this app opens (core/resultLinks.ts). It returns
  // nothing: the renderer is not told whether it worked.
  openResultLink(url: string): void {
    ipcRenderer.send("commandbar:open-link", url);
  },
  // renderer → main: user dismissed the bar (Escape).
  close(): void {
    ipcRenderer.send("commandbar:close");
  },
  // renderer → main (M35): the gear button. Opens the settings window; carries nothing.
  openSettings(): void {
    ipcRenderer.send("commandbar:open-settings");
  },
  // renderer → main (M39b): the button on a not-set-up or first-run reply. Main checks the page
  // and card it names before opening Settings.
  // M42f. The button on the update's line. Main decides whether anything is in the way.
  restartToUpdate(): void {
    ipcRenderer.send("commandbar:restart-to-update");
  },
  openSetup(target: SettingsTarget): void {
    ipcRenderer.send("commandbar:open-setup", target);
  },
  // renderer → main (M43c part 2): "Choose a file…" on readFile's no-file reply. Carries nothing: main keeps
  // the words of the request it answers, and opens the dialog only while that reply is on screen.
  chooseFile(): void {
    ipcRenderer.send("commandbar:choose-file");
  },
  // renderer → main (M39c): "Copy what you said", after dictation could not type it. Carries
  // nothing: main copies the text IT held back, and answers whether there was any.
  copyDictation(): Promise<boolean> {
    return ipcRenderer.invoke("commandbar:copy-dictation") as Promise<boolean>;
  },
  // renderer → main (M39b): the whole size the island draws, shadow room included. Main checks
  // it is this page and a finite positive size, sets the window's outline, and answers once it has.
  // M39i: `folded` says the notch is folded to one row clear of a pointing marker (main logs it).
  reportSize(size: Size & { folded?: boolean }): Promise<void> {
    return ipcRenderer.invoke("commandbar:size", size) as Promise<void>;
  },
  // main → renderer (M41 F1): the hidden bar is on screen, and what it shows has been said. The page
  // draws nothing between a reset and this.
  onOpened(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("commandbar:opened", listener);
    return () => ipcRenderer.removeListener("commandbar:opened", listener);
  },
  // main → renderer (M39i, F5): where the pointing marker is, relative to the island's top-centre
  // origin (core/island.ts markerRelative), or null when it has gone. The page folds to one row
  // while a size it would take covers it. Passed on unread: the page checks it (readMarker).
  onMarker(callback: (marker: unknown) => void): () => void {
    const listener = (_e: IpcRendererEvent, marker: unknown): void => callback(marker);
    ipcRenderer.on("commandbar:marker", listener);
    return () => ipcRenderer.removeListener("commandbar:marker", listener);
  },
  // main → renderer (M39e): the confirm window is up for this island's own job (true), or gone
  // (false). The island says "Waiting for your OK" while it is up. It cannot answer anything.
  onConfirmWaiting(callback: (waiting: boolean) => void): () => void {
    const listener = (_e: IpcRendererEvent, waiting: unknown): void => callback(waiting === true);
    ipcRenderer.on("commandbar:confirm-waiting", listener);
    return () => ipcRenderer.removeListener("commandbar:confirm-waiting", listener);
  },
  // main → renderer (M39f): the pointer is drawing on screen (true) or has gone (false).
  onPointing(callback: (on: boolean) => void): () => void {
    const listener = (_e: IpcRendererEvent, on: unknown): void => callback(on === true);
    ipcRenderer.on("commandbar:pointing", listener);
    return () => ipcRenderer.removeListener("commandbar:pointing", listener);
  },
  // main → renderer (M39b): a chain's steps and how far it has got, or null when it ends.
  onSteps(callback: (view: StepsView | null) => void): () => void {
    const listener = (_e: IpcRendererEvent, view: StepsView | null): void => callback(view);
    ipcRenderer.on("commandbar:steps", listener);
    return () => ipcRenderer.removeListener("commandbar:steps", listener);
  },

  // --- Voice (M7). Audio is captured here in the renderer; main only orchestrates. ---

  // main → renderer: begin/stop microphone capture.
  onVoiceStart(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("voice:start", listener);
    return () => ipcRenderer.removeListener("voice:start", listener);
  },
  onVoiceStop(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("voice:stop", listener);
    return () => ipcRenderer.removeListener("voice:stop", listener);
  },
  onVoiceCancel(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("voice:cancel", listener);
    return () => ipcRenderer.removeListener("voice:cancel", listener);
  },
  // main → renderer: current voice state, for the recording indicator.
  onVoiceState(callback: (state: string, detail?: string) => void): () => void {
    const listener = (_e: IpcRendererEvent, state: string, detail?: string): void =>
      callback(state, detail);
    ipcRenderer.on("voice:state", listener);
    return () => ipcRenderer.removeListener("voice:state", listener);
  },
  // renderer → main: capture is live (or couldn't start — blocked mic, no device).
  //
  // (payload, error), the shape every renderer reply takes (see sendAudio below) — there is no
  // payload, so it is null. The error used to go in the payload slot, where main never looks for
  // one: a blocked microphone was reported as a microphone that started, and the app showed
  // itself recording with nothing listening (M24, the same bug as speechEnded's).
  voiceStarted(error?: string): void {
    ipcRenderer.send("voice:started", null, error);
  },
  // renderer → main (M41c): the recording as it is spoken, 16 kHz PCM16, a frame at a time. Main
  // forwards it only to a press streaming with "Send while I speak" on, and drops it otherwise.
  sendVoiceChunk(pcm: Int16Array): void {
    ipcRenderer.send("voice:chunk", pcm);
  },
  // renderer → main: the finished clip (or an error explaining why there isn't one).
  sendAudio(clip: { wav: Uint8Array; durationMs: number } | null, error?: string): void {
    ipcRenderer.send("voice:audio", clip, error);
  },
  // main → renderer: the sentence the voice is saying now and its clip's length, or null when
  // it stops (M37b; the length since M39b, to light its words in time).
  onCaption(callback: (caption: NotchCaption | null) => void): () => void {
    const listener = (_e: IpcRendererEvent, caption: NotchCaption | null): void => callback(caption);
    ipcRenderer.on("commandbar:caption", listener);
    return () => ipcRenderer.removeListener("commandbar:caption", listener);
  },
  // main → renderer (M39c): dictation's state, for the notch to draw (core/notch/dictation.ts).
  onDictation(callback: (view: DictationView) => void): () => void {
    const listener = (_e: IpcRendererEvent, view: DictationView): void => callback(view);
    ipcRenderer.on("commandbar:dictation", listener);
    return () => ipcRenderer.removeListener("commandbar:dictation", listener);
  },
  // main → renderer (M39b): speech was queued for what is showing, so the notch keeps drawing it
  // for the voice to light (renderer/notch/useLitWords.ts).
  onSpeechQueued(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("commandbar:speech-queued", listener);
    return () => ipcRenderer.removeListener("commandbar:speech-queued", listener);
  },
  // main → renderer: the planner is working (or has finished).
  onThinking(callback: (on: boolean) => void): () => void {
    const listener = (_e: IpcRendererEvent, on: boolean): void => callback(on);
    ipcRenderer.on("commandbar:thinking", listener);
    return () => ipcRenderer.removeListener("commandbar:thinking", listener);
  },
  // renderer → main: you started typing, so the recording should quietly go away.
  notifyTyping(): void {
    ipcRenderer.send("commandbar:typing");
  },

  // --- Speech output (M14). Main owns the queue; the renderer owns the speaker. ---

  // main → renderer: play these WAV bytes. `id` names the clip, and goes back in speechEnded.
  onSpeak(callback: (wav: Uint8Array, id: number) => void): () => void {
    const listener = (_e: IpcRendererEvent, wav: Uint8Array, id: number): void =>
      callback(wav, id);
    ipcRenderer.on("speech:play", listener);
    return () => ipcRenderer.removeListener("speech:play", listener);
  },
  // main → renderer: stop immediately (barge-in).
  onStopSpeaking(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("speech:stop", listener);
    return () => ipcRenderer.removeListener("speech:stop", listener);
  },
  // renderer → main: clip `id` is over — finished, cut off, or never started. Always sent,
  // because the queue upstream is drained by waiting for it. The id comes first: main matches it
  // against the clip it is waiting on, and reads `error` as the second argument (M24 — it used
  // to arrive in the first, where main never looked, so no playback failure was ever logged).
  speechEnded(id: number, error?: string): void {
    ipcRenderer.send("speech:ended", id, error);
  },

  // --- The needs-you chime (M23). Its own channels: nothing is reported back. ---

  // main → renderer: play the bundled chime.
  onChime(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("chime:play", listener);
    return () => ipcRenderer.removeListener("chime:play", listener);
  },
  // main → renderer: cut it off — the microphone is about to open.
  onChimeStop(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("chime:stop", listener);
    return () => ipcRenderer.removeListener("chime:stop", listener);
  },
};

export type CommandBarApi = typeof api;

contextBridge.exposeInMainWorld("api", api);

// M42b. "Are you there?" (src/main/recovery/PageGuard.ts). Answered here, not by the page: it is the
// page's own thread either way, so a page stuck in a loop can't answer.
ipcRenderer.on("page:ping", (_event, number: number) => ipcRenderer.send("page:pong", number));
