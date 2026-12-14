// Shared by scripts/look-recon.cjs and scripts/history-recon.cjs (M39g): a settings payload in
// src/core/settingsForm.ts SettingsPayload's shape, and the Voice Agent window's options.

// The shape of src/core/settingsForm.ts's SettingsPayload, as src/renderer/settings/VoiceAgent.test.tsx
// builds it.
const secret = (set = false) => ({ secret: true, set, source: set ? "settings" : null });
const plain = (value = "", source = null) => ({ secret: false, value, source });
const SETTINGS = {
  view: {
    OPENAI_API_KEY: secret(true),
    ANTHROPIC_API_KEY: secret(),
    SLACK_BOT_TOKEN: secret(),
    SLACK_WEBHOOK_URL: secret(true),
    LINEAR_API_KEY: secret(),
    GITHUB_TOKEN: secret(),
    GOOGLE_CLIENT_ID: secret(),
    GOOGLE_CLIENT_SECRET: secret(),
    GOOGLE_REFRESH_TOKEN: secret(),
    SLACK_WEBHOOK_CHANNEL: plain("#social", "settings"),
    POINTING_ENABLED: plain(),
    LLM_PLANNING_MODEL: plain("gpt-6.1-terra", "default"),
    LLM_PLANNING_REASONING_EFFORT: plain("low", "default"),
    LLM_TASK_MODEL: plain("gpt-6.1-terra", "default"),
    LLM_TASK_REASONING_EFFORT: plain("low", "default"),
    LINEAR_TEAM: plain(),
    GITHUB_OWNER: plain(),
    GITHUB_REPO: plain(),
  },
  // M39g: each row names the card that sets it up (core/settingsForm.ts featureStatus).
  status: [
    { label: "OpenAI", state: "set", detail: "Ready.", target: { page: "accounts", card: "openai" } },
    { label: "Slack", state: "set", detail: "Ready.", target: { page: "accounts", card: "slack" } },
    { label: "Linear", state: "not-set", detail: "Add an API key and a team.", target: { page: "accounts", card: "linear" } },
    { label: "Pointing", state: "off", detail: "Off. Turn it on.", target: { page: "voice-privacy", card: "pointing" } },
    { label: "Google Calendar", state: "source-only", detail: "Not available in this version of the app.", target: null },
  ],
  hotkeys: [
    { label: "Open the notch and listen", keys: "Ctrl+Shift+Space" },
    { label: "Dictate into any app", keys: "Ctrl+M" },
  ],
  // M42c.
  hotkey: {
    current: { combo: "CommandOrControl+Shift+Space", label: "Ctrl+Shift+Space" },
    options: ["Alt+Space", "CommandOrControl+Shift+Space", "CommandOrControl+Alt+Space", "CommandOrControl+Alt+M", "Alt+Shift+Space"].map(
      (combo) => ({ combo, label: combo.replace("CommandOrControl", "Ctrl") }),
    ),
    fromEnv: false,
    taken: "Alt+Space",
  },
  setup: null,
  crashReports: true,
  spend: { usd: 1.37, unpriced: 0, since: "15 December", limit: 5, reached: false },
  updates: { version: "1.0.0-beta.1", state: { kind: "ready", version: "1.0.0-beta.2" }, sentence: "Version 1.0.0-beta.2 is ready. It installs when you restart or quit Voice Agent." },
  sendWhileSpeaking: true,
  privateDictation: false,
  tidyDictation: false,
  hearMyNames: false,
  firstRun: true,
  packaged: true,
  canRestart: true,
  includeClipboard: true,
  seeScreen: false,
  voiceMode: { mode: "realtime", unavailable: null },
  chrome: { active: false, fromEnv: false, verified: false },
  data: { folder: "C:\\Users\\me\\AppData\\Roaming\\voice-agent", wiped: null },
  voice: { state: { state: "not-installed" }, sizeLabel: "about 240 MB" },
};

// M39g: the Voice Agent window (src/main/settings/settingsWindowOptions.ts, copied: keep in step).
// Mica and the hidden title bar as the app sets them; unfocusable here, as every window in this
// recon is, unless --mica is given (below).
const VOICE_AGENT_OPTIONS = (dark) => ({
  width: 900,
  height: 640,
  minWidth: 760,
  minHeight: 520,
  show: false,
  title: "Voice Agent",
  autoHideMenuBar: true,
  backgroundMaterial: "mica",
  backgroundColor: "#00000000",
  titleBarStyle: "hidden",
  titleBarOverlay: { color: "#00000000", symbolColor: dark ? "#ffffff" : "#1b1b1b", height: 40 },
});
module.exports = { SETTINGS, VOICE_AGENT_OPTIONS };
