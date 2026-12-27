import { describe, expect, it } from "vitest";
import { resolveConfig } from "../src/core/config.ts";
import { connectorError } from "../src/core/errors.ts";
import { UnavailableGmail } from "../src/core/gmail/UnavailableGmail.ts";
import { OPENAI_OK, SLACK_OK, WEBHOOK_UNTESTED, type OpenAiCheck } from "../src/core/keyCheck.ts";
import { captureContext } from "../src/core/planner.ts";
import {
  KEY_NOT_SAVED,
  NO_ENCRYPTION,
  includeClipboard,
  seeScreen,
  voiceMode,
  sendWhileSpeaking,
  privateDictation,
  tidyDictation,
  hearMyNames,
  readStoredSettings,
  SavedSecrets,
  type SecretBox,
} from "../src/core/secrets.ts";
import { SpendLedger } from "../src/core/spend.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import { takeReopen } from "../src/core/reopenAfterRestart.ts";
import type { SettingsPayload } from "../src/core/settingsForm.ts";
import type { VoiceState } from "../src/core/speech/voicePack.ts";
import type { ChannelLookup } from "../src/core/types.ts";
import { CHROME_VERIFIED, chromeCheckSentence, type ChromeCheck } from "../src/core/browser/chromeHelper.ts";
import { DEV_SERVER_RESTART, HELP_URLS, LIMIT_INVALID, QUIT_BUSY, canRelaunch, createSettingsIpc, firstRun } from "../src/main/settings/settingsHandlers.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { historyPage } from "../src/core/history.ts";
import { InMemoryJobStore, type JobRecord } from "../src/core/jobs/JobStore.ts";
import type { HistoryDeleteCheck } from "../src/core/memory/clearHistory.ts";
import type { GoogleView } from "../src/core/google/google.ts";
import type { SettingsTarget } from "../src/core/notch/look.ts";
import { HistoryDeletes, UNDO_MS } from "../src/main/settings/historyDeletes.ts";
import { SettingsNavigation } from "../src/main/settings/settingsWindowOptions.ts";

// M35. The settings window's IPC (src/main/settings/settingsHandlers.ts). The real window, real
// safeStorage and a grep of a real user-data folder are scripts/ask-recon/settings-window.ts.

const SENTINEL = "sk-proj-SETTINGS-SENTINEL-must-never-come-back";
const SETTINGS_WINDOW = { sender: "settings-webcontents" };
const OTHER_WINDOW = { sender: "bar-webcontents" };

// M42 F5: async with a delay of its own, as Electron 45's safeStorage is, failing as it does.
const later = <T>(value: () => T): Promise<T> =>
  new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        resolve(value());
      } catch (error) {
        reject(error);
      }
    }, 1),
  );
function box(mode: "ok" | "unavailable" | "throws" = "ok"): SecretBox {
  return {
    available: () => later(() => mode !== "unavailable"),
    encrypt: (plain) =>
      later(() => {
        if (mode === "throws") throw new Error("Error while encrypting the text provided to safeStorage.encryptStringAsync.");
        return `enc:${[...plain].reverse().join("")}`;
      }),
    decrypt: (cipher) => later(() => [...cipher.slice(4)].reverse().join("")),
  };
}

function world(
  options: {
    mode?: "ok" | "unavailable" | "throws";
    packaged?: boolean;
    canRestart?: boolean;
    env?: Record<string, string>;
    chrome?: ChromeCheck;
    chromeActive?: boolean;
    // M35 (B5)
    confirm?: boolean;
    savePath?: string | null;
    logs?: string[];
    knownSecrets?: string[];
    writeThrows?: boolean;
    wiped?: string | null;
    stopThrows?: boolean;
    // M38c
    clearConfirm?: boolean;
    cleared?: { jobs: number; rows: number; compacted: boolean };
    clearThrows?: boolean;
    logCleared?: boolean;
    // M35 (B7)
    voice?: VoiceState;
    // M42c
    openai?: OpenAiCheck;
    busy?: boolean;
    quittingLoses?: string;
    // M39g
    jobs?: JobRecord[];
    copyFails?: boolean;
    noRoutines?: boolean;
    verdict?: (id: string) => HistoryDeleteCheck;
  } = {},
) {
  // M39g. The History page's world: the fake job store (its search is LIKE-strict,
  // tests/historySearch.test.ts), the real Undo holder on a hand-driven clock.
  const jobStore = new InMemoryJobStore();
  for (const record of options.jobs ?? []) jobStore.save(record);
  const timers: { callback: () => void; ms: number; cleared: boolean }[] = [];
  const committed: string[] = [];
  const copied: string[] = [];
  const asked: string[] = [];
  const navigation = new SettingsNavigation();
  let historyLog: (line: string) => void = () => undefined;
  const deletes = new HistoryDeletes({
    commit: (id) => {
      committed.push(id);
      jobStore.records.delete(id);
      return { deleted: true, rows: 1, compacted: true };
    },
    log: (line) => historyLog(line),
    setTimer: (callback, ms) => {
      const timer = { callback, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => void ((handle as { cleared: boolean }).cleared = true),
  });
  const runTimers = (): void => {
    for (const timer of timers.splice(0)) if (!timer.cleared) timer.callback();
  };
  const store = new InMemorySettings();
  const secrets = SavedSecrets.empty(store, box(options.mode));
  const calls: string[] = [];
  const opened: string[] = [];
  const logged: string[] = [];
  const written: { path: string; text: string }[] = [];
  let voiceState: VoiceState = options.voice ?? { state: "not-installed" };
  let relaunched = 0;
  const checks = {
    openai: (key: string): Promise<OpenAiCheck> => {
      calls.push(`openai:${key}`);
      return Promise.resolve(options.openai ?? { kind: "status", status: 200, code: null });
    },
    slack: (token: string): Promise<ChannelLookup> => {
      calls.push(`slack:${token}`);
      return Promise.resolve({ ok: false, reason: "not_found", suggestions: [] });
    },
    connector: (id: "linear" | "github", key: string): Promise<void> => {
      calls.push(`${id}:${key}`);
      // What the real SdkMcpConnection throws for a 401 while connecting: a ConnectorError.
      return key === "bad"
        ? Promise.reject(connectorError("denied", id === "linear" ? "Linear" : "GitHub", "", id === "linear" ? "LINEAR_API_KEY" : "GITHUB_TOKEN"))
        : Promise.resolve();
    },
  };
  let crashReportsOn = true;
  // The real one: what the window is told is what a press will ask.
  const spend = new SpendLedger(store, () => new Date(2026, 11, 1));
  const UPDATE = { version: "1.0.0-beta.1", state: { kind: "current" as const }, sentence: "It's up to date." };
  const updateCalls: string[] = [];
  const updates = {
    view: () => UPDATE,
    check: async () => (updateCalls.push("check"), UPDATE),
    restart: () => (updateCalls.push("restart"), { restarting: true as const }),
  };
  const ipc = createSettingsIpc(
    {
      spend,
      updates,
      // The real one is tests/loginItem.test.ts.
      loginItem: {
        view: () => ({ on: true, canChange: true, note: null }),
        set: (on) => (calls.push(`login:${on}`), { on: false, canChange: true, note: "Windows didn't save that." }),
        remove: () => void calls.push("login:remove"),
      },
      crashReports: { isOn: () => crashReportsOn, setOn: (on) => void (crashReportsOn = on) },
      store,
      voiceModeChanged: (mode) => void calls.push(`voice:${mode}`),
      secrets,
      resolve: () =>
        resolveConfig({
          packaged: options.packaged ?? true,
          env: options.env ?? {},
          stored: readStoredSettings(store, secrets).values,
        }),
      packaged: options.packaged ?? true,
      canRestart: options.canRestart ?? true,
      connectorStubs: [],
      checks,
      chrome: {
        launch: () => {
          calls.push("chrome:launch");
          return Promise.resolve(options.chrome ?? { kind: "ok", port: 57519, signInBlocked: false });
        },
        check: () => {
          calls.push("chrome:check");
          return Promise.resolve(options.chrome ?? { kind: "ok", port: 57519, signInBlocked: false });
        },
      },
      chromeActive: options.chromeActive ?? false,
      google: {
        view: () => GOOGLE,
        start: (service) => (calls.push(`google:start:${service}`), { ...GOOGLE, waiting: service }),
        cancel: () => (calls.push("google:cancel"), GOOGLE),
        disconnect: async (service) => (calls.push(`google:disconnect:${service}`), GOOGLE),
      },
      browsers: {
        view: () => BROWSERS,
        add: async () => ({ view: (calls.push("browsers:add"), BROWSERS), sentence: null }),
        remove: async () => ({ view: (calls.push("browsers:remove"), BROWSERS), sentence: "Removed." }),
      },
      relaunch: () => {
        relaunched += 1;
        calls.push("relaunch");
      },
      openExternal: (url) => void opened.push(url),
      log: (line) => void logged.push(line),
      data: {
        folder: "C:\\Users\\me\\AppData\\Roaming\\voice-agent",
        wiped: options.wiped ?? null,
        openFolder: () => void calls.push("data:open-folder"),
        readLogs: () => options.logs ?? [],
        knownSecrets: () => options.knownSecrets ?? [],
        exportHeader: () => ({ App: "Voice Agent 1.0.0-test" }),
        chooseSavePath: (defaultName) => {
          calls.push(`data:choose:${defaultName}`);
          return Promise.resolve(options.savePath === undefined ? "C:\\Users\\me\\Documents\\export.txt" : options.savePath);
        },
        writeFile: (path, text) => {
          if (options.writeThrows === true) {
            // The real fs error for a folder the user may not write to.
            throw Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: "EACCES", syscall: "open" });
          }
          written.push({ path, text });
        },
        confirmDelete: (text) => {
          calls.push(`data:confirm:${text.confirm}/${text.cancel}`);
          return Promise.resolve(options.confirm ?? false);
        },
        stopAgentChrome: () => {
          calls.push("data:stop-chrome");
          return options.stopThrows === true ? Promise.reject(new TypeError("fetch failed")) : Promise.resolve("stopped");
        },
        clearWebData: () => {
          calls.push("data:clear-web");
          return Promise.resolve();
        },
        markWipe: () => void calls.push("data:mark"),
        confirmClearHistory: (text) => {
          calls.push(`data:confirm-clear:${text.confirm}/${text.cancel}`);
          return Promise.resolve(options.clearConfirm ?? false);
        },
        clearHistory: () => {
          calls.push("data:clear-history");
          if (options.clearThrows === true) {
            // What better-sqlite3 throws when the file is locked: its own SqliteError, with a code.
            throw Object.assign(new Error("database is locked"), { name: "SqliteError", code: "SQLITE_BUSY" });
          }
          return options.cleared ?? { jobs: 12, rows: 30, compacted: true };
        },
        clearLog: () => {
          calls.push("data:clear-log");
          return options.logCleared ?? true;
        },
        quit: () => void calls.push("quit"),
        now: () => new Date(2026, 10, 20, 14, 5),
      },
      history: {
        page: ({ before, query, hidden }) => historyPage({ jobs: jobStore, log: new InMemoryActionLog(), now: 10_000 }, before, { query, hidden }),
        check: (id) => (options.verdict ?? ((candidate) => (jobStore.historyEntry(candidate) === null ? "missing" : "ok")))(id),
        entry: (id) => jobStore.historyEntry(id),
        // Lands a moment after the call, as the real clipboard does (M42a).
        copy: async (text) => {
          await new Promise((done) => setTimeout(done, 5));
          if (options.copyFails === true) throw new Error("Failed to write to the clipboard");
          copied.push(text);
        },
        askAgain: (instruction) => void asked.push(instruction),
      },
      deletes,
      // The real one is tests/routines/page.test.ts: here, that each call reaches it with what the page sent, and no more.
      routines: () =>
        options.noRoutines === true
          ? null
          : {
              list: () => (calls.push("routines:list"), []),
              runNow: (id) => (calls.push(`routines:run:${id}`), { ok: true }),
              setPaused: (id, paused) => (calls.push(`routines:pause:${id}:${paused}`), { ok: true }),
              edit: async (id, given) => (calls.push(`routines:edit:${id}:${JSON.stringify(given)}`), { ok: false, sentence: "No." }),
              delete: (id) => (calls.push(`routines:delete:${id}`), { ok: true }),
              undo: (id) => (calls.push(`routines:undo:${id}`), true),
              quittingLoses: () => options.quittingLoses ?? null,
            },
      hotkeys: () => [{ label: "Open the notch and listen", keys: "Ctrl+Shift+Space" }],
      hotkey: {
        choice: () => ({ current: null, options: [], fromEnv: false, taken: null }),
        choose: (combo) => {
          calls.push(`hotkey:${combo}`);
          return { ok: false, sentence: "Another program is using it." };
        },
      },
      app: { busy: () => options.busy ?? false, quit: () => void calls.push("app:quit") },
      navigation,
      voice: {
        status: () => voiceState,
        start: () => {
          calls.push("voice:start");
          voiceState = { state: "downloading", label: "the voice (ljspeech)", received: 0, total: 242_172_243 };
          return Promise.resolve({ state: "installed", restartToApply: true });
        },
        cancel: () => void calls.push("voice:cancel"),
        checkAgain: () => {
          calls.push("voice:check");
          return Promise.resolve({ state: "installed", restartToApply: true });
        },
      },
    },
    (event) => (event as { sender?: unknown }).sender === SETTINGS_WINDOW.sender,
  );
  historyLog = (line) => void logged.push(line);
  const call = (channel: string, ...args: unknown[]) => ipc[channel]!(SETTINGS_WINDOW, ...args);
  return {
    spend,
    updateCalls,
    store,
    ipc,
    call,
    calls,
    opened,
    logged,
    written,
    relaunched: () => relaunched,
    // M39g
    jobStore,
    timers,
    runTimers,
    committed,
    copied,
    asked,
    navigation,
    deletes,
  };
}

