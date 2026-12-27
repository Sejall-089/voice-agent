import type { Config, Resolved } from "../../core/config.ts";
import {
  WEBHOOK_UNTESTED,
  connectorOkSentence,
  openAiCheckSentence,
  openAiKeyVerdict,
  slackCheckSentence,
  type OpenAiCheck,
} from "../../core/keyCheck.ts";
import { classifyMcpFailure } from "../../core/mcp/failure.ts";
import { CONNECTORS } from "../../core/mcp/load.ts";
import {
  includeClipboard,
  seeScreen,
  setIncludeClipboard,
  setSeeScreen,
  setSendWhileSpeaking,
  sendWhileSpeaking,
  privateDictation,
  setPrivateDictation,
  tidyDictation,
  setTidyDictation,
  hearMyNames,
  setHearMyNames,
  setVoiceMode,
  settingsView,
  voiceMode,
  type SavedSecrets,
} from "../../core/secrets.ts";
import type { SettingsStore } from "../../core/settings.ts";
import { realtimeAvailability } from "../../core/llm/realtime/availability.ts";
import type { Cleared, HistoryDeleteCheck } from "../../core/memory/clearHistory.ts";
import { readHistoryBefore, type HistoryItem } from "../../core/history.ts";
import { readHistoryQuery, type HistoryQuery } from "../../core/historySearch.ts";
import type { HistoryEntry } from "../../core/jobs/JobStore.ts";
import type { HotkeyChoice, HotkeyRow } from "../../core/hotkeyLabel.ts";
import { readSetupStep, saveSetupStep, setupStep } from "../../core/firstSetup.ts";
import { parseLimit, usdLabel, type SpendView } from "../../core/spend.ts";
import type { RestartToUpdateReply, UpdateView } from "../../core/updates.ts";
import type { SettingsTarget } from "../../core/notch/look.ts";
import type { RoutineItem, RoutineReply } from "../../core/routines/page.ts";
import { isGoogleService, type GoogleServiceId, type GoogleView } from "../../core/google/google.ts";
import { rememberReopen } from "../../core/reopenAfterRestart.ts";
import {
  featureStatus,
  validateChanges,
  type ClearReply,
  type DeleteReply,
  type ExportReply,
  type HistoryCopyReply,
  type HistoryDeleteReply,
  type VoiceReply,
  type BrowsersReply,
  type BrowsersView,
  type HelpId,
  type SaveReply,
  type SettingsPayload,
  type HotkeyReply,
  type QuitReply,
  type SpendLimitReply,
  type StartWithWindows,
  type SetupKeyReply,
  type TestSection,
} from "../../core/settingsForm.ts";
import type { ChannelLookup } from "../../core/types.ts";
import { CHROME_VERIFIED, chromeCheckSentence, chromeVerified, type ChromeCheck } from "../../core/browser/chromeHelper.ts";
import { buildExport } from "../../core/logRedact.ts";
import { packSizeLabel, type VoiceState } from "../../core/speech/voicePack.ts";
import { win32 } from "node:path";
import { isAllowedResultLink } from "../../core/resultLinks.ts";
import { describeFailure } from "../runInstruction.ts";

// The settings window's IPC (M35). No electron import, so all of it is tested
// (tests/settingsHandlers.test.ts); src/main/settings/SettingsWindow.ts only registers these.
//
// THE RULES
//   * Every channel answers ONLY the settings window's own webContents (`isSettingsSender`).
//   * Nothing sent back ever contains a secret's value: the view is `settingsView` (set / not set),
//     a Test answers with a fixed sentence, and a Test with nothing typed uses the saved key IN
//     MAIN — it is never returned.
//   * A help link is an id; the URL comes from the table below, never from the renderer.
//   * Console lines name settings, never values.

export const HELP_URLS: Readonly<Record<HelpId, string>> = {
  "openai-keys": "https://platform.openai.com/api-keys",
  "openai-billing": "https://platform.openai.com/settings/organization/billing/overview",
  "openai-usage": "https://platform.openai.com/usage",
  "slack-apps": "https://api.slack.com/apps",
  "linear-keys": "https://linear.app/settings/account/security",
  "github-tokens": "https://github.com/settings/personal-access-tokens",
  // M35 (B7): Microsoft's own download of the Visual C++ Redistributable (x64), for a PC where the
  // voice programs exit 0xC0000135. We redistribute nothing of Microsoft's.
  "vc-redist": "https://aka.ms/vs/17/release/vc_redist.x64.exe",
  "google-setup": "https://github.com/Sejall-089/voice-agent/blob/master/docs/google-setup.md",
  // M47 part 2. Fixed words: nothing about the person or the PC goes with it, and nothing is sent until they press Submit.
  "google-limit": `https://github.com/Sejall-089/voice-agent/issues/new?${new URLSearchParams({
    title: "Google sign-in may have reached its limit",
    body: "I couldn't sign in with Google. The app may have reached Google's limit of 100 people.\n\nWhat Google's page said:\n",
  }).toString()}`,
  // M42c: Windows' own Settings app, for a microphone that is blocked or silent.
  "microphone-privacy": "ms-settings:privacy-microphone",
  "sound-input": "ms-settings:sound",
};

