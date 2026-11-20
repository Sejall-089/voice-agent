import type { Config, Resolved } from "../../core/config.ts";
import {
  WEBHOOK_UNTESTED,
  connectorOkSentence,
  openAiCheckSentence,
  slackCheckSentence,
  type OpenAiCheck,
} from "../../core/keyCheck.ts";
import { classifyMcpFailure } from "../../core/mcp/failure.ts";
import { CONNECTORS } from "../../core/mcp/load.ts";
import {
  includeClipboard,
  saveSettings,
  setIncludeClipboard,
  settingsView,
  type SecretBox,
} from "../../core/secrets.ts";
import type { SettingsStore } from "../../core/settings.ts";
import {
  featureStatus,
  validateChanges,
  type HelpId,
  type SaveReply,
  type SettingsPayload,
  type TestSection,
} from "../../core/settingsForm.ts";
import type { ChannelLookup } from "../../core/types.ts";
import { CHROME_VERIFIED, chromeCheckSentence, chromeVerified, type ChromeCheck } from "../../core/browser/chromeHelper.ts";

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
  "slack-apps": "https://api.slack.com/apps",
  "linear-keys": "https://linear.app/settings/account/security",
  "github-tokens": "https://github.com/settings/personal-access-tokens",
};

export interface SettingsChecks {
  openai(key: string): Promise<OpenAiCheck>;
  slack(token: string): Promise<ChannelLookup>;
  // Opens the connector and lists its tools. Resolves when the key works; rejects otherwise.
  connector(id: "linear" | "github", key: string): Promise<void>;
}

export interface SettingsDeps {
  store: SettingsStore;
  box: SecretBox;
  // The configuration as it would resolve NOW, from the store (+ .env from source). Read on every
  // `get`, so the window shows what was just saved.
  resolve: () => Resolved;
  packaged: boolean;
  // Whether `relaunch` can work in this run (`canRelaunch` below). "Save and restart" is offered
  // only when it can.
  canRestart: boolean;
  // Connector tool names that are on the menu as "not set up" in this run.
  connectorStubs: readonly string[];
  checks: SettingsChecks;
  // M35 (B3). The agent's Chrome: launch it, or check the one that is open. `chromeActive`: Gmail and
  // Notion are on THIS run's menu already (so a passing check needs no restart).
  chrome: { launch(): Promise<ChromeCheck>; check(): Promise<ChromeCheck> };
  chromeActive: boolean;
  relaunch: () => void;
  openExternal: (url: string) => void;
  log: (line: string) => void;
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
  const payload = (): SettingsPayload => {
    const { config, source } = deps.resolve();
    return {
      view: settingsView(config, source),
      status: featureStatus(config, {
        packaged: deps.packaged,
        connectorStubs: deps.connectorStubs,
        chromeVerified: chromeVerified(deps.store),
      }),
      firstRun: firstRun(config),
      packaged: deps.packaged,
      canRestart: deps.canRestart,
      includeClipboard: includeClipboard(deps.store),
      chrome: {
        active: deps.chromeActive,
        fromEnv: (config["CHROME_DEBUG_URL"]?.trim() ?? "") !== "",
        verified: chromeVerified(deps.store),
      },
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
      const result = saveSettings(deps.store, deps.box, changes);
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

    "settings:test": guarded("test", async (section, typed) => {
      if (typeof section !== "string" || !(TEST_SECTIONS as readonly string[]).includes(section)) return null;
      return { sentence: await test(section as TestSection, isStringRecord(typed) ? typed : {}) };
    }),

    "settings:chrome-launch": guarded("chrome-launch", async () => chromeAnswer(await deps.chrome.launch())),

    "settings:chrome-check": guarded("chrome-check", async () => chromeAnswer(await deps.chrome.check())),

    "settings:restart": guarded("restart", async () => {
      if (!deps.canRestart) {
        return { restarted: false, sentence: DEV_SERVER_RESTART };
      }
      deps.relaunch();
      return { restarted: true };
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
