import { OPENAI_DEFAULTS, isSecretKey, type Config } from "./config.ts";
import { EFFORTS, PROVIDER_MODELS } from "./llm/modelSettings.ts";
import type { FieldView } from "./secrets.ts";
import type { VoiceState } from "./speech/voiceState.ts";
import { slackConfigured } from "./setup.ts";
import type { HotkeyChoice, HotkeyRow } from "./hotkeyLabel.ts";
import type { SetupStep } from "./firstSetup.ts";
import type { SpendView } from "./spend.ts";
import type { UpdateView } from "./updates.ts";
import type { SettingsTarget } from "./notch/look.ts";
import type { GoogleState, GoogleView } from "./google/google.ts";

// What crosses the settings window's IPC (src/main/settings/settingsHandlers.ts ↔
// src/preload/settings.ts). Here, in core, so the renderer can name the types without importing
// main-process code. No field of any of these ever holds a secret's value.
export interface SettingsPayload {
  view: Record<string, FieldView>;
  status: FeatureRow[];
  firstRun: boolean;
  packaged: boolean;
  // Whether this run can relaunch itself ("Save and restart"). False only under the dev server.
  canRestart: boolean;
  includeClipboard: boolean;
  // M36. Whether a screenshot goes with each instruction from the hotkey.
  seeScreen: boolean;
  // M37b. How a spoken instruction is heard: OpenAI Realtime or whisper on this PC. `unavailable`
  // says why Realtime cannot be used with the settings as saved (null when it can).
  voiceMode: { mode: "realtime" | "local"; unavailable: string | null };
  // M41c. "Send while I speak": the recording streams to OpenAI as it is spoken.
  sendWhileSpeaking: boolean;
  // M41f. "Private dictation": Ctrl+M is heard by whisper on this PC, not OpenAI.
  privateDictation: boolean;
  // M41f. "Tidy what I dictate": the cleanup pass, off by default.
  tidyDictation: boolean;
  // M41e. "Help it hear my names": the vocabulary prompt, off by default.
  hearMyNames: boolean;
  // M42b. Crash reports: on by default (src/main/recovery/CrashStore.ts holds the switch).
  crashReports: boolean;
  // M47f. The switch on the Routines page, as Windows has it now (src/main/loginItem.ts).
  startWithWindows: StartWithWindows;
  // M35 (B3). The agent's Chrome: whether Gmail/Notion are on this run's menu (`active`), whether
  // that is because of CHROME_DEBUG_URL in .env (`fromEnv`), and whether a check has ever passed.
  chrome: { active: boolean; fromEnv: boolean; verified: boolean };
  // M45e. Her browsers, and the Voice Agent extension in them.
  browsers: BrowsersView;
  // M47 part 2. Signing in with Google.
  google: GoogleView;
  // M35 (B5). Where the app keeps its data, and — once, right after "Delete all my data" — the
  // sentence saying what was deleted (null otherwise).
  data: { folder: string; wiped: string | null };
  // M35 (B7). The optional voice download: where it stands, and the size the button says.
  voice: { state: VoiceState; sizeLabel: string };
  // M39g. The hotkeys Windows actually granted this run, for the Status page (null: none free).
  hotkeys: HotkeyRow[];
  // M42c. The instruction hotkey, and the others it may be.
  hotkey: HotkeyChoice;
  // M42d. This month's estimated spend and the optional limit (core/spend.ts).
  spend: SpendView;
  // M42f. This version, and what is known of the next (core/updates.ts).
  updates: UpdateView;
  // M42c. The guided setup's step, or null when it is finished, skipped or was never needed.
  setup: SetupStep | null;
}

// M47f. `note`: why it is off, or can't be changed.
export interface StartWithWindows {
  on: boolean;
  canChange: boolean;
  note: string | null;
}