export interface SettingsChecks {
  openai(key: string): Promise<OpenAiCheck>;
  slack(token: string): Promise<ChannelLookup>;
  // Opens the connector and lists its tools. Resolves when the key works; rejects otherwise.
  connector(id: "linear" | "github", key: string): Promise<void>;
}

export interface SettingsDeps {
  store: SettingsStore;
  // M42 F5: the saved keys, decrypted once at start and kept in step with every save.
  secrets: SavedSecrets;
  // The configuration as it would resolve NOW, from the store (+ .env from source). Read on every
  // `get`, so the window shows what was just saved.
  resolve: () => Resolved;
  packaged: boolean;
  // Told at once, so a connection kept ready for the other choice doesn't wait (core/llm/realtime/spare.ts).
  voiceModeChanged?: (mode: "realtime" | "local") => void;
  // Whether `relaunch` can work in this run (`canRelaunch` below). "Save and restart" is offered
  // only when it can.
  canRestart: boolean;
  // Connector tool names that are on the menu as "not set up" in this run.
  connectorStubs: readonly string[];
  checks: SettingsChecks;
  // M42b. Whether crash reports are sent (src/main/recovery/CrashReporter.ts).
  crashReports: { isOn(): boolean; setOn(on: boolean): void };
  // M47f. Starting with Windows (src/main/loginItem.ts).
  loginItem: { view(): StartWithWindows; set(on: boolean): StartWithWindows; remove(): void };
  // M35 (B3). The agent's Chrome: launch it, or check the one that is open. `chromeActive`: Gmail and
  // Notion are on THIS run's menu already (so a passing check needs no restart).
  chrome: { launch(): Promise<ChromeCheck>; check(): Promise<ChromeCheck> };
  chromeActive: boolean;
  // M47 part 2. Signing in with Google (src/core/google/GoogleSignIn.ts).
  google: { view(): GoogleView; start(service: GoogleServiceId): GoogleView; cancel(): GoogleView; disconnect(service: GoogleServiceId): Promise<GoogleView> };
  // M45e. The Voice Agent extension in her browsers (src/main/browser/Browsers.ts).
  browsers: { view(): BrowsersView; add(): Promise<BrowsersReply>; remove(): Promise<BrowsersReply> };
  relaunch: () => void;
  openExternal: (url: string) => void;
  log: (line: string) => void;
  // M35 (B5). The data folder, the log, and "Delete all my data". Every effect is injected, so the
  // order and the refusals are tested here; main supplies the real dialogs, files and Chrome.
  data: DataDeps;
  // M35 (B7). The optional voice download (src/main/speech/VoiceDownloader.ts). `start` resolves
  // when the download is over; the page does not wait for it - it polls `status`.
  voice: { status(): VoiceState; start(): Promise<VoiceState>; cancel(): void; checkAgain(): Promise<VoiceState> };
  // M39g. The History page. Every call names an entry by id; the text comes from the store here,
  // never from the page.
  history: HistoryDeps;
  // M39g. Deleting one entry waits out its Undo here (src/main/settings/historyDeletes.ts).
  deletes: { schedule(id: string): void; undo(id: string): boolean; hidden(): ReadonlySet<string> };
  // M47e. The Routines page (src/main/routines/routinesPage.ts, which checks what it is sent). Late-bound: null until the
  // routines have started.
  routines: () => RoutinesDeps | null;
  // M39g. The hotkeys this run was granted. Late-bound: main registers them after this IPC.
  hotkeys: () => HotkeyRow[];
  // M42c. The instruction hotkey (src/main/HotkeyPicker.ts).
  hotkey: { choice(): HotkeyChoice; choose(combo: string): { ok: boolean; sentence: string | null } };
  // M42d. This month's spend and the limit (src/core/spend.ts SpendLedger).
  spend: { view(): SpendView; setLimit(limit: number | null): void };
  // M42f. Updates (src/main/updates.ts).
  updates: { view(): UpdateView; check(): Promise<UpdateView>; restart(): Exclude<RestartToUpdateReply, null> };
  // M42c. Quit, from Status. `busy`: a job is running or waiting.
  app: { busy(): boolean; quit(): void };
  // M39g. The page and card a "Set up" button asked for, taken once (settingsWindowOptions.ts).
  navigation: { take(): SettingsTarget | null };
}

export interface RoutinesDeps {
  list(): RoutineItem[];
  runNow(id: string): RoutineReply;
  setPaused(id: string, paused: boolean): RoutineReply;
  edit(id: string, given: { what: unknown; when: unknown }): Promise<RoutineReply>;
  delete(id: string): RoutineReply;
  undo(id: string): boolean;
  quittingLoses(): string | null;
}

