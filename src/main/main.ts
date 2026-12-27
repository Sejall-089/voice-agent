import "./loadEnv.ts"; // FIRST: `.env`, from source only (M35)
import { join } from "node:path";
import * as nodeFs from "node:fs";
import { readFileSync } from "node:fs";
import { release, tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell as electronShell,
} from "electron";
import { SECRET_KEYS, resolveConfig, retiredNotes, type Config, type Resolved } from "../core/config.ts";
import { agentEndpoint, fixedEndpoint, type ChromeEndpoint } from "../core/browser/chromeEndpoint.ts";
import { chromeProfileDir, chromeSource, chromeVerified } from "../core/browser/chromeHelper.ts";
import { hearMyNames, includeClipboard, privateDictation, readStoredSettings, seeScreen, sendWhileSpeaking, tidyDictation, voiceMode, SavedSecrets } from "../core/secrets.ts";
import { electronSecretBox } from "./secretBox.ts";
import { CONNECTOR_NAMES, offlineHint, pressVocabulary } from "../core/vocabulary.ts";
import { BUILT_IN_APPS } from "../core/apps.ts";
import { RealtimeDictationTranscriber } from "../core/llm/realtime/RealtimeDictationTranscriber.ts";
import { dismissedWhileRecording, forwardVoiceChunk, typedOverRecording } from "../core/llm/realtime/streamRouting.ts";
import { grabScreen } from "./screen/ScreenGrabber.ts";
import { keepOutOfCaptures } from "./contentProtection.ts";
import { notSetUpSentence, slackConfigured, type Feature } from "../core/setup.ts";
import { WindowsShell } from "./shell/WindowsShell.ts";
import {
  BUILT_IN_CATALOG,
  createAppLauncher,
  parseExtraApps,
  spawnDetached,
} from "./shell/appLaunch.ts";
import { VoiceSession } from "./shell/VoiceSession.ts";
import { DictationSession } from "./shell/DictationSession.ts";
import { WindowsInputInjector } from "./shell/WindowsInputInjector.ts";
import { combineInstructionBusy, createOnDictateHotkey, dictationRelease, onCopyDictation } from "./dictate.ts";
import { onSettingsGear, onSetupButton } from "./settingsGear.ts";
import { IslandPlacement } from "./islandPlacement.ts";
import { ISLAND_START, islandWindow } from "../core/island.ts";
import { createJobRunner } from "./jobs/JobRunner.ts";
import { createConnectingNotice } from "./jobs/connectingNotice.ts";
import { createStartingSomethingElse } from "./jobs/startingSomethingElse.ts";
import { createOverLimit } from "./overLimit.ts";
import { Updates } from "./updates.ts";
import { createElectronUpdater, windowsAllowsNotices } from "./electronUpdater.ts";
import { limitReachedSentence, SpendLedger } from "../core/spend.ts";
import type { JobPlannerParts } from "./jobs/JobRunner.ts";
import type { TaskSetup } from "../core/task/engine.ts";
import { TASKS_NEED_OPENAI, type TaskOff } from "../core/task/meta.ts";
import { startedInVoiceAgent } from "../core/task/targets.ts";
import { createTaskSetup } from "./task/taskSetup.ts";
import { PortBrowser } from "../core/browser/PortBrowser.ts";
import { Browsers } from "./browser/Browsers.ts";
import { BrowserSetup, comesWith } from "./browser/BrowserSetup.ts";
import { PillWindow } from "./pill/PillWindow.ts";
import { ConfirmWindow, type ConfirmWindowOptions } from "./confirm/ConfirmWindow.ts";
import { PillController } from "./pill/PillController.ts";
import { WindowsPointerWatcher } from "./shell/WindowsPointerWatcher.ts";
import { SharedPointerPresses } from "./shell/sharedPresses.ts";
import { WindowsKeyWatcher } from "./shell/WindowsKeyWatcher.ts";
import { HoldToTalk } from "../core/holdToTalk.ts";
import { JobManager } from "../core/jobs/JobManager.ts";
import { SqliteJobStore } from "../core/jobs/JobStore.ts";
import { isPointInRect, JOBS_NOTCH_START } from "../core/jobs/pill.ts";
import { SqliteSettings } from "../core/settings.ts";
import { InMemorySpeechStore } from "../core/speechStore.ts";
import { createOnInstructionHotkey, createOnIslandInstruction } from "./instructionHotkey.ts";
import { claimSingleInstance } from "./singleInstance.ts";
import { parseLaunchOptions } from "./launchOptions.ts";
import { createRoutineJobs } from "./jobs/JobRunner.ts";
import { buildRoutinePlanner } from "./routines/routinePlanner.ts";
import { Routines } from "./routines/routineKeeper.ts";
import type { RoutineSurfaces } from "./routines/routinePlanner.ts";
import { LoginItem, restartArgs } from "./loginItem.ts";
import { RoutineRunner } from "./routines/RoutineRunner.ts";
import { routineDeletes, RoutinesPage } from "./routines/routinesPage.ts";
import { SqliteRoutineStore } from "../core/routines/RoutineStore.ts";
import { createSettingsWindow, registerSettingsIpc } from "./settings/electronSettingsWindow.ts";
import { createFileLog, logUnhandledRejections, teeConsole } from "./log/fileLog.ts";
import { markWipe, runPendingWipe, wipeSentence } from "./data/wipe.ts";
import { parseSmokeArg } from "./smoke/smokeReport.ts";
import { VoiceDownloader, readSpeechDefaults } from "./speech/VoiceDownloader.ts";
import { runSmokeMode } from "./smoke/smokeMode.ts";
import { AppRecovery } from "./recovery/AppRecovery.ts";
import { CrashReporter, postCrash } from "./recovery/CrashReporter.ts";
import { CrashStore } from "./recovery/CrashStore.ts";
import { PageGuard, PONG, processAlive, type PageGuardHooks } from "./recovery/PageGuard.ts";
import { RevivingKeyWatch, RevivingPointerWatch } from "./recovery/revive.ts";
import { describeFailure } from "./runInstruction.ts";
import type { CrashPart } from "../core/crashReport.ts";
import { canRelaunch, createSettingsIpc, firstRun } from "./settings/settingsHandlers.ts";
import { createSettingsChecks } from "./settings/settingsChecks.ts";
import { ChromeLauncher } from "./chrome/ChromeLauncher.ts";
import { captureContext, Planner } from "../core/planner.ts";
import { buildRegistry } from "../core/registry.ts";
import { loadConnectorTools, type LoadedConnectors } from "../core/mcp/load.ts";
import type { ConnectorDef } from "../core/mcp/types.ts";
import { bearerHttpTransport } from "../core/mcp/transport.ts";
import { SdkMcpConnection } from "../core/mcp/SdkConnection.ts";
import { ownKeys } from "../core/credentials.ts";
import { createLLMClient, modelSettingsFor, taskModelFor, webSearchFor } from "../core/llm/factory.ts";
import { describeModelSettings } from "../core/llm/modelSettings.ts";
import { createUsageLog } from "../core/llm/usage.ts";
import { createDatabase } from "../core/memory/db.ts";
import { clearHistory, deleteHistoryEntry, historyDeleteCheck } from "../core/memory/clearHistory.ts";
import { historyPage } from "../core/history.ts";
import { hotkeyRows, type HotkeyRow } from "../core/hotkeyLabel.ts";
import { setupStep } from "../core/firstSetup.ts";
import { HotkeyPicker } from "./HotkeyPicker.ts";
import { FIRST_RUN_TARGET } from "../core/notch/look.ts";
import { takeReopen } from "../core/reopenAfterRestart.ts";
import { HistoryDeletes } from "./settings/historyDeletes.ts";
import type { UndoDeletes } from "./settings/undoDeletes.ts";
import { SqliteMemory } from "../core/memory/SqliteMemory.ts";
import { SlackSender, webhookChannelWarning } from "../core/senders/SlackSender.ts";
import { SlackBotSender } from "../core/senders/SlackBotSender.ts";
import { SlackChannelDirectory } from "../core/senders/SlackChannelDirectory.ts";
import { selectSlackMode, slackModeLine, slackModeWarningText } from "../core/senders/slackMode.ts";
import { WhisperCppTranscriber } from "../core/transcribers/WhisperCppTranscriber.ts";
import { PiperSynthesizer } from "../core/synthesizers/PiperSynthesizer.ts";
import { SpeechSession } from "./shell/SpeechSession.ts";
import { SubmitMark } from "../core/timing.ts";
import { realtimeAvailability, describeVoice, type RealtimeAvailability } from "../core/llm/realtime/availability.ts";
import { RealtimePress, RealtimeSlot } from "../core/llm/realtime/press.ts";
import { RealtimeSession, CONNECT_TIMEOUT_MS } from "../core/llm/realtime/session.ts";
import { SPARE_WAIT_MS, SpareSession } from "../core/llm/realtime/spare.ts";
import { ConnectTiming } from "../core/llm/realtime/connectTiming.ts";
import type { RealtimeTransport } from "../core/llm/realtime/protocol.ts";
import { RealtimePlanningClient } from "../core/llm/realtime/RealtimePlanningClient.ts";
import { DICTATION_LOCAL_MISSING, RealtimeTranscriber } from "../core/llm/realtime/RealtimeTranscriber.ts";
import { openRealtime } from "./realtime/RealtimeConnection.ts";
import { ChromeGmail } from "../core/gmail/ChromeGmail.ts";
import { UnavailableGmail } from "../core/gmail/UnavailableGmail.ts";
import { ChromeNotion } from "../core/notion/ChromeNotion.ts";
import { UnavailableNotion } from "../core/notion/UnavailableNotion.ts";
import { GoogleCalendar } from "../core/calendar/GoogleCalendar.ts";
import { GmailInbox } from "../core/gmail/GmailInbox.ts";
import { UnavailableInbox } from "../core/gmail/UnavailableInbox.ts";
import { GoogleAuth } from "../core/google/GoogleAuth.ts";
import { GoogleSignIn } from "../core/google/GoogleSignIn.ts";
import { GOOGLE_SERVICE_IDS, googleClient, googleCredentials } from "../core/google/google.ts";
import { appGoogle, signInsPaused } from "./google/appGoogle.ts";
import { listenOnThisPc, randomToken, sha256Url } from "./google/loopback.ts";
import { UnavailableCalendar } from "../core/calendar/UnavailableCalendar.ts";
import { UnavailableWebSearch } from "../core/search/UnavailableWebSearch.ts";
import { FileDocumentReader, READABLE_EXTENSIONS } from "./files/readDocument.ts";
import { onChooseFile } from "./chooseFile.ts";
import { WindowsScreen } from "./screen/WindowsScreen.ts";
import { UnavailableScreen } from "../core/screen/UnavailableScreen.ts";
import { WindowsElements } from "./uia/WindowsElements.ts";
import { timedChooser, timedElements } from "./uia/timedPointing.ts";
import { ModelElementChooser } from "../core/screen/ModelElementChooser.ts";
import { UnavailableElements } from "../core/screen/UnavailableElements.ts";
import { UnavailableChooser } from "../core/screen/UnavailableChooser.ts";
import { flightStartFor } from "../core/screen/flight.ts";
import { InMemoryDraftStore } from "../core/draft.ts";
import type {
  GmailSurface,
  NotionSurface,
  Transcriber,
} from "../core/types.ts";

// ONE hotkey (M8). It opens the command bar AND starts listening, so you decide whether to speak or type
// *after* the bar is up rather than before. Enter submits either way. Which one: HotkeyPicker.ts.

// The SEPARATE dictation hotkey (M12) — deliberately not part of HotkeyPicker.ts's list and
// deliberately not Space-based, so the two negotiations can never collide with each other.
// Tap to start listening, press Enter to stop and type the transcript into whatever window
// currently has focus, in ANY app — see DictationSession.ts for why this is a two-phase
// begin()/finish() flow rather than the instruction bar's own toggle shape.
//
// Ctrl+M is tried first: a genuine 2-key combo, added after live use flagged the original
// 3-4 key fallbacks as too slow to reach for repeatedly. No conflict found in Chrome, VS
// Code, Word, or Excel — the one asterisk is it sits one letter from the instruction bar's
// own Ctrl+Alt+M fallback, which is a coincidence worth noting, not a technical clash.
//
// Ctrl+Alt+V and Alt+Shift+D were both considered and deliberately excluded, not merely
// deprioritized: Ctrl+Alt+V is Excel's Paste Special, and Alt+Shift+D is Word's insert-date
// field — real, common bindings in exactly the apps dictation is most likely used in, so
// neither belongs on this list even as a last resort. Ctrl+Alt+J is the third candidate: it
// has no default binding in Word/Excel, and in Chrome/VS Code it is unused (Chrome's own
// download/console shortcuts are Ctrl+J and Ctrl+Shift+J, one modifier short of this).
const DICTATE_HOTKEYS = [
  "CommandOrControl+M",
  "CommandOrControl+Shift+Alt+D",
  "CommandOrControl+Alt+D",
  "CommandOrControl+Alt+J",
];
let commandBar: BrowserWindow | null = null;
// Held at module scope so will-quit (below) can release the persistent host process —
// app.whenReady()'s own closure ends long before the app actually quits.
let inputInjector: WindowsInputInjector | null = null;
// Same reason as inputInjector: will-quit's closure is separate from whenReady()'s, so the
// warm Piper process (post-M14 cold-start fix) needs a module-scope handle to be released.
let speechEngine: PiperSynthesizer | null = null;
// And again for the pointing overlay (M15): a transparent always-on-top window that would
// otherwise outlive the app exactly as the input host and the Piper process both once did.
// How long the hotkey will wait for the foreground window to be read before giving up and
// opening the bar anyway. The read is a ~15ms round trip on a warm reader; this is the ceiling
// for a reader that is slow, restarting, or wedged, and it is deliberately short — a bar that
// takes a quarter-second to appear is a worse bug than a pointing question that has to be asked
// twice.
const SNAPSHOT_TIMEOUT_MS = 250;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    work,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("snapshot timed out")), ms),
    ),
  ]);
}