// M45e. `on`: she added it to this PC. `folder`: where the extension is, for "Load unpacked".
export interface BrowsersView {
  on: boolean;
  folder: string;
  browsers: readonly BrowserRow[];
}
// old: connected, with another version of the extension than this app's.
export interface BrowserRow {
  id: string;
  name: string;
  extensions: string;
  state: "none" | "connected" | "old";
}
export type BrowsersReply = { view: BrowsersView; sentence: string | null };

// M42c. The setup's key step: checked, then saved and the app restarted, in one go. `canSaveAnyway`: the
// check couldn't tell (core/keyCheck.ts openAiKeyVerdict).
export type SetupKeyReply =
  | { saved: true; restart: "now" | "manual" }
  | { saved: false; sentence: string; canSaveAnyway: boolean };
export type HotkeyReply = { ok: boolean; sentence: string | null; hotkey: HotkeyChoice } | null;
// M42d. `sentence`: why a limit couldn't be used.
export type SpendLimitReply = { ok: boolean; sentence: string | null } | null;
export type QuitReply = { quitting: true } | { quitting: false; sentence: string } | null;

// M35 (B5). Export log / Delete all my data. A sentence, nothing else: never a path chosen by main
// beyond the file's own name.
export type ExportReply = { saved: boolean; sentence: string } | null;
export type DeleteReply = { started: boolean; sentence: string } | null;
// M38c. Clear history: whether anything was deleted, and the sentence saying what.
export type ClearReply = { cleared: boolean; sentence: string } | null;
export type VoiceReply = VoiceState | null;
// M39g. The History page's delete and copy.
export type HistoryDeleteReply = { deleted: true } | { deleted: false; sentence: string };
export type HistoryCopyReply = { copied: boolean };

export type SaveReply = { ok: true; restart: "button" | "manual" } | { ok: false; error: string };
export type TestReply = { sentence: string } | null;
export type RestartReply = { restarted: true } | { restarted: false; sentence: string } | null;
// A Launch or Check of the agent's Chrome. `restartToApply`: the check passed but Gmail and Notion
// are not on this run's menu yet (the menu is built at startup).
export type ChromeReply = { ok: boolean; sentence: string; restartToApply: boolean } | null;

// What the settings window shows and what it may send (M35). Pure: the window renders these
// definitions, and main validates every change against them before anything is saved.

export type FieldKind = "secret" | "text" | "select" | "toggle";

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  hint?: string;
  options?: readonly string[];
  // Shown under the section's "Advanced" heading, closed by default (H-B2b-1: the model and effort
  // choices are jargon to a new user, and the defaults suit most people).
  advanced?: true;
}

// A link the window may ask main to open. ONLY these ids exist; main holds the URLs
// (src/main/settings/settingsHandlers.ts), so the renderer can never name an address.
export type HelpId =
  | "openai-keys"
  | "openai-billing"
  | "openai-usage"
  | "slack-apps"
  | "linear-keys"
  | "github-tokens"
  | "vc-redist"
  // M47 part 2: how to make a Google setup of one's own; and an issue, ready written, for the developer.
  | "google-setup"
  | "google-limit"
  // M42c: pages of Windows' own Settings app.
  | "microphone-privacy"
  | "sound-input";

export type TestSection = "openai" | "slack" | "linear" | "github";

export interface SectionDef {
  id: "openai" | "slack" | "linear" | "github" | "pointing";
  title: string;
  intro: string;
  fields: readonly FieldDef[];
  help?: HelpId;
  test?: TestSection;
}

const OPENAI_MODELS = PROVIDER_MODELS.openai.known;

