import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import type { HistoryItem } from "../core/history.ts";

// The only surface the renderer sees. No node/electron internals leak through
// (contextIsolation on). Channels mirror the WindowsShell IPC contract.
const api = {
  // main → renderer: the bar was opened; renderer should reset + focus its input.
  onShow(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("commandbar:show", listener);
    return () => ipcRenderer.removeListener("commandbar:show", listener);
  },
  // main → renderer: echo text to display (M0), later the action result.
  onEcho(callback: (text: string) => void): () => void {
    const listener = (_e: IpcRendererEvent, text: string): void => callback(text);
    ipcRenderer.on("commandbar:echo", listener);
    return () => ipcRenderer.removeListener("commandbar:echo", listener);
  },
  // main → renderer: narration for a `caution` action — what the app is about to do inside
  // another app, sent before it does it (M10).
  // `null` takes the line down (a "confirmation waiting" that is no longer true).
  onStatus(callback: (text: string | null) => void): () => void {
    const listener = (_e: IpcRendererEvent, text: string | null): void => callback(text);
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
  // renderer → main (M38a): the height the island needs, card and shadow room included. Main
  // checks it is this page and a finite positive number before sizing the window to it.
  reportHeight(height: number): void {
    ipcRenderer.send("commandbar:height", height);
  },
  // renderer → main (M38b): a page of the history thread, newest first. `before` is the
  // creation time of the oldest item already shown; leave it out for the first page.
  historyPage(before?: number): Promise<HistoryItem[]> {
    return ipcRenderer.invoke("history:page", before) as Promise<HistoryItem[]>;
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
  // renderer → main: the finished clip (or an error explaining why there isn't one).
  sendAudio(clip: { wav: Uint8Array; durationMs: number } | null, error?: string): void {
    ipcRenderer.send("voice:audio", clip, error);
  },
  // main → renderer: the sentence the voice is saying now, or null when it stops (M37b).
  onCaption(callback: (text: string | null) => void): () => void {
    const listener = (_e: IpcRendererEvent, text: string | null): void => callback(text);
    ipcRenderer.on("commandbar:caption", listener);
    return () => ipcRenderer.removeListener("commandbar:caption", listener);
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