const historyJob = (id: string, createdAt: number, over: Partial<JobRecord> = {}): JobRecord => ({
  id,
  instruction: `instruction ${id}`,
  kind: "work",
  state: "done",
  background: false,
  acknowledged: false,
  createdAt,
  updatedAt: createdAt,
  step: 1,
  total: 1,
  tool: null,
  pauseReason: null,
  pauseSince: null,
  inFlightTool: null,
  inFlightStep: null,
  result: `answer ${id}`,
  seenAt: null,
  stepsRun: 1,
  input: "typed",
  ...over,
});

const secretRows = (store: InMemorySettings): (string | null)[] =>
  ["OPENAI_API_KEY", "SLACK_BOT_TOKEN", "LINEAR_API_KEY", "GITHUB_TOKEN"].map((k) => store.get(`secret.${k}`));

// M45e.
const BROWSERS = { on: true, folder: "C:\\data\\browser\\extension", browsers: [{ id: "brave", name: "Brave", extensions: "brave://extensions", state: "none" as const }] };

// M47 part 2.
const GOOGLE: GoogleView = { setup: "app", services: [{ id: "calendar", state: "connected" }], waiting: null, last: null, restart: false };

describe("the Google card's calls", () => {
  it("starts, stops and ends a sign-in by the service's name, and by nothing else", async () => {
    const w = world();
    const payload = (await w.call("settings:get")) as SettingsPayload;
    expect(payload.google).toEqual(GOOGLE);
    expect(payload.status.find((row) => row.label === "Google Calendar")?.state).toBe("set");
    expect(await w.call("settings:google")).toEqual(GOOGLE);
    expect(await w.call("settings:google-start", "email")).toMatchObject({ waiting: "email" });
    await w.call("settings:google-cancel");
    await w.call("settings:google-disconnect", "calendar");
    const done = [...w.calls];
    expect(done).toEqual(["google:start:email", "google:cancel", "google:disconnect:calendar"]);
    for (const other of ["drive", "__proto__", 4, undefined, { id: "calendar" }]) {
      expect(await w.call("settings:google-start", other)).toBeNull();
      expect(await w.call("settings:google-disconnect", other)).toBeNull();
    }
    expect(w.calls).toEqual(done);
  });

  it("Tell the developer opens an issue with fixed words, on this app's page and nowhere else", async () => {
    const w = world();
    await w.call("settings:help", "google-limit");
    const url = new URL(w.opened[0]!);
    expect(url.origin + url.pathname).toBe("https://github.com/Sejall-089/voice-agent/issues/new");
    expect(url.searchParams.get("title")).toBe("Google sign-in may have reached its limit");
    expect(url.searchParams.get("body")).toMatch(/limit of 100 people/);
  });
});

describe("the browsers card's calls", () => {
  it("adds and removes, and copies only the app's own addresses, by name", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).browsers).toEqual(BROWSERS);
    await w.call("settings:browsers-add");
    await w.call("settings:browsers-remove");
    expect(w.calls).toEqual(["browsers:add", "browsers:remove"]);
    expect(await w.call("settings:browsers-copy", "brave")).toEqual({ copied: true });
    expect(await w.call("settings:browsers-copy", "folder")).toEqual({ copied: true });
    for (const other of ["https://evil.example", "msedge", 4, undefined, "__proto__"]) {
      expect(await w.call("settings:browsers-copy", other)).toEqual({ copied: false });
    }
    expect(w.copied).toEqual(["brave://extensions", "C:\\data\\browser\\extension"]);
  });
});

