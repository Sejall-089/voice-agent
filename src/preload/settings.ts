import { contextBridge, ipcRenderer } from "electron";
import type {
  ChromeReply,
  ClearReply,
  DeleteReply,
  ExportReply,
  HelpId,
  RestartReply,
  SaveReply,
  SettingsPayload,
  TestReply,
  TestSection,
  VoiceReply,
} from "../core/settingsForm.ts";

// The settings window's bridge (M35) — sixteen calls and nothing else. Every one is answered only for
// this window (src/main/settings/settingsHandlers.ts checks the sender), and nothing that comes
// back holds a secret's value: a saved key is "set", never shown.
const settings = {
  get(): Promise<SettingsPayload | null> {
    return ipcRenderer.invoke("settings:get");
  },
  // Only the fields the user changed. "" clears one.
  save(changes: Record<string, string>): Promise<SaveReply | null> {
    return ipcRenderer.invoke("settings:save", changes);
  },
  // Applies at once — no Save, no restart.
  setClipboard(on: boolean): Promise<{ includeClipboard: boolean } | null> {
    return ipcRenderer.invoke("settings:set-clipboard", on);
  },
  // M36. Applies at the next hotkey press — no Save, no restart.
  setScreen(on: boolean): Promise<{ seeScreen: boolean } | null> {
    return ipcRenderer.invoke("settings:set-screen", on);
  },
  // M37b. Applies at the next hotkey press — no Save, no restart.
  setVoiceMode(mode: "realtime" | "local"): Promise<{ mode: "realtime" | "local" } | null> {
    return ipcRenderer.invoke("settings:set-voice-mode", mode);
  },
  // `typed`: what is in that section's fields now; blank means "use the saved one" (main resolves
  // it and never sends it back).
  test(section: TestSection, typed: Record<string, string>): Promise<TestReply> {
    return ipcRenderer.invoke("settings:test", section, typed);
  },
  // M35 (B3): start the agent's own Chrome (a dedicated profile, a random loopback port), or check
  // the one that is open. Only from this window's buttons; never as a side effect.
  chromeLaunch(): Promise<ChromeReply> {
    return ipcRenderer.invoke("settings:chrome-launch");
  },
  chromeCheck(): Promise<ChromeReply> {
    return ipcRenderer.invoke("settings:chrome-check");
  },
  restart(): Promise<RestartReply> {
    return ipcRenderer.invoke("settings:restart");
  },
  // An id from a fixed list; main holds the URLs.
  help(id: HelpId): Promise<null> {
    return ipcRenderer.invoke("settings:help", id);
  },
  // M35 (B5). The data folder is main's to open; the page names no path.
  openDataFolder(): Promise<null> {
    return ipcRenderer.invoke("settings:open-data-folder");
  },
  // Main shows the save dialog and masks the log (core/logRedact.ts). `includeContent` adds what
  // instructions returned and what the model wrote.
  exportLog(includeContent: boolean): Promise<ExportReply> {
    return ipcRenderer.invoke("settings:export-log", { includeContent });
  },
  // Main asks for the confirm in a NATIVE dialog; the page can only ask main to ask.
  deleteAll(): Promise<DeleteReply> {
    return ipcRenderer.invoke("settings:delete-all");
  },
  // M38c. Same: main shows the native confirm, and clears only if it was answered there.
  clearHistory(): Promise<ClearReply> {
    return ipcRenderer.invoke("settings:clear-history");
  },
  // M35 (B7). The optional voice download. Main holds the URLs and the paths; the page polls.
  voiceStart(): Promise<VoiceReply> {
    return ipcRenderer.invoke("settings:voice-start");
  },
  voiceStatus(): Promise<VoiceReply> {
    return ipcRenderer.invoke("settings:voice-status");
  },
  voiceCancel(): Promise<VoiceReply> {
    return ipcRenderer.invoke("settings:voice-cancel");
  },
  voiceCheck(): Promise<VoiceReply> {
    return ipcRenderer.invoke("settings:voice-check");
  },
};

export type SettingsApi = typeof settings;

contextBridge.exposeInMainWorld("settings", settings);