export const SECTIONS: readonly SectionDef[] = [
  {
    id: "openai",
    title: "OpenAI (required)",
    intro: "The app plans every instruction with OpenAI, using your own key.",
    help: "openai-keys",
    test: "openai",
    fields: [
      { key: "OPENAI_API_KEY", label: "API key", kind: "secret" },
      {
        key: "LLM_PLANNING_MODEL",
        advanced: true,
        label: "Planning model",
        kind: "select",
        options: OPENAI_MODELS,
        hint: `Default: ${OPENAI_DEFAULTS["LLM_PLANNING_MODEL"]}`,
      },
      {
        key: "LLM_PLANNING_REASONING_EFFORT",
        advanced: true,
        label: "Planning effort",
        kind: "select",
        options: EFFORTS,
        hint: `Default: ${OPENAI_DEFAULTS["LLM_PLANNING_REASONING_EFFORT"]}`,
      },
      {
        key: "LLM_TASK_MODEL",
        advanced: true,
        label: "Task model",
        kind: "select",
        options: OPENAI_MODELS,
        hint: `Default: ${OPENAI_DEFAULTS["LLM_TASK_MODEL"]}`,
      },
      {
        key: "LLM_TASK_REASONING_EFFORT",
        advanced: true,
        label: "Task effort",
        kind: "select",
        options: EFFORTS,
        hint: `Default: ${OPENAI_DEFAULTS["LLM_TASK_REASONING_EFFORT"]}`,
      },
    ],
  },
  {
    id: "slack",
    title: "Slack",
    intro: "Post messages you approve. A bot token posts to the channel you name; a webhook posts to the one channel it was made for.",
    help: "slack-apps",
    test: "slack",
    fields: [
      { key: "SLACK_BOT_TOKEN", label: "Bot token", kind: "secret", hint: "Starts with xoxb-" },
      { key: "SLACK_WEBHOOK_URL", label: "Or: webhook URL", kind: "secret", hint: "Used only when there is no bot token" },
      { key: "SLACK_WEBHOOK_CHANNEL", label: "Webhook's channel", kind: "text", hint: "For example #social — a label only" },
    ],
  },
  {
    id: "linear",
    title: "Linear",
    intro: "File and look up issues in one team.",
    help: "linear-keys",
    test: "linear",
    fields: [
      { key: "LINEAR_API_KEY", label: "API key", kind: "secret" },
      { key: "LINEAR_TEAM", label: "Team", kind: "text", hint: "The team's exact name" },
    ],
  },
  {
    id: "github",
    title: "GitHub",
    intro: "File and look up issues in one repository.",
    help: "github-tokens",
    test: "github",
    fields: [
      { key: "GITHUB_TOKEN", label: "Token", kind: "secret", hint: "Fine-grained, Issues: read and write, one repository" },
      { key: "GITHUB_OWNER", label: "Owner", kind: "text" },
      { key: "GITHUB_REPO", label: "Repository", kind: "text" },
    ],
  },
  {
    id: "pointing",
    title: "Pointing",
    intro: "\"Where's the send button?\" reads the names of the controls in the window you were looking at and sends them to OpenAI. \"Summarize this page\" reads the text of the web page in front (Chrome, Edge or Brave) and sends it. \"What's in this file?\" reads the one file selected in File Explorer or on the desktop (text, PDF or Word) and sends its text and name. No screenshot is taken, nothing is fetched, a file that's only in OneDrive is never downloaded, and it never clicks.",
    fields: [{ key: "POINTING_ENABLED", label: "Turn on pointing", kind: "toggle" }],
  },
];

// M47 part 2. "Use your own Google setup", inside the Google card. Not one of the cards above.
export const GOOGLE_SETUP_FIELDS: readonly FieldDef[] = [
  { key: "GOOGLE_CLIENT_ID", label: "Client ID", kind: "secret", hint: "Ends with .apps.googleusercontent.com" },
  { key: "GOOGLE_CLIENT_SECRET", label: "Client secret", kind: "secret" },
];

export const FIELD_KEYS: readonly string[] = [...SECTIONS.flatMap((section) => section.fields), ...GOOGLE_SETUP_FIELDS].map((f) => f.key);