describe("every channel answers the settings window only", () => {
  it.each([
    ["settings:get", []],
    ["settings:save", [{ OPENAI_API_KEY: SENTINEL }]],
    ["settings:set-clipboard", [false]],
    ["settings:set-screen", [false]],
    ["settings:set-spend-limit", ["5"]],
    ["settings:updates", []],
    ["settings:check-updates", []],
    ["settings:restart-to-update", []],
    ["settings:test", ["openai", { OPENAI_API_KEY: SENTINEL }]],
    ["settings:restart", []],
    ["settings:help", ["openai-keys"]],
    ["settings:chrome-launch", []],
    ["settings:chrome-check", []],
    ["settings:open-data-folder", []],
    ["settings:export-log", [{ includeContent: true }]],
    ["settings:delete-all", []],
    ["settings:clear-history", []],
    ["settings:voice-start", []],
    ["settings:voice-status", []],
    ["settings:voice-cancel", []],
    ["settings:voice-check", []],
    // M39g
    ["settings:take-target", []],
    ["settings:history-page", ["", undefined]],
    ["settings:history-delete", ["j1"]],
    ["settings:history-undo", ["j1"]],
    ["settings:history-copy", ["j1"]],
    ["settings:history-ask-again", ["j1"]],
    ["settings:open-link", ["https://github.com/x/y/issues/1"]],
    // M47e
    ["settings:set-start-with-windows", [false]],
    ["settings:routines", []],
    ["settings:routine-run", ["r1"]],
    ["settings:routine-pause", ["r1", true]],
    ["settings:routine-edit", ["r1", { what: "x", when: { repeat: "weekly" } }]],
    ["settings:routine-delete", ["r1"]],
    ["settings:routine-undo", ["r1"]],
    // M42c
    ["settings:setup-key", [SENTINEL, true]],
    ["settings:setup-step", ["done"]],
    ["settings:set-hotkey", ["Alt+Space"]],
    ["settings:quit", [true]],
    // M45e
    ["settings:google", []],
    ["settings:google-start", ["calendar"]],
    ["settings:google-cancel", []],
    ["settings:google-disconnect", ["calendar"]],
    ["settings:browsers", []],
    ["settings:browsers-add", []],
    ["settings:browsers-remove", []],
    ["settings:browsers-copy", ["folder"]],
  ])("%s from another window does nothing", async (channel, args) => {
    const w = world({ confirm: true, logs: [`2026 INFO [main] ok: ⁣${SENTINEL}`], jobs: [historyJob("j1", 1000)] });
    w.navigation.request({ page: "accounts", card: "openai" });
    expect(await w.ipc[channel]!(OTHER_WINDOW, ...args)).toBeNull();
    expect(secretRows(w.store)).toEqual([null, null, null, null]);
    expect(includeClipboard(w.store)).toBe(true);
    expect(seeScreen(w.store)).toBe(true);
    expect(w.store.get(CHROME_VERIFIED)).toBeNull();
    expect(w.calls).toEqual([]);
    expect(w.opened).toEqual([]);
    expect(w.relaunched()).toBe(0);
    expect(w.written).toEqual([]);
    expect(w.logged.at(-1)).toMatch(/ignored .* from a window that is not Settings/);
    // M39g: nothing deleted, waiting, copied, opened in the island, and the target still there.
    expect(w.timers).toEqual([]);
    expect(w.jobStore.records.has("j1")).toBe(true);
    expect(w.copied).toEqual([]);
    expect(w.asked).toEqual([]);
    expect(w.navigation.take()).toEqual({ page: "accounts", card: "openai" });
    expect(w.store.get("setup.step")).toBeNull();
  });

  it("lists exactly these channels", () => {
    expect(Object.keys(world().ipc).sort()).toEqual([
      "settings:browsers",
      "settings:browsers-add",
      "settings:browsers-copy",
      "settings:browsers-remove",
      "settings:check-updates",
      "settings:chrome-check",
      "settings:chrome-launch",
      "settings:clear-history",
      "settings:delete-all",
      "settings:export-log",
      "settings:get",
      "settings:google",
      "settings:google-cancel",
      "settings:google-disconnect",
      "settings:google-start",
      "settings:help",
      "settings:history-ask-again",
      "settings:history-copy",
      "settings:history-delete",
      "settings:history-page",
      "settings:history-undo",
      "settings:open-data-folder",
      "settings:open-link",
      "settings:quit",
      "settings:restart",
      "settings:restart-to-update",
      "settings:routine-delete",
      "settings:routine-edit",
      "settings:routine-pause",
      "settings:routine-run",
      "settings:routine-undo",
      "settings:routines",
      "settings:save",
      "settings:set-clipboard",
      "settings:set-crash-reports",
      "settings:set-hear-my-names",
      "settings:set-hotkey",
      "settings:set-private-dictation",
      "settings:set-screen",
      "settings:set-send-while-speaking",
      "settings:set-spend-limit",
      "settings:set-start-with-windows",
      "settings:set-tidy-dictation",
      "settings:set-voice-mode",
      "settings:setup-key",
      "settings:setup-step",
      "settings:take-target",
      "settings:test",
      "settings:updates",
      "settings:voice-cancel",
      "settings:voice-check",
      "settings:voice-start",
      "settings:voice-status",
    ]);
  });
});

describe("settings:get never sends a key back", () => {
  it("after a save, the whole payload holds no trace of it — only that it is set", async () => {
    const w = world();
    expect(await w.call("settings:save", { OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Eng" })).toEqual({ ok: true, restart: "button" });
    const payload = (await w.call("settings:get")) as SettingsPayload;
    expect(JSON.stringify(payload)).not.toContain(SENTINEL);
    expect(JSON.stringify(payload)).not.toContain(SENTINEL.split("").reverse().join("")); // nor the stored form
    expect(payload.view["OPENAI_API_KEY"]).toEqual({ secret: true, set: true, source: "settings" });
    expect(payload.view["LINEAR_TEAM"]).toEqual({ secret: false, value: "Eng", source: "settings" });
    expect(payload.firstRun).toBe(false);
    expect(w.logged).toContain("[settings] saved: OPENAI_API_KEY, LINEAR_TEAM");
    expect(w.logged.join("\n")).not.toContain(SENTINEL);
  });

  it("from source, a key in .env is shown as set by .env, still without its value", async () => {
    const w = world({ packaged: false, env: { OPENAI_API_KEY: SENTINEL } });
    const payload = (await w.call("settings:get")) as SettingsPayload;
    expect(JSON.stringify(payload)).not.toContain(SENTINEL);
    expect(payload.view["OPENAI_API_KEY"]).toEqual({ secret: true, set: true, source: "env" });
  });

  it("first run is exactly 'no OpenAI key'", () => {
    expect(firstRun({ LLM_PROVIDER: "openai" })).toBe(true);
    expect(firstRun({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "sk-x" })).toBe(false);
    expect(firstRun({ LLM_PROVIDER: "anthropic" })).toBe(false);
  });
});

describe("settings:save when Windows will not store the key (Sejal's addition 1)", () => {
  it("encryption unavailable: says the key was not saved and why, and stores nothing", async () => {
    const w = world({ mode: "unavailable" });
    const reply = await w.call("settings:save", { OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Eng" });
    expect(reply).toEqual({ ok: false, error: NO_ENCRYPTION });
    expect(NO_ENCRYPTION).toMatch(/^Your key was not saved: Windows/);
    expect(secretRows(w.store)).toEqual([null, null, null, null]);
    expect(w.store.get("config.LINEAR_TEAM")).toBeNull();
  });

  it("encryption throws: says the key was not saved and why, and stores nothing", async () => {
    const w = world({ mode: "throws" });
    const reply = await w.call("settings:save", { OPENAI_API_KEY: SENTINEL, LINEAR_TEAM: "Eng" });
    expect(reply).toEqual({ ok: false, error: KEY_NOT_SAVED });
    expect(KEY_NOT_SAVED).toMatch(/^Your key was not saved: Windows refused/);
    expect(secretRows(w.store)).toEqual([null, null, null, null]);
    expect(w.store.get("config.LINEAR_TEAM")).toBeNull();
  });

  it("a bad value is refused with its sentence, and nothing is saved", async () => {
    const w = world();
    const reply = (await w.call("settings:save", { OPENAI_API_KEY: SENTINEL, SLACK_WEBHOOK_URL: "https://example.com/x" })) as {
      ok: false;
      error: string;
    };
    expect(reply.ok).toBe(false);
    expect(reply.error).toBe("Nothing was saved. A Slack webhook URL starts with https://hooks.slack.com/.");
    expect(reply.error).not.toContain(SENTINEL);
    expect(secretRows(w.store)).toEqual([null, null, null, null]);
  });

  it("refuses a payload that is not text fields", async () => {
    const w = world();
    expect(await w.call("settings:save", { OPENAI_API_KEY: 42 })).toEqual({ ok: false, error: "Nothing was saved." });
    expect(await w.call("settings:save", "OPENAI_API_KEY=x")).toEqual({ ok: false, error: "Nothing was saved." });
  });

  it("under the dev server, tells the window to say 'restart the app' rather than offer a button", async () => {
    const w = world({ packaged: false, canRestart: false });
    expect(await w.call("settings:save", { LINEAR_TEAM: "Eng" })).toEqual({ ok: true, restart: "manual" });
  });
});

describe("settings:set-clipboard applies at once", () => {
  it("the very next capture drops the clipboard, and switching back restores it — no restart", async () => {
    const w = world();
    const shell = new MockShell({ context: { selectedText: "CLIP-SENTINEL", activeApp: null, activeWindowTitle: null } });
    const capture = () => captureContext(shell, new UnavailableGmail(), { includeClipboard: () => includeClipboard(w.store) });
    expect((await capture()).context.selectedText).toBe("CLIP-SENTINEL");
    expect(await w.call("settings:set-clipboard", false)).toEqual({ includeClipboard: false });
    expect((await capture()).context.selectedText).toBeNull();
    expect(await w.call("settings:set-clipboard", true)).toEqual({ includeClipboard: true });
    expect((await capture()).context.selectedText).toBe("CLIP-SENTINEL");
  });

  it("ignores anything but true or false", async () => {
    const w = world();
    expect(await w.call("settings:set-clipboard", "0")).toBeNull();
    expect(includeClipboard(w.store)).toBe(true);
  });
});

describe("settings:set-send-while-speaking (M41c)", () => {
  it("is on by default (Sejal, 2026-12-10); switching it is stored and reported back", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).sendWhileSpeaking).toBe(true);
    expect(sendWhileSpeaking(w.store)).toBe(true);
    expect(await w.call("settings:set-send-while-speaking", false)).toEqual({ sendWhileSpeaking: false });
    expect(sendWhileSpeaking(w.store)).toBe(false);
    expect(((await w.call("settings:get")) as SettingsPayload).sendWhileSpeaking).toBe(false);
    expect(await w.call("settings:set-send-while-speaking", true)).toEqual({ sendWhileSpeaking: true });
    expect(sendWhileSpeaking(w.store)).toBe(true);
  });

  it("ignores anything but a boolean", async () => {
    const w = world();
    await w.call("settings:set-send-while-speaking", false);
    expect(await w.call("settings:set-send-while-speaking", "on")).toBeNull();
    expect(await w.call("settings:set-send-while-speaking", 1)).toBeNull();
    expect(sendWhileSpeaking(w.store)).toBe(false);
  });
});

describe("settings:set-hear-my-names (M41e)", () => {
  it("is off by default (until her voice test shows it helps); switching it is stored and reported back", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).hearMyNames).toBe(false);
    expect(hearMyNames(w.store)).toBe(false);
    expect(await w.call("settings:set-hear-my-names", true)).toEqual({ hearMyNames: true });
    expect(hearMyNames(w.store)).toBe(true);
    expect(((await w.call("settings:get")) as SettingsPayload).hearMyNames).toBe(true);
    expect(await w.call("settings:set-hear-my-names", false)).toEqual({ hearMyNames: false });
    expect(hearMyNames(w.store)).toBe(false);
  });

  it("ignores anything but a boolean", async () => {
    const w = world();
    await w.call("settings:set-hear-my-names", true);
    expect(await w.call("settings:set-hear-my-names", "off")).toBeNull();
    expect(await w.call("settings:set-hear-my-names", 0)).toBeNull();
    expect(hearMyNames(w.store)).toBe(true);
  });
});

