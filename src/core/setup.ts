import { UserFixableError } from "./errors.ts";
import type { Config } from "./config.ts";
import type { Tool } from "./types.ts";

// "Not set up" (M35). An optional feature that is not configured stays ON the menu, as its real
// tool — same name, description and schema — carrying one fixed sentence that says what to set
// up. When a plan names it, the planner refuses with that sentence BEFORE anything else happens:
// no further model call, no dialog, and in a chain no step run (core/chain.ts, `checkNotSetUp`).
//
// Why on the menu rather than off it: off it, "reply to this email" with no Chrome got the
// generic "I don't have a tool for that" — untrue, and no help — or the model picked something
// else. And `sendMessage` with no Slack was always on the menu, so it formatted, asked for a
// confirm, and failed only after Send.
//
// The sentences are fixed text in the app's code, never model output (CLAUDE.md, M21: a model's
// prose must not be able to imitate the app).
//
// M39b: the notch draws each beside a button that opens the right card ("Set up", or "Turn on" for
// Pointing: core/notch/look.ts setupButton), so the sentences no longer say how to open Settings.
// They still say what to add there, which is what the voice reads out.

export type Feature = "gmail" | "notion" | "slack" | "linear" | "github" | "calendar" | "pointing";

const FEATURES: readonly string[] = ["gmail", "notion", "slack", "linear", "github", "calendar", "pointing"];
export function isFeature(value: string): value is Feature {
  return FEATURES.includes(value);
}

export function notSetUpSentence(feature: Feature, packaged: boolean): string {
  switch (feature) {
    case "gmail":
      return "Gmail isn't set up yet. Launch Chrome for the agent and sign in to Gmail in that window.";
    case "notion":
      return "Notion isn't set up yet. Launch Chrome for the agent and sign in to Notion in that window.";
    case "slack":
      return "Slack isn't set up yet. Add a Slack bot token or a webhook.";
    case "linear":
      return "Linear isn't set up yet. Add your Linear API key and team.";
    case "github":
      return "GitHub isn't set up yet. Add a GitHub token and the repository.";
    case "calendar":
      return packaged
        ? "Google Calendar isn't available in this version of the app."
        : "Google Calendar isn't set up. Run npm run calendar:connect and put the three GOOGLE values in .env, then restart.";
    case "pointing":
      return "Pointing is off. Turn it on, then restart the app.";
  }
}

const present = (config: Config, key: string): boolean => (config[key]?.trim() ?? "").length > 0;

// Which built-in features are configured. Connectors (Linear, GitHub) are decided by
// core/mcp/load.ts, which knows connectors.json; this covers the rest.
export function slackConfigured(config: Config): boolean {
  return present(config, "SLACK_BOT_TOKEN") || present(config, "SLACK_WEBHOOK_URL");
}

// The same tool, on the menu, refusing with the sentence. Everything the MODEL sees — name,
// description, inputSchema — is the real tool's, so the menu reads the same whether or not the
// feature is set up. The handler is defence in depth: `checkNotSetUp` stops every plan that names
// this tool before any handler or `prepare` could run.
//
// M39b: `feature` names it, for the notch's logo and "Set up" button.
export function notSetUpTool(tool: Tool, sentence: string, feature?: Feature): Tool {
  const { prepare: _prepare, ...rest } = tool;
  return {
    ...rest,
    notSetUp: sentence,
    ...(feature === undefined ? {} : { notSetUpFeature: feature }),
    handler: () => {
      throw new UserFixableError(sentence);
    },
  };
}