export interface HistoryDeps {
  page(options: { before: number | undefined; query: HistoryQuery; hidden: ReadonlySet<string> }): HistoryItem[];
  // Clear history's own rule, read-only (core/memory/clearHistory.ts historyDeleteCheck).
  check(id: string): HistoryDeleteCheck;
  entry(id: string): HistoryEntry | null;
  // Writes the clipboard. Only ever an entry's own answer.
  copy(text: string): Promise<void>;
  // Opens the island with the instruction in its box, not run (Part A: "Ask again").
  askAgain(instruction: string): void;
}

export interface DataDeps {
  folder: string;
  // The sentence from the wipe this start ran (src/main/data/wipe.ts), or null. Shown once.
  wiped: string | null;
  openFolder(): void;
  // The log files' text, oldest first, and the exact key values this run holds (masked on export).
  readLogs(): string[];
  knownSecrets(): readonly string[];
  exportHeader(): Record<string, string>;
  // A native save dialog; null when cancelled. `defaultName` is a file name, never a folder.
  chooseSavePath(defaultName: string): Promise<string | null>;
  writeFile(path: string, text: string): void;
  // A NATIVE confirm with the fixed text below — the page can ask for it, never answer it.
  confirmDelete(text: typeof DELETE_CONFIRM): Promise<boolean>;
  // Stops the agent's Chrome only if it is confirmed as the agent's own (core/browser/chromeHelper.ts).
  stopAgentChrome(): Promise<string>;
  clearWebData(): Promise<void>;
  markWipe(): void;
  // M38c. "Clear history". A NATIVE confirm with the fixed text below; then the database
  // (core/memory/clearHistory.ts, which throws only when nothing was deleted) and the log file
  // (fileLog.clear(): true when neither file is left).
  confirmClearHistory(text: typeof CLEAR_HISTORY_CONFIRM): Promise<boolean>;
  clearHistory(): Cleared;
  clearLog(): boolean;
  // Used instead of `relaunch` when this run cannot relaunch itself (the dev server).
  quit(): void;
  now(): Date;
}

export const DELETE_CONFIRM = {
  title: "Delete all your data?",
  message: "Delete all your data?",
  detail:
    "This deletes your memory, the action log, your saved keys and settings, the logs, and the agent's Chrome profile, " +
    "which signs that Chrome out of Gmail and Notion. Your routines go too, and the app no longer starts with Windows. The app closes the agent's Chrome and restarts. This can't be undone. " +
    "Downloaded voice files are kept, in the speech folder inside your data folder.",
  confirm: "Delete everything",
  cancel: "Cancel",
} as const;

// M38c. Says what goes and what stays, and the one thing that changes how the app behaves after:
// a follow-up cannot reach back past it. Kept jobs are named because they will still be listed.
export const CLEAR_HISTORY_CONFIRM = {
  title: "Clear history?",
  message: "Clear your history?",
  detail:
    "This deletes your past instructions and their answers, and empties the app's log file. " +
    "Follow-up questions can't refer to anything from before. " +
    "Remembered facts, your routines, your settings and your keys are kept, and so is anything still running or still listed in the notch. " +
    "This can't be undone.",
  confirm: "Clear history",
  cancel: "Cancel",
} as const;

// M39g. Deleting one History entry, refused.
export const HISTORY_KEPT = "That one is still running or still in the notch, so it can't be deleted yet.";
export const HISTORY_GONE = "That entry is already gone.";

const isEntryId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;

export const CLEAR_CANCELLED = "Nothing was cleared.";
export const CLEARED = "History cleared.";
export const CLEAR_FAILED =
  "History couldn't be cleared, and nothing was deleted. Close any other program that has the app's data open and try again.";

// What could not be finished, after the rows themselves were deleted.
export function clearedSentence(compacted: boolean, logGone: boolean): string {
  const left: string[] = [];
  if (!compacted) left.push("some of its text may stay in the data file until you clear it again");
  if (!logGone) left.push("the log file couldn't be emptied");
  if (left.length === 0) return CLEARED;
  return `History cleared, but ${left.join(", and ")}: another program had it open.`;
}

// M42c.
export const LIMIT_INVALID = "Type an amount in dollars, like 5 or 2.50.";
export const QUIT_BUSY = "Something is still running, and quitting stops it.";

export const EXPORT_CANCELLED = "Not saved.";
export const EXPORT_FAILED = "The log couldn't be saved there. Choose another folder and try again.";
export const DELETE_CANCELLED = "Nothing was deleted.";
export const DELETE_STARTED = "Deleting your data and restarting…";
export const DELETE_DEV_SERVER =
  "Your data will be deleted when the app next starts. Running under the dev server: start npm run dev again.";

// `voice-agent-log-20261120-1405.txt`, in local time.
export function exportFileName(date: Date): string {
  const two = (n: number): string => String(n).padStart(2, "0");
  return `voice-agent-log-${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}.txt`;
}

export type IpcHandler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

const TEST_SECTIONS: readonly TestSection[] = ["openai", "slack", "linear", "github"];

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === "string")
  );
}

