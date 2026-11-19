import { contextBridge, ipcRenderer } from "electron";
import type {
  HelpId,
  RestartReply,
  SaveReply,
  SettingsPayload,
  TestReply,
  TestSection,
} from "../core/settingsForm.ts";

// The settings window's bridge (M35) — six calls and nothing else. Every one is answered only for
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
  // `typed`: what is in that section's fields now; blank means "use the saved one" (main resolves
  // it and never sends it back).
  test(section: TestSection, typed: Record<string, string>): Promise<TestReply> {
    return ipcRenderer.invoke("settings:test", section, typed);
  },
  restart(): Promise<RestartReply> {
    return ipcRenderer.invoke("settings:restart");
  },
  // An id from a fixed list; main holds the URLs.
  help(id: HelpId): Promise<null> {
    return ipcRenderer.invoke("settings:help", id);
  },
};

export type SettingsApi = typeof settings;

contextBridge.exposeInMainWorld("settings", settings);
