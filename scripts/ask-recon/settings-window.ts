// Settings-window recon (M35, B2b checks S3–S6 in docs/M35-release-checklist.md).
//
//   npm run build
//   node scripts/ask-recon/run.mjs settings-window
//
// What it opens: ONE HIDDEN window — the real settings page with its real preload, wired to the
// real handlers (src/main/settings/settingsHandlers.ts), the real SQLite settings store and the
// real Electron `safeStorage`, in a THROWAWAY user-data folder under the temp dir (deleted at the
// end). No OS keys, no mouse, no network, no model call: the page is driven with
// executeJavaScript, and the Test buttons are never pressed (their checks are stubs that fail
// the run if called).
//
// What it asserts:
//   S3  a saved key is in NO main→renderer reply, not in the page's HTML, not in any input value
//       and not in web storage — the window sees only set / not set. A typed key travels
//       renderer→main only on settings:save (and settings:test, which is never pressed here).
//   S4  the saved key is in plaintext NOWHERE under the user-data folder (UTF-8 and UTF-16LE),
//       with a positive control proving the search finds a planted copy.
//   S5  the clipboard toggle, switched in the page, changes the very next captureContext — off
//       drops the clipboard, on restores it — with no restart.
//   S6  with encryption refused (a SecretBox whose available() is false; safeStorage itself cannot
//       be switched off), Save shows the "not saved" sentence, the typed key stays in its box, and
//       nothing is stored.
//   B3  (phase 3) the page's own "Launch Chrome for the agent" button, through the real IPC and the
//       real ChromeLauncher, starts a REAL Chrome (profile inside the throwaway folder): the window
//       shows "Connected…", the pass is recorded, and the next start would use the agent's Chrome.
//       !! PHASE 3 OPENS A VISIBLE CHROME WINDOW FOR A FEW SECONDS !! (signed in to nothing; the
//       script then stops only that Chrome).
//   B5  (phase 4, hidden window again) "Your data", through the real IPC with the REAL file log,
//       the REAL SQLite file and a folder laid out like the app's: the page's Export log button
//       writes a file in which a planted key (by shape and by value), an email address, the real
//       user folder and SENTINEL content are all absent — and with the box ticked, the content is
//       there while the masks still hold (this is also checklist C5). The log on disk never held
//       the key. Delete all my data, confirm injected (the native dialog can't be driven), writes the
//       marker and asks to restart; the next start's wipe (run here) deletes the app's files, keeps
//       Electron's, and the next window shows "Your data was deleted."
//   B7  (phase 5, hidden window) the page's own "Download voice files" button drives the REAL
//       VoiceDownloader through the real IPC, under ELECTRON'S Node, against a LOCAL server serving
//       the five REAL downloaded files — so the real pins, the real hashes, the real tar and the real
//       whisper-cli / piper `--help` run, with no internet: the progress bar rises, the pack
//       installs, and its paths resolve. Then the faults again under Electron's own fetch: a STALL
//       and a CUT, each failing with its sentence and leaving nothing half-installed.
//       Needs VOICE_PACK_DIR = a folder holding the five files (scripts/voice-gate-recon.ts' input);
//       without it phase 5 is SKIPPED, and says so.
// Exits 0 when every check passes, 1 otherwise.
//
// M39 (updated at M39h, not yet run). The settings page is the Voice Agent window since M39g: a
// sidebar of pages (it opens on History) and cards that fold and save themselves. Every check
// above is unchanged; what changed is how the page is driven — the sidebar is clicked to reach a
// page, a card is opened by its head, and each card's own Save is pressed (`showCard`, `clickIn`).
// A successful save shows the window's restart banner (there is no "Saved." line any more), and a
// refused one the card's own alert. The window's History, deletes, hotkeys and navigation deps are
// stubs that fail the run if a History button is ever pressed.
import { app } from "electron";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { SECRET_KEYS, resolveConfig } from "../../src/core/config.ts";
import { UnavailableGmail } from "../../src/core/gmail/UnavailableGmail.ts";
import { createDatabase } from "../../src/core/memory/db.ts";
import { captureContext } from "../../src/core/planner.ts";
import { NO_ENCRYPTION, SavedSecrets, includeClipboard, readStoredSettings, type SecretBox } from "../../src/core/secrets.ts";
import { SqliteSettings } from "../../src/core/settings.ts";
import type { SettingsWindow } from "../../src/main/settings/SettingsWindow.ts";
import { createSettingsWindow, registerSettingsIpc } from "../../src/main/settings/electronSettingsWindow.ts";
import { createSettingsIpc, type IpcHandler, type SettingsChecks } from "../../src/main/settings/settingsHandlers.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import { execFileSync } from "node:child_process";
import { chromeProfileDir, chromeSource, chromeVerified, type ChromeCheck } from "../../src/core/browser/chromeHelper.ts";
import { ChromeLauncher } from "../../src/main/chrome/ChromeLauncher.ts";
import * as nodeFs from "node:fs";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { content } from "../../src/core/logRedact.ts";
import { createFileLog } from "../../src/main/log/fileLog.ts";
import { WIPE_MARKER, markWipe, runPendingWipe, wipeSentence } from "../../src/main/data/wipe.ts";
import type { DataDeps, HistoryDeps, SettingsDeps } from "../../src/main/settings/settingsHandlers.ts";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { VOICE_PACK } from "../../src/core/speech/voicePack.ts";
import { VoiceDownloader, readSpeechDefaults } from "../../src/main/speech/VoiceDownloader.ts";

