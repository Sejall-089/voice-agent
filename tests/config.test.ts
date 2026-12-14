import { describe, expect, it } from "vitest";
import {
  OPENAI_DEFAULTS,
  resolveConfig,
  retiredNotes,
  withConnectorSettings,
} from "../src/core/config.ts";
import { readModelSettings } from "../src/core/llm/modelSettings.ts";

// M35. Where the configuration comes from (core/config.ts). Expected values are written out by
// hand, never computed with the code under test.

describe("resolveConfig — the installed app", () => {
  it("ignores the environment entirely: no key, no override, nothing", () => {
    const { config, source } = resolveConfig({
      packaged: true,
      env: { OPENAI_API_KEY: "sk-from-env", LLM_TASK_MODEL: "from-env", HOTKEY: "Alt+X" },
      stored: {},
    });
    expect(config["OPENAI_API_KEY"]).toBeUndefined();
    expect(config["HOTKEY"]).toBeUndefined();
    expect(config["LLM_TASK_MODEL"]).toBe("gpt-6.1-terra");
    expect(source["LLM_TASK_MODEL"]).toBe("default");
  });

  // Found by mutation (M35): the env-wins check in the SETTINGS loop must also be from-source only.
  // With it applied when packaged, a key in the Windows environment made the app DROP the saved
  // key — the env value is never copied in packaged mode, so nothing was left. The case above has
  // no saved value, so it could not see this.
  it("uses the saved value even when the Windows environment has the same variable", () => {
    const { config, source } = resolveConfig({
      packaged: true,
      env: { OPENAI_API_KEY: "sk-from-windows-env" },
      stored: { OPENAI_API_KEY: "sk-saved" },
    });
    expect(config["OPENAI_API_KEY"]).toBe("sk-saved");
    expect(source["OPENAI_API_KEY"]).toBe("settings");
  });

  it("uses what was saved in Settings", () => {
    const { config, source } = resolveConfig({
      packaged: true,
      env: {},
      stored: { OPENAI_API_KEY: "sk-saved", LINEAR_TEAM: "Engineering" },
    });
    expect(config["OPENAI_API_KEY"]).toBe("sk-saved");
    expect(source["OPENAI_API_KEY"]).toBe("settings");
    expect(config["LINEAR_TEAM"]).toBe("Engineering");
  });
});

describe("resolveConfig — running from source", () => {
  it("lets a non-blank .env value win over a saved one, key by key", () => {
    const { config, source } = resolveConfig({
      packaged: false,
      env: { OPENAI_API_KEY: "sk-env" },
      stored: { OPENAI_API_KEY: "sk-saved", LINEAR_API_KEY: "lin-saved" },
    });
    expect(config["OPENAI_API_KEY"]).toBe("sk-env");
    expect(source["OPENAI_API_KEY"]).toBe("env");
    expect(config["LINEAR_API_KEY"]).toBe("lin-saved");
    expect(source["LINEAR_API_KEY"]).toBe("settings");
  });

  it("never lets a BLANK .env line mask a saved value (a copied .env.example is full of them)", () => {
    const { config, source } = resolveConfig({
      packaged: false,
      env: { OPENAI_API_KEY: "", SLACK_BOT_TOKEN: "   " },
      stored: { OPENAI_API_KEY: "sk-saved", SLACK_BOT_TOKEN: "xoxb-saved" },
    });
    expect(config["OPENAI_API_KEY"]).toBe("sk-saved");
    expect(source["OPENAI_API_KEY"]).toBe("settings");
    expect(config["SLACK_BOT_TOKEN"]).toBe("xoxb-saved");
  });

  it("still passes a blank .env value through when nothing else sets it (the M21/M22 'present but blank' warnings need it)", () => {
    const { config } = resolveConfig({ packaged: false, env: { SLACK_WEBHOOK_CHANNEL: "" }, stored: {} });
    expect("SLACK_WEBHOOK_CHANNEL" in config).toBe(true);
    expect(config["SLACK_WEBHOOK_CHANNEL"]).toBe("");
  });

  it("carries the rest of the environment through unchanged (HOTKEY, APPS_EXTRA, WHISPER_*…)", () => {
    const { config } = resolveConfig({
      packaged: false,
      env: { HOTKEY: "Alt+X", WHISPER_EXE_PATH: "C:\\w\\whisper-cli.exe" },
      stored: {},
    });
    expect(config["HOTKEY"]).toBe("Alt+X");
    expect(config["WHISPER_EXE_PATH"]).toBe("C:\\w\\whisper-cli.exe");
  });
});