describe("settings:set-crash-reports (M42b)", () => {
  it("is on by default (Sejal, 2026-12-14); switching it goes to the one switch and is reported back", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).crashReports).toBe(true);
    expect(await w.call("settings:set-crash-reports", false)).toEqual({ crashReports: false });
    expect(((await w.call("settings:get")) as SettingsPayload).crashReports).toBe(false);
    expect(await w.call("settings:set-crash-reports", "on")).toBeNull();
    expect(((await w.call("settings:get")) as SettingsPayload).crashReports).toBe(false);
  });
});

describe("settings:set-start-with-windows (M47f)", () => {
  it("shows Windows' own state, and answers with what Windows then has, not what was asked", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).startWithWindows).toEqual({ on: true, canChange: true, note: null });
    expect(await w.call("settings:set-start-with-windows", true)).toEqual({ on: false, canChange: true, note: "Windows didn't save that." });
    expect(await w.call("settings:set-start-with-windows", "yes")).toBeNull();
    expect(w.calls).toEqual(["login:true"]);
  });
});

describe("settings:set-tidy-dictation (M41f, after its eval)", () => {
  it("is off by default (Sejal, 2026-12-10); switching it is stored and reported back", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).tidyDictation).toBe(false);
    expect(tidyDictation(w.store)).toBe(false);
    expect(await w.call("settings:set-tidy-dictation", true)).toEqual({ tidyDictation: true });
    expect(tidyDictation(w.store)).toBe(true);
    expect(((await w.call("settings:get")) as SettingsPayload).tidyDictation).toBe(true);
    expect(await w.call("settings:set-tidy-dictation", false)).toEqual({ tidyDictation: false });
    expect(tidyDictation(w.store)).toBe(false);
  });

  it("ignores anything but a boolean", async () => {
    const w = world();
    await w.call("settings:set-tidy-dictation", true);
    expect(await w.call("settings:set-tidy-dictation", "off")).toBeNull();
    expect(await w.call("settings:set-tidy-dictation", 0)).toBeNull();
    expect(tidyDictation(w.store)).toBe(true);
  });
});

describe("settings:set-private-dictation (M41f)", () => {
  it("is off by default (dictation goes to OpenAI and is cleaned); switching it is stored and reported back", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).privateDictation).toBe(false);
    expect(privateDictation(w.store)).toBe(false);
    expect(await w.call("settings:set-private-dictation", true)).toEqual({ privateDictation: true });
    expect(privateDictation(w.store)).toBe(true);
    expect(((await w.call("settings:get")) as SettingsPayload).privateDictation).toBe(true);
    expect(await w.call("settings:set-private-dictation", false)).toEqual({ privateDictation: false });
    expect(privateDictation(w.store)).toBe(false);
  });

  it("ignores anything but a boolean", async () => {
    const w = world();
    await w.call("settings:set-private-dictation", true);
    expect(await w.call("settings:set-private-dictation", "off")).toBeNull();
    expect(await w.call("settings:set-private-dictation", 0)).toBeNull();
    expect(privateDictation(w.store)).toBe(true);
  });
});