// One sentence per bad field. Checked in MAIN before anything is saved; the window shows the same
// sentences. Nothing here echoes a secret's value back.
export function validateChanges(changes: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  for (const [key, raw] of Object.entries(changes)) {
    const value = raw.trim();
    if (!FIELD_KEYS.includes(key)) {
      problems.push(`"${key}" is not a setting.`);
      continue;
    }
    if (value === "") continue; // clearing is always allowed
    if (isSecretKey(key) && /\s/.test(value)) {
      problems.push(`The ${labelOf(key)} has a space in it — paste it again without spaces.`);
      continue;
    }
    switch (key) {
      case "OPENAI_API_KEY":
        if (!value.startsWith("sk-")) problems.push("That doesn't look like an OpenAI key — they start with sk-.");
        break;
      case "SLACK_BOT_TOKEN":
        if (!value.startsWith("xoxb-")) problems.push("A Slack bot token starts with xoxb-.");
        break;
      case "SLACK_WEBHOOK_URL":
        if (!value.startsWith("https://hooks.slack.com/")) {
          problems.push("A Slack webhook URL starts with https://hooks.slack.com/.");
        }
        break;
      case "GOOGLE_CLIENT_ID":
        if (!value.endsWith(".apps.googleusercontent.com")) problems.push("A Google client ID ends with .apps.googleusercontent.com.");
        break;
      case "LLM_PLANNING_MODEL":
      case "LLM_TASK_MODEL":
        if (!OPENAI_MODELS.includes(value)) problems.push(`Pick a model from the list (${OPENAI_MODELS.join(", ")}).`);
        break;
      case "LLM_PLANNING_REASONING_EFFORT":
      case "LLM_TASK_REASONING_EFFORT":
        if (!(EFFORTS as readonly string[]).includes(value)) problems.push(`Pick an effort from the list (${EFFORTS.join(", ")}).`);
        break;
      case "GITHUB_OWNER":
      case "GITHUB_REPO":
        if (!/^[A-Za-z0-9._-]+$/.test(value)) {
          problems.push(`The GitHub ${key === "GITHUB_OWNER" ? "owner" : "repository"} is just the name, with no slashes or spaces.`);
        }
        break;
      case "POINTING_ENABLED":
        if (value !== "1") problems.push("Pointing is on or off.");
        break;
    }
  }
  return problems;
}

function labelOf(key: string): string {
  const google = GOOGLE_SETUP_FIELDS.find((field) => field.key === key);
  if (google !== undefined) return `Google ${google.label.toLowerCase().replace("id", "ID")}`;
  for (const section of SECTIONS) {
    const field = section.fields.find((f) => f.key === key);
    if (field !== undefined) {
      // "API key" keeps its acronym; "Bot token" reads "bot token"; "Or: webhook URL" loses the "Or:".
      const label = field.label.replace(/^Or: /, "");
      const spoken = /^[A-Z]{2}/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
      return `${section.title.replace(" (required)", "")} ${spoken}`;
    }
  }
  return key;
}

// M39g. Which of Slack's two ways the Accounts card shows first: the one in use. A bot token wins
// when both are saved (the webhook is "used only when there is no bot token"), so a saved bot
// token, or neither, is the bot; a saved webhook alone is the webhook. Switching only changes which
// fields are shown: saving one way never sends, and so never clears, the other's key.
export type SlackMode = "bot" | "webhook";
export const SLACK_MODE_FIELDS: Readonly<Record<SlackMode, readonly string[]>> = {
  bot: ["SLACK_BOT_TOKEN"],
  webhook: ["SLACK_WEBHOOK_URL", "SLACK_WEBHOOK_CHANNEL"],
};
export function slackMode(view: Readonly<Record<string, FieldView>>): SlackMode {
  const set = (key: string): boolean => {
    const field = view[key];
    return field !== undefined && (field.secret ? field.set : field.value.trim() !== "");
  };
  return !set("SLACK_BOT_TOKEN") && set("SLACK_WEBHOOK_URL") ? "webhook" : "bot";
}

// The status list. One row per feature, from the resolved config and the connector menu.
export type FeatureState = "set" | "not-set" | "off";

