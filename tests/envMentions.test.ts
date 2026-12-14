import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script with no type declarations; its shape is pinned below.
import { findEnvMentions } from "../scripts/env-mentions.mjs";

// M35, checklist C7. Every user-facing string in src/ that mentions ".env", each with a decision.
// The installed app reads no .env, so telling its user to edit one is wrong advice; each mention is
// either harmless where it appears, names Settings first, or is owned by a later build item. A NEW
// mention fails here until someone adds it with a decision.

type Decision =
  | "dev-only" // can only be seen when running from source (or only in the console)
  | "settings-first" // names Settings; .env appears only as the from-source alternative
  | "from-source-only" // Google Calendar, which the installed app does not offer (B4 skipped)
  | "B7" // the installer manages the Piper path itself
  | "B9 + post-release"; // no hotkey setting in the installed app: a Limits line now, a setting later

interface Mention {
  file: string;
  line: number;
  text: string;
}

// file + a distinctive piece of the text → the decision. Written out by hand.
const DECISIONS: [string, string, Decision][] = [
  ["src/core/errors.ts", "paste the token into .env", "from-source-only"],
  ["src/core/errors.ts", "I can't draw on your screen — turn on Pointing in Settings", "settings-first"],
  ["src/core/errors.ts", "check PIPER_EXE_PATH in .env", "B7"],
  ["src/core/errors.ts", "key in Settings (${keyName} in .env from source)", "settings-first"],
  ["src/core/llm/anthropic.ts", "Anthropic is available when running from source", "dev-only"],
  ["src/core/llm/factory.ts", "LLM_PROVIDER must be set", "dev-only"],
  ["src/core/llm/openai.ts", "add it in Settings (or OPENAI_API_KEY in .env", "settings-first"],
  ["src/core/screen/UnavailableElements.ts", "turn on Pointing in Settings", "settings-first"],
  ["src/core/senders/SlackSender.ts", "SLACK_WEBHOOK_CHANNEL is set but blank", "dev-only"],
  ["src/core/settingsForm.ts", "Run npm run calendar:connect and set the GOOGLE values in .env", "from-source-only"],
  ["src/core/setup.ts", "Run npm run calendar:connect and put the three GOOGLE values in .env", "from-source-only"],
  ["src/main/main.ts", "--ignore-env: no .env", "dev-only"],
  // B3: CHROME_DEBUG_URL is set only in .env, so these show only when running from source with it.
  ["src/main/main.ts", "Gmail and Notion use CHROME_DEBUG_URL (.env)", "dev-only"],
  ["src/core/settingsForm.ts", "Using the Chrome at CHROME_DEBUG_URL (.env)", "dev-only"],
  // M42c: the hotkey is chosen in the window. These two show only when HOTKEY is set in .env, which the
  // installed app does not read.
  ["src/main/HotkeyPicker.ts", "HOTKEY in .env sets this.", "dev-only"],
  ["src/renderer/settings/HotkeySelect.tsx", "Set by HOTKEY in .env", "dev-only"],
  ["src/main/main.ts", "Set DICTATE_HOTKEY in .env", "B9 + post-release"],
  // M39 live 2.3: a box .env holds is disabled and names its line. Only ever shown from source:
  // installed, no value comes from .env.
  ["src/renderer/settings/Field.tsx", "in .env, which overrides this", "dev-only"],
];

const mentions = (): Mention[] => findEnvMentions(fileURLToPath(new URL("..", import.meta.url))) as Mention[];

const decide = (m: Mention): Decision | undefined =>
  DECISIONS.find(([file, piece]) => m.file === file && m.text.includes(piece))?.[2];

describe("every .env mention in src/ has a decision (C7)", () => {
  it("finds the mentions at all (the scanner is not silently empty)", () => {
    expect(mentions().length).toBeGreaterThanOrEqual(DECISIONS.length);
  });

  it("classifies every one — a new mention fails until it is decided", () => {
    const undecided = mentions().filter((m) => decide(m) === undefined).map((m) => `${m.file}:${m.line}  ${m.text}`);
    expect(undecided).toEqual([]);
  });

  it("has no stale decision: each one still matches a real mention", () => {
    const all = mentions();
    const stale = DECISIONS.filter(([file, piece]) => !all.some((m) => m.file === file && m.text.includes(piece)));
    expect(stale).toEqual([]);
  });

  it("the two fixed in M35 are gone: the pointing chooser and the Slack sender name Settings now", () => {
    const texts = mentions().map((m) => m.text).join("\n");
    expect(texts).not.toContain("LLM settings in .env");
    expect(texts).not.toContain("SLACK_WEBHOOK_URL is not set in .env");
    expect(texts).not.toContain("Set CHROME_DEBUG_URL in .env"); // B3: the Chrome fallbacks name Settings
  });

  it("does not count process.env or a comment as a mention", () => {
    expect(mentions().some((m) => /process\.env\[/.test(m.text) && !/\.env\b(?!\[)/.test(m.text.replace(/process\.env/g, "")))).toBe(false);
  });
});