let screenSurface: WindowsScreen | null = null;
let elementsSurface: WindowsElements | null = null;
// M23. The status pill's window and the one-second timer behind it, for will-quit.
let statusPill: PillWindow<BrowserWindow> | null = null;
// M39e. The app's own confirm window; a question up at quit is a No.
let confirmWindowRef: ConfirmWindow<BrowserWindow, BrowserWindow> | null = null;
// M39g. The Voice Agent window's own questions (Clear history, Delete all my data), and the
// History deletes still waiting out their Undo: both settled at quit.
let settingsConfirmRef: ConfirmWindow<BrowserWindow, BrowserWindow | undefined> | null = null;
let historyDeletesRef: HistoryDeletes | null = null;
let routineDeletesRef: UndoDeletes | null = null;
// M27. Watches mouse presses while the pill's list is open; a PowerShell host, disposed at quit.
let pointerWatcher: RevivingPointerWatch | null = null;
// M45e. The bridge to her browsers, ended at quit.
let browsersRef: Browsers | null = null;
// M41d. The hold-to-talk key watcher: a persistent host like the pointer watcher, released at quit.
let keyWatcher: RevivingKeyWatch | null = null;
let holdToTalkRef: HoldToTalk | null = null;
let pillTimer: ReturnType<typeof setInterval> | null = null;

function createCommandBar(): BrowserWindow {
  // M38a: the island. The top centre of the primary display's WORK AREA (it carries the
  // display's origin, which matters when the primary display does not start at (0, 0)), at a
  // fixed size, as big as the notch can be (M41 F1); from then on the page reports what it draws
  // and IslandPlacement sets the window's outline to it (src/main/islandPlacement.ts). Until M38
  // this was a fixed 640x640 window centred on the screen, draggable by its card. The island is
  // anchored: not movable.
  const { workArea } = screen.getPrimaryDisplay();
  const start = islandWindow(workArea, ISLAND_START);

  const win = new BrowserWindow({
    ...start,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: join(__dirname, "../preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // The bar is hidden most of the time, and Chromium throttles timers and media in hidden
      // windows. Speech plays through this window whether or not it is on screen (M14).
      backgroundThrottling: false,
    },
  });

  // Hide instead of destroy when it loses focus, so the app keeps living in the
  // background waiting for the next hotkey press. The blur handler is wired in
  // app.whenReady() instead, because while a recording is live the bar is deliberately
  // unfocused and must NOT hide (the shell decides — see WindowsShell.shouldHideOnBlur).

  if (!app.isPackaged && process.env["ELECTRON_RENDERER_URL"]) {
    void win.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"));
  }

  return win;
}

// Chromium refuses to play audio that no user gesture asked for. Every utterance this app
// produces is triggered by a hotkey or by the planner finishing, never by a click inside the
// window, so without this the very first thing the app tries to say fails silently.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

// M23. One running instance: a second launch quits before it builds anything, and the first
// says it is already here. Claimed at module scope, before `whenReady`, so a second copy never
// opens the database the first is using. The decision is in singleInstance.ts and tested there.
// M35. `--data-dir` / `--ignore-env`, from source only (src/main/launchOptions.ts). The folder is
// set BEFORE the single-instance lock, which lives in it — so a throwaway run is its own instance
// and leaves the real app, and the real data, alone.
const launch = parseLaunchOptions(process.argv, app.isPackaged);
// M47c. The clock routines, their jobs and the jobs notch go by: the real one, unless a script moved it (--clock).
const appNow = (): number => Date.now() + launch.clockOffsetMs;
if (launch.dataDir !== null) {
  app.setPath("userData", launch.dataDir);
  console.log(`[main] data folder: ${launch.dataDir} (--data-dir)`);
}
if (launch.ignoreEnv) console.log("[main] --ignore-env: no .env, settings resolved as in the installed app");
// Settings resolve as the installed app's do when installed, or when asked to (--ignore-env).
const resolveAsInstalled = app.isPackaged || launch.ignoreEnv;

// M35 (B6). `--smoke-test[=<file>]`: check the install and exit, INSTEAD of starting the app
// (src/main/smoke/). No window, no hotkey, no single-instance lock — so it can run beside a running
// copy, which it must not disturb — and therefore none of what follows: no wipe, no file log.
const smoke = parseSmokeArg(process.argv);

let onSecondLaunch: (() => void) | null = null;
const isPrimaryInstance = smoke !== null ? false : claimSingleInstance(app, () => onSecondLaunch?.(), (line) => console.log(line));
if (smoke !== null) {
  // M42 live finding F6. Run beside the open app, the smoke test found Chromium's caches in the data
  // folder taken and printed "Unable to move the cache" and "Gpu Cache Creation failed": harmless, and
  // alarming. So its web cache goes to a folder of its own (one, reused), and it keeps no GPU shader
  // cache on disk: it has no window. Both are needed (measured beside a page holding the caches: 6
  // errors with the cache folder alone, 0 with both). NOT by moving `sessionData`: that also moves
  // `Local State`, which holds the key the saved keys are encrypted with, and every saved key then
  // read as unreadable (measured, M42 F6).
  app.commandLine.appendSwitch("disk-cache-dir", join(tmpdir(), "voice-agent-smoke-test"));
  app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
  void app.whenReady().then(() => runSmokeMode({ resultPath: smoke.resultPath, resolveAsInstalled }));
}

// M35 (B5). "Delete all my data", second half: if the last run marked the folder, delete the app's
// data NOW — before the log or the database opens anything in it (src/main/data/wipe.ts). Only the
// primary instance: a second launch must never wipe the folder the running copy is using.
// Synchronous, with a real wait between tries while Windows releases a just-stopped Chrome's files.
const userDataFolder = app.getPath("userData");
const wipeResult = isPrimaryInstance
  ? runPendingWipe(userDataFolder, nodeFs, { pause: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) })
  : null;
// The file log (src/main/log/fileLog.ts): from here on every console line is also written to
// <userData>/logs/voice-agent.log, keys masked. Only the primary instance writes it.
const fileLog = createFileLog({ userData: userDataFolder, fs: nodeFs, warn: console.warn.bind(console) });
// M42b. RECOVERING BY ITSELF, and crash reports. Everything that decides is in src/main/recovery/ and
// core/{recovery,crashReport}.ts, and tested there; here is only what it is wired to.
const crashStore = new CrashStore(userDataFolder, nodeFs);
// M42 (for SignPath): "Send crash reports" unticked in the installer. Applied before the reporter exists,
// so nothing can be sent first; until it is, the installer's file itself keeps reports off. The primary
// instance only: the smoke test and a second launch write nothing. Said once the log file is connected
// (teeConsole, below): a line printed before then never reaches it (installer-privacy-recon found that).
const installChoice = isPrimaryInstance ? crashStore.applyInstallChoice() : "none";
const crashReporter = new CrashReporter({
  store: crashStore,
  installed: app.isPackaged,
  environment: () => ({
    id: randomUUID().replaceAll("-", ""),
    app: app.getVersion(),
    electron: process.versions.electron ?? "",
    windows: release(),
  }),
  now: () => new Date(),
  post: postCrash,
  log: (line) => console.log(line),
});
const appRecovery = new AppRecovery({
  store: crashStore,
  now: Date.now,
  record: (error, recovered) => crashReporter.record({ kind: "app-error", error, recovered }),
  sendWaiting: () => crashReporter.sendWaiting(),
  relaunch: () => app.relaunch(),
  quit: () => app.quit(),
  exit: (code) => app.exit(code),
  say: (title, text) => dialog.showErrorBox(title, text),
  log: (line) => console.error(line),
});
// Under the dev server the app can't start itself again, and a developer wants Electron's own box.
const restartsItself = canRelaunch({ packaged: app.isPackaged, devServerUrl: process.env["ELECTRON_RENDERER_URL"] });
function onFatal(error: unknown): void {
  if (restartsItself) appRecovery.fatal(error);
  else console.error(`[main] error: ${describeFailure(error)}`);
}

const pageGuards: PageGuard[] = [];
function guardPage(win: BrowserWindow, part: CrashPart, hooks: Pick<PageGuardHooks, "name" | "onGone" | "onBack" | "onGaveUp">): void {
  const guard = new PageGuard(win, {
    ...hooks,
    report: ({ frozen, reason, recovered }) =>
      void crashReporter.report({ kind: frozen ? "page-frozen" : "page-gone", part, reason, recovered }),
    alive: processAlive,
    release: () => {
      keyWatcher?.release();
      pointerWatcher?.release();
    },
    log: (line) => console.log(line),
    now: Date.now,
  });
  pageGuards.push(guard);
  // Windows is signing out or shutting down, and ends the pages first.
  win.on("session-end", () => stopGuards());
  win.on("closed", () => pageGuards.splice(pageGuards.indexOf(guard), 1));
}
function stopGuards(): void {
  for (const guard of pageGuards) guard.stop();
}
// The notch and the jobs notch can't be done without: when their page won't come back, the app restarts.
class PageLostError extends Error {}

if (isPrimaryInstance) {
  teeConsole(fileLog);
  if (installChoice === "turned-off") console.log("[main] crash reports: turned off at install");
  if (installChoice === "kept-off") console.warn("[main] crash reports: off at install; the choice could not be saved yet, so the installer's note stays and keeps them off");
  logUnhandledRejections(
    process,
    (line) => console.error(line),
    (error) => void crashReporter.report({ kind: "unhandled-rejection", error, recovered: true }),
  );
  if (restartsItself) process.on("uncaughtException", onFatal);
  app.on("before-quit", () => {
    appRecovery.noteQuitting();
    stopGuards();
  });
  ipcMain.on(PONG, (event, number: unknown) => pageGuards.forEach((guard) => guard.answered(event.sender, number)));
  // Chromium's own helpers (graphics, audio, network): it starts them again itself.
  app.on("child-process-gone", (_event, details) => {
    if (details.reason === "clean-exit") return;
    console.log(`[recovery] Chromium's ${details.type} process went away (${details.reason})`);
    const part = details.type === "GPU" ? "gpu" : details.type === "Utility" ? "utility" : "other";
    void crashReporter.report({ kind: "process-gone", part, reason: details.reason, recovered: true });
  });
  console.log(`[main] Voice Agent ${app.getVersion()} starting${launch.dataDir !== null ? " (--data-dir)" : ""}`);
  if (wipeResult !== null) {
    const failed = wipeResult.failed.map((failure) => `${failure.name} (${failure.code})`).join(", ");
    console.log(`[main] delete all my data: deleted ${wipeResult.deleted.join(", ") || "nothing"}${failed ? `; NOT deleted: ${failed}` : ""}`);
  }
}

