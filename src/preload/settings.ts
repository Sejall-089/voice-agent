import { contextBridge, ipcRenderer } from "electron";
import type {
  ChromeReply,
  ClearReply,
  DeleteReply,
  ExportReply,
  HistoryCopyReply,
  HistoryDeleteReply,
  HelpId,
  HotkeyReply,
  QuitReply,
  SpendLimitReply,
  SetupKeyReply,
  RestartReply,
  StartWithWindows,
  SaveReply,
  SettingsPayload,
  TestReply,
  TestSection,
  VoiceReply,
  BrowsersReply,
  BrowsersView,
} from "../core/settingsForm.ts";
import type { HistoryItem } from "../core/history.ts";
import type { RoutineEditFields, RoutineItem, RoutineReply } from "../core/routines/page.ts";
import type { GoogleServiceId, GoogleView } from "../core/google/google.ts";
import type { SettingsTarget } from "../core/notch/look.ts";
import type { SetupStep } from "../core/firstSetup.ts";
import type { RestartToUpdateReply, UpdateView } from "../core/updates.ts";

// The settings window's bridge (M35; the Voice Agent window's since M39g) — these calls and nothing else. Every one is answered only for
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
  // M41c. Applies at the next hotkey press — no Save, no restart.
  setSendWhileSpeaking(on: boolean): Promise<{ sendWhileSpeaking: boolean } | null> {
    return ipcRenderer.invoke("settings:set-send-while-speaking", on);
  },
  // M41f. Applies at the next dictation.
  setPrivateDictation(on: boolean): Promise<{ privateDictation: boolean } | null> {
    return ipcRenderer.invoke("settings:set-private-dictation", on);
  },
  // M41f. Applies at the next dictation.
  setTidyDictation(on: boolean): Promise<{ tidyDictation: boolean } | null> {
    return ipcRenderer.invoke("settings:set-tidy-dictation", on);
  },
  // M41e. Applies at the next press.
  setHearMyNames(on: boolean): Promise<{ hearMyNames: boolean } | null> {
    return ipcRenderer.invoke("settings:set-hear-my-names", on);
  },
  // M42d. What was typed, or null to turn the limit off. Applies at the next press.
  setSpendLimit(typed: string | null): Promise<SpendLimitReply> {
    return ipcRenderer.invoke("settings:set-spend-limit", typed);
  },
  // M42f.
  updates(): Promise<UpdateView | null> {
    return ipcRenderer.invoke("settings:updates");
  },
  checkForUpdates(): Promise<UpdateView | null> {
    return ipcRenderer.invoke("settings:check-updates");
  },
  restartToUpdate(): Promise<RestartToUpdateReply> {
    return ipcRenderer.invoke("settings:restart-to-update");
  },
  // M42b. Applies at once; off also forgets any report not sent yet.
  setCrashReports(on: boolean): Promise<{ crashReports: boolean } | null> {
    return ipcRenderer.invoke("settings:set-crash-reports", on);
  },
  // M47f. Applies at once. Comes back as Windows then has it.
  setStartWithWindows(on: boolean): Promise<StartWithWindows | null> {
    return ipcRenderer.invoke("settings:set-start-with-windows", on);
  },
  // M42c. The guided setup. The key is checked, saved and the app restarted in one call; `anyway` saves
  // one that couldn't be checked.
  setupKey(key: string, anyway: boolean): Promise<SetupKeyReply | null> {
    return ipcRenderer.invoke("settings:setup-key", key, anyway);
  },
  setupStep(step: SetupStep | "done"): Promise<{ step: SetupStep | "done" } | null> {
    return ipcRenderer.invoke("settings:setup-step", step);
  },
  // Applies at once.
  setHotkey(combo: string): Promise<HotkeyReply> {
    return ipcRenderer.invoke("settings:set-hotkey", combo);
  },
  quit(anyway: boolean): Promise<QuitReply> {
    return ipcRenderer.invoke("settings:quit", anyway);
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
  // M47 part 2. Signing in with Google, in the person's own browser. The page asks `google` how one that is waiting is going.
  google(): Promise<GoogleView | null> {
    return ipcRenderer.invoke("settings:google");
  },
  googleStart(service: GoogleServiceId): Promise<GoogleView | null> {
    return ipcRenderer.invoke("settings:google-start", service);
  },
  googleCancel(): Promise<GoogleView | null> {
    return ipcRenderer.invoke("settings:google-cancel");
  },
  googleDisconnect(service: GoogleServiceId): Promise<GoogleView | null> {
    return ipcRenderer.invoke("settings:google-disconnect", service);
  },
  // M45e. The Voice Agent extension in her browsers. `browsersCopy`: "folder", or a browser's id for its extensions page.
  browsers(): Promise<BrowsersView | null> {
    return ipcRenderer.invoke("settings:browsers");
  },
  browsersAdd(): Promise<BrowsersReply | null> {
    return ipcRenderer.invoke("settings:browsers-add");
  },
  browsersRemove(): Promise<BrowsersReply | null> {
    return ipcRenderer.invoke("settings:browsers-remove");
  },
  browsersCopy(what: string): Promise<{ copied: boolean } | null> {
    return ipcRenderer.invoke("settings:browsers-copy", what);
  },
  // M42 F3. `from`: the page (and card) Restart now was pressed on, opened again after the restart.
  restart(from?: { page: string; card?: string }): Promise<RestartReply> {
    return ipcRenderer.invoke("settings:restart", from);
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
  // Main asks for the confirm in its own confirm window (M39g); the page can only ask main to ask.
  deleteAll(): Promise<DeleteReply> {
    return ipcRenderer.invoke("settings:delete-all");
  },
  // M38c. Same: main shows the confirm, and clears only if it was answered there.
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
  // M39g. Where to open (a "Set up" button's page and card), taken once; and main's ping that
  // there is a new one, for a window already open.
  takeTarget(): Promise<SettingsTarget | null> {
    return ipcRenderer.invoke("settings:take-target");
  },
  onNavigate(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on("settings:navigate", listener);
    return () => ipcRenderer.removeListener("settings:navigate", listener);
  },
  // M39g. The History page. Every call after the page itself names an entry by id: main reads
  // the text it copies or puts in the island, never the page.
  historyPage(query: string, before?: number): Promise<HistoryItem[] | null> {
    return ipcRenderer.invoke("settings:history-page", query, before);
  },
  historyDelete(id: string): Promise<HistoryDeleteReply | null> {
    return ipcRenderer.invoke("settings:history-delete", id);
  },
  historyUndo(id: string): Promise<{ restored: boolean } | null> {
    return ipcRenderer.invoke("settings:history-undo", id);
  },
  historyCopy(id: string): Promise<HistoryCopyReply | null> {
    return ipcRenderer.invoke("settings:history-copy", id);
  },
  // A link in an answer: main opens it only if the island would (core/resultLinks.ts).
  openLink(url: string): Promise<null> {
    return ipcRenderer.invoke("settings:open-link", url);
  },
  historyAskAgain(id: string): Promise<{ opened: boolean } | null> {
    return ipcRenderer.invoke("settings:history-ask-again", id);
  },
  // M47e. The Routines page. Each call names a routine by id; main checks an edit as it checks a new one. Null: the
  // routines have not started yet.
  routines(): Promise<RoutineItem[] | null> {
    return ipcRenderer.invoke("settings:routines");
  },
  routineRun(id: string): Promise<RoutineReply | null> {
    return ipcRenderer.invoke("settings:routine-run", id);
  },
  routinePause(id: string, paused: boolean): Promise<RoutineReply | null> {
    return ipcRenderer.invoke("settings:routine-pause", id, paused);
  },
  routineEdit(id: string, given: RoutineEditFields): Promise<RoutineReply | null> {
    return ipcRenderer.invoke("settings:routine-edit", id, given);
  },
  routineDelete(id: string): Promise<RoutineReply | null> {
    return ipcRenderer.invoke("settings:routine-delete", id);
  },
  routineUndo(id: string): Promise<{ restored: boolean } | null> {
    return ipcRenderer.invoke("settings:routine-undo", id);
  },
};

export type SettingsApi = typeof settings;

contextBridge.exposeInMainWorld("settings", settings);

// M42b. "Are you there?" (src/main/recovery/PageGuard.ts). Answered here, not by the page: it is the
// page's own thread either way, so a page stuck in a loop can't answer.
ipcRenderer.on("page:ping", (_event, number: number) => ipcRenderer.send("page:pong", number));