describe("settings:set-voice-mode (M37b)", () => {
  // `packaged: false`: a packaged app reads keys from Settings only, never .env, and these set the
  // key through .env.
  it("is Realtime by default; switching it is stored and reported back", async () => {
    const w = world({ packaged: false, env: { OPENAI_API_KEY: "sk-test-123" } });
    expect(((await w.call("settings:get")) as SettingsPayload).voiceMode).toEqual({ mode: "realtime", unavailable: null });
    expect(await w.call("settings:set-voice-mode", "local")).toEqual({ mode: "local" });
    expect(voiceMode(w.store)).toBe("local");
    expect(w.calls).toEqual(["voice:local"]); // told at once: a connection kept ready is let go (core/llm/realtime/spare.ts)
    expect(((await w.call("settings:get")) as SettingsPayload).voiceMode.mode).toBe("local");
    expect(await w.call("settings:set-voice-mode", "realtime")).toEqual({ mode: "realtime" });
    expect(voiceMode(w.store)).toBe("realtime");
  });

  it("ignores anything but the two modes", async () => {
    const w = world();
    expect(await w.call("settings:set-voice-mode", "cloud")).toBeNull();
    expect(await w.call("settings:set-voice-mode", true)).toBeNull();
    expect(w.calls).toEqual([]);
    expect(voiceMode(w.store)).toBe("realtime");
  });

  it("says why Realtime cannot be used, never with the key in it", async () => {
    const noKey = (await world({ packaged: false, env: {} }).call("settings:get")) as SettingsPayload;
    expect(noKey.voiceMode.unavailable).toBe(
      "OpenAI Realtime needs an OpenAI key, so every press is heard on this computer.",
    );
    const anthropic = (await world({ packaged: false, env: { LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-ant-x", OPENAI_API_KEY: "sk-test-123" } }).call(
      "settings:get",
    )) as SettingsPayload;
    expect(anthropic.voiceMode.unavailable).toBe(
      "OpenAI Realtime needs LLM_PROVIDER=openai, so every press is heard on this computer.",
    );
    const badModel = (await world({ packaged: false, env: { OPENAI_API_KEY: "sk-test-123", LLM_REALTIME_MODEL: "gpt-4o" } }).call(
      "settings:get",
    )) as SettingsPayload;
    expect(badModel.voiceMode.unavailable).toContain("LLM_REALTIME_MODEL=gpt-4o is not a Realtime model");
    expect(JSON.stringify([noKey, anthropic, badModel])).not.toContain("sk-test-123");
  });
});

describe("settings:set-screen applies at once", () => {
  it("is on by default, and switching it is stored and reported back", async () => {
    const w = world();
    expect(((await w.call("settings:get")) as SettingsPayload).seeScreen).toBe(true);
    expect(await w.call("settings:set-screen", false)).toEqual({ seeScreen: false });
    expect(seeScreen(w.store)).toBe(false);
    expect(((await w.call("settings:get")) as SettingsPayload).seeScreen).toBe(false);
    expect(await w.call("settings:set-screen", true)).toEqual({ seeScreen: true });
    expect(seeScreen(w.store)).toBe(true);
  });

  it("ignores anything but true or false", async () => {
    const w = world();
    expect(await w.call("settings:set-screen", "0")).toBeNull();
    expect(seeScreen(w.store)).toBe(true);
  });
});

describe("settings:test", () => {
  it("uses what was typed", async () => {
    const w = world();
    expect(await w.call("settings:test", "openai", { OPENAI_API_KEY: "sk-typed" })).toEqual({ sentence: OPENAI_OK });
    expect(w.calls).toEqual(["openai:sk-typed"]);
  });

  it("with nothing typed, uses the SAVED key in main — and never sends it back", async () => {
    const w = world();
    await w.call("settings:save", { OPENAI_API_KEY: SENTINEL });
    const reply = await w.call("settings:test", "openai", { OPENAI_API_KEY: "" });
    expect(w.calls).toEqual([`openai:${SENTINEL}`]);
    expect(reply).toEqual({ sentence: OPENAI_OK });
    expect(JSON.stringify(reply)).not.toContain(SENTINEL);
  });

  it("asks for a key when there is none, and calls nothing", async () => {
    const w = world();
    expect(await w.call("settings:test", "openai", {})).toEqual({ sentence: "Paste an API key first." });
    expect(w.calls).toEqual([]);
  });

  it("Slack: a bot token is checked; a webhook alone is never posted to", async () => {
    const w = world();
    expect(await w.call("settings:test", "slack", { SLACK_BOT_TOKEN: "xoxb-1" })).toEqual({ sentence: SLACK_OK });
    expect(await w.call("settings:test", "slack", { SLACK_WEBHOOK_URL: "https://hooks.slack.com/x" })).toEqual({
      sentence: WEBHOOK_UNTESTED,
    });
    expect(w.calls).toEqual(["slack:xoxb-1"]);
  });

  it("a connector says it accepted the key, or says why not in the app's own words", async () => {
    const w = world();
    expect(await w.call("settings:test", "linear", { LINEAR_API_KEY: "good" })).toEqual({ sentence: "Linear accepted the key." });
    expect(await w.call("settings:test", "github", { GITHUB_TOKEN: "bad" })).toEqual({
      sentence: "GitHub rejected my access — check the GitHub key in Settings (GITHUB_TOKEN in .env from source), then restart me.",
    });
  });

  it("refuses a section it does not know", async () => {
    const w = world();
    expect(await w.call("settings:test", "spotify", {})).toBeNull();
    expect(w.calls).toEqual([]);
  });
});

describe("settings:help and settings:restart", () => {
  it("opens only the fixed address for a known id", async () => {
    const w = world();
    await w.call("settings:help", "openai-keys");
    await w.call("settings:help", "https://evil.example/");
    await w.call("settings:help", "constructor");
    expect(w.opened).toEqual([HELP_URLS["openai-keys"]]);
    // M42c: web pages, and these two pages of Windows' own Settings. Nothing else.
    const others = Object.values(HELP_URLS).filter((url) => !url.startsWith("https://"));
    expect(others).toEqual(["ms-settings:privacy-microphone", "ms-settings:sound"]);
  });

  it("restarts when this run can; under the dev server it says what to do and does not", async () => {
    const packaged = world();
    expect(await packaged.call("settings:restart")).toEqual({ restarted: true });
    expect(packaged.relaunched()).toBe(1);
    const devServer = world({ packaged: false, canRestart: false });
    expect(await devServer.call("settings:restart")).toEqual({ restarted: false, sentence: DEV_SERVER_RESTART });
    expect(devServer.relaunched()).toBe(0);
    expect(((await devServer.call("settings:get")) as SettingsPayload).canRestart).toBe(false);
  });

  // M42 F3. Where Restart now was pressed is remembered for the next start, checked like any input.
  it("remembers where it was pressed, only a known page and card, and not under the dev server", async () => {
    const w = world();
    await w.call("settings:restart", { page: "voice-privacy", card: "voice" });
    expect(takeReopen(w.store)).toEqual({ page: "voice-privacy", card: "voice" });
    expect(takeReopen(w.store)).toBeNull();
    await w.call("settings:restart", { page: "file:///C:/", card: "voice" });
    expect(takeReopen(w.store)).toBeNull();
    await w.call("settings:restart");
    expect(takeReopen(w.store)).toBeNull();
    expect(w.relaunched()).toBe(3);
    const devServer = world({ packaged: false, canRestart: false });
    await devServer.call("settings:restart", { page: "status" });
    expect(takeReopen(devServer.store)).toBeNull();
  });

  it("canRelaunch: the installed app and a plain `electron .` can; the dev server cannot", () => {
    expect(canRelaunch({ packaged: true, devServerUrl: undefined })).toBe(true);
    expect(canRelaunch({ packaged: true, devServerUrl: "http://localhost:5173" })).toBe(true);
    expect(canRelaunch({ packaged: false, devServerUrl: undefined })).toBe(true);
    expect(canRelaunch({ packaged: false, devServerUrl: "  " })).toBe(true);
    expect(canRelaunch({ packaged: false, devServerUrl: "http://localhost:5173" })).toBe(false);
  });
});

// M35 (B3). The agent's Chrome. `chrome.verified` — which puts Gmail and Notion on the next run's
// menu — is written ONLY by a check that passed.
describe("settings:chrome-launch and settings:chrome-check", () => {
  it("a passing launch records the pass, and says to restart when Gmail is not on this run's menu", async () => {
    const w = world({ chromeActive: false });
    const reply = await w.call("settings:chrome-launch");
    expect(w.calls).toEqual(["chrome:launch"]);
    expect(w.store.get(CHROME_VERIFIED)).toBe("1");
    expect(reply).toEqual({
      ok: true,
      sentence: `${chromeCheckSentence({ kind: "ok", port: 57519, signInBlocked: false })} Restart to turn on Gmail and Notion.`,
      restartToApply: true,
    });
    expect(((await w.call("settings:get")) as SettingsPayload).chrome).toEqual({ active: false, fromEnv: false, verified: true });
  });

  it("needs no restart when Gmail and Notion are already on this run's menu", async () => {
    const w = world({ chromeActive: true });
    expect(await w.call("settings:chrome-check")).toEqual({
      ok: true,
      sentence: chromeCheckSentence({ kind: "ok", port: 57519, signInBlocked: false }),
      restartToApply: false,
    });
  });

  it.each<ChromeCheck>([
    { kind: "not-found" },
    { kind: "not-started" },
    { kind: "not-running" },
    { kind: "exposed", port: 9222 },
  ])("a failing result ($kind) records nothing and says why", async (check) => {
    const w = world({ chrome: check });
    const reply = await w.call("settings:chrome-launch");
    expect(w.store.get(CHROME_VERIFIED)).toBeNull();
    expect(reply).toEqual({ ok: false, sentence: chromeCheckSentence(check), restartToApply: false });
  });

  it("a failure later never clears an earlier pass (a closed Chrome is not a reason to drop Gmail)", async () => {
    const w = world();
    await w.call("settings:chrome-launch");
    const later = world({ chrome: { kind: "not-running" } });
    later.store.set(CHROME_VERIFIED, "1");
    await later.call("settings:chrome-check");
    expect(later.store.get(CHROME_VERIFIED)).toBe("1");
  });

  it("Google refused sign-in: still a pass (the connection works), and the window and log say so", async () => {
    const check: ChromeCheck = { kind: "ok", port: 57519, signInBlocked: true };
    const w = world({ chrome: check, chromeActive: true });
    const reply = await w.call("settings:chrome-check");
    expect(w.store.get(CHROME_VERIFIED)).toBe("1");
    expect(reply).toEqual({ ok: true, sentence: chromeCheckSentence(check), restartToApply: false });
    expect((reply as { sentence: string }).sentence).toContain("Google refused");
    expect(w.logged).toContain("[settings] agent Chrome: ok (Google refused sign-in)");
  });

  it("from source with CHROME_DEBUG_URL, the window is told so", async () => {
    const w = world({ packaged: false, env: { CHROME_DEBUG_URL: "http://127.0.0.1:9222" }, chromeActive: true });
    expect(((await w.call("settings:get")) as SettingsPayload).chrome.fromEnv).toBe(true);
  });
});

// M35 (B5). "Your data": the folder, Export log, Delete all my data. Every effect is a fake that
// records its call, so the ORDER and the refusals are what is tested here; the real dialogs, files
// and Chrome are scripts/ask-recon/settings-window.ts (phase 4).
describe("settings:open-data-folder", () => {
  it("opens main's folder; the page names nothing", async () => {
    const w = world();
    expect(await w.call("settings:open-data-folder", "C:\\Windows")).toBeNull();
    expect(w.calls).toEqual(["data:open-folder"]);
  });
});

describe("settings:export-log", () => {
  const CONTENT = "Dear Jo, the quarterly numbers are attached";
  const LOGS = [
    `2026-11-20T10:00:00.000Z INFO [main] ok [email hint: sent, check 8ms; clipboard: 0 chars]: \u2063${CONTENT}`,
    "2026-11-20T10:00:01.000Z INFO [main] data folder: C:\\Users\\Jo Doe\\AppData\\Local\\Temp\\x (--data-dir)",
    "2026-11-20T10:00:02.000Z INFO [settings] saved for jo.doe@example.com with sk-proj-ABCDEFGHIJKLMNOPQRSTUV",
  ];

  it("cancelled: nothing written, and it says so", async () => {
    const w = world({ savePath: null, logs: LOGS });
    expect(await w.call("settings:export-log", { includeContent: false })).toEqual({ saved: false, sentence: "Not saved." });
    expect(w.written).toEqual([]);
  });

  it("offers a dated file name, and names only the file in its answer", async () => {
    const w = world({ logs: LOGS });
    expect(await w.call("settings:export-log", { includeContent: false })).toEqual({
      saved: true,
      sentence: "Saved the log as export.txt.",
    });
    expect(w.calls).toEqual(["data:choose:voice-agent-log-20261120-1405.txt"]);
  });

  it("by default: content left out; key, email and user folder masked; the app's own words kept", async () => {
    const w = world({ logs: LOGS });
    await w.call("settings:export-log", { includeContent: false });
    const text = w.written[0]!.text;
    expect(text).not.toContain(CONTENT);
    expect(text).not.toContain("sk-proj-ABCDEFGHIJKLMNOPQRSTUV");
    expect(text).not.toContain("jo.doe@example.com");
    expect(text).not.toContain("Jo Doe");
    expect(text).toContain("[main] ok [email hint: sent, check 8ms; clipboard: 0 chars]: [content not exported]");
    expect(text).toContain("Content: left out");
    expect(text).toContain("App: Voice Agent 1.0.0-test");
    expect(w.logged).toContain("[settings] exported the log (content left out)");
  });

  it("includeContent only when it is exactly true — and the masks still apply", async () => {
    for (const odd of [{ includeContent: "true" }, { includeContent: 1 }, "includeContent", null, undefined]) {
      const w = world({ logs: LOGS });
      await w.call("settings:export-log", odd);
      expect(w.written[0]!.text, JSON.stringify(odd)).not.toContain(CONTENT);
    }
    const w = world({ logs: LOGS });
    await w.call("settings:export-log", { includeContent: true });
    const text = w.written[0]!.text;
    expect(text).toContain(CONTENT);
    expect(text).not.toContain("\u2063");
    expect(text).not.toContain("sk-proj-ABCDEFGHIJKLMNOPQRSTUV");
    expect(text).not.toContain("jo.doe@example.com");
    expect(text).toContain("Content: INCLUDED");
  });

  it("masks this run's own keys by value, whatever their shape", async () => {
    const w = world({ logs: ["x INFO [main] the token is plainvalue-12345"], knownSecrets: ["plainvalue-12345"] });
    await w.call("settings:export-log", { includeContent: false });
    expect(w.written[0]!.text).not.toContain("plainvalue-12345");
  });

  it("a folder it can't write to: a plain sentence, and the cause in the log (never the path's text in the sentence)", async () => {
    const w = world({ logs: LOGS, writeThrows: true });
    expect(await w.call("settings:export-log", {})).toEqual({
      saved: false,
      sentence: "The log couldn't be saved there. Choose another folder and try again.",
    });
    expect(w.logged.at(-1)).toMatch(/^\[settings\] export log failed: Error \(code EACCES/);
  });
});

describe("settings:delete-all", () => {
  it("asks main for a NATIVE confirm with the fixed wording; Cancel deletes nothing and stops nothing", async () => {
    const w = world({ confirm: false });
    expect(await w.call("settings:delete-all")).toEqual({ started: false, sentence: "Nothing was deleted." });
    expect(w.calls).toEqual(["data:confirm:Delete everything/Cancel"]);
    expect(w.relaunched()).toBe(0);
  });

  it("confirmed: stop the agent's Chrome, clear web storage, mark, THEN restart — in that order", async () => {
    const w = world({ confirm: true });
    expect(await w.call("settings:delete-all")).toEqual({ started: true, sentence: "Deleting your data and restarting…" });
    expect(w.calls).toEqual([
      "data:confirm:Delete everything/Cancel",
      "data:stop-chrome",
      "data:clear-web",
      "login:remove",
      "data:mark",
      "relaunch",
    ]);
  });

  it("a step that fails is logged and the rest still runs (the wipe then says what it could not delete)", async () => {
    const w = world({ confirm: true, stopThrows: true });
    await w.call("settings:delete-all");
    expect(w.calls).toEqual(["data:confirm:Delete everything/Cancel", "data:stop-chrome", "data:clear-web", "login:remove", "data:mark", "relaunch"]);
    const line = w.logged.find((entry) => entry.startsWith("[settings] agent Chrome before the wipe:"));
    expect(line).toMatch(/^\[settings\] agent Chrome before the wipe: TypeError( |$)/);
    expect(line).not.toContain("fetch failed"); // the cause, never the message (describeFailure)
  });

  it("under the dev server: marks and quits instead of relaunching, and says so", async () => {
    const w = world({ confirm: true, canRestart: false });
    const reply = (await w.call("settings:delete-all")) as { sentence: string };
    expect(w.calls.slice(-2)).toEqual(["data:mark", "quit"]);
    expect(w.relaunched()).toBe(0);
    expect(reply.sentence).toMatch(/next starts.*npm run dev/);
  });

  it("the confirm's wording names everything it deletes, and the Chrome sign-out", async () => {
    const { DELETE_CONFIRM } = await import("../src/main/settings/settingsHandlers.ts");
    for (const thing of ["memory", "action log", "saved keys", "logs", "Chrome profile", "signs that Chrome out", "can't be undone"]) {
      expect(DELETE_CONFIRM.detail).toContain(thing);
    }
  });
});

describe("the Routines page's calls (M47e)", () => {
  it("each reaches the routines with the id, and an edit with its words and schedule and nothing else", async () => {
    const w = world();
    expect(await w.call("settings:routines")).toEqual([]);
    expect(await w.call("settings:routine-run", "r1")).toEqual({ ok: true });
    expect(await w.call("settings:routine-pause", "r1", false)).toEqual({ ok: true });
    expect(await w.call("settings:routine-edit", "r1", { what: "x", when: { repeat: "weekly" }, sends: ["sendMessage"] })).toEqual({ ok: false, sentence: "No." });
    expect(await w.call("settings:routine-delete", "r1")).toEqual({ ok: true });
    expect(await w.call("settings:routine-undo", "r1")).toEqual({ restored: true });
    expect(w.calls).toEqual([
      "routines:list",
      "routines:run:r1",
      "routines:pause:r1:false",
      'routines:edit:r1:{"what":"x","when":{"repeat":"weekly"}}',
      "routines:delete:r1",
      "routines:undo:r1",
    ]);
  });

  it("ignores an id that is not text, a pause that is not yes or no, and an edit with nothing in it", async () => {
    const w = world();
    for (const channel of ["run", "pause", "edit", "delete", "undo"]) expect(await w.call(`settings:routine-${channel}`, 7, true)).toBeNull();
    expect(await w.call("settings:routine-pause", "r1", "yes")).toBeNull();
    expect(await w.call("settings:routine-edit", "r1", null)).toBeNull();
    expect(w.calls).toEqual([]);
  });

  it("before the routines have started, says nothing is there yet", async () => {
    const w = world({ noRoutines: true });
    expect(await w.call("settings:routines")).toBeNull();
    expect(await w.call("settings:routine-edit", "r1", {})).toBeNull();
    expect(await w.call("settings:routine-undo", "r1")).toEqual({ restored: false });
  });
});

// M38c. "Clear history": past instructions and answers, and the log file. Facts, settings and keys
// stay; so do live jobs and the pill's.
describe("settings:clear-history", () => {
  it("asks main for a NATIVE confirm with the fixed wording; Cancel clears nothing", async () => {
    const w = world({ clearConfirm: false });
    expect(await w.call("settings:clear-history")).toEqual({ cleared: false, sentence: "Nothing was cleared." });
    expect(w.calls).toEqual(["data:confirm-clear:Clear history/Cancel"]);
  });

  it("confirmed: the database, then the log file, then one line saying how much — with no text of any turn", async () => {
    const w = world({ clearConfirm: true });
    expect(await w.call("settings:clear-history")).toEqual({ cleared: true, sentence: "History cleared." });
    expect(w.calls).toEqual(["data:confirm-clear:Clear history/Cancel", "data:clear-history", "data:clear-log"]);
    expect(w.logged.at(-1)).toBe("[settings] cleared history: 12 turns, 30 log rows");
  });

  it("the file not rebuilt: says its text may still be in the data file", async () => {
    const w = world({ clearConfirm: true, cleared: { jobs: 2, rows: 3, compacted: false } });
    const reply = (await w.call("settings:clear-history")) as { cleared: boolean; sentence: string };
    expect(reply.cleared).toBe(true);
    expect(reply.sentence).toMatch(/^History cleared, but .*data file/);
    expect(w.logged.at(-1)).toBe("[settings] cleared history: 2 turns, 3 log rows; the file was not compacted");
  });

  it("the log file not removed: says so", async () => {
    const w = world({ clearConfirm: true, logCleared: false });
    const reply = (await w.call("settings:clear-history")) as { cleared: boolean; sentence: string };
    expect(reply.cleared).toBe(true);
    expect(reply.sentence).toMatch(/^History cleared, but .*log file/);
  });

  it("the database refuses: NOTHING was deleted, so the log is left too, and the line names the cause, never the message", async () => {
    const w = world({ clearConfirm: true, clearThrows: true });
    const reply = (await w.call("settings:clear-history")) as { cleared: boolean; sentence: string };
    expect(reply.cleared).toBe(false);
    expect(reply.sentence).toMatch(/nothing was deleted/i);
    expect(w.calls).not.toContain("data:clear-log");
    const line = w.logged.find((entry) => entry.startsWith("[settings] clear history failed:"));
    expect(line).toBeDefined();
    expect(line).not.toContain("database is locked");
  });

  it("the confirm's wording says what goes, what stays, and that follow-ups lose it", async () => {
    const { CLEAR_HISTORY_CONFIRM } = await import("../src/main/settings/settingsHandlers.ts");
    for (const thing of [
      "past instructions",
      "answers",
      "log file",
      "Follow-up questions",
      "Remembered facts",
      "your routines",
      "settings",
      "keys",
      "still listed in the notch",
      "can't be undone",
    ]) {
      expect(CLEAR_HISTORY_CONFIRM.detail).toContain(thing);
    }
  });
});

describe("after a wipe, the sentence is shown once", () => {
  it("the first payload carries it; later ones do not", async () => {
    const w = world({ wiped: "Your data was deleted." });
    expect(((await w.call("settings:get")) as SettingsPayload).data).toEqual({
      folder: "C:\\Users\\me\\AppData\\Roaming\\voice-agent",
      wiped: "Your data was deleted.",
    });
    expect(((await w.call("settings:get")) as SettingsPayload).data.wiped).toBeNull();
  });
});

// M35 (B7). The optional voice download. The page starts it and polls; main holds every URL and
// path. The real downloader is tests/VoiceDownloader.test.ts.
// M42c.
describe("the guided setup's key", () => {
  const read = async (w: ReturnType<typeof world>) => (await w.call("settings:get")) as { setup: string | null; firstRun: boolean };

  it("checked, saved encrypted, the next step written down, then restarted", async () => {
    const w = world();
    expect(await read(w)).toMatchObject({ setup: "key", firstRun: true });
    expect(await w.call("settings:setup-key", `  ${SENTINEL}\n`, false)).toEqual({ saved: true, restart: "now" });
    expect(w.calls).toEqual([`openai:${SENTINEL}`, "relaunch"]);
    expect(w.store.get("secret.OPENAI_API_KEY")).not.toBeNull();
    expect(w.store.get("secret.OPENAI_API_KEY")).not.toContain(SENTINEL);
    expect(await read(w)).toMatchObject({ setup: "microphone", firstRun: false });
    expect(w.logged.join()).not.toContain(SENTINEL);
  });

  it("rejected by OpenAI: nothing saved, no restart, and no offer to save it anyway", async () => {
    const w = world({ openai: { kind: "status", status: 401, code: "invalid_api_key" } });
    expect(await w.call("settings:setup-key", SENTINEL, false)).toMatchObject({ saved: false, canSaveAnyway: false });
    expect(secretRows(w.store)).toEqual([null, null, null, null]);
    expect(w.relaunched()).toBe(0);
    expect((await read(w)).setup).toBe("key");
  });

  it("couldn't be checked: nothing is saved until it is asked for, and then without asking OpenAI again", async () => {
    const w = world({ openai: { kind: "network" } });
    expect(await w.call("settings:setup-key", SENTINEL, false)).toMatchObject({ saved: false, canSaveAnyway: true });
    expect(secretRows(w.store)).toEqual([null, null, null, null]);
    expect(await w.call("settings:setup-key", SENTINEL, true)).toEqual({ saved: true, restart: "now" });
    expect(w.calls).toEqual([`openai:${SENTINEL}`, "relaunch"]);
  });

  it("under the dev server it is saved and says to start again by hand; blank or not text is refused", async () => {
    const w = world({ packaged: false, canRestart: false });
    expect(await w.call("settings:setup-key", SENTINEL, false)).toEqual({ saved: true, restart: "manual" });
    expect(w.relaunched()).toBe(0);
    for (const bad of ["  ", null, 4]) expect(await world().call("settings:setup-key", bad, true)).toMatchObject({ saved: false });
  });

  it("no encryption on this PC: the refusal is shown, and the setup stays at the key", async () => {
    const w = world({ mode: "unavailable" });
    expect(await w.call("settings:setup-key", SENTINEL, true)).toMatchObject({ saved: false });
    expect(w.relaunched()).toBe(0);
    expect(w.store.get("setup.step")).toBeNull();
  });

  it("a step is written down; anything else is not", async () => {
    const w = world();
    expect(await w.call("settings:setup-step", "done")).toEqual({ step: "done" });
    expect((await read(w)).setup).toBeNull();
    expect(await w.call("settings:setup-step", "everything")).toBeNull();
    expect(w.store.get("setup.step")).toBe("done");
  });
});

describe("updates (M42f)", () => {
  it("the page asks, main answers: what is known, a look now, and the restart", async () => {
    const w = world({});
    expect(((await w.call("settings:get")) as SettingsPayload).updates).toMatchObject({ version: "1.0.0-beta.1" });
    expect(await w.call("settings:updates")).toMatchObject({ state: { kind: "current" } });
    expect(w.updateCalls).toEqual([]);
    await w.call("settings:check-updates");
    expect(await w.call("settings:restart-to-update")).toEqual({ restarting: true });
    expect(w.updateCalls).toEqual(["check", "restart"]);
  });
});

describe("this month's spend and the limit (M42d)", () => {
  it("the payload has the month; a limit applies at once, and the log has the amount only", async () => {
    const w = world();
    w.spend.add(2);
    expect(((await w.call("settings:get")) as SettingsPayload).spend).toEqual({ usd: 2, unpriced: 0, since: null, limit: null, reached: false });
    expect(await w.call("settings:set-spend-limit", "$2")).toEqual({ ok: true, sentence: null });
    expect(w.spend.reached()).toBe(true);
    expect(((await w.call("settings:get")) as SettingsPayload).spend).toMatchObject({ limit: 2, reached: true });
    expect(await w.call("settings:set-spend-limit", null)).toEqual({ ok: true, sentence: null });
    expect(w.spend.reached()).toBe(false);
    expect(w.logged).toEqual(["[settings] monthly limit: $2.00", "[settings] monthly limit: off"]);
  });

  it("something that isn't an amount is refused, and leaves the limit that was there", async () => {
    const w = world();
    await w.call("settings:set-spend-limit", "5");
    for (const bad of ["", "0", "lots", "5,50"]) {
      expect(await w.call("settings:set-spend-limit", bad), bad).toEqual({ ok: false, sentence: LIMIT_INVALID });
    }
    for (const bad of [5, undefined, {}, true]) expect(await w.call("settings:set-spend-limit", bad)).toBeNull();
    expect(w.spend.limit()).toBe(5);
  });
});

describe("quitting and the hotkey", () => {
  it("quits; with work running, only when asked twice", async () => {
    const idle = world();
    expect(await idle.call("settings:quit", false)).toEqual({ quitting: true });
    expect(idle.calls).toEqual(["app:quit"]);
    const busy = world({ busy: true });
    expect(await busy.call("settings:quit", false)).toEqual({ quitting: false, sentence: QUIT_BUSY });
    expect(busy.calls).toEqual([]);
    expect(await busy.call("settings:quit", true)).toEqual({ quitting: true });
  });

  it("a routine that would not run is asked about too, in the same question", async () => {
    const loses = "Your next routine is today at 6:00 PM, and it won't run while Voice Agent is closed.";
    const w = world({ quittingLoses: loses });
    expect(await w.call("settings:quit", false)).toEqual({ quitting: false, sentence: loses });
    expect(w.calls).toEqual([]);
    expect(await world({ busy: true, quittingLoses: loses }).call("settings:quit", false)).toEqual({ quitting: false, sentence: `${QUIT_BUSY} ${loses}` });
    expect(await w.call("settings:quit", true)).toEqual({ quitting: true });
  });

  it("passes the choice on, and the answer back", async () => {
    const w = world();
    expect(await w.call("settings:set-hotkey", "Alt+Space")).toMatchObject({ ok: false, sentence: "Another program is using it." });
    expect(await w.call("settings:set-hotkey", 7)).toBeNull();
    expect(w.calls).toEqual(["hotkey:Alt+Space"]);
  });
});

describe("the voice channels", () => {
  it("the payload says where the voice stands and the size the button says", async () => {
    const payload = (await world().call("settings:get")) as SettingsPayload;
    expect(payload.voice).toEqual({ state: { state: "not-installed" }, sizeLabel: "about 240 MB" });
  });

  it("start returns at once (the page polls), and status then shows the progress", async () => {
    const w = world();
    expect(await w.call("settings:voice-start", "https://evil.example/x.zip")).toMatchObject({ state: "downloading" });
    expect(w.calls).toEqual(["voice:start"]);
    expect(await w.call("settings:voice-status")).toEqual({ state: "downloading", label: "the voice (ljspeech)", received: 0, total: 242_172_243 });
    expect(w.logged).toContain("[settings] voice download: started");
  });

  it("cancel and check again reach the downloader; nothing the page sends is used", async () => {
    const w = world({ voice: { state: "needs-vc-runtime", sentence: "x" } });
    await w.call("settings:voice-cancel", "C:\\Windows");
    expect(await w.call("settings:voice-check", { path: "C:\\x" })).toEqual({ state: "installed", restartToApply: true });
    expect(w.calls).toEqual(["voice:cancel", "voice:check"]);
  });

  it("the VC++ link is a fixed id that opens Microsoft's own download", async () => {
    const w = world();
    await w.call("settings:help", "vc-redist");
    expect(w.opened).toEqual(["https://aka.ms/vs/17/release/vc_redist.x64.exe"]);
  });

  it("the delete confirm says the voice files are kept, and where", async () => {
    const { DELETE_CONFIRM } = await import("../src/main/settings/settingsHandlers.ts");
    expect(DELETE_CONFIRM.detail).toContain("Downloaded voice files are kept, in the speech folder inside your data folder.");
  });
});

// M39g. The History page and the deep link. Every call names an entry by id: the text that is
// copied or put in the island is read from the store here, never taken from the page.
describe("the History page's channels (M39g)", () => {
  const three = (): JobRecord[] => [
    historyJob("a", 1000, { instruction: "email Sam the notes" }),
    historyJob("b", 2000, { instruction: "post to slack", state: "cancelled", result: null }),
    historyJob("c", 3000, { instruction: "what time is it", kind: "status", result: "It's 2:51 PM." }),
  ];
  const ids = (page: unknown): string[] => (page as { id: string }[]).map((item) => item.id);

  it("a page: newest first, searched as the box holds it, a status word by its tag", async () => {
    const w = world({ jobs: three() });
    expect(ids(await w.call("settings:history-page", "", undefined))).toEqual(["c", "b", "a"]);
    expect(ids(await w.call("settings:history-page", "SAM", undefined))).toEqual(["a"]);
    expect(ids(await w.call("settings:history-page", "cancelled", undefined))).toEqual(["b"]);
    expect(ids(await w.call("settings:history-page", "", 3000))).toEqual(["b", "a"]);
  });

  it("a `before` that is not a time reads nothing", async () => {
    const w = world({ jobs: three() });
    expect(await w.call("settings:history-page", "", "3000")).toEqual([]);
    expect(await w.call("settings:history-page", "", Number.NaN)).toEqual([]);
  });

  it("delete: the entry leaves the page at once, and the delete waits out the Undo before it commits", async () => {
    const w = world({ jobs: three() });
    expect(await w.call("settings:history-delete", "a")).toEqual({ deleted: true });
    expect(w.timers.map((timer) => timer.ms)).toEqual([UNDO_MS]);
    expect(w.committed).toEqual([]);
    expect(ids(await w.call("settings:history-page", "", undefined))).toEqual(["c", "b"]);
    w.runTimers();
    expect(w.committed).toEqual(["a"]);
    expect(w.jobStore.records.has("a")).toBe(false);
  });

  it("undo inside the wait: nothing is ever deleted, and the entry is back on the page", async () => {
    const w = world({ jobs: three() });
    await w.call("settings:history-delete", "a");
    expect(await w.call("settings:history-undo", "a")).toEqual({ restored: true });
    w.runTimers();
    expect(w.committed).toEqual([]);
    expect(ids(await w.call("settings:history-page", "", undefined))).toEqual(["c", "b", "a"]);
    // Too late: nothing was waiting.
    expect(await w.call("settings:history-undo", "a")).toEqual({ restored: false });
  });

  it("an entry Clear history would keep is refused AT ONCE with its sentence, and nothing waits", async () => {
    const w = world({ jobs: three(), verdict: (id) => (id === "a" ? "kept" : "missing") });
    expect(await w.call("settings:history-delete", "a")).toEqual({
      deleted: false,
      sentence: "That one is still running or still in the notch, so it can't be deleted yet.",
    });
    expect(await w.call("settings:history-delete", "zz")).toEqual({ deleted: false, sentence: "That entry is already gone." });
    expect(w.timers).toEqual([]);
    expect(ids(await w.call("settings:history-page", "", undefined))).toContain("a");
  });

  it("an id that is not text, or is empty or huge, is ignored", async () => {
    const w = world({ jobs: three() });
    for (const id of [undefined, 3, "", "x".repeat(201), { id: "a" }]) {
      expect(await w.call("settings:history-delete", id)).toBeNull();
    }
    expect(w.timers).toEqual([]);
  });

  it("copy: the entry's own answer, read in main; nothing for an entry with no answer or one being deleted", async () => {
    const w = world({ jobs: three() });
    expect(await w.call("settings:history-copy", "c")).toEqual({ copied: true });
    expect(w.copied).toEqual(["It's 2:51 PM."]);
    expect(await w.call("settings:history-copy", "b")).toEqual({ copied: false });
    await w.call("settings:history-delete", "a");
    expect(await w.call("settings:history-copy", "a")).toEqual({ copied: false });
    expect(w.copied).toEqual(["It's 2:51 PM."]);
    // The log line names the act, never the text.
    expect(w.logged.join("\n")).not.toContain("2:51");
  });

  it("copy: a clipboard that cannot be written is never reported as copied (M42a)", async () => {
    const w = world({ jobs: three(), copyFails: true });
    expect(await w.call("settings:history-copy", "c")).toEqual({ copied: false });
    expect(w.copied).toEqual([]);
    expect(w.logged.at(-1)).toBe("[settings] the clipboard could not be written: nothing was copied");
  });

  it("ask again: the entry's own instruction goes to the island; nothing for one being deleted or unknown", async () => {
    const w = world({ jobs: three() });
    expect(await w.call("settings:history-ask-again", "a")).toEqual({ opened: true });
    expect(w.asked).toEqual(["email Sam the notes"]);
    await w.call("settings:history-delete", "b");
    expect(await w.call("settings:history-ask-again", "b")).toEqual({ opened: false });
    expect(await w.call("settings:history-ask-again", "zz")).toEqual({ opened: false });
    expect(w.asked).toEqual(["email Sam the notes"]);
    expect(w.logged.join("\n")).not.toContain("email Sam");
  });

  it("a link in an answer opens only when the island would open it", async () => {
    const w = world();
    await w.call("settings:open-link", "https://github.com/x/y/issues/1");
    await w.call("settings:open-link", "javascript:alert(1)");
    await w.call("settings:open-link", "https://evil.example/");
    await w.call("settings:open-link", 42);
    expect(w.opened).toEqual(["https://github.com/x/y/issues/1"]);
  });

  it("the deep link is taken once", async () => {
    const w = world();
    const target: SettingsTarget = { page: "voice-privacy", card: "pointing" };
    w.navigation.request(target);
    expect(await w.call("settings:take-target")).toEqual(target);
    expect(await w.call("settings:take-target")).toBeNull();
  });

  it("the payload carries the hotkeys main was granted", async () => {
    const payload = (await world().call("settings:get")) as SettingsPayload;
    expect(payload.hotkeys).toEqual([{ label: "Open the notch and listen", keys: "Ctrl+Shift+Space" }]);
  });
});

// M39g. The Undo holder itself: closing the window or quitting commits what was waiting.
describe("HistoryDeletes (M39g)", () => {
  it("commitAll commits every waiting delete at once, and after it nothing can be undone", async () => {
    const w = world({ jobs: [historyJob("a", 1000), historyJob("b", 2000)] });
    await w.call("settings:history-delete", "a");
    await w.call("settings:history-delete", "b");
    w.deletes.commitAll();
    expect(w.committed.sort()).toEqual(["a", "b"]);
    expect(w.timers.every((timer) => timer.cleared)).toBe(true);
    expect(w.deletes.undo("a")).toBe(false);
    // A timer that fires late commits nothing twice.
    for (const timer of w.timers) timer.callback();
    expect(w.committed).toHaveLength(2);
  });

  it("a second delete of the same entry keeps the first wait", async () => {
    const w = world({ jobs: [historyJob("a", 1000)] });
    await w.call("settings:history-delete", "a");
    w.deletes.schedule("a");
    expect(w.timers).toHaveLength(1);
  });

  it("a commit the database refuses is logged without its text, and never thrown", () => {
    const logged: string[] = [];
    let fire: () => void = () => undefined;
    const deletes = new HistoryDeletes({
      commit: () => {
        throw Object.assign(new Error("database is locked: summarize zebra"), { name: "SqliteError", code: "SQLITE_BUSY" });
      },
      log: (line) => void logged.push(line),
      setTimer: (callback) => ((fire = callback), 1),
      clearTimer: () => undefined,
    });
    deletes.schedule("a");
    expect(() => fire()).not.toThrow();
    expect(logged).toEqual(["[settings] deleting a history entry failed: the database refused"]);
    expect(deletes.hidden().size).toBe(0);
  });
});