const REPO = process.argv[process.argv.length - 1] as string;
// A build somewhere other than out/ (`electron-vite build --outDir <dir>`), as the other scripts.
const OUT = process.env["BUILD_DIR"] ?? join(REPO, "out");
// A previous run's folder: Chromium holds a file in it until the process exits, so each run
// clears the ones before it rather than its own.
for (const name of readdirSync(tmpdir())) {
  if (name.startsWith("va-settings-recon-")) rmSync(join(tmpdir(), name), { recursive: true, force: true });
}
const USER_DATA = mkdtempSync(join(tmpdir(), "va-settings-recon-"));
app.setPath("userData", USER_DATA);

const SENTINEL = `sk-proj-RECON-${randomUUID()}`;
const REFUSED_SENTINEL = `sk-proj-REFUSED-${randomUUID()}`;
const CLIPBOARD_SENTINEL = `CLIPBOARD-RECON-${randomUUID()}`;

const results: { name: string; ok: boolean }[] = [];
const check = (name: string, ok: boolean, detail = ""): void => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

setTimeout(() => {
  console.log("\nRESULT  watchdog: gave up after 180 s");
  app.exit(3);
}, 180_000);

// Phase 1's window is destroyed before phase 2 opens one. Without this, Electron's default quits
// the moment the last window closes — the first run of this script ended silently after S5.
app.on("window-all-closed", () => undefined);

// The Test buttons are never pressed here; if one is, that is a failure, not a network call.
const NO_CHECKS: SettingsChecks = {
  openai: () => Promise.reject(new Error("recon: a Test button was pressed")),
  slack: () => Promise.reject(new Error("recon: a Test button was pressed")),
  connector: () => Promise.reject(new Error("recon: a Test button was pressed")),
};

interface Traffic {
  channel: string;
  args: string;
  reply: string;
}

// The real handlers, each wrapped to record what came in (renderer→main) and what went back.
function recorded(handlers: Record<string, IpcHandler>, traffic: Traffic[]): Record<string, IpcHandler> {
  return Object.fromEntries(
    Object.entries(handlers).map(([channel, handler]) => [
      channel,
      async (event: unknown, ...args: unknown[]) => {
        const reply = await handler(event, ...args);
        traffic.push({ channel, args: JSON.stringify(args), reply: JSON.stringify(reply ?? null) });
        return reply;
      },
    ]),
  );
}

// Phases 1 and 2 never press the Chrome buttons; if one is pressed there, that is a failure.
const NO_CHROME = {
  launch: () => Promise.reject(new Error("recon: a Chrome button was pressed")),
  check: () => Promise.reject(new Error("recon: a Chrome button was pressed")),
};

// Phases 1–3 never press a "Your data" button; if one is pressed there, that is a failure.
const refuse = (): never => {
  throw new Error("recon: a Your data button was pressed");
};
const NO_DATA: DataDeps = {
  folder: "(recon)",
  wiped: null,
  openFolder: refuse,
  readLogs: refuse,
  knownSecrets: () => [],
  exportHeader: () => ({}),
  chooseSavePath: refuse,
  writeFile: refuse,
  confirmDelete: refuse,
  stopAgentChrome: refuse,
  clearWebData: refuse,
  markWipe: refuse,
  confirmClearHistory: refuse,
  clearHistory: refuse,
  clearLog: refuse,
  quit: refuse,
  now: () => new Date(),
};

// M39g. The Voice Agent window opens on History, which asks for its first page: an empty one. No
// phase presses a History button (delete, copy, ask again); if one is pressed, that is a failure.
const NO_HISTORY: HistoryDeps = {
  page: () => [],
  check: refuse,
  entry: () => null,
  copy: refuse,
  askAgain: refuse,
};
const NO_DELETES: SettingsDeps["deletes"] = {
  schedule: refuse,
  undo: () => false,
  hidden: () => new Set<string>(),
};

// Phases 1-4 never press a voice button; if one is pressed there, that is a failure.
const NO_VOICE = {
  status: () => ({ state: "not-installed" }) as const,
  start: () => Promise.reject(new Error("recon: a voice button was pressed")),
  cancel: refuse,
  checkAgain: () => Promise.reject(new Error("recon: a voice button was pressed")),
};

