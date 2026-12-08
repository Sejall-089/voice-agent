import { describe, expect, it } from "vitest";
import { SECRET_KEYS, SETTABLE_KEYS } from "../src/core/config.ts";
import { FIELD_KEYS, SECTIONS, featureStatus, validateChanges } from "../src/core/settingsForm.ts";

// M35. What the settings window offers and what main accepts from it (core/settingsForm.ts).

describe("the fields", () => {
  it("are all settings main can save — the window can name nothing else", () => {
    for (const key of FIELD_KEYS) expect(SETTABLE_KEYS, key).toContain(key);
  });

  it("show every secret as a secret box", () => {
    for (const section of SECTIONS) {
      for (const field of section.fields) {
        expect(field.kind === "secret", field.key).toBe(SECRET_KEYS.includes(field.key));
      }
    }
  });

  it("put exactly the four model and effort choices under Advanced (H-B2b-1)", () => {
    const advanced = SECTIONS.flatMap((s) => s.fields.filter((f) => f.advanced === true).map((f) => f.key));
    expect(advanced).toEqual(["LLM_PLANNING_MODEL", "LLM_PLANNING_REASONING_EFFORT", "LLM_TASK_MODEL", "LLM_TASK_REASONING_EFFORT"]);
  });

  it("offer exactly the models and efforts the app accepts", () => {
    const openai = SECTIONS.find((s) => s.id === "openai")!;
    expect(openai.fields.find((f) => f.key === "LLM_TASK_MODEL")?.options).toEqual(["gpt-5", "gpt-5-mini"]);
    expect(openai.fields.find((f) => f.key === "LLM_TASK_REASONING_EFFORT")?.options).toEqual(["minimal", "low", "medium", "high"]);
  });
});

describe("validateChanges", () => {
  it("accepts good values and any clear", () => {
    expect(
      validateChanges({
        OPENAI_API_KEY: "sk-proj-abc",
        SLACK_BOT_TOKEN: "xoxb-1-2",
        SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T/B/x",
        LLM_TASK_MODEL: "gpt-5",
        LLM_TASK_REASONING_EFFORT: "medium",
        GITHUB_OWNER: "octo-org",
        GITHUB_REPO: "tracker.js",
        POINTING_ENABLED: "1",
        LINEAR_TEAM: "",
      }),
    ).toEqual([]);
  });

  it("names each bad value in a plain sentence, without echoing a secret", () => {
    const problems = validateChanges({
      OPENAI_API_KEY: "lin_api_PASTED-IN-THE-WRONG-BOX",
      SLACK_WEBHOOK_URL: "https://example.com/hook",
      LLM_PLANNING_MODEL: "gpt-6",
      GITHUB_REPO: "octo/tracker",
      POINTING_ENABLED: "yes",
    });
    expect(problems).toEqual([
      "That doesn't look like an OpenAI key — they start with sk-.",
      "A Slack webhook URL starts with https://hooks.slack.com/.",
      "Pick a model from the list (gpt-5, gpt-5-mini).",
      "The GitHub repository is just the name, with no slashes or spaces.",
      "Pointing is on or off.",
    ]);
    expect(problems.join(" ")).not.toContain("PASTED-IN-THE-WRONG-BOX");
  });

  it("catches a pasted key with a space or line break in it", () => {
    expect(validateChanges({ LINEAR_API_KEY: "lin_api_abc\ndef" })).toEqual([
      "The Linear API key has a space in it — paste it again without spaces.",
    ]);
    expect(validateChanges({ SLACK_BOT_TOKEN: "xoxb- 1" })).toEqual([
      "The Slack bot token has a space in it — paste it again without spaces.",
    ]);
    expect(validateChanges({ SLACK_WEBHOOK_URL: "https://hooks.slack.com/a b" })).toEqual([
      "The Slack webhook URL has a space in it — paste it again without spaces.",
    ]);
  });

  it("refuses a key that is not a field", () => {
    expect(validateChanges({ WHISPER_EXE_PATH: "C:\\x.exe" })).toEqual(['"WHISPER_EXE_PATH" is not a setting.']);
  });
});

describe("featureStatus", () => {
  const rows = (config: Record<string, string>, packaged = true, stubs: string[] = []) =>
    Object.fromEntries(featureStatus(config, { packaged, connectorStubs: stubs }).map((r) => [r.label, r.state]));

  it("a fresh install: OpenAI required, everything optional not set, Calendar from source only, pointing off", () => {
    expect(rows({})).toEqual({
      OpenAI: "not-set",
      "Voice input and dictation": "not-set",
      "Spoken replies": "not-set",
      Slack: "not-set",
      Linear: "not-set",
      GitHub: "not-set",
      "Gmail and Notion": "not-set",
      "Google Calendar": "source-only",
      Pointing: "off",
    });
  });

  it("a configured install", () => {
    const config = {
      OPENAI_API_KEY: "sk-x",
      WHISPER_EXE_PATH: "w",
      WHISPER_MODEL_PATH: "m",
      PIPER_EXE_PATH: "p",
      PIPER_MODEL_PATH: "v",
      SLACK_WEBHOOK_URL: "https://hooks.slack.com/x",
      LINEAR_API_KEY: "k",
      GITHUB_TOKEN: "t",
      CHROME_DEBUG_URL: "http://127.0.0.1:9222",
      GOOGLE_CLIENT_ID: "a",
      GOOGLE_CLIENT_SECRET: "b",
      GOOGLE_REFRESH_TOKEN: "c",
      POINTING_ENABLED: "1",
    };
    expect(Object.values(rows(config, false)).every((state) => state === "set")).toBe(true);
  });

  // H-B2b-1: the installed app's user was told to run `npm run calendar:connect` and edit .env.
  it("installed: Calendar says it isn't available in this version, and NO row tells the user to use npm, .env or source", () => {
    const fresh = featureStatus({}, { packaged: true, connectorStubs: [] });
    expect(fresh.find((r) => r.label === "Google Calendar")).toEqual({
      label: "Google Calendar",
      state: "source-only",
      detail: "Not available in this version of the app.",
      // M39g: and nothing in the window can set it up, so no "Set up →".
      target: null,
    });
    // Everything an installed app can be configured with — CHROME_DEBUG_URL is from-source only,
    // and the installed app's config never has it (core/config.ts).
    const configured = featureStatus(
      {
        OPENAI_API_KEY: "sk-x",
        WHISPER_EXE_PATH: "w",
        WHISPER_MODEL_PATH: "m",
        PIPER_EXE_PATH: "p",
        PIPER_MODEL_PATH: "v",
        SLACK_BOT_TOKEN: "xoxb-x",
        LINEAR_API_KEY: "k",
        GITHUB_TOKEN: "t",
        POINTING_ENABLED: "1",
      },
      { packaged: true, connectorStubs: [], chromeVerified: true },
    );
    for (const row of [...fresh, ...configured]) {
      expect(row.detail, row.label).not.toMatch(/npm|\.env|from source|README/i);
    }
  });

  it("from source, the Calendar row still says how to connect it", () => {
    const row = featureStatus({}, { packaged: false, connectorStubs: [] }).find((r) => r.label === "Google Calendar");
    expect(row?.detail).toMatch(/npm run calendar:connect/);
  });

  it("a connector with its key but a tool still stubbed (no team / repo) is not set up", () => {
    expect(rows({ LINEAR_API_KEY: "k" }, true, ["linear__create_issue"])["Linear"]).toBe("not-set");
    expect(rows({ LINEAR_API_KEY: "k" }, true, ["github__get_issue"])["Linear"]).toBe("set");
  });
});