describe("the release defaults", () => {
  it("are openai, and gpt-6.1-terra at low effort for planning AND tasks", () => {
    const { config } = resolveConfig({ packaged: true, env: {}, stored: {} });
    expect(config["LLM_PROVIDER"]).toBe("openai");
    expect(config["LLM_PLANNING_MODEL"]).toBe("gpt-6.1-terra");
    expect(config["LLM_PLANNING_REASONING_EFFORT"]).toBe("low");
    expect(config["LLM_TASK_MODEL"]).toBe("gpt-6.1-terra");
    expect(config["LLM_TASK_REASONING_EFFORT"]).toBe("low");
    expect(Object.keys(OPENAI_DEFAULTS).sort()).toEqual([
      "LLM_PLANNING_MODEL",
      "LLM_PLANNING_REASONING_EFFORT",
      "LLM_TASK_MODEL",
      "LLM_TASK_REASONING_EFFORT",
    ]);
  });

  it("never override a value that is set, from either source", () => {
    const { config, source } = resolveConfig({
      packaged: false,
      env: { LLM_TASK_MODEL: "some-model" },
      stored: { LLM_PLANNING_REASONING_EFFORT: "medium" },
    });
    expect(config["LLM_TASK_MODEL"]).toBe("some-model");
    expect(source["LLM_TASK_MODEL"]).toBe("env");
    expect(config["LLM_PLANNING_REASONING_EFFORT"]).toBe("medium");
    expect(source["LLM_PLANNING_REASONING_EFFORT"]).toBe("settings");
  });

  it("default nothing below the provider for anthropic, which refuses an effort", () => {
    const { config } = resolveConfig({ packaged: false, env: { LLM_PROVIDER: "anthropic" }, stored: {} });
    expect(config["LLM_PROVIDER"]).toBe("anthropic");
    for (const key of Object.keys(OPENAI_DEFAULTS)) expect(config[key], key).toBeUndefined();
  });
});

describe("withConnectorSettings — connectors.json's blanks filled from the config", () => {
  const file = {
    linear: { enabled: true, tools: ["create_issue"], settings: { defaultTeam: "" } },
    github: { enabled: true, tools: ["get_issue"], settings: { owner: "", repo: "" } },
    other: { enabled: true, tools: [], settings: { x: "kept" } },
  };

  it("fills team, owner and repo; leaves an unrelated connector alone", () => {
    const out = withConnectorSettings(file, { LINEAR_TEAM: "Engineering", GITHUB_OWNER: "octo", GITHUB_REPO: "tracker" });
    expect(out["linear"]?.settings).toEqual({ defaultTeam: "Engineering" });
    expect(out["github"]?.settings).toEqual({ owner: "octo", repo: "tracker" });
    expect(out["other"]?.settings).toEqual({ x: "kept" });
  });

  it("replaces a value the file has, and ignores a blank config value", () => {
    const named = { linear: { enabled: true, tools: [], settings: { defaultTeam: "Old" } } };
    expect(withConnectorSettings(named, { LINEAR_TEAM: "New" })["linear"]?.settings).toEqual({ defaultTeam: "New" });
    expect(withConnectorSettings(named, { LINEAR_TEAM: "  " })["linear"]?.settings).toEqual({ defaultTeam: "Old" });
  });
});

// 2026-12-14. OpenAI shut gpt-5 and gpt-5-mini down, and gpt-6.1-terra refuses the `minimal` effort.
// The app offered all three, so a saved one must not stop it starting.
describe("a saved value that no longer works reads as not set", () => {
  it.each([
    ["LLM_PLANNING_MODEL", "gpt-5", "gpt-6.1-terra"],
    ["LLM_PLANNING_MODEL", " gpt-5-mini ", "gpt-6.1-terra"],
    ["LLM_TASK_MODEL", "gpt-5-mini", "gpt-6.1-terra"],
    ["LLM_PLANNING_REASONING_EFFORT", "minimal", "low"],
    ["LLM_TASK_REASONING_EFFORT", "minimal", "low"],
  ])("%s=%s becomes the default, from .env or from Settings, and the app starts", (key, old, now) => {
    for (const input of [
      { packaged: false, env: { [key]: old }, stored: {} },
      { packaged: true, env: {}, stored: { [key]: old } },
    ]) {
      const resolved = resolveConfig(input);
      expect(resolved.config[key]).toBe(now);
      expect(resolved.source[key]).toBe("default");
      expect(retiredNotes(resolved)).toEqual([`${key}=${old.trim()} is no longer offered by OpenAI; using ${now}`]);
      expect(() => readModelSettings("openai", resolved.config)).not.toThrow();
    }
  });

  it("a retired .env line does not mask a good value saved in Settings", () => {
    const { config, source } = resolveConfig({
      packaged: false,
      env: { LLM_PLANNING_REASONING_EFFORT: "minimal" },
      stored: { LLM_PLANNING_REASONING_EFFORT: "high" },
    });
    expect(config["LLM_PLANNING_REASONING_EFFORT"]).toBe("high");
    expect(source["LLM_PLANNING_REASONING_EFFORT"]).toBe("settings");
  });

  it("only those exact values, on those keys: a misspelt model still fails loudly", () => {
    const { config, retired } = resolveConfig({
      packaged: false,
      env: { LLM_PLANNING_MODEL: "gpt-5-mnii", LINEAR_TEAM: "gpt-5" },
      stored: {},
    });
    expect(retired).toEqual([]);
    expect(config["LINEAR_TEAM"]).toBe("gpt-5");
    expect(() => readModelSettings("openai", config)).toThrow(/LLM_PLANNING_MODEL=gpt-5-mnii/);
  });
});