async function wire(
  store: SqliteSettings,
  box: SecretBox,
  traffic: Traffic[],
  chrome: { launch(): Promise<ChromeCheck>; check(): Promise<ChromeCheck> } = NO_CHROME,
  data: DataDeps = NO_DATA,
  restart: { canRestart: boolean; relaunch: () => void } = { canRestart: false, relaunch: () => undefined },
  voice: Parameters<typeof createSettingsIpc>[0]["voice"] = NO_VOICE,
) {
  // M42c: the guided setup has its own checks (Setup.test.tsx, look-recon); here it was skipped.
  store.set("setup.step", "done");
  const window = createSettingsWindow({ outDir: OUT, hidden: true, commitDeletes: () => undefined });
  // M42 F5: the saved keys are decrypted once, as the app does at start.
  const secrets = await SavedSecrets.load(store, box);
  const handlers = createSettingsIpc(
    {
      store,
      secrets,
      resolve: () =>
        resolveConfig({ packaged: false, env: {}, stored: readStoredSettings(store, secrets).values }),
      packaged: false,
      canRestart: restart.canRestart,
      connectorStubs: [],
      checks: NO_CHECKS,
      chrome,
      chromeActive: false,
      relaunch: restart.relaunch,
      openExternal: () => undefined,
      log: (line) => console.log(`        ${line}`),
      data,
      voice,
      history: NO_HISTORY,
      deletes: NO_DELETES,
      hotkeys: () => [],
      hotkey: { choice: () => ({ current: null, options: [], fromEnv: false, taken: null }), choose: () => ({ ok: false, sentence: null }) },
      app: { busy: () => false, quit: () => undefined },
      // M42d and M42f, added in M42g when this script was next run: neither page is under test here.
      spend: { view: () => ({ usd: 0, unpriced: 0, since: null, limit: null, reached: false }), setLimit: () => undefined },
      updates: {
        view: () => ({ version: "0.0.0", state: { kind: "off" }, sentence: "Updates are off when it runs from source." }),
        check: async () => ({ version: "0.0.0", state: { kind: "off" }, sentence: "Updates are off when it runs from source." }),
        restart: () => {
          throw new Error("this recon never presses Restart to update");
        },
      },
      crashReports: { isOn: () => true, setOn: () => undefined },
      navigation: { take: () => null },
    },
    (event) => window.isSender(event),
  );
  const unregister = registerSettingsIpc(recorded(handlers, traffic));
  return { window, unregister };
}

// Drive the real page.
async function js<T>(win: Electron.BrowserWindow, code: string): Promise<T> {
  return (await win.webContents.executeJavaScript(code)) as T;
}
async function until(win: Electron.BrowserWindow, condition: string, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await js<boolean>(win, `Boolean(${condition})`)) return true;
    await wait(100);
  }
  return false;
}
const typeInto = (key: string, value: string): string => `(() => {
  const el = document.getElementById(${JSON.stringify(`f-${key}`)});
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
})()`;
const clickButton = (label: string): string =>
  `(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b.click(); return Boolean(b); })()`;
// M39g. The Voice Agent window: a card is `[data-card=<id>]`; a card with a head folds.
const card = (id: string, selector = ""): string => `document.querySelector(${JSON.stringify(`[data-card="${id}"] ${selector}`.trim())})`;
const clickIn = (id: string, label: string): string =>
  `(() => { const b = [...document.querySelectorAll(${JSON.stringify(`[data-card="${id}"] button`)})].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (b) b.click(); return Boolean(b); })()`;
// Reach a page by its sidebar button and, when asked, open one of its cards.
async function showCard(win: Electron.BrowserWindow, page: string, id?: string): Promise<boolean> {
  const went = await js<boolean>(
    win,
    `(() => { const b = [...document.querySelectorAll(".sidebar button")].find((x) => x.textContent.trim() === ${JSON.stringify(page)}); if (b) b.click(); return Boolean(b); })()`,
  );
  if (!went || id === undefined) return went;
  if (!(await until(win, card(id)))) return false;
  await js(win, `(() => { const h = ${card(id, "> .card-head")}; if (h && h.getAttribute("aria-expanded") !== "true") h.click(); return true; })()`);
  return until(win, card(id, ".card-body"));
}
// Waits on something main holds (a store, a file), not the page.
async function untilHere(condition: () => boolean, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (condition()) return true;
    await wait(100);
  }
  return condition();
}
const VISIBLE =
  `document.documentElement.outerHTML + "|" + [...document.querySelectorAll("input")].map((i) => i.value).join("|")`;
const STORAGE = `JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })`;

async function opened(window: SettingsWindow<Electron.BrowserWindow>): Promise<Electron.BrowserWindow> {
  const win = window.open();
  await new Promise<void>((resolve) => win.webContents.once("did-finish-load", () => resolve()));
  await until(win, `document.querySelector(".sidebar")`);
  return win;
}

