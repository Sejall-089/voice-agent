import { checkOpenAiKey } from "../../core/keyCheck.ts";
import { CONNECTORS } from "../../core/mcp/load.ts";
import { SdkMcpConnection } from "../../core/mcp/SdkConnection.ts";
import { bearerHttpTransport } from "../../core/mcp/transport.ts";
import { SlackChannelDirectory } from "../../core/senders/SlackChannelDirectory.ts";
import type { SettingsChecks } from "./settingsHandlers.ts";

// The real requests behind the settings window's Test buttons (M35). Each is READ-ONLY: OpenAI's
// model list, Slack's channel list, and a connector's tool list. Nothing is posted, created or
// spent, and no model is called. What a person is told is decided in core/keyCheck.ts and
// core/mcp/failure.ts, where it is tested.
export function createSettingsChecks(fetchFn: typeof globalThis.fetch = globalThis.fetch): SettingsChecks {
  return {
    openai: (key) => checkOpenAiKey(key, fetchFn),
    // A channel name that cannot exist: Slack answering "no such channel" proves the token works.
    slack: (token) =>
      new SlackChannelDirectory({ token, fetchFn: (url, init) => fetchFn(url, init), now: Date.now }).resolve(
        "voice-agent-settings-check-no-such-channel",
      ),
    connector: async (id, key) => {
      const def = CONNECTORS.find((candidate) => candidate.id === id);
      if (def === undefined) throw new Error(`no connector ${id}`);
      const connection = new SdkMcpConnection({
        app: def.label,
        keyName: def.keyName,
        transport: bearerHttpTransport(def, key),
        connectTimeoutMs: 15_000,
      });
      await connection.listTools();
    },
  };
}
