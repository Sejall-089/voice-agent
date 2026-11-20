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
  readStoredSettings,
  type SecretBox,
} from "../src/core/secrets.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import type { SettingsPayload } from "../src/core/settingsForm.ts";
import type { ChannelLookup } from "../src/core/types.ts";
import { CHROME_VERIFIED, chromeCheckSentence, type ChromeCheck } from "../src/core/browser/chromeHelper.ts";
import { DEV_SERVER_RESTART, HELP_URLS, canRelaunch, createSettingsIpc, firstRun } from "../src/main/settings/settingsHandlers.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";

// M35. The settings window's IPC (src/main/settings/settingsHandlers.ts). The real window, real
// safeStorage and a grep of a real user-data folder are scripts/ask-recon/settings-window.ts.

const SENTINEL = "sk-proj-SETTINGS-SENTINEL-must-never-come-back";
const SETTINGS_WINDOW = { sender: "settings-webcontents" };
const OTHER_WINDOW = { sender: "bar-webcontents" };

function box(mode: "ok" | "unavailable" | "throws" = "ok"): SecretBox {
  return {
    available: () => mode !== "unavailable",
    encrypt: (plain) => {
      if (mode === "throws") throw new Error("Error while encrypting the text provided to encryptString.");
      return `enc:${[...plain].reverse().join("")}`;
    },
    decrypt: (cipher) => [...cipher.slice(4)].reverse().join(""),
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
  } = {},
) {
  const store = new InMemorySettings();
  const secretBox = box(options.mode);
  const calls: string[] = [];
  const opened: string[] = [];
  const logged: string[] = [];
  let relaunched = 0;
  const checks = {
    openai: (key: string): Promise<OpenAiCheck> => {
      calls.push(`openai:${key}`);
      return Promise.resolve({ kind: "status", status: 200, code: null });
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
  const ipc = createSettingsIpc(
    {
      store,
      box: secretBox,
      resolve: () =>
        resolveConfig({
          packaged: options.packaged ?? true,
          env: options.env ?? {},
          stored: readStoredSettings(store, secretBox).values,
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
      relaunch: () => void (relaunched += 1),
      openExternal: (url) => void opened.push(url),
      log: (line) => void logged.push(line),
    },
    (event) => (event as { sender?: unknown }).sender === SETTINGS_WINDOW.sender,
  );
  const call = (channel: string, ...args: unknown[]) => ipc[channel]!(SETTINGS_WINDOW, ...args);
  return { store, ipc, call, calls, opened, logged, relaunched: () => relaunched };
}

const secretRows = (store: InMemorySettings): (string | null)[] =>
  ["OPENAI_API_KEY", "SLACK_BOT_TOKEN", "LINEAR_API_KEY", "GITHUB_TOKEN"].map((k) => store.get(`secret.${k}`));

describe("every channel answers the settings window only", () => {
  it.each([
    ["settings:get", []],
    ["settings:save", [{ OPENAI_API_KEY: SENTINEL }]],
    ["settings:set-clipboard", [false]],
    ["settings:test", ["openai", { OPENAI_API_KEY: SENTINEL }]],
    ["settings:restart", []],
    ["settings:help", ["openai-keys"]],
    ["settings:chrome-launch", []],
    ["settings:chrome-check", []],
  ])("%s from another window does nothing", async (channel, args) => {
    const w = world();
    expect(await w.ipc[channel]!(OTHER_WINDOW, ...args)).toBeNull();
    expect(secretRows(w.store)).toEqual([null, null, null, null]);
    expect(includeClipboard(w.store)).toBe(true);
    expect(w.store.get(CHROME_VERIFIED)).toBeNull();
    expect(w.calls).toEqual([]);
    expect(w.opened).toEqual([]);
    expect(w.relaunched()).toBe(0);
    expect(w.logged.at(-1)).toMatch(/ignored .* from a window that is not Settings/);
  });

  it("lists exactly these eight channels", () => {
    expect(Object.keys(world().ipc).sort()).toEqual([
      "settings:chrome-check",
      "settings:chrome-launch",
      "settings:get",
      "settings:help",
      "settings:restart",
      "settings:save",
      "settings:set-clipboard",
      "settings:test",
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
    expect(Object.values(HELP_URLS).every((url) => url.startsWith("https://"))).toBe(true);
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
