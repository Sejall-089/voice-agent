import { UserFixableError } from "../errors.ts";

// Where the Chrome that Gmail and Notion drive is listening (M35, B3).
//
// Asked on EVERY use, not once at startup: the agent's Chrome is started from Settings whenever the
// user likes, can be closed and opened again, and gets a new port each launch. Locating it per use
// means no restart when it comes and goes, and an old port is never trusted: whatever listens there
// now must be the Chrome with the agent's own profile (core/browser/chromeHelper.ts).

export interface ChromeEndpoint {
  // The base URL (http://127.0.0.1:<port>), or a UserFixableError saying what to do.
  url(): Promise<string>;
}

export const CHROME_NOT_RUNNING =
  "The agent's Chrome isn't open. Open Settings (the gear in this bar) and press Launch Chrome for the agent.";

export const CHROME_EXPOSED =
  "I won't use the agent's Chrome: its debugging port is reachable from outside this PC. Close it and launch it again from Settings.";

// CHROME_DEBUG_URL from .env (running from source) — exactly the behaviour before M35.
export function fixedEndpoint(url: string): ChromeEndpoint {
  return { url: () => Promise.resolve(url) };
}

// What the launcher finds when asked where the agent's Chrome is right now.
export type ChromeLocation = { kind: "ok"; port: number } | { kind: "exposed" } | { kind: "not-running" };

// The agent's own Chrome. Only ever loopback, and only a port the launcher has just confirmed is
// held by the Chrome with the agent's profile.
export function agentEndpoint(locate: () => Promise<ChromeLocation>): ChromeEndpoint {
  return {
    url: async () => {
      const where = await locate();
      if (where.kind === "ok") return `http://127.0.0.1:${where.port}`;
      throw new UserFixableError(where.kind === "exposed" ? CHROME_EXPOSED : CHROME_NOT_RUNNING);
    },
  };
}
