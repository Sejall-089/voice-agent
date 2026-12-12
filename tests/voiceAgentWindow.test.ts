import { describe, expect, it } from "vitest";
import { hotkeyLabel, hotkeyRows } from "../src/core/hotkeyLabel.ts";
import { SETTINGS_PAGES, setupButton, readSettingsTarget } from "../src/core/notch/look.ts";
import type { FieldView } from "../src/core/secrets.ts";
import { SECTIONS, featureStatus, slackMode, SLACK_MODE_FIELDS } from "../src/core/settingsForm.ts";
import {
  SETTINGS_TITLE,
  SettingsNavigation,
  TITLE_BAR_HEIGHT,
  settingsWindowOptions,
  titleBarOverlay,
} from "../src/main/settings/settingsWindowOptions.ts";

// M39g. The Voice Agent window: its shape, the Status page's rows and hotkeys, and Slack's switch.
// Mica and the hidden title bar are what M39a's mica-recon measured on her PC; a person looks at
// the result (docs/M39-live-checklist.md).

describe("the window's shape", () => {
  it("is 'Voice Agent', about 900×640, Mica behind a transparent background, the title bar hidden", () => {
    const options = settingsWindowOptions(false);
    expect(options).toMatchObject({
      title: SETTINGS_TITLE,
      width: 900,
      height: 640,
      backgroundMaterial: "mica",
      backgroundColor: "#00000000",
      titleBarStyle: "hidden",
      show: false,
    });
    expect(SETTINGS_TITLE).toBe("Voice Agent");
  });

  it("keeps Windows' own window buttons, transparent, their symbols following light and dark", () => {
    expect(settingsWindowOptions(true).titleBarOverlay).toEqual(titleBarOverlay(true));
    expect(titleBarOverlay(false)).toEqual({ color: "#00000000", symbolColor: "#1b1b1b", height: TITLE_BAR_HEIGHT });
    expect(titleBarOverlay(true).symbolColor).toBe("#ffffff");
  });

  it("a deep link is taken once, and the latest one asked for wins", () => {
    const navigation = new SettingsNavigation();
    expect(navigation.take()).toBeNull();
    navigation.request({ page: "accounts", card: "slack" });
    navigation.request({ page: "voice-privacy", card: "pointing" });
    expect(navigation.take()).toEqual({ page: "voice-privacy", card: "pointing" });
    expect(navigation.take()).toBeNull();
  });
});

describe("the Status page's hotkeys", () => {
  it("as Windows writes them", () => {
    expect(hotkeyLabel("CommandOrControl+Shift+Space")).toBe("Ctrl+Shift+Space");
    expect(hotkeyLabel("CommandOrControl+M")).toBe("Ctrl+M");
    expect(hotkeyLabel("Alt+Shift+Space")).toBe("Alt+Shift+Space");
    expect(hotkeyLabel("Alt+Space")).toBe("Alt+Space");
    expect(hotkeyLabel(null)).toBeNull();
    expect(hotkeyLabel("")).toBeNull();
  });

  it("dictation is listed only when it can work; a hotkey Windows refused shows as none", () => {
    expect(hotkeyRows({ instruction: "CommandOrControl+Alt+Space", dictation: null, dictationAvailable: false })).toEqual([
      { label: "Open the notch and listen", keys: "Ctrl+Alt+Space" },
    ]);
    expect(hotkeyRows({ instruction: null, dictation: null, dictationAvailable: true })).toEqual([
      { label: "Open the notch and listen", keys: null },
      { label: "Dictate into any app", keys: null },
    ]);
  });
});

describe("the Status rows' Set up links (M39g)", () => {
  const fresh = featureStatus({}, { packaged: false, connectorStubs: [] });

  // Re-justified for M39g: the rows used to point "below" on one long page. The Status page is a
  // page of its own now, so no row may say "below", and each carries the card instead.
  it("no row says 'below' any more", () => {
    for (const row of fresh) expect(row.detail, row.label).not.toMatch(/below/i);
  });

  it("every row that can be set up names a real page and card; Calendar in the installed app names none", () => {
    for (const row of fresh) {
      expect(row.target, row.label).not.toBeNull();
      expect(SETTINGS_PAGES).toContain(row.target!.page);
    }
    const installed = featureStatus({}, { packaged: true, connectorStubs: [] });
    expect(installed.find((row) => row.label === "Google Calendar")?.target).toBeNull();
  });

  it("goes where the notch's own Set up button goes, for each feature both name", () => {
    const byLabel = Object.fromEntries(fresh.map((row) => [row.label, row.target]));
    expect(byLabel["Slack"]).toEqual(setupButton("slack", false)?.target);
    expect(byLabel["Linear"]).toEqual(setupButton("linear", false)?.target);
    expect(byLabel["GitHub"]).toEqual(setupButton("github", false)?.target);
    expect(byLabel["Gmail and Notion"]).toEqual(setupButton("gmail", false)?.target);
    expect(byLabel["Pointing"]).toEqual(setupButton("pointing", false)?.target);
    expect(byLabel["Google Calendar"]).toEqual(setupButton("calendar", false)?.target);
    expect(byLabel["OpenAI"]).toEqual({ page: "accounts", card: "openai" });
    expect(byLabel["Voice input and dictation"]).toEqual({ page: "voice-privacy", card: "voice" });
  });

  it("the setup button's targets still pass the check main makes on them", () => {
    for (const feature of ["slack", "linear", "github", "gmail", "notion", "pointing", "calendar"] as const) {
      const target = setupButton(feature, false)!.target;
      expect(readSettingsTarget(target), feature).toEqual(target);
    }
  });
});

describe("Slack's Bot token / Webhook switch", () => {
  const secret = (set: boolean): FieldView => ({ secret: true, set, source: set ? "settings" : null });
  const plain = (value: string): FieldView => ({ secret: false, value, source: null });

  it("shows the way in use: a bot token (or nothing) is the bot; a webhook alone is the webhook", () => {
    expect(slackMode({ SLACK_BOT_TOKEN: secret(false), SLACK_WEBHOOK_URL: secret(false) })).toBe("bot");
    expect(slackMode({ SLACK_BOT_TOKEN: secret(false), SLACK_WEBHOOK_URL: secret(true) })).toBe("webhook");
    // Both saved: the bot token is the one used, so the bot is shown.
    expect(slackMode({ SLACK_BOT_TOKEN: secret(true), SLACK_WEBHOOK_URL: secret(true) })).toBe("bot");
    // A channel label alone is not a webhook.
    expect(slackMode({ SLACK_BOT_TOKEN: secret(false), SLACK_WEBHOOK_URL: secret(false), SLACK_WEBHOOK_CHANNEL: plain("#x") })).toBe("bot");
  });

  it("the two ways' fields are Slack's three fields, with none shared", () => {
    const slack = SECTIONS.find((section) => section.id === "slack")!.fields.map((field) => field.key).sort();
    expect([...SLACK_MODE_FIELDS.bot, ...SLACK_MODE_FIELDS.webhook].sort()).toEqual(slack);
  });
});