// Every file under a folder, as bytes.
function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    try {
      if (statSync(path).isDirectory()) out.push(...files(path));
      else out.push(path);
    } catch {
      // a file Chromium is replacing as we look — skip it
    }
  }
  return out;
}
function filesContaining(dir: string, needle: string): string[] {
  const utf8 = Buffer.from(needle, "utf8");
  const utf16 = Buffer.from(needle, "utf16le");
  return files(dir).filter((path) => {
    try {
      const bytes = readFileSync(path);
      return bytes.includes(utf8) || bytes.includes(utf16);
    } catch {
      return false;
    }
  });
}

app.whenReady().then(async () => {
  // M42 F5: the app's own box (async safeStorage).
  const { electronSecretBox } = await import("../../src/main/secretBox.ts");
  const realBox: SecretBox = electronSecretBox((line) => console.log(line));
  check("precondition: Windows encryption is available to Electron", await realBox.available());

  // ---- Phase 1: the real box ------------------------------------------------------------------
  const db = createDatabase(join(USER_DATA, "memory.db"));
  const store = new SqliteSettings(db);
  const traffic: Traffic[] = [];
  const one = await wire(store, realBox, traffic);
  let win = await opened(one.window);

  check("the OpenAI card opens on Accounts", await showCard(win, "Accounts", "openai"));
  await js(win, typeInto("OPENAI_API_KEY", SENTINEL));
  await js(win, clickIn("openai", "Save"));
  const saved = await until(win, `document.querySelector(".banner") || ${card("openai", "[role=alert]")}`);
  const saveText = await js<string>(win, `${card("openai", "[role=alert]")}?.textContent ?? ""`);
  check("Save answered: the restart banner, no alert", saved && saveText === "" && (await js<boolean>(win, `Boolean(document.querySelector(".banner"))`)), saveText);
  check("the Linear card opens", await showCard(win, "Accounts", "linear"));
  await js(win, typeInto("LINEAR_TEAM", "Recon Team"));
  await js(win, clickIn("linear", "Save"));
  check("the Linear card's own Save reached main", await untilHere(() => traffic.filter((t) => t.channel === "settings:save").length === 2));
  check("the key was stored, encrypted (it reads back through safeStorage)", readStoredSettings(store, await SavedSecrets.load(store, realBox)).values["OPENAI_API_KEY"] === SENTINEL);
  // M42 F5: an older copy sharing the data folder (from source, or beta.3 and before) reads keys with the
  // SYNCHRONOUS call. The key this version saved must read there too. (The other direction is
  // scripts/safestorage-recon.mjs.)
  const { safeStorage } = await import("electron");
  const savedCipher = store.get("secret.OPENAI_API_KEY") ?? "";
  check("an older version (the synchronous call) reads the key this one saved", savedCipher !== "" && safeStorage.decryptString(Buffer.from(savedCipher, "base64")) === SENTINEL);

  // S3 — reopen the page (as a person would) and look at everything it can see.
  win.webContents.reload();
  await new Promise<void>((resolve) => win.webContents.once("did-finish-load", () => resolve()));
  await until(win, `document.querySelector(".sidebar")`);
  await showCard(win, "Accounts", "openai");
  await until(win, `document.getElementById("f-OPENAI_API_KEY")`);
  const visible = await js<string>(win, VISIBLE);
  const storage = await js<string>(win, STORAGE);
  const placeholder = await js<string>(win, `document.getElementById("f-OPENAI_API_KEY").placeholder`);
  check("S3 page HTML and input values: the saved key appears 0 times", !visible.includes(SENTINEL));
  check("S3 web storage: the saved key appears 0 times", !storage.includes(SENTINEL));
  check("S3 the window shows only that it is set", placeholder === "Saved — type to replace", placeholder);
  const repliesWithKey = traffic.filter((t) => t.reply.includes(SENTINEL)).map((t) => t.channel);
  check("S3 main→renderer: no reply on any channel carried the key", repliesWithKey.length === 0, repliesWithKey.join(", "));
  const argsWithKey = [...new Set(traffic.filter((t) => t.args.includes(SENTINEL)).map((t) => t.channel))];
  check(
    "S3 renderer→main: the typed key travelled only on settings:save",
    argsWithKey.length === 1 && argsWithKey[0] === "settings:save",
    argsWithKey.join(", "),
  );
  check("S3 the recording saw real traffic (get, save)", traffic.some((t) => t.channel === "settings:get") && traffic.some((t) => t.channel === "settings:save"));

  // H-B2b-1 (b): the model and effort choices sit under "Advanced", CLOSED, in the real window —
  // and closed means not rendered to the eye (a real layout box of zero size), not just a flag.
  const PROBE = `(() => {
      const panels = document.querySelectorAll("details.advanced");
      const panel = panels[0];
      const select = document.getElementById("f-LLM_PLANNING_MODEL");
      const rect = select ? select.getBoundingClientRect() : null;
      return {
        panels: panels.length,
        open: panel ? panel.open : true,
        summary: panel ? panel.querySelector("summary").textContent : "",
        selects: panel ? panel.querySelectorAll("select").length : 0,
        rects: select ? select.getClientRects().length : -1,
        height: rect ? rect.height : -1,
        checkVisibility: select && select.checkVisibility ? select.checkVisibility() : null,
      };
    })()`;
  type Probe = { panels: number; open: boolean; summary: string; selects: number; rects: number; height: number; checkVisibility: boolean | null };
  const advClosed = await js<Probe>(win, PROBE);
  await js(win, `document.querySelector("details.advanced summary").click()`);
  const advOpened = await js<Probe>(win, PROBE);
  console.log(`        closed ${JSON.stringify(advClosed)}\n        opened ${JSON.stringify(advOpened)}`);
  check(
    "H-B2b-1 the model and effort choices are under a closed 'Advanced', not visible until opened",
    advClosed.panels === 1 && !advClosed.open && advClosed.summary === "Advanced" && advClosed.selects === 4 && advClosed.checkVisibility === false,
    JSON.stringify(advClosed),
  );
  check("H-B2b-1 positive control: opening 'Advanced' shows them", advOpened.open && advOpened.checkVisibility === true && advOpened.height > 0, JSON.stringify(advOpened));

  // S5 — the clipboard toggle, switched in the page, applies to the very next capture.
  const shell = new MockShell({ context: { selectedText: CLIPBOARD_SENTINEL, activeApp: null, activeWindowTitle: null } });
  const capture = async () =>
    (await captureContext(shell, new UnavailableGmail(), { includeClipboard: () => includeClipboard(store) })).context.selectedText;
  check("S5 precondition: the toggle starts on and the clipboard is captured", (await capture()) === CLIPBOARD_SENTINEL);
  const CLIP = card("clipboard", 'input[type="checkbox"]');
  check("S5 the clipboard switch is on Voice and privacy", await showCard(win, "Voice and privacy", "clipboard"));
  await js(win, `${CLIP}.click()`);
  await until(win, `${CLIP}.checked === false`);
  check("S5 toggled OFF in the page: the next capture has no clipboard (no restart)", (await capture()) === null);
  await js(win, `${CLIP}.click()`);
  await until(win, `${CLIP}.checked === true`);
  check("S5 toggled back ON: the next capture has it again", (await capture()) === CLIPBOARD_SENTINEL);

  one.window.window()?.destroy();
  one.unregister();
  db.close();
  await wait(500);

  // S4 — the key in plaintext nowhere under the user-data folder; the search proven able to find.
  const found = filesContaining(USER_DATA, SENTINEL);
  check("S4 plaintext key in the user-data folder: 0 files (UTF-8 and UTF-16LE)", found.length === 0, found.join(", "));
  const control = join(USER_DATA, "positive-control.txt");
  writeFileSync(control, `planted ${SENTINEL}`);
  check("S4 positive control: the same search finds a planted copy", filesContaining(USER_DATA, SENTINEL).length === 1);
  rmSync(control);
  console.log(`        (searched ${files(USER_DATA).length} files under the throwaway user-data folder)`);

  // ---- Phase 2: Windows refuses (S6) ----------------------------------------------------------
  const db2 = createDatabase(join(USER_DATA, "refused.db"));
  const store2 = new SqliteSettings(db2);
  const refusing: SecretBox = { ...realBox, available: () => Promise.resolve(false) };
  const traffic2: Traffic[] = [];
  const two = await wire(store2, refusing, traffic2);
  win = await opened(two.window);
  await showCard(win, "Accounts", "openai");
  await js(win, typeInto("OPENAI_API_KEY", REFUSED_SENTINEL));
  await js(win, clickIn("openai", "Save"));
  await until(win, card("openai", "[role=alert]"));
  const alert = await js<string>(win, `${card("openai", "[role=alert]")}?.textContent ?? ""`);
  const kept = await js<string>(win, `document.getElementById("f-OPENAI_API_KEY").value`);
  check("S6 the window says the key was not saved, and why", alert === NO_ENCRYPTION, alert);
  check("S6 the typed key stays in its box", kept === REFUSED_SENTINEL);
  const anyStored = SECRET_KEYS.filter((key) => (store2.get(`secret.${key}`) ?? "") !== "");
  check("S6 nothing was stored", anyStored.length === 0 && store2.get("config.LINEAR_TEAM") === null, anyStored.join(", "));
  two.window.window()?.destroy();
  two.unregister();
  db2.close();

  // SKIP_CHROME=1 skips this phase: it is the one that opens a visible window on the desktop.
  if (process.env["SKIP_CHROME"] === "1") {
    console.log("SKIP  B3 phase 3: SKIP_CHROME=1 (it opens a visible Chrome)");
  } else {
    // ---- Phase 3 (B3): the real "Launch Chrome for the agent" button ---------------------------
    // The page's own button → the real IPC → the real ChromeLauncher → a REAL Chrome, with its
    // profile inside this throwaway data folder. !! This opens a visible Chrome window briefly. !!
    const db3 = createDatabase(join(USER_DATA, "chrome.db"));
    const store3 = new SqliteSettings(db3);
    const profile = chromeProfileDir(USER_DATA);
    const three = await wire(store3, realBox, [], new ChromeLauncher(profile, store3));
    win = await opened(three.window);
    check("B3 precondition: nothing verified yet, so Gmail and Notion would be 'not set up'", chromeSource({}, chromeVerified(store3)) === null);
    await showCard(win, "Accounts", "chrome");
    await js(win, clickIn("chrome", "Launch Chrome for the agent"));
    await until(win, `/Connected|couldn't|didn't|isn't|won't/.test(${card("chrome", ".test-result")}?.textContent ?? "")`, 25_000);
    const said = await js<string>(win, `${card("chrome", ".test-result")}?.textContent ?? ""`);
    check("B3 the window shows the launcher's sentence", said.startsWith("Connected to the agent's Chrome."), said);
    check("B3 the pass was recorded (chrome.verified)", chromeVerified(store3));
    check("B3 the next start would use the agent's Chrome", chromeSource({}, chromeVerified(store3))?.kind === "agent");
    const restartOffered = await js<boolean>(win, `[...document.querySelectorAll('[data-card="chrome"] button')].some((b) => b.textContent.trim() === "Restart now")`);
    check("B3 no Restart button here (this run cannot relaunch: canRestart is false)", restartOffered === false);
    three.window.window()?.destroy();
    three.unregister();
    db3.close();
    // Stop ONLY the Chrome started for this profile.
    const ours = execFileSync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${profile.replace(/'/g, "''")}*' -and $_.CommandLine -notlike '*--type=*' }).ProcessId`,
    ]).toString().trim();
    for (const pid of ours.split(/\s+/).filter(Boolean)) {
      try {
        execFileSync("taskkill", ["/PID", pid, "/T", "/F"], { stdio: "ignore" });
      } catch {
        // already gone
      }
    }
    await wait(1000);
  }

  // ---- Phase 4 (B5): "Your data" — Export log and Delete all my data -------------------------
  // A folder laid out like the app's data folder: the real SQLite file, the real file log, a
  // Chrome profile and Electron's own housekeeping file.
  const data4 = join(USER_DATA, "phase4");
  mkdirSync(join(data4, "chrome-profile", "Default"), { recursive: true });
  writeFileSync(join(data4, "chrome-profile", "Default", "Cookies"), "cookies");
  writeFileSync(join(data4, "Local State"), "{}");
  const db4 = createDatabase(join(data4, "memory.db"));
  const store4 = new SqliteSettings(db4);
  store4.set("privacy.includeClipboard", "1");
  const log4 = createFileLog({ userData: data4, fs: nodeFs });
  const PLANTED_KEY = `sk-proj-LOGRECON${randomUUID().replace(/-/g, "")}`;
  const KNOWN_VALUE = `plainvalue-${randomUUID()}`;
  const EMAIL = "someone.recon@example.com";
  const CONTENT_SENTINEL = `CONTENT-RECON-${randomUUID()}`;
  log4.setKnownSecrets([KNOWN_VALUE]);
  log4.write("INFO", "[main] Voice Agent recon starting");
  log4.write("INFO", `[main] data folder: ${data4} (--data-dir)`);
  log4.write("INFO", `[x] a key that should never have been printed: ${PLANTED_KEY} and ${KNOWN_VALUE}`);
  log4.write("INFO", `[settings] something about ${EMAIL}`);
  log4.write("INFO", `[main] ok [email hint: sent, check 8ms; clipboard: 0 chars]: ${content(CONTENT_SENTINEL)}`);
  const onDisk = readFileSync(join(data4, "logs", "voice-agent.log"), "utf8");
  check("B5 the log on disk: the planted key (by shape and by value) was masked before it was written", !onDisk.includes(PLANTED_KEY) && !onDisk.includes(KNOWN_VALUE) && onDisk.includes(CONTENT_SENTINEL));

  let exports = 0;
  const effects: string[] = [];
  const data: DataDeps = {
    folder: data4,
    wiped: null,
    openFolder: () => void effects.push("open-folder"),
    readLogs: () => log4.read(),
    knownSecrets: () => log4.knownSecrets(),
    exportHeader: () => ({ App: "Voice Agent recon", Windows: "recon" }),
    // The native save dialog can't be driven; the path it would return is injected — OUTSIDE the
    // data folder, as a user's Documents would be.
    chooseSavePath: () => Promise.resolve(join(USER_DATA, `export-${++exports}.txt`)),
    writeFile: (path, text) => nodeFs.writeFileSync(path, text, "utf8"),
    confirmDelete: (text) => {
      effects.push(`confirm:${text.confirm}`);
      return Promise.resolve(true);
    },
    stopAgentChrome: () => {
      effects.push("stop-chrome");
      return Promise.resolve("not-running");
    },
    clearWebData: () => {
      effects.push("clear-web");
      return Promise.resolve();
    },
    markWipe: () => {
      effects.push("mark");
      markWipe(data4, nodeFs);
    },
    // Phase 4 presses Export and Delete all, never Clear history.
    confirmClearHistory: refuse,
    clearHistory: refuse,
    clearLog: refuse,
    quit: () => void effects.push("quit"),
    now: () => new Date(2026, 10, 20, 14, 5),
  };
  const traffic4: Traffic[] = [];
  const four = await wire(store4, realBox, traffic4, NO_CHROME, data, {
    canRestart: true,
    relaunch: () => void effects.push("relaunch"),
  });
  win = await opened(four.window);
  await showCard(win, "Your data");
  await until(win, card("folder"));
  const dataText = await js<string>(win, `${card("folder")}?.textContent ?? ""`);
  check("B5 the window shows where the data is", dataText.includes(data4), dataText.slice(0, 120));

  const exportAndRead = async (n: number): Promise<string> => {
    const path = join(USER_DATA, `export-${n}.txt`);
    await js(win, clickIn("export", "Export log…"));
    // The page's "Saved the log as" is still there from the first export: wait for the file itself.
    await untilHere(() => existsSync(path), 5000);
    await until(win, `/Saved the log as/.test(${card("export")}?.textContent ?? "")`, 5000);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  const first = await exportAndRead(1);
  const home = homedir();
  check(
    "B5 Export (box off): no key by shape or value, no email, no user folder, no content — and the app's own words kept",
    first.length > 0 &&
      !first.includes(PLANTED_KEY) &&
      !first.includes(KNOWN_VALUE) &&
      !first.includes(EMAIL) &&
      !first.toLowerCase().includes(home.toLowerCase()) &&
      !first.includes(CONTENT_SENTINEL) &&
      first.includes("[main] ok [email hint: sent, check 8ms; clipboard: 0 chars]: [content not exported]") &&
      first.includes("%USERPROFILE%"),
    first.split("\r\n").slice(-5).join(" | ").slice(0, 300),
  );
  await js(win, `(() => { const box = ${card("export", 'input[type="checkbox"]')}; box.click(); return box.checked; })()`);
  const second = await exportAndRead(2);
  check(
    "B5 Export (box ticked): the content is there, and the key, email and user folder are still masked",
    second.includes(CONTENT_SENTINEL) && !second.includes(PLANTED_KEY) && !second.includes(EMAIL) && !second.toLowerCase().includes(home.toLowerCase()),
  );
  const exportArgs = traffic4.filter((t) => t.channel === "settings:export-log").map((t) => t.args);
  check("B5 the page sent only the box's state, never a path", JSON.stringify(exportArgs) === JSON.stringify(['[{"includeContent":false}]', '[{"includeContent":true}]']), exportArgs.join(" "));

  await js(win, clickIn("delete-all", "Delete all my data…"));
  await until(win, `/Deleting your data/.test(${card("delete-all")}?.textContent ?? "")`, 5000);
  check(
    "B5 Delete: confirm (native, injected here) → stop the agent's Chrome → clear → mark → restart, in that order",
    JSON.stringify(effects) === JSON.stringify(["confirm:Delete everything", "stop-chrome", "clear-web", "mark", "relaunch"]),
    effects.join(" > "),
  );
  check("B5 the marker is written; nothing is deleted yet (that is the next start's job)", existsSync(join(data4, WIPE_MARKER)) && existsSync(join(data4, "memory.db")));
  four.window.window()?.destroy();
  four.unregister();
  db4.close();

  // The next start: the wipe runs first, then Settings opens.
  const wiped = runPendingWipe(data4, nodeFs, { pause: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) });
  const left = readdirSync(data4).sort();
  check("B5 the next start deleted the app's data and kept Electron's file", wiped !== null && wiped.failed.length === 0 && JSON.stringify(left) === JSON.stringify(["Local State"]), `${JSON.stringify(wiped)} left ${left.join(", ")}`);
  const db5 = createDatabase(join(USER_DATA, "phase4-after.db"));
  const five = await wire(new SqliteSettings(db5), realBox, [], NO_CHROME, { ...data, wiped: wiped === null ? null : wipeSentence(wiped) });
  win = await opened(five.window);
  const wipedSaid = await js<string>(win, `document.querySelector(".wiped")?.textContent ?? ""`);
  check("B5 the next window says so", wipedSaid === "Your data was deleted.", wipedSaid);
  five.window.window()?.destroy();
  five.unregister();
  db5.close();

  // ---- Phase 5 (B7): the voice download, through the page, under Electron -------------------
  const packFiles = process.env["VOICE_PACK_DIR"];
  if (packFiles === undefined || packFiles.trim() === "") {
    console.log("SKIP  B7 phase 5: set VOICE_PACK_DIR to the folder holding the five downloaded voice files");
  } else {
    // A local server with the REAL files at the REAL names; per-path faults for the second half.
    const fault = new Map<string, "stall" | "cut">();
    const server = createHttpServer((req: IncomingMessage, res: ServerResponse) => {
      const name = decodeURIComponent((req.url ?? "/").slice(1));
      const asset = VOICE_PACK.find((candidate) => candidate.fileName === name);
      if (asset === undefined) {
        res.writeHead(404);
        res.end();
        return;
      }
      const body = readFileSync(join(packFiles, name));
      res.writeHead(200, { "content-length": String(body.length) });
      const mode = fault.get(name);
      if (mode === undefined) {
        // In 4 MB slices so the page sees progress move.
        let at = 0;
        const next = (): void => {
          if (res.destroyed) return;
          if (at >= body.length) return void res.end();
          res.write(body.subarray(at, at + 4_000_000));
          at += 4_000_000;
          setTimeout(next, 5);
        };
        next();
        return;
      }
      res.write(body.subarray(0, 1024));
      if (mode === "cut") setTimeout(() => req.socket.destroy(), 50);
      // stall: sends nothing more, ever
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const localPack = VOICE_PACK.map((asset) => ({ ...asset, url: `${base}/${encodeURIComponent(asset.fileName)}` }));

    const voiceData = join(USER_DATA, "phase5");
    mkdirSync(voiceData, { recursive: true });
    const downloader = new VoiceDownloader({ userData: voiceData, pack: localPack });
    const db6 = createDatabase(join(voiceData, "memory.db"));
    const six = await wire(new SqliteSettings(db6), realBox, [], NO_CHROME, NO_DATA, { canRestart: false, relaunch: () => undefined }, downloader);
    win = await opened(six.window);
    await showCard(win, "Voice and privacy");
    await until(win, card("voice"));
    await js(win, clickButton("Download voice files (about 240 MB)"));
    const seen: number[] = [];
    const end = Date.now() + 90_000;
    let finalText = "";
    while (Date.now() < end) {
      const reading = await js<{ value: number | null; text: string }>(
        win,
        `(() => { const s = ${card("voice")}; const p = s?.querySelector("progress"); return { value: p ? p.value : null, text: s?.textContent ?? "" }; })()`,
      );
      if (reading.value !== null) seen.push(reading.value);
      finalText = reading.text;
      if (/Voice is ready|Nothing was installed|can't start/.test(reading.text)) break;
      await wait(150);
    }
    const rising = seen.length >= 3 && seen.every((value, i) => i === 0 || value >= seen[i - 1]!) && seen[seen.length - 1]! > seen[0]!;
    check("B7 the page's progress bar rose during the download (polled from the real downloader)", rising, `${seen.length} readings, ${Math.round((seen[0] ?? 0) / 1e6)} -> ${Math.round((seen[seen.length - 1] ?? 0) / 1e6)} MB`);
    check("B7 the real pack installed: real hashes matched, tar unpacked, whisper-cli and piper started", finalText.includes("Voice is ready. Restart to turn it on."), finalText.slice(-120));
    const defaults = readSpeechDefaults(voiceData);
    check(
      "B7 after the install, the app's config would resolve the pack's five settings (no PIPER_DATA_DIR)",
      Object.keys(defaults).sort().join(",") === "PIPER_EXE_PATH,PIPER_LEGACY_FLAGS,PIPER_MODEL_PATH,WHISPER_EXE_PATH,WHISPER_MODEL_PATH",
      Object.keys(defaults).join(","),
    );
    check("B7 only the pack remains (no staging, no downloads)", readdirSync(voiceData).filter((name) => name.startsWith("speech")).join(",") === "speech", readdirSync(voiceData).join(","));
    six.window.window()?.destroy();
    six.unregister();
    db6.close();

    // The faults, under ELECTRON'S fetch (the tests ran them under Node 24).
    for (const [mode, expected] of [["stall", /stopped receiving data/], ["cut", /connection was cut/]] as const) {
      const faultData = join(USER_DATA, `phase5-${mode}`);
      mkdirSync(faultData, { recursive: true });
      fault.clear();
      fault.set("whisper-bin-x64.zip", mode);
      const faulty = new VoiceDownloader({ userData: faultData, pack: localPack, stallMs: 2_000 });
      const state = await faulty.start();
      const sentence = state.state === "failed" ? state.sentence : JSON.stringify(state);
      const left = readdirSync(faultData);
      check(
        `B7 under Electron: a ${mode.toUpperCase()} fails with its own sentence, and nothing is half-installed`,
        expected.test(sentence) && !left.includes("speech") && !left.includes("speech.staging") && !existsSync(join(faultData, "speech.download", "whisper-bin-x64.zip.part")),
        `${sentence.slice(0, 90)} | left: ${left.join(",")}`,
      );
    }
    server.closeAllConnections();
    server.close();
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await wait(300);
  try {
    rmSync(USER_DATA, { recursive: true, force: true });
  } catch {
    console.log(`        (could not delete ${USER_DATA}; Chromium may still hold a file)`);
  }
  app.exit(failed === 0 ? 0 : 1);
});