export interface FeatureRow {
  label: string;
  state: FeatureState;
  detail: string;
  // M39g. Where "Set up →" takes the user: the page and card of the Voice Agent window that sets
  // this feature up.
  target: SettingsTarget;
}

const GOOGLE_ROW: Readonly<Record<GoogleView["services"][number]["id"], string>> = { calendar: "Google Calendar", email: "Reading your email" };
const GOOGLE_DETAIL: Readonly<Record<GoogleState, [FeatureState, string]>> = {
  none: ["not-set", "Sign in with Google."],
  connected: ["set", "Ready."],
  env: ["set", "Ready."],
  again: ["not-set", "Sign in with Google again."],
};

const has = (config: Config, key: string): boolean => (config[key]?.trim() ?? "").length > 0;

export function featureStatus(
  config: Config,
  options: { connectorStubs: readonly string[]; chromeVerified?: boolean; google: Pick<GoogleView, "services"> },
): FeatureRow[] {
  const stubbed = (prefix: string): boolean => options.connectorStubs.some((name) => name.startsWith(`${prefix}__`));
  const row = (label: string, state: FeatureState, detail: string, target: SettingsTarget): FeatureRow => ({
    label,
    state,
    detail,
    target,
  });
  // M39g: the Status page is its own page now, so no sentence says "below"; each row carries the
  // card that sets it up instead.
  const accounts = (card: string): SettingsTarget => ({ page: "accounts", card });
  const voicePrivacy = (card: string): SettingsTarget => ({ page: "voice-privacy", card });
  return [
    has(config, "OPENAI_API_KEY")
      ? row("OpenAI", "set", "Ready.", accounts("openai"))
      : row("OpenAI", "not-set", "Required: add your API key.", accounts("openai")),
    has(config, "WHISPER_EXE_PATH") && has(config, "WHISPER_MODEL_PATH")
      ? row("Voice input and dictation", "set", "Ready.", voicePrivacy("voice"))
      : row(
          "Voice input and dictation",
          "not-set",
          "Not downloaded yet: download the voice files. Typing works without it.",
          voicePrivacy("voice"),
        ),
    has(config, "PIPER_EXE_PATH") && has(config, "PIPER_MODEL_PATH")
      ? row("Spoken replies", "set", "Ready.", voicePrivacy("voice"))
      : row(
          "Spoken replies",
          "not-set",
          "Not downloaded yet: download the voice files. Replies are shown, not spoken.",
          voicePrivacy("voice"),
        ),
    slackConfigured(config)
      ? row("Slack", "set", "Ready.", accounts("slack"))
      : row("Slack", "not-set", "Add a bot token or a webhook.", accounts("slack")),
    has(config, "LINEAR_API_KEY") && !stubbed("linear")
      ? row("Linear", "set", "Ready.", accounts("linear"))
      : row("Linear", "not-set", "Add an API key and a team.", accounts("linear")),
    has(config, "GITHUB_TOKEN") && !stubbed("github")
      ? row("GitHub", "set", "Ready.", accounts("github"))
      : row("GitHub", "not-set", "Add a token, owner and repository.", accounts("github")),
    has(config, "CHROME_DEBUG_URL")
      ? row("Gmail and Notion", "set", "Using the Chrome at CHROME_DEBUG_URL (.env).", accounts("chrome"))
      : options.chromeVerified === true
        ? row("Gmail and Notion", "set", "Ready (the agent's Chrome).", accounts("chrome"))
        : row("Gmail and Notion", "not-set", "Launch Chrome for the agent.", accounts("chrome")),
    ...options.google.services.map(({ id, state }) => row(GOOGLE_ROW[id], ...GOOGLE_DETAIL[state], accounts("google"))),
    config["POINTING_ENABLED"] === "1"
      ? row("Pointing", "set", "On.", voicePrivacy("pointing"))
      : row("Pointing", "off", "Off. Turn it on.", voicePrivacy("pointing")),
  ];
}