// Async since M42 F5: the saved keys are decrypted (awaited) before the configuration is resolved.
app.whenReady().then(async () => {
  if (!isPrimaryInstance) return;
  commandBar = createCommandBar();

  // M38a. The island's outline follows its page (M41 F1: the window itself never moves); a display
  // change re-places it.
  // M39b: the page reports the whole size it draws (width and height), and is answered once the
  // outline has it, so it can grow the outline before a shape grows (core/notch/shape.ts).
  // M39i (F5): it always stays at the top. While a pointing marker is up the page is told where
  // it is, and folds to one row rather than cover it; every fold and unfold is logged.
  const island = new IslandPlacement(commandBar, () => screen.getPrimaryDisplay().workArea, {
    onMarker: (marker) => {
      if (commandBar !== null && !commandBar.isDestroyed()) commandBar.webContents.send("commandbar:marker", marker);
    },
    onFold: (folded, covers) =>
      console.log(
        folded
          ? `[pointing] island folded to one row: its answer would cover the marker${covers ? " (one row still overlaps it)" : ""}`
          : "[pointing] island unfolded",
      ),
  });
  ipcMain.handle("commandbar:size", (event, size: unknown) =>
    island.onSize(event.sender === commandBar?.webContents, size),
  );
  screen.on("display-metrics-changed", () => island.reposition());

  // M15. The bar is an always-on-top window (M38: the island at the top centre), and `pointAt`
  // photographs the screen while it is open — so without this the app would hand the vision
  // model a picture of its own UI sitting on top of whatever the user was asking about.
  //
  // WDA_EXCLUDEFROMCAPTURE via Electron: the window stays visible to the person and vanishes
  // from capture APIs, including our own. scripts/screen-recon.mjs Q3 measured it at 98.4% of a
  // probe window captured unprotected and 0.0% protected, taking effect on the very next frame.
  // Set permanently rather than toggled around each capture, because a permanent setting has no
  // window in which it can be observed in the wrong state.
  //
  // M36 FINDING: that recon set it AFTER showing its probe. Set before a window's first show, as
  // this line did, Electron 33 silently drops it — the bar was in every capture until M36
  // (scripts/screen-talk-recon.cjs). `keepOutOfCaptures` sets it now and on every show.
  keepOutOfCaptures(commandBar);

  const shell = new WindowsShell(commandBar);
  guardPage(commandBar, "notch", {
    name: "the notch",
    onGone: () => shell.pageGone(),
    onBack: () => shell.pageBack(),
    onGaveUp: () => onFatal(new PageLostError("the notch's page would not come back")),
  });
  // M38 F6. A hidden bar is placed before each show: a scale change while it was hidden left it
  // off-centre (scripts/scale-recon.cjs).
  // Notepad-font F3: placeForShow also forgets a marker the island was keeping clear of, so every
  // show opens at the top centre.
  shell.attachPlacement(() => island.placeForShow());

  // M39e. THE APP'S OWN CONFIRM WINDOW, in place of Windows' message box. What the window is,
  // when it shows and which message counts as the answer are decided in confirm/ConfirmWindow.ts
  // and tested there against a fake window; what is left here is the electron calls.
  //
  // OWNED BY THE ISLAND (`parent`): an owned window stays above its owner, shown, hidden or raised
  // again, 9 of 9 points (scripts/own-confirm-recon.cjs). SANDBOXED with its own tiny preload,
  // never navigates and never opens another window, like the settings window.
  const islandWindow = commandBar;
  // The window, as both kinds of question make it (M39g: the Voice Agent window's too).
  const createConfirm = (options: ConfirmWindowOptions & { parent: BrowserWindow | undefined }): BrowserWindow => {
    const win = new BrowserWindow({
      ...options,
      // The page's own background, so nothing white flashes in dark mode before it paints.
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e2028" : "#ffffff",
      webPreferences: {
        preload: join(__dirname, "../preload/confirm.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    return win;
  };
  const loadConfirm = (win: BrowserWindow): Promise<void> =>
    !app.isPackaged && process.env["ELECTRON_RENDERER_URL"]
      ? win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}/confirm.html`)
      : win.loadFile(join(__dirname, "../renderer/confirm.html"));
  // Centred on the display under the pointer: where the person is looking.
  const confirmWorkArea = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const confirmWindow = new ConfirmWindow<BrowserWindow, BrowserWindow>({
    owner: () => islandWindow,
    create: createConfirm,
    load: loadConfirm,
    workArea: confirmWorkArea,
    // The pointer marker is cleared when a question opens (M39a change 3): it would otherwise sit
    // over the question, at the same always-on-top level.
    onOpen: () => screenSurface?.clearPointer(),
    // Fixed words only: never the question or the text.
    log: (line) => console.log(`[main] ${line}`),
  });
  confirmWindowRef = confirmWindow;
  shell.attachConfirmPresenter(confirmWindow);
  // From the confirm window's page, and only from it: ConfirmWindow checks the sender and the
  // nonce again, so a message from any other window is dropped there.
  // M35. The settings window, the Voice Agent window since M39g. A second launch (the Start-menu
  // entry, while this copy is already running) opens it — through M34 it only said "I'm already
  // running". Closing it commits every History delete still waiting out its Undo (required, and
  // tested through SettingsWindow: tests/settingsWindow.test.ts). HistoryDeletes is made further
  // down, with the database, hence the ref.
  const settingsWindow = createSettingsWindow({
    outDir: join(__dirname, ".."),
    commitDeletes: () => {
      historyDeletesRef?.commitAll();
      routineDeletesRef?.commitAll();
    },
    created: (win) =>
      guardPage(win, "settings", { name: "the Voice Agent window", onGaveUp: () => win.destroy() }),
  });
  onSecondLaunch = () => void settingsWindow.open();
  // M39g. Clear history and Delete all my data ask in the app's own confirm window (M39e), owned by
  // the Voice Agent window, with the fixed text from settingsHandlers.ts: Cancel first and the
  // default, Esc and a stray Enter both Cancel. The page can ask for it and never answer it.
  // Delete all is the one red question. A window that fails to show is a No: nothing is deleted.
  const settingsConfirm = new ConfirmWindow<BrowserWindow, BrowserWindow | undefined>({
    owner: () => settingsWindow.window() ?? undefined,
    create: createConfirm,
    load: loadConfirm,
    workArea: confirmWorkArea,
    log: (line) => console.log(`[settings] ${line}`),
  });
  settingsConfirmRef = settingsConfirm;
  const confirmInSettings = async (
    text: { message: string; detail: string; confirm: string },
    tone?: "danger",
  ): Promise<boolean> => {
    try {
      return await settingsConfirm.present({
        question: text.message,
        text: text.detail,
        approveLabel: text.confirm,
        service: "app",
        ...(tone === undefined ? {} : { tone }),
      });
    } catch {
      console.log("[settings] the confirm window failed to show: nothing was done");
      return false;
    }
  };
  // From a confirm window's page, and only from it: each ConfirmWindow checks the sender and the
  // nonce again, so a message from any other window, the other kind of question's included, is
  // dropped there.
  ipcMain.on("confirm:ready", (event, nonce: unknown, height: unknown) => {
    confirmWindow.ready(event.sender, nonce, height);
    settingsConfirm.ready(event.sender, nonce, height);
  });
  ipcMain.on("confirm:answer", (event, nonce: unknown, approved: unknown) => {
    confirmWindow.answer(event.sender, nonce, approved);
    settingsConfirm.answer(event.sender, nonce, approved);
  });

  // M35. THE CONFIGURATION, decided once, here, before anything reads it: the app's own saved
  // settings (keys encrypted with safeStorage — Windows DPAPI), with `.env` as the developer
  // override when running from source (src/main/loadEnv.ts, core/config.ts). Everything below
  // reads `config`, never process.env. The database is opened first because settings live in it.
  //
  // ONE database, three things in it: memory and the action log (SqliteMemory), the job
  // records, and the app's settings (M23). `createDatabase` also adds the columns M23 gave
  // `action_log` to a database from before it — guarded, additive, tested in tests/jobStore.test.ts.
  const db = createDatabase(join(app.getPath("userData"), "memory.db"));
  const settings = new SqliteSettings(db);
  // M42 F5: Electron 45's async calls (the synchronous ones are deprecated). Measured: the same format
  // both ways, so keys saved before read as they are.
  const savedSecrets = await SavedSecrets.load(settings, electronSecretBox(console.warn));
  const stored = readStoredSettings(settings, savedSecrets);
  for (const name of stored.unreadable) {
    console.warn(`[main] a saved ${name} could not be decrypted on this PC - enter it again in Settings`);
  }
  // M35 (B7): the downloaded voice pack's paths, the LOWEST layer — settings and .env still win.
  const speechPack = readSpeechDefaults(userDataFolder);
  // As the saved settings (and, from source, .env) give it at the moment it is asked.
  const resolveNow = (): Resolved =>
    resolveConfig({ packaged: resolveAsInstalled, env: process.env, stored: readStoredSettings(settings, savedSecrets).values, defaults: speechPack });
  const resolved = resolveNow();
  const { config } = resolved;
  for (const note of retiredNotes(resolved)) console.warn(`[main] ${note}`);
  // M35 (B5): the keys this run holds are masked in the log by value, not only by shape.
  const builtInGoogle = appGoogle();
  fileLog.setKnownSecrets([...SECRET_KEYS.map((key) => config[key] ?? ""), builtInGoogle?.secret ?? ""].filter((value) => value.trim() !== ""));

  // M18. APPS_EXTRA is read HERE, in composition — /core never touches process.env — and
  // handed to the shell as a built catalog. The shell already works without this (its default
  // launcher covers the built-ins), so this call only WIDENS what can be opened.
  //
  // Every malformed entry is printed. A config value that silently does nothing is
  // indistinguishable from the feature being broken, and `parseExtraApps` returns the problems
  // precisely so the decision of what to do with them is not buried in a parser. The parsing
  // and every rejection message are tested in tests/appLaunch.test.ts; what is left here is
  // three lines of wiring, which is all that belongs in this file (CLAUDE.md).
  const extraApps = parseExtraApps(config["APPS_EXTRA"]);
  for (const problem of extraApps.problems) console.log(`[main] ${problem}`);
  if (extraApps.entries.length > 0) {
    console.log(
      `[main] APPS_EXTRA added: ${extraApps.entries.map((entry) => entry.label).join(", ")}`,
    );
    shell.attachApps(
      createAppLauncher([...BUILT_IN_CATALOG, ...extraApps.entries], {
        spawn: spawnDetached,
        openExternal: (uri: string) => electronShell.openExternal(uri),
      }),
    );
  }

  // Voice capture runs in the renderer, so the window needs the media permission. Grant
  // ONLY that one — everything else stays denied by default.
  session.defaultSession.setPermissionRequestHandler(
    (_contents, permission, callback) => {
      callback(permission === "media");
    },
  );

  // Clicking away dismisses the bar. The shell decides (and cleans up the in-flight
  // capture); main.ts just forwards the event.
  commandBar.on("blur", () => shell.handleBlur());

  // Compose the core brain. The planner drives the loop; it only knows the interfaces,
  // never electron or the concrete LLM client directly.
  //
  // The DB path is decided HERE and injected — /core never asks electron where it lives.
  // Every model call's token counts and estimated cost, one console line each, with a running
  // total for this run (core/llm/usage.ts). Prices are data: llm-prices.json beside
  // connectors.json. Token counts and a model name only — never a prompt, a reply or the key.
  let priceText: string | null = null;
  try {
    priceText = readFileSync(join(app.getAppPath(), "llm-prices.json"), "utf8");
  } catch {
    // No file: calls are still logged, without a cost.
  }
  // Throws at startup on an unknown LLM_PROVIDER, or an unknown LLM_*_MODEL / _REASONING_EFFORT
  // (core/llm/modelSettings.ts) — never on the first instruction. Caught HERE and the app exits:
  // left uncaught, the throw was an unhandled rejection inside whenReady and the process stayed
  // alive with no window and no hotkey, which looks like a hang rather than a refusal.
  //
  // M35: also SHOWN, in a dialog — an installed app has no console, so a console line alone was
  // an app that silently never started.
  let llm: ReturnType<typeof createLLMClient>;
  // One usage log for every model call, chat and Realtime alike, so the session total is one.
  // M42d. And each call's estimate goes to the month's total (core/spend.ts), kept across restarts.
  const spend = new SpendLedger(settings, () => new Date(), (line) => console.log(line));
  const usageLog = createUsageLog(priceText, (line) => console.log(`[llm] ${line}`), (cost) => spend.add(cost));
  // M37b. Whether OpenAI Realtime can be the voice here (OpenAI and a key). Throws, like the
  // other model settings, on an LLM_REALTIME_MODEL or (M40) LLM_TRANSCRIBE_MODEL it does not know.
  let realtime: RealtimeAvailability;
  // Set where the connection kept ready is made, below.
  let dropSpare: (why: string) => void = () => undefined;
  // M42e. Where every OpenAI request gets its key and address.
  const credentials = ownKeys(config);
  try {
    llm = createLLMClient(config["LLM_PROVIDER"], usageLog, config, credentials);
    realtime = realtimeAvailability(config, credentials);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`[main] cannot start: ${reason}`);
    dialog.showErrorBox("Voice Agent can't start", reason);
    app.exit(1);
    return;
  }
  // M43a. Web search, on the chat client (never the per-press Realtime one). Each search sends OpenAI the
  // country and time zone Windows is set to (Sejal, 2026-12-16), and nothing more precise.
  const webSearch = webSearchFor(llm, () => ({
    country: app.getLocaleCountryCode() || null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
  }));
  const modelSettings = modelSettingsFor(config["LLM_PROVIDER"], config);
  if (modelSettings !== null) console.log(`[main] ${describeModelSettings(modelSettings)}`);
  const memory = new SqliteMemory(db);

  // M23. Every instruction is a job. The manager is built here, before anything can submit
  // one, and the first thing it does is relabel whatever was still live when the app last
  // stopped: `interrupted`, never resumed. No tool is reachable from this call.
  const jobStore = new SqliteJobStore(db);
  // M39g. Two things the Voice Agent window reads that are made further down: the hotkeys Windows
  // granted (registered after this IPC), and "Ask again", which is the hotkey's own handler.
  let hotkeyPickerRef: HotkeyPicker | null = null;
  let dictationHotkey: { granted: string | null; available: boolean } = { granted: null, available: false };
  const grantedHotkeys = (): HotkeyRow[] =>
    hotkeyRows({
      instruction: hotkeyPickerRef?.current() ?? null,
      dictation: dictationHotkey.granted,
      dictationAvailable: dictationHotkey.available,
    });
  let askAgainRef: ((instruction: string) => void) | null = null;
  // M42f. Dictation, made further down: an update waits for it.
  let dictationRef: DictationSession | null = null;
  // M39g. The History page's deletes wait out their Undo here, and commit when the Voice Agent
  // window closes or the app quits (src/main/settings/historyDeletes.ts). The rule of what may be
  // deleted is Clear history's, checked again at the commit (core/memory/clearHistory.ts).
  let routinesPage: RoutinesPage | null = null;
  const historyDeletes = new HistoryDeletes({
    commit: (id) => deleteHistoryEntry(db, id, Date.now()),
    log: (line) => console.log(line),
  });
  historyDeletesRef = historyDeletes;
  const jobs = new JobManager({
    store: jobStore,
    now: appNow,
    foregroundFree: () => shell.isForegroundFree(),
  });
  // M25: Escape cancels the job that has the bar if it has not acted yet, else detaches it
  // (JobManager.escapeAttached — the rule and its tests live there, not here).
  shell.attachEscapeJob(() => void jobs.escapeAttached());
  // M25: an outside click on a bar whose job is still working moves that job to the pill.
  // `detachAttached` does nothing with no job working, and refuses one holding the foreground.
  shell.attachFocusLeft(() => void jobs.detachAttached("outside-click"));
  const interruptedJobs = jobs.restore();
  if (interruptedJobs > 0) {
    console.log(
      `[main] ${interruptedJobs} job(s) were still running when the app last stopped - marked interrupted, not resumed`,
    );
  }
  seedIfEmpty(memory);
  // Secrets are read HERE, in composition — /core never touches process.env. Never log the URL.
  // SLACK_WEBHOOK_CHANNEL is optional and is only a label: the channel that webhook was created
  // for. A webhook ignores the channel it is asked to post to, so this is what lets the confirm
  // dialog and the result name where a message really goes.
  //
  // M22. A bot token, when there is one, replaces the webhook: it posts to the channel asked
  // for. Which mode, and the startup lines, are decided and worded in core/senders/slackMode.ts
  // (tested there); the lines name variables only, never a value. ONE directory serves the bot
  // sender now and, from M22 prompt 4, the planner's checks before a dialog — one cached list.
  const slackMode = selectSlackMode(config);
  for (const warning of slackMode.warnings) console.warn(`[main] ${slackModeWarningText(warning)}`);
  console.log(
    `[main] ${slackModeLine(slackMode, (config["SLACK_WEBHOOK_URL"]?.trim() ?? "").length > 0)}`,
  );
  const slackDirectory =
    slackMode.mode === "bot"
      ? new SlackChannelDirectory({
          token: slackMode.token,
          fetchFn: (url, init) => fetch(url, init),
          now: Date.now,
        })
      : null;
  const slackBotSender =
    slackMode.mode === "bot" && slackDirectory !== null
      ? new SlackBotSender({
          token: slackMode.token,
          directory: slackDirectory,
          fetchFn: (url, init) => fetch(url, init),
        })
      : null;
  const sender = slackBotSender ?? new SlackSender(
    config["SLACK_WEBHOOK_URL"],
    config["SLACK_WEBHOOK_CHANNEL"],
  );
  // Once, at startup: a label that is present but blank was almost certainly an unquoted
  // `#social`, which dotenv read as a comment. The wording and the rule are tested where they
  // live (core/senders/SlackSender.ts); this is only the print.
  const channelWarning = webhookChannelWarning(config["SLACK_WEBHOOK_CHANNEL"]);
  if (channelWarning !== null) console.warn(`[main] ${channelWarning}`);
  // M10/M11: browser-backed tools are only on the menu when there is a Chrome to drive. A
  // capability the app cannot exercise is never offered to the model in the first place. Both
  // currently gate on the same CHROME_DEBUG_URL — one debug Chrome, two app surfaces in it.
  const chromeProfile = chromeProfileDir(app.getPath("userData"));
  // One launcher for the whole run: the Settings buttons and every Gmail/Notion use share what it
  // has confirmed about the agent's Chrome.
  const chromeLauncher = new ChromeLauncher(chromeProfile, settings);
  const chromeEndpoint = createChromeEndpoint(config, chromeVerified(settings), chromeLauncher);
  const gmail = createGmail(chromeEndpoint);
  // M45e. Her own browsers, through the Voice Agent extension. Nothing is started unless she added it in Settings.
  const forBrowsers = comesWith({ packaged: app.isPackaged, resources: process.resourcesPath, appPath: app.getAppPath() });
  const browsers = new Browsers({
    setup: new BrowserSetup({ ...forBrowsers, folder: join(userDataFolder, "browser") }),
    version: (JSON.parse(nodeFs.readFileSync(join(forBrowsers.extension, "manifest.json"), "utf8")) as { version: string }).version,
    folders: [process.env["ProgramFiles"], process.env["ProgramFiles(x86)"], process.env["LOCALAPPDATA"]],
    exists: (path) => nodeFs.existsSync(path),
    log: (line) => console.log(line),
    now: Date.now,
  });
  browsersRef = browsers;
  void browsers.start();
  const notion = createNotion(chromeEndpoint);
  // M13: same idea, a different gate — not a browser to drive but a connected Google account.
  // The check is synchronous and offline (is there a sign-in?), so nothing on the network
  // decides what the model is offered.
    const googleAtStart = { ...resolved, client: googleClient(config, builtInGoogle), store: settings };
  const google = new GoogleSignIn({
    offered: GOOGLE_SERVICE_IDS,
    onMenu: GOOGLE_SERVICE_IDS.filter((id) => googleCredentials(id, googleAtStart) !== null),
    resolve: resolveNow,
    client: (now) => googleClient(now, builtInGoogle),
    store: settings,
    save: (changes) => savedSecrets.save(changes),
    listen: listenOnThisPc,
    open: (url) => electronShell.openExternal(url),
    fetchFn: (url, init) => fetch(url, init),
    paused: () => signInsPaused(),
    random: randomToken,
    sha256: sha256Url,
    after: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    log: (line) => console.log(line),
  });
  const calendar =
    google.credentials("calendar") === null ? null : new GoogleCalendar({ auth: new GoogleAuth({ credentials: () => google.credentials("calendar"), onEnded: (token) => google.endedAtGoogle("calendar", token) }) });
  // M47 part 2. Her inbox, a sign-in of its own.
  const inbox =
    google.credentials("email") === null ? null : new GmailInbox({ auth: new GoogleAuth({ service: "email", credentials: () => google.credentials("email"), onEnded: (token) => google.endedAtGoogle("email", token) }) });
  // M14: same gate shape again — a capability the app cannot exercise is never offered.
  const synthesizer = createSynthesizer(config);
  speechEngine = synthesizer;
  // M37b fix (Sejal's live H1): load the voice now, not on the first reply, which waited 3.46 s
  // for it. Not awaited: startup goes on, and a reply that comes first queues behind it.
  if (synthesizer !== null) {
    void synthesizer.warmUp().then((took) => {
      console.log(took === null ? "[speech] voice not warmed; the first reply will start it" : `[speech] voice warmed in ${took} ms`);
    });
  }
  // M16. POINTING is now its own opt-in, separate from VISION.
  //
  // The two are no longer the same capability. Vision photographed the screen and sent the
  // picture; pointing reads one window's control NAMES and sends those. That is a materially
  // smaller disclosure, but it is still reading the contents of whatever the user was last
  // looking at, so it keeps a flag of its own rather than inheriting one — the same reasoning
  // that gave vision a flag instead of keying off an API key that was already present.
  const pointing = config["POINTING_ENABLED"] === "1";
  // Snapshot taken by the instruction hotkey before the bar takes focus (M16.9); null until
  // then, which the host reads as "whatever is in the foreground".
  let pointTarget: number | null = null;
  // M44 F11. The windows on screen passed over at the hotkey (all ours): a task refuses when the Voice Agent window
  // was among them.
  let passedAtHotkey: readonly number[] = [];
  // M44 F11 and F13: one judge, read by the task (refused) and by the app's name the planner is told ("Voice Agent").
  const voiceAgentWasInFront = (): boolean => {
    const voiceAgent = settingsWindow.window();
    return startedInVoiceAgent(passedAtHotkey, voiceAgent === null || voiceAgent.isDestroyed() ? null : handleOf(voiceAgent));
  };

  const handleOf = (w: BrowserWindow): number => {
    try {
      return Number(w.getNativeWindowHandle().readBigUInt64LE(0));
    } catch {
      return 0;
    }
  };
  const elements = pointing
    ? new WindowsElements({
        target: () => pointTarget,
        // Our own windows, so `verifyTarget` can tell "the bar has focus, as expected" from
        // "the user switched to a third application". Read live rather than captured: the
        // overlay window is created lazily, so a list taken at startup would miss it.
        ownWindows: () => BrowserWindow.getAllWindows().map(handleOf),
        // M39 live pass 2: the Voice Agent window is ours, but a person opens it; focus there
        // means they moved away from the window that was read (uia/stillCurrent.ts).
        userWindows: () => {
          const voiceAgent = settingsWindow.window();
          return voiceAgent === null || voiceAgent.isDestroyed() ? [] : [handleOf(voiceAgent)];
        },
        voiceAgentInFront: voiceAgentWasInFront,
      })
    : null;
  elementsSurface = elements;

  // The chooser rides the planner's own LLM — no second provider, no second key (M16.5).
  const chooser = pointing ? new ModelElementChooser({ llm }) : null;

  // The screen surface is now purely the overlay plus the display lookup — it stopped taking
  // pictures at M16.10, so it is built exactly when pointing is on and never otherwise.
  // M39i: before the marker is drawn the island is told where it will be, and folds if it covers it.
  const screenSurfaceOrNull = pointing
    ? new WindowsScreen({
        // M39e: a marker shown while a question is up is put behind the question again.
        afterShow: () => confirmWindow.raise(),
        // M39f: the cursor flies from the island, wherever it is once it has moved clear; the
        // island's answer gets the pointer's blue dot while it is drawn.
        flightStart: (display) =>
          // M41 F1: from what is drawn, not from the window, which is larger and mostly not there.
          flightStartFor(islandWindow.isVisible() ? island.drawnBounds() : null, display),
        onPointing: (on) => shell.showPointing(on),
        // M39i: the marker went, drawn or not: the island may unfold.
        onCleared: () => island.markerGone(),
        log: (line) => console.log(line),
        // M39 live pass 2 (P7): asked again as the marker is about to draw, 2–3 s after pointAt's
        // own check. `elements` exists whenever pointing is on, which is when this is built.
        stillCurrent: async () => (elements === null ? false : (await elements.verifyTarget()).stillCurrent),
        beforePoint: (footprint) => {
          const told = island.avoid(footprint);
          // Never the target's name or the answer: whether the island was told, whether it covers
          // the marker as it stands, and the area the marker draws.
          console.log(
            `[pointing] island ${!told.told ? "hidden, not told" : told.covers ? "at the top, over the marker: it folds" : "at the top, clear of the marker"} ` +
              `(marker area ${Math.round(footprint.x)},${Math.round(footprint.y)} ` +
              `${Math.round(footprint.width)}x${Math.round(footprint.height)})`,
          );
        },
      })
    : null;
  screenSurface = screenSurfaceOrNull;
  if (screenSurfaceOrNull) {
    shell.attachPointer(
      () => screenSurfaceOrNull.clearPointer(),
      // M39f: the answer shown and each sentence said, for a marker waiting to fly.
      (event) => screenSurfaceOrNull.cue(event),
    );
  }
  // M16.9. Before the bar steals focus, remember which window the user is looking at.
  if (elements) {
    // PRE-WARMED AT STARTUP (M16.11). The reader spawns PowerShell and compiles a P/Invoke on
    // first use — ~918ms measured. That cost used to land on the first hotkey press, where it
    // was the difference between reading the user's window and reading our own bar. Paying it
    // here, once, at launch, makes the snapshot below a ~15ms round trip.
    void elements.probe().catch(() => {
      // Nothing to do: a reader that cannot start will say so when a question is actually asked.
    });

    shell.attachTargetSnapshot(async () => {
      // AWAITED by the hotkey, so it is bounded here rather than left to run late. The bar must
      // appear promptly whatever the reader is doing; a snapshot that has not answered within
      // SNAPSHOT_TIMEOUT_MS is abandoned and the target left null.
      pointTarget = null;
      passedAtHotkey = [];
      try {
        const snapshot = await withTimeout(elements.snapshotForegroundWithFront(), SNAPSHOT_TIMEOUT_MS);
        pointTarget = snapshot.target;
        passedAtHotkey = snapshot.passed;
      } catch {
        // Degrades to "whatever is in front when the question is asked". Still wrong if the bar
        // has focus by then — which is why WindowsElements refuses to return one of our own
        // windows as the target at all.
      }
    });
  }
  // M36. A picture of the screen the pointer is on, started at the hotkey (instructionHotkey.ts
  // step 7a) and only while "Let it see my screen when I ask" is on — read at each press.
  // Independent of pointing: a question about the screen needs no control list.
  shell.attachScreenCapture(() => seeScreen(settings), grabScreen);
  // Filled in just below, once the menu exists: the namespaced (`app__tool`) names.
  const connectorToolNames = new Set<string>();
  // M35. Each feature that is not set up stays on the menu with its fixed sentence (core/setup.ts);
  // the planner refuses a plan naming it before anything runs. A configured feature is unchanged.
  const connectorTools = createConnectorTools(
    createConnectingNotice({
      attachedTool: () => jobs.attachedTool(),
      isConnectorTool: (name) => connectorToolNames.has(name),
      narrate: (line) => shell.narrate(line),
    }),
    config,
    (def) => notSetUpSentence(def.id as Feature),
  );
  // M43c. One reader for the app; it holds nothing between reads (pdfjs is loaded on first use).
  const documents = new FileDocumentReader();
  const tools = buildRegistry({
    gmail: gmail !== null,
    notion: notion !== null,
    calendar: calendar !== null,
    email: inbox !== null,
    speech: synthesizer !== null,
    // Both halves, or neither: something to READ the window with and something to ASK.
    pointing: elements !== null && chooser !== null && screenSurfaceOrNull !== null,
    // M19. Decided by connectors.json and .env alone - building these opens no connection.
    // The shell's existing status line (`narrate`, the one `caution` narrations use) is where
    // "Connecting to GitHub…" goes while a connection is being opened. A first connection is
    // the one wait in a connector call that can be long, and it happens before any dialog.
    //
    // M23: only when the job that HAS THE BAR is the one on a connector tool. A connection is
    // shared, and its "Connecting…" line is said by the connection, not by a job — so without
    // this a detached job opening Linear would write into the bar the user is typing in.
    connectors: connectorTools.tools,
    connectorStubs: connectorTools.stubs,
    // M23. There are job records to report on, so `jobStatus` is on the menu.
    jobs: true,
    routines: true,
    // M43a. On the menu as itself with OpenAI, as a stub saying so with another provider.
    webSearch: webSearch !== null,
    notSetUp: {
      ...(gmail === null ? { gmail: notSetUpSentence("gmail") } : {}),
      ...(notion === null ? { notion: notSetUpSentence("notion") } : {}),
      ...(calendar === null ? { calendar: notSetUpSentence("calendar") } : {}),
      ...(inbox === null ? { email: notSetUpSentence("email") } : {}),
      ...(pointing ? {} : { pointing: notSetUpSentence("pointing") }),
      ...(slackConfigured(config) ? {} : { slack: notSetUpSentence("slack") }),
    },
  });
  const stubbed = tools.filter((tool) => tool.notSetUp !== undefined).map((tool) => tool.name);
  if (stubbed.length > 0) console.log(`[main] not set up (on the menu, refused with a setup sentence): ${stubbed.join(", ")}`);

  // M35. The settings window's IPC: answered only for that window, and nothing it sends back
  // holds a key (src/main/settings/settingsHandlers.ts). What it saves applies on the next start,
  // except the clipboard toggle, which `captureContext` reads per instruction.
  const voiceDownloader = new VoiceDownloader({ userData: userDataFolder, activeAtStartup: Object.keys(speechPack).length > 0 });
  const jobsUnderWay = (): boolean =>
    jobs.list().some((job) => job.state === "queued" || job.state === "running" || job.state === "needs-you");
  // M42f. Looked for, downloaded and offered in updates.ts; installed only by its button or by Quit.
  const updates = new Updates({
    updater: app.isPackaged ? createElectronUpdater() : null,
    version: app.getVersion(),
    store: settings,
    now: Date.now,
    every: (ms, run) => void setInterval(run, ms),
    busy: () =>
      jobsUnderWay() ||
      shell.isInUse() ||
      (dictationRef?.getState() ?? "idle") !== "idle",
    routineWaiting: () => jobs.views().some((job) => job.routineId != null && job.state === "needs-you"),
    mayInterrupt: () => !shell.isUp() && !shell.isSpeaking() && setupStep(settings, firstRun(config)) === null,
    windowsAllows: windowsAllowsNotices,
    notify: (sentence, look) => shell.showResult(sentence, look),
    log: (line) => console.log(line),
  });
  updates.start();
  ipcMain.on("commandbar:restart-to-update", (event) => {
    if (event.sender !== commandBar?.webContents) return;
    const reply = updates.restart();
    if (!reply.restarting) shell.showResult(reply.sentence, { kind: "cantDo" });
  });

  // M47f. Starting with Windows. The entry's name is the package's, which build/installer.nsh takes away at an uninstall.
  const loginItem = new LoginItem({ app, name: app.getName(), exe: process.execPath, packaged: app.isPackaged, store: settings, log: (line) => console.log(line) });
  loginItem.onStart({ firstRun: firstRun(config), wiped: wipeResult !== null });
  registerSettingsIpc(
    createSettingsIpc(
      {
        store: settings,
        voiceModeChanged: (mode) => mode !== "realtime" && dropSpare("Realtime was turned off"),
        secrets: savedSecrets,
        resolve: resolveNow,
        // Does this run read .env? Restarting is a different question and keeps `app.isPackaged`.
        packaged: resolveAsInstalled,
        canRestart: canRelaunch({ packaged: app.isPackaged, devServerUrl: process.env["ELECTRON_RENDERER_URL"] }),
        connectorStubs: connectorTools.stubs.map((tool) => tool.name),
        checks: createSettingsChecks(),
        crashReports: crashReporter,
        loginItem,
        spend,
        // M35 (B3): launched only from the Settings button — never as a side effect of an
        // instruction (spec §2).
        chrome: chromeLauncher,
        chromeActive: chromeEndpoint !== null,
        browsers,
        google,
        // relaunch + QUIT, not exit: `app.exit` skips will-quit, which is where the PowerShell hosts,
        // the warm Piper process and the overlay are released — they would have outlived the restart.
        // The new copy starts once this one has exited, after its single-instance lock is gone.
        relaunch: () => {
          app.relaunch({ args: restartArgs(process.argv) });
          app.quit();
        },
        openExternal: (url) => void electronShell.openExternal(url),
        log: (line) => console.log(line),
        // M35 (B5). The real dialogs, files and Chrome behind "Your data"; every decision and the
        // order are in settingsHandlers.ts and tested there.
        data: {
          folder: userDataFolder,
          wiped: wipeResult === null ? null : wipeSentence(wipeResult),
          openFolder: () => void electronShell.openPath(userDataFolder),
          readLogs: () => fileLog.read(),
          knownSecrets: () => fileLog.knownSecrets(),
          exportHeader: () => ({
            App: `Voice Agent ${app.getVersion()}`,
            Electron: process.versions.electron ?? "?",
            Chrome: process.versions.chrome ?? "?",
            Windows: release(),
            Exported: new Date().toISOString(),
          }),
          chooseSavePath: async (defaultName) => {
            const options = {
              title: "Export log",
              defaultPath: join(app.getPath("documents"), defaultName),
              filters: [{ name: "Text", extensions: ["txt"] }],
            };
            const parent = settingsWindow.window();
            const answer = parent === null ? await dialog.showSaveDialog(options) : await dialog.showSaveDialog(parent, options);
            return answer.canceled || answer.filePath === undefined || answer.filePath === "" ? null : answer.filePath;
          },
          writeFile: (path, text) => nodeFs.writeFileSync(path, text, "utf8"),
          // M39g: the app's own confirm window, red; Cancel is the default.
          confirmDelete: (text) => confirmInSettings(text, "danger"),
          // M38c. The same window, its own fixed text; Cancel is the default.
          confirmClearHistory: (text) => confirmInSettings(text),
          clearHistory: () => clearHistory(db, Date.now()),
          clearLog: () => fileLog.clear(),
          stopAgentChrome: () => chromeLauncher.stop(),
          clearWebData: async () => {
            await session.defaultSession.clearStorageData();
            await session.defaultSession.clearCache();
          },
          markWipe: () => markWipe(userDataFolder, nodeFs),
          quit: () => app.quit(),
          now: () => new Date(),
        },
        // M35 (B7): the optional voice download, into <userData>\speech.
        voice: voiceDownloader,
        // M39g. The History page: read by id from the jobs table; the page never sends text.
        history: {
          page: ({ before, query, hidden }) =>
            historyPage({ jobs: jobStore, log: memory, now: Date.now() }, before, { query, hidden }),
          check: (id) => historyDeleteCheck(db, id, Date.now()),
          entry: (id) => jobStore.historyEntry(id),
          copy: (text) => clipboard.writeText(text),
          // Late-bound: the hotkey handler is built further down.
          askAgain: (instruction) => askAgainRef?.(instruction),
        },
        deletes: historyDeletes,
        // Late-bound: the runner is built after the jobs notch.
        routines: () => routinesPage,
        hotkeys: grantedHotkeys,
        hotkey: {
          choice: () => hotkeyPickerRef?.choice() ?? { current: null, options: [], fromEnv: false, taken: null },
          choose: (combo) => hotkeyPickerRef?.choose(combo) ?? { ok: false, sentence: null },
        },
        app: {
          busy: jobsUnderWay,
          // M42f. An update that is ready goes in now, and quits the app itself.
          quit: () => {
            if (!updates.installAtQuit()) app.quit();
          },
        },
        updates,
        navigation: settingsWindow.navigation,
      },
      (event) => settingsWindow.isSender(event),
    ),
  );
  // The gear button in the bar — from the bar's own page, and nothing else. M36 fix: a capture
  // under way is ended first, as Escape would end it (src/main/settingsGear.ts).
  ipcMain.on("commandbar:open-settings", (event) => {
    onSettingsGear({
      fromBar: event.sender === commandBar?.webContents,
      shell,
      openSettings: () => void settingsWindow.open(),
    });
  });
  // M39b: the button on a not-set-up or first-run reply (src/main/settingsGear.ts).
  ipcMain.on("commandbar:open-setup", (event, target: unknown) => {
    onSetupButton({
      fromBar: event.sender === commandBar?.webContents,
      target,
      shell,
      openSettings: (target) => void settingsWindow.open(target),
    });
  });
  // First run (M42c): the guided setup opens by itself, and again at the next step after the restart that
  // saving the key needs. Skipped with no key, it is the OpenAI card that opens, as before: nothing can be
  // planned without one.
  const setupAt = setupStep(settings, firstRun(config));
  // M47f. Windows started it at sign-in: nothing opens by itself. The hotkey and the app's icon open what is needed.
  if (launch.atLogin) {
    console.log("[main] started with Windows - no window opened");
  } else if (setupAt !== null) {
    console.log(`[main] setup - opening at "${setupAt}"`);
    settingsWindow.open();
  } else if (firstRun(config)) {
    console.log("[main] no OpenAI key - opening Settings");
    settingsWindow.open(FIRST_RUN_TARGET);
  }
  // M42 F3. After "Restart now", the window opens again where it was, once. Taken whatever the branch
  // above did, so it can't wait for a later start.
  const reopen = takeReopen(settings);
  if (reopen !== null && !launch.atLogin && setupAt === null && !firstRun(config)) {
    console.log(`[main] restarted from Settings - opening "${reopen.page}" again`);
    settingsWindow.open({ page: reopen.page, card: reopen.card ?? "" });
  }
  for (const tool of tools) if (tool.name.includes("__")) connectorToolNames.add(tool.name);
  // The draft being iterated on. One per app run, in memory only — a draft is scratch state,
  // not a fact about the user, so it deliberately never reaches SQLite.
  const draft = new InMemoryDraftStore();
  // What the app held back the last time it spoke a summary (M14). One for the whole app:
  // "read me the rest" refers to the last thing the user HEARD, whichever job said it. Each job
  // reaches it through a facade that does nothing once the job is detached.
  const speechStore = new InMemorySpeechStore();

  // M23. A planner PER JOB, built from the pieces that must not be shared between two jobs —
  // its view of the shell and the log, its chain state, its gate — over everything that is
  // (the model, the menu, memory, the surfaces). Through M22 there was one planner and one
  // chain state for the app; two instructions alive at once would have shared a step counter.
  // SqliteMemory is both the resolver and the action log.
  // M44e. What runs a task, built further down once the press watcher exists (and only with Pointing on and
  // OpenAI as the chat model). Read when each job's planner is built.
  let taskSetup: TaskSetup | undefined;
  // And why there is none, when there is none: `task` stays on the menu and refuses with it.
  let taskOff: TaskOff | undefined;
  // M47. What a routine's planner is given of the app, at a run and at the check before it is saved.
  const routineSurfaces = (): RoutineSurfaces => ({
    llm,
    tools,
    memory,
    sender,
    calendar: calendar ?? new UnavailableCalendar(),
    inbox: inbox ?? new UnavailableInbox(),
    channelDirectory: slackDirectory ?? undefined,
    jobs,
    webSearch: webSearch ?? new UnavailableWebSearch(),
    screen: { elements: elements ? timedElements(elements, Date.now, console.log) : new UnavailableElements(), tasks: taskSetup, taskOff },
  });
  const routineStore = new SqliteRoutineStore(db);
  const routineKeeper = new Routines({ store: routineStore, surfaces: routineSurfaces, shell, now: appNow, log: (line) => console.log(line) });
  const buildPlanner = (parts: JobPlannerParts): Planner =>
    new Planner(
      // M37b. The instruction's own Realtime client when its press has a session; else the chat model.
      parts.llm ?? llm,
      parts.shell,
      tools,
      memory,
      parts.log,
      sender,
      gmail ?? new UnavailableGmail(),
      draft,
      notion ?? new UnavailableNotion(),
      calendar ?? new UnavailableCalendar(),
      parts.speech,
      screenSurfaceOrNull ?? new UnavailableScreen(),
      // Taskbar finding 1.2: every reader and chooser call the planner makes is timed on its own
      // `[pointing]` line (durations and counts only), so a slow answer says which stage was slow.
      elements ? timedElements(elements, Date.now, console.log) : new UnavailableElements(),
      chooser ? timedChooser(chooser, Date.now, console.log) : new UnavailableChooser(),
      undefined, // sleep — the real clock; only tests need to skip the settle delays
      parts.chain,
      // M22. Bot mode only: the same directory the bot sender uses, so the check before a dialog
      // and the send read one cached list. Webhook mode passes nothing, as before.
      slackDirectory ?? undefined,
      parts.gate,
      // Read-only, for `jobStatus`.
      jobs,
      undefined, // now — the real clock
      // M37b fix: the runner's one clipboard memory, not a fresh one per job (core/clipboardMemory.ts).
      parts.clipboard,
      webSearch ?? new UnavailableWebSearch(),
      // M43c. The selected file's text, read in main. readFile is offered only with Pointing on.
      documents,
      // M44e. Tasks (core/task/engine.ts), or why there are none.
      taskSetup,
      taskOff,
      routineKeeper,
      inbox ?? new UnavailableInbox(),
    );

  // The speech queue, wired both ways: the session plays THROUGH the shell, and the shell
  // hands it whatever the planner asks to have said. A failure to speak is narrated on screen
  // rather than logged and forgotten — a speaker that quietly stopped working looks exactly
  // like one that had nothing to say.
  // M37a. Where Enter was last pressed: the hotkey marks it, and the speech queue reports how
  // long after it the first sound started (core/timing.ts).
  const submitted = new SubmitMark();
  const speech = synthesizer
    ? new SpeechSession(shell, synthesizer, {
        onFailure: (message) => shell.narrate(message),
        submitted,
        onTiming: (line) => console.log(line),
        // M37b. The sentence being said, as a caption in the bar.
        // M39b: with the clip's length, so the notch lights each word as it is said.
        onSpeaking: (text, clipMs) => shell.showCaption(text, clipMs),
      })
    : null;
  if (speech) shell.attachSpeech(speech);

  // THE planner call site. Typed text and dictated text both funnel through here, so the
  // planner cannot tell them apart and voice needs no changes anywhere in /core.
  //
  // Since M23 each one becomes a job (jobs/JobRunner.ts). The signature is unchanged — a
  // string in, a promise out — and context is captured the moment this is called, not when
  // the job is given a slot.
  const gmailForContext = gmail ?? new UnavailableGmail();
  const runInstruction = createJobRunner({
    manager: jobs,
    shell,
    log: memory,
    speech: speechStore,
    // M35: the clipboard toggle, read per instruction, so switching it applies at once.
    // M36: and the screenshot the hotkey started, if the setting allowed one.
    capture: () =>
      captureContext(shell, gmailForContext, {
        includeClipboard: () => includeClipboard(settings),
        screen: () => shell.takeScreenshot(),
        // M36 fix (H5): and whether the setting is off, so the request can say so.
        seeScreen: () => seeScreen(settings),
      }),
    buildPlanner,
    // M37a. Every run timed on the real clock, for the `[main]` line's timing bracket.
    now: Date.now,
    // M39b. No OpenAI key at startup: a run that throws shows the first-run look. The key is read
    // at startup (a saved key takes a restart), so the startup config is the one that applies.
    firstRun: () => firstRun(config),
    // M37b. A press with a Realtime session plans on it; the chat model stays for tasks and as the
    // fallback when the session never connected.
    ...(realtime.available
      ? {
          planningFor: (press) =>
            new RealtimePlanningClient(press as RealtimePress, llm, {
              model: realtime.model,
              onUsage: usageLog,
              log: (line) => console.log(line),
            }),
        }
      : {}),
  });

  // M43c part 2: "Choose a file…" on readFile's no-file reply (src/main/chooseFile.ts). The dialog opens on that
  // press only, with no parent (the bar has just been hidden), and the file picked is read as a new job.
  ipcMain.on("commandbar:choose-file", (event) => {
    void onChooseFile({
      fromBar: event.sender === commandBar?.webContents,
      shell,
      pick: async () => {
        const answer = await dialog.showOpenDialog({
          title: "Choose a file to read",
          properties: ["openFile"],
          filters: [
            { name: "Text, PDF and Word files", extensions: READABLE_EXTENSIONS.map((extension) => extension.slice(1)) },
            { name: "All files", extensions: ["*"] },
          ],
        });
        return answer.canceled ? null : (answer.filePaths[0] ?? null);
      },
      run: (words, path) => void runInstruction(words, undefined, undefined, null, { chosenFile: path }),
    });
  });

  // M37b. The press's Realtime session: started by the hotkey (after its guards), used by the
  // bar's transcriber, then taken by the instruction. Null — local voice — when Realtime is not
  // available here or Settings says "on this computer"; the setting is read at every press.
  // M41e. "Help it hear my names" (off by default), read at every press: the vocabulary from the
  // four sources core/vocabulary.ts allows, and nothing else.
  const vocabularyForPress = (): string | null =>
    pressVocabulary(
      hearMyNames(settings),
      () => ({
        channels: slackDirectory?.cachedNames() ?? [],
        facts: memory.query(""),
        apps: BUILT_IN_APPS.map((app) => app.label),
        connectors: CONNECTOR_NAMES,
      }),
      (line) => console.log(line),
    );

  // M42 F4. One press's connection, timed step by step (core/llm/realtime/connectTiming.ts), so the log
  // says which step stalled. A session that arrives after the press gave up is logged too, with its time.
  const timedSession = (
    timing: ConnectTiming,
    { model, transcribeModel }: { model: string; transcribeModel: string },
    vocabulary: ReturnType<typeof vocabularyForPress>,
  ) => (): Promise<RealtimeSession> => {
    const opened = (): Promise<RealtimeTransport> =>
      openRealtime(model, credentials.openai()).then((transport) => {
        timing.socketOpened();
        return transport;
      });
    return RealtimeSession.start(opened, model, transcribeModel, {}, vocabulary).then((session) => {
      timing.sessionReady();
      console.log(`[realtime] ${timing.connected()}`);
      return session;
    });
  };

  // One connection kept ready for the next press, by the bar or dictation (core/llm/realtime/spare.ts, which has the rules).
  const spare = new SpareSession({
    open: () =>
      realtime.available
        ? RealtimeSession.start(() => openRealtime(realtime.model, credentials.openai()), realtime.model, realtime.transcribeModel)
        : Promise.reject(new Error("Realtime isn't available")),
    wanted: () => realtime.available && voiceMode(settings) === "realtime" && !spend.reached(),
    log: (line) => console.log(line),
  });
  dropSpare = (why) => spare.drop(why);
  powerMonitor.on("suspend", () => spare.drop("the PC is going to sleep"));
  const pressSession = (timing: ConnectTiming, { model, transcribeModel }: { model: string; transcribeModel: string }) => (): Promise<RealtimeSession> => {
    const vocabulary = vocabularyForPress();
    return spare.takeOrOpen(
      (session, withinMs) => session.setUp(model, transcribeModel, vocabulary, withinMs),
      timedSession(timing, { model, transcribeModel }, vocabulary),
    );
  };
  // A press waits for its connection as long as before, and for the one kept ready first.
  const connectWithin = (): number => CONNECT_TIMEOUT_MS + (spare.ready ? SPARE_WAIT_MS : 0);

  const realtimeSlot = new RealtimeSlot(() => {
    if (!realtime.available || voiceMode(settings) !== "realtime") return null;
    const timing = new ConnectTiming(Date.now);
    return new RealtimePress(
      pressSession(timing, realtime),
      connectWithin(),
      (code) => console.log(`[realtime] not connected ${timing.failed(code)}: this instruction uses whisper and the chat model`),
      // M41c. "Send while I speak", read at every press like the voice setting.
      { stream: sendWhileSpeaking(settings), onOver: () => spare.prepare() },
    );
  });

  // M23. What both hotkeys ask before they do anything: is the job that has the bar in the
  // middle of something that must not be walked away from? (A step acting on the screen, or
  // a confirm being prepared.) The same shape the M17 chain guard had, answered by the job
  // manager — a job merely working, and every background job, answers no.
  const foregroundHeld = { isRunning: (): boolean => jobs.attachedBlocks() };

  // M8: voice is only wired up when it can actually work. No transcriber means the bar
  // never opens the microphone and Enter on an empty bar does nothing — exactly as before
  // voice existed.
  const transcriber = createTranscriber(config);
  // F3. The bar's own whisper is told the names of the apps it can open. Dictation's is not: it
  // types what was said, and an app name is no likelier there than any other word.
  const instructionTranscriber =
    transcriber === null
      ? null
      : createTranscriber(config, offlineHint([...BUILT_IN_APPS, ...extraApps.entries].map((app) => app.label)));
  // M37b. With Realtime available, the bar hears through it (whisper behind it when installed),
  // so voice works with no whisper at all. Dictation keeps whisper only, in every mode.
  const barTranscriber = realtime.available
    ? new RealtimeTranscriber({
        press: () => realtimeSlot.current(),
        transcribeModel: realtime.transcribeModel,
        local: instructionTranscriber,
        notify: (line) => shell.narrate(line),
        onUsage: usageLog,
        log: (line) => console.log(line),
      })
    : instructionTranscriber;
  const voice = barTranscriber ? new VoiceSession(shell, barTranscriber) : null;

  // M12: dictation needs the same transcriber voice does — no whisper, no dictation either,
  // same "off is a real state" rule as M7/M8.
  //
  // THE INJECTOR ITSELF IS NO LONGER TIED TO THAT (M18). It used to be built only alongside
  // dictation, on the reasoning that a voice-off install should never spawn the PowerShell
  // input host — but the media-key tools press keys through this same injector and have nothing
  // to do with voice, so gating it on whisper would leave three ungated tools permanently
  // broken on a machine with no transcriber.
  //
  // The property that comment was protecting is kept, because `ensureStarted()` is LAZY: the
  // host process spawns on first use, not at construction. An install that never dictates and
  // never presses a media key still never starts it. What changed is that "never used" is now
  // decided by use rather than by configuration.
  const injector = new WindowsInputInjector();
  inputInjector = injector;
  // The shell presses media keys through the SAME instance DictationSession uses — one host for
  // the whole app. A second WindowsInputInjector would mean a second ~500ms Add-Type compile
  // and a second process to dispose.
  shell.attachInput(injector);
  // M41f. Dictation hears through its OWN press (never the bar's, so one cannot take the other's
  // session), when Realtime is available, "How it hears you" is OpenAI Realtime and Private
  // dictation is off; all three read at each dictation. With "Tidy what I dictate" on (off by
  // default) its words are then cleaned, and typed only if core/dictationCleanup.ts accepts them. whisper is behind every failure, as for
  // the bar, so dictation now works with no whisper at all whenever Realtime does.
  // M42d. And, once the monthly limit is reached, on this computer.
  const dictationGoesOut = (): boolean =>
    realtime.available && voiceMode(settings) === "realtime" && !privateDictation(settings);
  const dictationSlot = new RealtimeSlot(() => {
    if (!realtime.available || !dictationGoesOut()) return null;
    if (spend.reached()) {
      console.log("[dictate] the monthly limit is reached: heard on this computer");
      return null;
    }
    const timing = new ConnectTiming(Date.now);
    return new RealtimePress(
      pressSession(timing, realtime),
      connectWithin(),
      (code) => console.log(`[realtime] not connected ${timing.failed(code)}: this dictation uses whisper`),
      { stream: sendWhileSpeaking(settings), onOver: () => spare.prepare() },
    );
  });
  const dictationTranscriber = realtime.available
    ? new RealtimeDictationTranscriber({
        hearer: new RealtimeTranscriber({
          press: () => dictationSlot.current(),
          transcribeModel: realtime.transcribeModel,
          local: transcriber,
          // Dictation draws its own states in the notch; why whisper heard it is logged.
          notify: (line) => console.log(`[dictate] ${line}`),
          onUsage: usageLog,
          log: (line) => console.log(line),
          localMissing: DICTATION_LOCAL_MISSING,
        }),
        press: () => dictationSlot.current(),
        model: realtime.model,
        // Off by default since the M41f eval (Sejal, 2026-12-10).
        tidy: () => tidyDictation(settings),
        onUsage: usageLog,
        log: (line) => console.log(line),
      })
    : transcriber;
  const dictation = dictationTranscriber
    ? new DictationSession(shell, dictationTranscriber, injector, {
        realtime: { begin: () => dictationSlot.begin(), close: () => dictationSlot.take()?.close() },
      })
    : null;
  dictationRef = dictation;
  // M39c: "Copy what you said" after a refusal (dictate.ts onCopyDictation).
  ipcMain.handle("commandbar:copy-dictation", (event) =>
    onCopyDictation(event.sender === commandBar?.webContents, dictation),
  );

  // M23. "The user has started something else": detach the job that had the bar, close the
  // pill's list. The pill's controller is built further down (it needs voice, dictation and
  // speech to exist), so it is looked up at the moment of the press.
  let pillControllerRef: PillController | null = null;
  const startingSomethingElse = createStartingSomethingElse({
    jobs,
    pill: () => pillControllerRef,
  });

  // One hotkey: open the bar and start listening at the same moment. The handler lives in
  // instructionHotkey.ts rather than here, so its guards are testable without booting electron
  // — which is exactly what the missing M14 §8 guard needed and did not have.
  // M41d. HOLD TO TALK (core/holdToTalk.ts): hold either hotkey while you speak, let go to send;
  // a tap keeps Enter. The watcher warms up now (about 1.5 s), so it is ready by the first press;
  // until it is, and if it ever fails, the log says Enter sends. Each binding reads the
  // combination Windows actually granted, set just below at registration.
  // M42b: a watcher that stops is started again.
  const keys = new RevivingKeyWatch(() => new WindowsKeyWatcher(), helperOptions("key watcher", "keys"));
  keyWatcher = keys;
  const holdToTalk = new HoldToTalk(keys);
  holdToTalkRef = holdToTalk;
  void keys.prepare().then(
    () => console.log("[hold] key watcher ready: hold a hotkey to talk, let go to send"),
    (error: unknown) => console.log(`[hold] ${error instanceof Error ? error.message : String(error)}: Enter sends`),
  );
  let dictateAccelerator: string | null = null;
  const barHold = holdToTalk.bind("bar", () => hotkeyPickerRef?.current() ?? null);
  const dictateHold = holdToTalk.bind("dictation", () => dictateAccelerator);

  // M42d. The monthly limit, asked at every press (overLimit.ts).
  const overLimit = createOverLimit({ spend, shell, speech, log: (line) => console.log(line) });
  const instructionDeps = {
    overLimit,
    shell,
    dictation,
    voice,
    speech,
    // M17, re-grounded at M23: blocked, and told so, only while the attached job holds the
    // foreground. Otherwise the press goes through and that job is detached to the background.
    chain: foregroundHeld,
    // M45 F18. A task's step finishes first, then the task pauses and this press opens the bar.
    pauseAfterStep: (press: () => void) => jobs.pauseAfterStep(press),
    // The job that had the bar goes to the background, and the pill's list closes.
    detach: startingSomethingElse,
    runInstruction,
    // M37a. Enter to transcript, and the Enter mark the speech queue reads.
    now: Date.now,
    submitted,
    // M37b. Each accepted press starts its Realtime session (or nothing, for local voice).
    realtime: realtimeSlot,
    // M41d.
    hold: barHold,
  };
  const onHotkey = createOnInstructionHotkey(instructionDeps);
  // M41d: `gate` drops the hotkey's auto-repeats while the same press is held.
  // M42c: and it can be changed in the Voice Agent window, so it is always asked for, never kept.
  const hotkeyPicker = new HotkeyPicker({
    register: (combo, onTrigger) => shell.registerHotkey(combo, onTrigger),
    unregister: (combo) => shell.unregisterHotkey(combo),
    store: settings,
    fromEnv: config["HOTKEY"],
    onTrigger: barHold.gate(() => onHotkey()),
    log: (line) => console.log(line),
  });
  const hotkey = hotkeyPicker.start();
  hotkeyPickerRef = hotkeyPicker;
  // M39g. The History page's "Ask again": the hotkey's own handler and guards, the box filled.
  askAgainRef = (instruction) => onHotkey({ prefill: instruction });
  // M38 F3. A line typed into the open island after its first instruction: the same guards and
  // the same run, by the same deps (instructionHotkey.ts `createOnIslandInstruction`).
  shell.onIslandSubmit(createOnIslandInstruction(instructionDeps));

  // The dictation hotkey: only registered when dictation can actually work (transcriber +
  // injector both present), mirroring the instruction hotkey's own construction above.
  //
  // combineInstructionBusy (M12.1), not `voice` directly: since Enter now stops dictation
  // globally, the dictation hotkey must stay blocked for the bar's whole open lifetime — not
  // just while voice happens to still be recording — or the bar's own Enter-to-submit and
  // dictation's Enter-to-finish could both fire from one keypress.
  const onDictate = dictation
    ? createOnDictateHotkey(
        dictation,
        combineInstructionBusy(voice, shell, foregroundHeld),
        // Dictation shows its indicator in the bar: the job that had it goes to the background,
        // and the pill's list closes, exactly as for the instruction hotkey.
        startingSomethingElse,
        // M41d. Letting go of a held Ctrl+M does what Enter does.
        { start: dictateHold, release: dictationRelease(dictation) },
        // M42d. Only when there is no voice on this computer to carry on with.
        (who) => transcriber === null && dictationGoesOut() && overLimit(who),
      )
    : null;
  const dictateHotkey = onDictate
    ? registerDictateHotkey(shell, dictateHold.gate(() => {
        // Same reason as the instruction hotkey: dictation types into another app, and the
        // app talking over it is noise on top of a microphone the two already share.
        speech?.stop();
        // And a leftover marker is noise on top of the window about to be typed into (M15).
        shell.clearPointer();
        onDictate();
      }), config)
    : null;
  dictateAccelerator = dictateHotkey;

  // M39g. What the Status page shows: the hotkeys Windows granted this run.
  dictationHotkey = { granted: dictateHotkey, available: onDictate !== null };

  // Typing, or dismissing the bar, silently discards the recording. Both are "I did not
  // mean to dictate", and neither should ever produce a stray transcript. Both sessions'
  // abandon() no-op when idle, so it is safe to call both unconditionally — exactly one of
  // them can ever be non-idle at a time (mutual exclusion above / in dictate.ts).
  //
  // M41c. With "Send while I speak", typing clears what was streamed (the session stays, the
  // typed instruction plans on it), and a dismissal while recording clears it and closes the
  // socket at once. The rules are in core/llm/realtime/streamRouting.ts, with their tests.
  shell.onTypingStarted(() => {
    void voice?.abandon();
    typedOverRecording(realtimeSlot.current());
  });
  shell.onDismissed(() => {
    const wasRecording = voice?.getState() === "recording";
    void voice?.abandon();
    void dictation?.abandon();
    dismissedWhileRecording(wasRecording, realtimeSlot.current());
  });
  // M41c. The recording as it is spoken: to the press, only while the BAR records.
  // M41f. And to the dictation's press, only while DICTATION records. One microphone: at most one
  // of the two is recording.
  shell.onVoiceChunk((pcm) => {
    forwardVoiceChunk(pcm, voice?.getState() === "recording", realtimeSlot.current());
    forwardVoiceChunk(pcm, dictation?.getState() === "recording", dictationSlot.current());
  });

  // M23. The status pill and the needs-you chime. Built last, because "is the microphone or
  // the speaker busy" needs voice, dictation and speech to exist.
  //
  // The window's options, that it is only ever shown inactive, and where it goes are all
  // decided in pill/PillWindow.ts and core/jobs/pill.ts, and tested there against a fake
  // window; what is left here is the electron calls themselves.
  const pill = new PillWindow<BrowserWindow>({
    create: (options) => {
      const win = new BrowserWindow({
        ...options,
        ...JOBS_NOTCH_START,
        webPreferences: {
          preload: join(__dirname, "../preload/pill.js"),
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      // Like the bar's window, it never navigates and never opens another (M21).
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (event, url) => {
        if (url !== win.webContents.getURL()) event.preventDefault();
      });
      guardPage(win, "jobs-notch", {
        name: "the jobs notch",
        onGone: () => pill.pageGone(),
        onBack: () => pill.pageBack(),
        onGaveUp: () => onFatal(new PageLostError("the jobs notch's page would not come back")),
      });
      return win;
    },
    load: (win) =>
      !app.isPackaged && process.env["ELECTRON_RENDERER_URL"]
        ? win.loadURL(`${process.env["ELECTRON_RENDERER_URL"]}/pill.html`)
        : win.loadFile(join(__dirname, "../renderer/pill.html")),
    // The primary display's work area, in DIP, read each time it is placed: the island's own
    // (islandPlacement), so the island covers it (M39d, M39a change 4).
    workArea: () => screen.getPrimaryDisplay().workArea,
    // M39e. Shown while a question is up, the jobs notch would be raised over it (3 of 9 points
    // clear, scripts/own-confirm-recon.cjs): the question is put back in front.
    afterShow: () => confirmWindow.raise(),
  });
  statusPill = pill;
  screen.on("display-metrics-changed", () => pill.reposition());

  const watcher = new RevivingPointerWatch(() => new WindowsPointerWatcher(), helperOptions("pointer watcher", "pointer"));
  pointerWatcher = watcher;
  // M44c. One watcher for every listener (main/shell/sharedPresses.ts): the jobs notch now, and "Show me"'s
  // `sharedPresses.feed()` when M44e wires the task engine.
  const sharedPresses = new SharedPointerPresses(watcher);
  // M44e-3. The task engine's real parts (main/task/taskSetup.ts): the window reader that follows her window and
  // gives the keyboard back (core/task/follow.ts), the hands (UIA host and input host), her presses through the
  // shared watcher. Only with Pointing on (her answer: "Do it" comes with Pointing) and OpenAI as the chat model.
  const taskModel = taskModelFor(llm);
  if (elements !== null && taskModel !== null) {
    taskSetup = createTaskSetup({
      model: taskModel,
      elements,
      injector,
      snapshot: () => pointTarget,
      ownInFront: voiceAgentWasInFront,
      // Every window of ours but the Voice Agent window, which she opens herself: going there is her moving on.
      ownWindows: () => {
        const voiceAgent = settingsWindow.window();
        const hers = voiceAgent === null || voiceAgent.isDestroyed() ? 0 : handleOf(voiceAgent);
        return BrowserWindow.getAllWindows().map(handleOf).filter((handle) => handle !== 0 && handle !== hers);
      },
      agentBrowser: chromeEndpoint === null ? null : () => PortBrowser.connect(chromeEndpoint),
      links: browsers.links,
      toDip: (rect) => screen.screenToDipRect(null, rect),
      stepAside: () => shell.stepAsideForTask(),
      presses: sharedPresses.feed(),
      english: () => (app.getPreferredSystemLanguages()[0] ?? "").toLowerCase().startsWith("en"),
      screenshot: grabScreen,
      seeScreen: () => seeScreen(settings),
      overSpend: () => spend.limit() !== null && spend.reached(),
      log: (line) => console.log(line),
      ownPid: process.pid,
    });
    console.log("[main] tasks: ready");
  } else {
    // Not OpenAI first: turning Pointing on would not be enough.
    taskOff =
      taskModel === null ? { sentence: TASKS_NEED_OPENAI } : { sentence: notSetUpSentence("pointing"), feature: "pointing" };
    console.log(`[main] tasks: off (${taskModel === null ? "not OpenAI" : "Pointing is off"})`);
  }
  const pillController = new PillController({
    manager: jobs,
    settings,
    surface: pill,
    playChime: () => shell.playChime(),
    windowsAllows: windowsAllowsNotices,
    now: appNow,
    // Never over the microphone or the app's own voice: the chime waits for all three.
    isBusy: () =>
      (dictation?.getState() ?? "idle") !== "idle" ||
      (voice?.getState() ?? "idle") !== "idle" ||
      shell.isSpeaking(),
    // Where the pointer really is, asked of the OS once a tick: the page reports enter and
    // leave, but the window is resized under the pointer when the list opens and closes, and
    // a `mouseleave` that never came must not keep the list open for ever.
    pointerOver: () => {
      const drawn = pill.drawnBounds();
      return drawn === null ? null : isPointInRect(screen.getCursorScreenPoint(), drawn);
    },
    // One console line per pill event — a click, a row's button, the pointer entering or
    // leaving, the list opening or closing and why. Timestamps, job ids and fixed words only.
    log: (line) => console.log(`[main] ${line}`),
    // M27: a press outside the pill closes its open list. Prepared when the pill first shows,
    // watched only while the list is open; if it cannot start, the list works as before.
    // M44c: through the shared watcher, so a walkthrough step can listen for her press at the same time.
    outsidePresses: sharedPresses.client(),
    pillBounds: () => pill.drawnBounds(),
    // M39d. A finished job's Open: its result in the island, as any result is shown.
    openResult: (text, look) => shell.showResult(text, look),
  });
  // M39d. The island showing over the jobs notch folds an open job list (M39a change 4).
  shell.attachShown(() => {
    pillController.collapse("the island showed");
    pillController.islandShown(true);
  });
  // M39i: and when it hides, the jobs notch may show its full label again.
  shell.attachHidden(() => pillController.islandShown(false));
  // From the pill's page, and only from it: a message on these channels from any other
  // window is dropped. What each may ask for is checked again in PillController.
  const fromPill = (event: Electron.IpcMainEvent): boolean =>
    event.sender === pill.window()?.webContents;
  ipcMain.on("pill:action", (event, id: unknown, action: unknown) => {
    if (fromPill(event)) pillController.onAction(id, action);
  });
  ipcMain.on("pill:dismiss-all", (event) => {
    if (fromPill(event)) pillController.onDismissAll();
  });
  ipcMain.on("pill:expand", (event, expanded: unknown) => {
    if (fromPill(event)) pillController.onExpand(expanded);
  });
  ipcMain.on("pill:mute", (event, muted: unknown) => {
    if (fromPill(event)) pillController.onMute(muted);
  });
  ipcMain.on("pill:hover", (event, inside: unknown) => {
    if (fromPill(event)) pillController.onHover(inside);
  });
  ipcMain.on("pill:height", (event, height: unknown) => {
    if (fromPill(event)) pillController.onContentHeight(height);
  });
  pillControllerRef = pillController;
  // Once a second: waits expire, a finished job fades, a held chime may be due.
  pillTimer = setInterval(() => pillController.tick(), 1_000);

  // M47c. Routines. After the jobs notch, which is where a run shows, and after `jobs.restore()`, which has already marked
  // a run the app's last stop cut off.
  const routineLimit = (): string | null => {
    const limit = spend.limit();
    return limit !== null && spend.reached() ? limitReachedSentence(limit) : null;
  };
  const deletes = routineDeletes({ store: routineStore, stop: (id) => routines.stop(id), log: (line) => console.log(line) });
  routineDeletesRef = deletes;
  const routines = new RoutineRunner({
    store: routineStore,
    start: createRoutineJobs({
      manager: jobs,
      shell,
      log: memory,
      speech: speechStore,
      now: appNow,
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      buildPlanner: (parts, may) => buildRoutinePlanner(routineSurfaces(), parts, may),
      started: () => shell.snapshotPointTarget(),
    }),
    jobs,
    hidden: () => deletes.hidden(),
    overLimit: routineLimit,
    now: appNow,
    every: (ms, run) =>
      void setInterval(() => {
        // The time zone is read once and kept, and this has it read again: she may have travelled.
        if (process.env["TZ"] === undefined) delete process.env["TZ"];
        run();
      }, ms),
    log: (line) => console.log(line),
  });
  routines.start();
  routinesPage = new RoutinesPage({
    store: routineStore,
    keeper: routineKeeper,
    runner: routines,
    deletes,
    overLimit: routineLimit,
    now: appNow,
    log: (line) => console.log(line),
  });
  powerMonitor.on("resume", () => routines.tick());

  console.log(
    `[main] ready - ${hotkey ?? "(no free hotkey)"} opens the bar${voice ? " and starts listening" : " (voice off)"}`,
  );
  console.log(
    dictation
      ? `[main] dictation ready - ${dictateHotkey ?? "(no free hotkey)"} types into the focused window`
      : "[main] dictation disabled - no voice (no OpenAI Realtime, and WHISPER_EXE_PATH / WHISPER_MODEL_PATH not set)",
  );
  // Said out loud at startup, every run, on purpose. This is the one capability that can send a
  // picture of the user's screen off the machine, and an install where it is quietly on is
  // exactly the situation the explicit opt-in exists to prevent.
  // Says what the app will ACTUALLY do, which changed at M16: pointing no longer photographs
  // anything. An install that logged "captures the screen" while sending only control names
  // would be over-warning, and one that logged nothing would be under-warning.
  // M36: a screenshot is sent again, but by its own setting, not by pointing, so it gets its own
  // line. The setting is read again on every instruction; this says how it stands at start.
  console.log(
    pointing
      ? "[main] pointing ON - 'where is X' reads the focused window's control names and sends " +
          "them to the model"
      : "[main] pointing off - POINTING_ENABLED not set (no window is ever read)",
  );
  console.log(
    seeScreen(settings)
      ? "[main] screen ON - each instruction sends one picture of the screen under the cursor " +
          "to the model (Settings: Let it see my screen when I ask)"
      : "[main] screen off - no picture of the screen is taken (Settings: Let it see my screen when I ask)",
  );
  console.log(`[main] ${describeVoice(realtime, voiceMode(settings))}`);
  // M42b. Started: now whatever the last run left is sent, so a restart that worked says it did.
  void crashReporter.sendWaiting();
}).catch(onFatal); // Broken while starting: no window, no hotkey, nothing to see. Restart, or say so.

// M42b. A helper process that is started again when it stops (recovery/revive.ts).
function helperOptions(name: string, part: CrashPart): ConstructorParameters<typeof RevivingKeyWatch>[1] {
  return {
    name,
    now: Date.now,
    log: (line) => console.log(line),
    report: (recovered) => void crashReporter.report({ kind: "helper-stopped", part, recovered }),
  };
}

// As HotkeyPicker.ts does, for the SEPARATE dictation combo (M12) — a distinct
// candidate list and env override (DICTATE_HOTKEY) so the two negotiations can never
// collide with each other on the OS.
function registerDictateHotkey(
  shell: WindowsShell,
  onTrigger: () => void,
  config: Config,
): string | null {
  const configured = config["DICTATE_HOTKEY"];
  const candidates = configured ? [configured] : DICTATE_HOTKEYS;

  for (const combo of candidates) {
    if (shell.registerHotkey(combo, onTrigger)) {
      if (combo !== candidates[0]) {
        console.log(
          `[main] dictation hotkey fell back to ${combo} - earlier choices were taken`,
        );
      }
      return combo;
    }
  }

  console.error(
    `[main] no dictation hotkey available - all of ${candidates.join(", ")} are already in ` +
      `use. Set DICTATE_HOTKEY in .env to a free combo.`,
  );
  return null;
}

// Secrets and paths are read HERE, in composition — /core never touches process.env.
// Missing config is not fatal: the app still runs typed commands, and the first voice
// attempt explains exactly what to set.
function createTranscriber(config: Config, prompt?: string): Transcriber | null {
  const exePath = config["WHISPER_EXE_PATH"];
  const modelPath = config["WHISPER_MODEL_PATH"];
  if (!exePath || !modelPath) {
    console.log(
      "[main] voice disabled - WHISPER_EXE_PATH / WHISPER_MODEL_PATH not set",
    );
    return null;
  }
  return new WhisperCppTranscriber({
    exePath,
    modelPath,
    language: config["WHISPER_LANGUAGE"] ?? "en",
    prompt,
  });
}

// M14. Same shape and the same rule as createTranscriber above: paths are read HERE, and a
// missing one disables one capability rather than breaking the app. Unset means the app simply
// does not speak — no session is built, the `elaborate` tool is never offered, and every
// `speak` action the planner emits is accepted and discarded.
function createSynthesizer(config: Config): PiperSynthesizer | null {
  const exePath = config["PIPER_EXE_PATH"];
  const modelPath = config["PIPER_MODEL_PATH"];
  if (!exePath || !modelPath) {
    console.log(
      "[main] voice output disabled - PIPER_EXE_PATH / PIPER_MODEL_PATH not set",
    );
    return null;
  }
  const dataDir = config["PIPER_DATA_DIR"];
  return new PiperSynthesizer({
    exePath,
    modelPath,
    ...(dataDir ? { dataDir } : {}),
    // The archived v1.2.0 build spells the flags differently from the maintained one. Recon's
    // `--help` dump says which this install takes.
    legacyFlags: config["PIPER_LEGACY_FLAGS"] === "1",
  });
}


// M35 (B3): which Chrome Gmail and Notion drive — CHROME_DEBUG_URL from .env (from source), else
// the agent's own Chrome once Settings has launched it and its check passed, else none (they stay
// "not set up"). The decision is core/browser/chromeHelper.ts's `chromeSource`; with the agent's
// Chrome, whether it is open is asked on every use (core/browser/chromeEndpoint.ts).
function createChromeEndpoint(config: Config, verified: boolean, launcher: ChromeLauncher): ChromeEndpoint | null {
  const source = chromeSource(config, verified);
  if (source === null) {
    console.log("[main] Gmail and Notion tools not set up - launch Chrome for the agent in Settings");
    return null;
  }
  if (source.kind === "env") {
    console.log("[main] Gmail and Notion use CHROME_DEBUG_URL (.env)");
    return fixedEndpoint(source.url);
  }
  console.log("[main] Gmail and Notion use the agent's Chrome");
  return agentEndpoint(() => launcher.locate());
}

function createGmail(endpoint: ChromeEndpoint | null): GmailSurface | null {
  return endpoint === null ? null : new ChromeGmail({ endpoint });
}

// The same Chrome as Gmail (M11): one browser, a second app surface in it.
function createNotion(endpoint: ChromeEndpoint | null): NotionSurface | null {
  return endpoint === null ? null : new ChromeNotion({ endpoint });
}

// M19. The connector tools for this run: apps reached over MCP rather than through a hand-built
// surface. What is on the menu is decided HERE from two local things - connectors.json and the
// presence of a key in .env - so, as with the calendar, nothing on the network decides what the
// model is offered. Each connection opens lazily, on the first instruction that uses it.
//
// The key is read in composition and handed to the transport; /core never sees process.env, and
// neither the key nor the Authorization header is ever logged (spec section 10). Everything
// that decides anything is in core/mcp/ and tested there - since M20 that includes the
// transport itself (core/mcp/transport.ts). What is left here is the file read (CLAUDE.md).
function createConnectorTools(
  onConnecting: (line: string) => void,
  config: Config,
  notSetUp: (def: ConnectorDef) => string,
): LoadedConnectors {
  let configText: string | null = null;
  try {
    configText = readFileSync(join(app.getAppPath(), "connectors.json"), "utf8");
  } catch {
    // No file is an ordinary install: no connectors, nothing to report.
  }

  const loaded = loadConnectorTools({
    configText,
    readKey: (keyName) => config[keyName],
    // M35: the team / owner / repo from Settings (or .env from source) fill connectors.json's
    // blanks; a listed tool that still cannot be offered comes back as a not-set-up stub.
    config,
    notSetUp,
    // Console only. The one thing sent here is a server's text for a failure its connector did
    // not recognise - never a key, and never anything the user is shown or told.
    log: (line) => console.log(`[main] ${line}`),
    connect: (def, key) =>
      new SdkMcpConnection({
        app: def.label,
        keyName: def.keyName,
        transport: bearerHttpTransport(def, key),
        // The wording, and when it is said, are SdkMcpConnection's and are tested there.
        onConnecting,
      }),
  });
  for (const note of loaded.notes) console.log(`[main] ${note}`);
  if (loaded.tools.length > 0) {
    console.log(`[main] connector tools: ${loaded.tools.map((tool) => tool.name).join(", ")}`);
  }
  return loaded;
}

// A couple of starter facts so a live "open my dashboard" / "rewrite in my tone" can be
// eyeballed before `remember` (M4) exists. Only runs on a fresh DB; real facts will normally
// arrive via the remember tool.
function seedIfEmpty(memory: SqliteMemory): void {
  if (memory.query("").length > 0) return;
  memory.write("tone", "concise, warm, and direct", {
    confidence: 0.9,
    source: "seed",
  });
  memory.write("target:dashboard", "https://github.com/dashboard", {
    confidence: 0.9,
    source: "seed",
  });
  console.log("[main] seeded starter facts (tone, target:dashboard)");
}

// Headless-style app: no dock/taskbar window, so don't quit when windows close.
app.on("window-all-closed", () => {
  // Intentionally empty: the app lives in the background for the global hotkey.
});

// Release the global hotkey so nothing lingers after the app exits.
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  // Release the persistent PowerShell input host (M12), or it outlives the app.
  inputInjector?.dispose();
  browsersRef?.dispose();
  // Release the warm Piper process (post-M14 cold-start fix), or the ONNX model host outlives
  // the app the same way the input host would.
  speechEngine?.dispose();
  // And the pointing overlay (M15) — a transparent always-on-top window is the most obnoxious
  // possible thing to leave behind, because there is nothing visible to close it with.
  screenSurface?.dispose();
  elementsSurface?.dispose();
  // M23. The pill is another always-on-top window that must not outlive the app. Jobs still
  // running are left exactly as they are in the database: the next start marks them
  // interrupted, which is also what happens when the process is killed and this never runs.
  if (pillTimer !== null) clearInterval(pillTimer);
  statusPill?.dispose();
  pointerWatcher?.dispose();
  holdToTalkRef?.dispose();
  keyWatcher?.dispose();
  // M39e. A question still up is answered No, and its window goes with the app.
  confirmWindowRef?.dispose();
  settingsConfirmRef?.dispose();
  // M39g. A delete still waiting out its Undo is committed: it was asked for.
  historyDeletesRef?.commitAll();
  routineDeletesRef?.commitAll();
});