const present = (value: string | undefined): value is string => value !== undefined && value.trim().length > 0;

export function createSettingsIpc(
  deps: SettingsDeps,
  isSettingsSender: (event: unknown) => boolean,
): Record<string, IpcHandler> {
  // Shown once: the first window that asks after a wipe gets the sentence, and nobody after it.
  let wiped = deps.data.wiped;
  const takeWiped = (): string | null => {
    const sentence = wiped;
    wiped = null;
    return sentence;
  };

  const payload = (): SettingsPayload => {
    const { config, source } = deps.resolve();
    const google = deps.google.view();
    return {
      view: settingsView(config, source),
      status: featureStatus(config, {
        google,
        connectorStubs: deps.connectorStubs,
        chromeVerified: chromeVerified(deps.store),
      }),
      firstRun: firstRun(config),
      packaged: deps.packaged,
      canRestart: deps.canRestart,
      includeClipboard: includeClipboard(deps.store),
      seeScreen: seeScreen(deps.store),
      voiceMode: { mode: voiceMode(deps.store), unavailable: realtimeUnavailable(config) },
      sendWhileSpeaking: sendWhileSpeaking(deps.store),
      privateDictation: privateDictation(deps.store),
      tidyDictation: tidyDictation(deps.store),
      hearMyNames: hearMyNames(deps.store),
      crashReports: deps.crashReports.isOn(),
      startWithWindows: deps.loginItem.view(),
      chrome: {
        active: deps.chromeActive,
        fromEnv: (config["CHROME_DEBUG_URL"]?.trim() ?? "") !== "",
        verified: chromeVerified(deps.store),
      },
      browsers: deps.browsers.view(),
      google,
      data: { folder: deps.data.folder, wiped: takeWiped() },
      voice: { state: deps.voice.status(), sizeLabel: packSizeLabel() },
      hotkeys: deps.hotkeys(),
      hotkey: deps.hotkey.choice(),
      spend: deps.spend.view(),
      updates: deps.updates.view(),
      setup: setupStep(deps.store, firstRun(config)),
    };
  };

  // Launch or check. `chrome.verified` is written ONLY when the check passed — the agent's Chrome
  // holds the port, answering, loopback only — and never cleared by a failure (a closed Chrome is not
  // a reason to take Gmail off the menu; using it then says "open it"). Google refusing sign-in is
  // still a pass (the connection is fine, and Notion works): the sentence says so. The log line names
  // the outcome only — never a tab's address (the refusal page's carries the account's email).
  const chromeAnswer = async (check: ChromeCheck): Promise<{ ok: boolean; sentence: string; restartToApply: boolean }> => {
    const ok = check.kind === "ok";
    if (ok) deps.store.set(CHROME_VERIFIED, "1");
    deps.log(`[settings] agent Chrome: ${check.kind}${check.kind === "ok" && check.signInBlocked ? " (Google refused sign-in)" : ""}`);
    const restartToApply = ok && !deps.chromeActive;
    return {
      ok,
      sentence: restartToApply ? `${chromeCheckSentence(check)} Restart to turn on Gmail and Notion.` : chromeCheckSentence(check),
      restartToApply,
    };
  };

  const test = async (section: TestSection, typed: Record<string, string>): Promise<string> => {
    const { config } = deps.resolve();
    // What the user typed, else what is saved — resolved HERE, never sent back.
    const pick = (key: string): string | undefined =>
      present(typed[key]) ? typed[key].trim() : present(config[key]) ? config[key].trim() : undefined;
    switch (section) {
      case "openai": {
        const key = pick("OPENAI_API_KEY");
        if (key === undefined) return "Paste an API key first.";
        return openAiCheckSentence(await deps.checks.openai(key));
      }
      case "slack": {
        const token = pick("SLACK_BOT_TOKEN");
        if (token !== undefined) return slackCheckSentence(await deps.checks.slack(token));
        return pick("SLACK_WEBHOOK_URL") !== undefined ? WEBHOOK_UNTESTED : "Paste a bot token first.";
      }
      case "linear":
      case "github": {
        const def = CONNECTORS.find((candidate) => candidate.id === section);
        if (def === undefined) return "That connector isn't part of this build.";
        const key = pick(def.keyName);
        if (key === undefined) return `Paste the ${def.label} key first.`;
        try {
          await deps.checks.connector(section, key);
          return connectorOkSentence(def.label);
        } catch (error) {
          // "connecting": a Test only opens the connection and lists tools — nothing is ever sent,
          // so no failure here may say "it may have gone through" (M21's phase rule).
          return classifyMcpFailure(error, def.label, def.keyName, "connecting").message;
        }
      }
    }
  };

  const guarded =
    (name: string, handler: (...args: unknown[]) => Promise<unknown>): IpcHandler =>
    async (event, ...args) => {
      if (!isSettingsSender(event)) {
        deps.log(`[settings] ignored ${name} from a window that is not Settings`);
        return null;
      }
      return handler(...args);
    };

  return {
    "settings:get": guarded("get", async () => payload()),

    "settings:save": guarded("save", async (changes) => {
      if (!isStringRecord(changes)) return { ok: false, error: "Nothing was saved." } satisfies SaveReply;
      const problems = validateChanges(changes);
      if (problems.length > 0) return { ok: false, error: `Nothing was saved. ${problems.join(" ")}` } satisfies SaveReply;
      const result = await deps.secrets.save(changes);
      if (!result.ok) return { ok: false, error: result.error } satisfies SaveReply;
      deps.log(`[settings] saved: ${result.saved.join(", ")}`);
      return { ok: true, restart: deps.canRestart ? "button" : "manual" } satisfies SaveReply;
    }),

    "settings:set-clipboard": guarded("set-clipboard", async (on) => {
      if (typeof on !== "boolean") return null;
      setIncludeClipboard(deps.store, on);
      deps.log(`[settings] clipboard text in requests: ${on ? "on" : "off"}`);
      return { includeClipboard: includeClipboard(deps.store) };
    }),

    // M36. Same shape as the clipboard toggle, and applied the same way: read at the next press.
    "settings:set-screen": guarded("set-screen", async (on) => {
      if (typeof on !== "boolean") return null;
      setSeeScreen(deps.store, on);
      deps.log(`[settings] screenshot with each instruction: ${on ? "on" : "off"}`);
      return { seeScreen: seeScreen(deps.store) };
    }),

    // M37b. Same shape again, read at the next hotkey press. Only the two known values are taken.
    "settings:set-voice-mode": guarded("set-voice-mode", async (mode) => {
      if (mode !== "realtime" && mode !== "local") return null;
      setVoiceMode(deps.store, mode);
      deps.voiceModeChanged?.(mode);
      deps.log(`[settings] voice: ${mode === "realtime" ? "OpenAI Realtime" : "on this computer"}`);
      return { mode: voiceMode(deps.store) };
    }),

    // M41c. The same shape again, read at the next hotkey press.
    "settings:set-send-while-speaking": guarded("set-send-while-speaking", async (on) => {
      if (typeof on !== "boolean") return null;
      setSendWhileSpeaking(deps.store, on);
      deps.log(`[settings] send while I speak: ${on ? "on" : "off"}`);
      return { sendWhileSpeaking: sendWhileSpeaking(deps.store) };
    }),

    // M41f. Read at the next dictation.
    "settings:set-private-dictation": guarded("set-private-dictation", async (on) => {
      if (typeof on !== "boolean") return null;
      setPrivateDictation(deps.store, on);
      deps.log(`[settings] private dictation: ${on ? "on" : "off"}`);
      return { privateDictation: privateDictation(deps.store) };
    }),

    // M41f. Read at the next dictation.
    "settings:set-tidy-dictation": guarded("set-tidy-dictation", async (on) => {
      if (typeof on !== "boolean") return null;
      setTidyDictation(deps.store, on);
      deps.log(`[settings] tidy what I dictate: ${on ? "on" : "off"}`);
      return { tidyDictation: tidyDictation(deps.store) };
    }),

    // M41e. Read at the next press.
    "settings:set-hear-my-names": guarded("set-hear-my-names", async (on) => {
      if (typeof on !== "boolean") return null;
      setHearMyNames(deps.store, on);
      deps.log(`[settings] help it hear my names: ${on ? "on" : "off"}`);
      return { hearMyNames: hearMyNames(deps.store) };
    }),

    // M42d. At once: asked at the next press. Null turns the limit off.
    "settings:set-spend-limit": guarded("set-spend-limit", async (typed) => {
      if (typed !== null && typeof typed !== "string") return null;
      const limit = typed === null ? null : parseLimit(typed);
      if (typed !== null && limit === null) return { ok: false, sentence: LIMIT_INVALID } satisfies SpendLimitReply;
      deps.spend.setLimit(limit);
      deps.log(`[settings] monthly limit: ${limit === null ? "off" : usdLabel(limit)}`);
      return { ok: true, sentence: null } satisfies SpendLimitReply;
    }),

    // M42f. The page asks again while something is downloading.
    "settings:updates": guarded("updates", async () => deps.updates.view()),
    "settings:check-updates": guarded("check-updates", async () => deps.updates.check()),
    "settings:restart-to-update": guarded("restart-to-update", async () => deps.updates.restart()),

    // M42b. At once. The switch is CrashStore's, not the settings table's: see there.
    "settings:set-crash-reports": guarded("set-crash-reports", async (on) => {
      if (typeof on !== "boolean") return null;
      deps.crashReports.setOn(on);
      deps.log(`[settings] crash reports: ${on ? "on" : "off"}`);
      return { crashReports: deps.crashReports.isOn() };
    }),

    // M47f. At once. What comes back is what Windows then has, which may not be what was asked.
    "settings:set-start-with-windows": guarded("set-start-with-windows", async (on) => (typeof on === "boolean" ? deps.loginItem.set(on) : null)),

    // M42c. The setup's first step. Checked before it is saved, so that nobody restarts into a key that
    // can't work; the next step is written down first, because this restarts the app.
    "settings:setup-key": guarded("setup-key", async (typed, anyway) => {
      const refuse = (sentence: string, canSaveAnyway = false): SetupKeyReply => ({ saved: false, sentence, canSaveAnyway });
      if (typeof typed !== "string" || typed.trim() === "") return refuse("Paste an API key first.");
      const key = typed.trim();
      const problems = validateChanges({ OPENAI_API_KEY: key });
      if (problems.length > 0) return refuse(problems.join(" "));
      if (anyway !== true) {
        const check = await deps.checks.openai(key);
        const verdict = openAiKeyVerdict(check);
        deps.log(`[settings] setup: the key ${verdict === "works" ? "works" : verdict === "rejected" ? "was rejected" : "could not be checked"}`);
        if (verdict !== "works") return refuse(openAiCheckSentence(check), verdict === "unsure");
      }
      const result = await deps.secrets.save({ OPENAI_API_KEY: key });
      if (!result.ok) return refuse(result.error);
      saveSetupStep(deps.store, "microphone");
      deps.log("[settings] setup: key saved");
      if (deps.canRestart) deps.relaunch();
      return { saved: true, restart: deps.canRestart ? "now" : "manual" } satisfies SetupKeyReply;
    }),

    "settings:setup-step": guarded("setup-step", async (step) => {
      const next = readSetupStep(step);
      if (next === null) return null;
      saveSetupStep(deps.store, next);
      deps.log(`[settings] setup: ${next}`);
      return { step: next };
    }),

    "settings:set-hotkey": guarded("set-hotkey", async (combo) => {
      if (typeof combo !== "string") return null;
      const { ok, sentence } = deps.hotkey.choose(combo);
      return { ok, sentence, hotkey: deps.hotkey.choice() } satisfies HotkeyReply;
    }),

    // M42c. The only way to close the app besides Task Manager. Asks once more, in one question, when work would be lost or
    // a routine would not run.
    "settings:quit": guarded("quit", async (anyway) => {
      const loses = [deps.app.busy() ? QUIT_BUSY : null, deps.routines()?.quittingLoses() ?? null].filter((why) => why !== null);
      if (anyway !== true && loses.length > 0) return { quitting: false, sentence: loses.join(" ") } satisfies QuitReply;
      deps.log("[settings] quit");
      deps.app.quit();
      return { quitting: true } satisfies QuitReply;
    }),

    "settings:test": guarded("test", async (section, typed) => {
      if (typeof section !== "string" || !(TEST_SECTIONS as readonly string[]).includes(section)) return null;
      return { sentence: await test(section as TestSection, isStringRecord(typed) ? typed : {}) };
    }),

    "settings:chrome-launch": guarded("chrome-launch", async () => chromeAnswer(await deps.chrome.launch())),

    "settings:chrome-check": guarded("chrome-check", async () => chromeAnswer(await deps.chrome.check())),

    // M47 part 2. The page names a service, and is never told an ID, a secret or a token.
    "settings:google": guarded("google", async () => deps.google.view()),
    "settings:google-start": guarded("google-start", async (service) => (isGoogleService(service) ? deps.google.start(service) : null)),
    "settings:google-cancel": guarded("google-cancel", async () => deps.google.cancel()),
    "settings:google-disconnect": guarded("google-disconnect", async (service) => (isGoogleService(service) ? await deps.google.disconnect(service) : null)),

    // M45e. The page names a browser by id, or nothing: what is copied is the app's own.
    "settings:browsers": guarded("browsers", async () => deps.browsers.view()),
    "settings:browsers-add": guarded("browsers-add", async () => await deps.browsers.add()),
    "settings:browsers-remove": guarded("browsers-remove", async () => await deps.browsers.remove()),
    "settings:browsers-copy": guarded("browsers-copy", async (what) => {
      const { folder, browsers } = deps.browsers.view();
      const text = what === "folder" ? folder : browsers.find(({ id }) => id === what)?.extensions;
      if (text === undefined) return { copied: false };
      try {
        await deps.history.copy(text);
      } catch {
        return { copied: false };
      }
      return { copied: true };
    }),

    // M42 F3: `from` is where the page was, so the next start opens the window there.
    "settings:restart": guarded("restart", async (from) => {
      if (!deps.canRestart) {
        return { restarted: false, sentence: DEV_SERVER_RESTART };
      }
      rememberReopen(deps.store, from);
      deps.relaunch();
      return { restarted: true };
    }),

    // M35 (B5). The folder is main's; the page names nothing.
    "settings:open-data-folder": guarded("open-data-folder", async () => {
      deps.data.openFolder();
      return null;
    }),

    // The log, as it may leave the machine (core/logRedact.ts): keys, tokens, email addresses and the
    // user folder masked; the content parts left out unless `includeContent` is exactly true.
    "settings:export-log": guarded("export-log", async (options) => {
      const includeContent =
        typeof options === "object" && options !== null && (options as Record<string, unknown>)["includeContent"] === true;
      const path = await deps.data.chooseSavePath(exportFileName(deps.data.now()));
      if (path === null) return { saved: false, sentence: EXPORT_CANCELLED } satisfies ExportReply;
      const text = buildExport(deps.data.readLogs(), {
        includeContent,
        knownSecrets: deps.data.knownSecrets(),
        header: deps.data.exportHeader(),
      });
      try {
        deps.data.writeFile(path, text);
      } catch (error) {
        deps.log(`[settings] export log failed: ${describeFailure(error)}`);
        return { saved: false, sentence: EXPORT_FAILED } satisfies ExportReply;
      }
      deps.log(`[settings] exported the log (${includeContent ? "content included" : "content left out"})`);
      return { saved: true, sentence: `Saved the log as ${win32.basename(path)}.` } satisfies ExportReply;
    }),

    // Confirm (native, fixed text) → stop the agent's Chrome → clear web storage → no more starting with Windows → mark → restart.
    // The deleting itself happens at the next start, before anything opens (src/main/data/wipe.ts).
    // A step that fails is logged and the rest goes on: the wipe then SAYS what it could not delete.
    "settings:delete-all": guarded("delete-all", async () => {
      if (!(await deps.data.confirmDelete(DELETE_CONFIRM))) {
        return { started: false, sentence: DELETE_CANCELLED } satisfies DeleteReply;
      }
      deps.log("[settings] delete all my data: confirmed");
      try {
        deps.log(`[settings] agent Chrome before the wipe: ${await deps.data.stopAgentChrome()}`);
      } catch (error) {
        deps.log(`[settings] agent Chrome before the wipe: ${describeFailure(error)}`);
      }
      try {
        await deps.data.clearWebData();
      } catch (error) {
        deps.log(`[settings] clearing web storage failed: ${describeFailure(error)}`);
      }
      deps.loginItem.remove();
      deps.data.markWipe();
      if (deps.canRestart) {
        deps.relaunch();
        return { started: true, sentence: DELETE_STARTED } satisfies DeleteReply;
      }
      deps.data.quit();
      return { started: true, sentence: DELETE_DEV_SERVER } satisfies DeleteReply;
    }),

    // M38c. Confirm (native, fixed text) → the database → the log file → one line with counts
    // only, which is then the first line of the new log. If the database refuses, it rolled back:
    // nothing was deleted, so the log is left alone too and the sentence says nothing was.
    "settings:clear-history": guarded("clear-history", async () => {
      if (!(await deps.data.confirmClearHistory(CLEAR_HISTORY_CONFIRM))) {
        return { cleared: false, sentence: CLEAR_CANCELLED } satisfies ClearReply;
      }
      let cleared: Cleared;
      try {
        cleared = deps.data.clearHistory();
      } catch (error) {
        deps.log(`[settings] clear history failed: ${describeFailure(error)}`);
        return { cleared: false, sentence: CLEAR_FAILED } satisfies ClearReply;
      }
      const logGone = deps.data.clearLog();
      const notes = [
        ...(cleared.compacted ? [] : ["the file was not compacted"]),
        ...(logGone ? [] : ["the log file was not removed"]),
      ];
      deps.log(
        `[settings] cleared history: ${cleared.jobs} turns, ${cleared.rows} log rows${notes.length > 0 ? `; ${notes.join("; ")}` : ""}`,
      );
      return { cleared: true, sentence: clearedSentence(cleared.compacted, logGone) } satisfies ClearReply;
    }),

    // M35 (B7). The voice download: start (the page then polls status), cancel, and - after the
    // user installed the VC++ runtime - check the programs again. No URL or path crosses here.
    "settings:voice-start": guarded("voice-start", async () => {
      deps.log("[settings] voice download: started");
      void deps.voice.start().then((final) => deps.log(`[settings] voice download: ${final.state}`));
      return deps.voice.status() satisfies VoiceReply;
    }),

    "settings:voice-status": guarded("voice-status", async () => deps.voice.status() satisfies VoiceReply),

    "settings:voice-cancel": guarded("voice-cancel", async () => {
      deps.voice.cancel();
      deps.log("[settings] voice download: cancel asked");
      return deps.voice.status() satisfies VoiceReply;
    }),

    "settings:voice-check": guarded("voice-check", async () => {
      const state = await deps.voice.checkAgain();
      deps.log(`[settings] voice check again: ${state.state}`);
      return state satisfies VoiceReply;
    }),

    // M39g. Where to open: the target a "Set up" button or the first run left, once.
    "settings:take-target": guarded("take-target", async () => deps.navigation.take()),

    // M39g. A page of the History page: the search as the box holds it, and the page before a
    // time. A `before` that is not a time reads nothing. Entries waiting out their Undo are left
    // out, so reading again never brings one back.
    "settings:history-page": guarded("history-page", async (query, before) => {
      const asked = readHistoryBefore(before);
      if (!asked.ok) return [];
      return deps.history.page({ before: asked.before, query: readHistoryQuery(query), hidden: deps.deletes.hidden() });
    }),

    // Delete one: checked NOW by Clear history's rule, so a kept entry is refused at once, with
    // nothing hidden; otherwise it waits out the Undo, and the commit checks the rule again.
    "settings:history-delete": guarded("history-delete", async (id) => {
      if (!isEntryId(id)) return null;
      const verdict = deps.history.check(id);
      if (verdict !== "ok") {
        return { deleted: false, sentence: verdict === "kept" ? HISTORY_KEPT : HISTORY_GONE } satisfies HistoryDeleteReply;
      }
      deps.deletes.schedule(id);
      return { deleted: true } satisfies HistoryDeleteReply;
    }),

    "settings:history-undo": guarded("history-undo", async (id) => {
      if (!isEntryId(id)) return null;
      return { restored: deps.deletes.undo(id) };
    }),

    // The answer as it was shown, read from the store by id. Nothing for an entry with no answer,
    // or one whose delete is waiting.
    "settings:history-copy": guarded("history-copy", async (id) => {
      if (!isEntryId(id) || deps.deletes.hidden().has(id)) return { copied: false } satisfies HistoryCopyReply;
      const entry = deps.history.entry(id);
      if (entry === null || entry.result === null) return { copied: false } satisfies HistoryCopyReply;
      try {
        await deps.history.copy(entry.result);
      } catch {
        deps.log("[settings] the clipboard could not be written: nothing was copied");
        return { copied: false } satisfies HistoryCopyReply;
      }
      deps.log("[settings] copied a history answer");
      return { copied: true } satisfies HistoryCopyReply;
    }),

    // The island opens with the instruction in its box. Nothing runs until Enter.
    "settings:history-ask-again": guarded("history-ask-again", async (id) => {
      if (!isEntryId(id) || deps.deletes.hidden().has(id)) return { opened: false };
      const entry = deps.history.entry(id);
      if (entry === null) return { opened: false };
      deps.history.askAgain(entry.instruction);
      deps.log("[settings] ask again: the island opened with an earlier instruction");
      return { opened: true };
    }),

    // M47e. The Routines page. A routine is named by id; an edit's words and schedule are checked where they are used.
    "settings:routines": guarded("routines", async () => deps.routines()?.list() ?? null),
    "settings:routine-run": guarded("routine-run", async (id) => (isEntryId(id) ? (deps.routines()?.runNow(id) ?? null) : null)),
    "settings:routine-pause": guarded("routine-pause", async (id, paused) =>
      isEntryId(id) && typeof paused === "boolean" ? (deps.routines()?.setPaused(id, paused) ?? null) : null,
    ),
    "settings:routine-edit": guarded("routine-edit", async (id, given) => {
      if (!isEntryId(id) || typeof given !== "object" || given === null) return null;
      const { what, when } = given as Record<string, unknown>;
      return (await deps.routines()?.edit(id, { what, when })) ?? null;
    }),
    "settings:routine-delete": guarded("routine-delete", async (id) => (isEntryId(id) ? (deps.routines()?.delete(id) ?? null) : null)),
    "settings:routine-undo": guarded("routine-undo", async (id) =>
      isEntryId(id) ? { restored: deps.routines()?.undo(id) ?? false } : null,
    ),

    // M39g. A link in a History answer: opened only when it is one the island would open
    // (core/resultLinks.ts), checked again here; anything else is ignored.
    "settings:open-link": guarded("open-link", async (url) => {
      if (!isAllowedResultLink(url)) return null;
      deps.openExternal(url);
      return null;
    }),

    "settings:help": guarded("help", async (id) => {
      if (typeof id !== "string" || !Object.hasOwn(HELP_URLS, id)) return null;
      deps.openExternal(HELP_URLS[id as HelpId]);
      return null;
    }),
  };
}

// Can this run relaunch itself? The installed app can, and so can a build started from source with
// `electron .`. Under `npm run dev` it cannot: electron-vite owns that process, and a relaunched
// copy would be cut off from the dev server it loads its pages from.
export function canRelaunch(options: { packaged: boolean; devServerUrl: string | undefined }): boolean {
  return options.packaged || (options.devServerUrl ?? "").trim() === "";
}

export const DEV_SERVER_RESTART = "Running under the dev server: stop npm run dev and start it again to apply.";

// First run: the app cannot plan without an OpenAI key (the only required setting).
export function firstRun(config: Config): boolean {
  return (config["LLM_PROVIDER"] ?? "openai") === "openai" && !present(config["OPENAI_API_KEY"]);
}

// M37b. Why Realtime cannot be the voice with these settings, or null when it can. A sentence for
// the Settings window: never the key, and an unknown model is named, not thrown.
function realtimeUnavailable(config: Config): string | null {
  try {
    const availability = realtimeAvailability(config);
    return availability.available ? null : `${availability.reason}, so every press is heard on this computer.`;
  } catch (error) {
    return error instanceof Error ? error.message : "OpenAI Realtime is not set up.";
  }
}
