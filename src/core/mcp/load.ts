import { withConnectorSettings, type Config } from "../config.ts";
import { isFeature, notSetUpTool } from "../setup.ts";
import type { Tool } from "../types.ts";
import { buildConnectorTools } from "./adapter.ts";
import { parseConnectorsConfig, selectConnectors } from "./config.ts";
import { githubConnector } from "./connectors/github.ts";
import { linearConnector } from "./connectors/linear.ts";
import { UnavailableConnection } from "./SdkConnection.ts";
import type { ConnectorDef, McpConnection } from "./types.ts";

// Every connector this build knows how to talk to. THE LIST IS THE CLOSED WORLD: a connector
// that is not here cannot be switched on from connectors.json, whatever that file says. Adding
// an app is a definition file in ./connectors/ and one entry here — not a new surface.
export const CONNECTORS: readonly ConnectorDef[] = [linearConnector, githubConnector];

export interface LoadOptions {
  // The contents of connectors.json, or null when the file does not exist.
  configText: string | null;
  // Reads one .env variable by NAME. /core never touches process.env; main.ts hands this in.
  readKey: (keyName: string) => string | undefined;
  // Builds the live link for one connector. Called at most once per connector, and only for one
  // that is enabled and has a key — so a connector that is switched off never has a connection
  // object at all. The connection itself opens lazily (SdkMcpConnection): calling this touches
  // no network.
  connect: (def: ConnectorDef, key: string) => McpConnection;
  // A line for the console, written while a tool RUNS (M20): the server's own text for a
  // failure the connector did not recognise, which is deliberately shown to nobody. Separate
  // from `notes` below, which are startup lines. Omitted → those lines are dropped.
  log?: (line: string) => void;
  definitions?: readonly ConnectorDef[];
  // M35. The app's config (core/config.ts): a non-blank LINEAR_TEAM / GITHUB_OWNER / GITHUB_REPO
  // fills connectors.json's per-user settings, which the committed file leaves blank. Omitted →
  // the file's settings as they are.
  config?: Config;
  // M35. The "not set up" sentence for a connector (core/setup.ts). When given, every tool
  // connectors.json lists for an ENABLED connector that cannot be offered — no key, or a setting
  // it requires is blank — is returned as a stub in `stubs`. Omitted → no stubs, as before M35.
  notSetUp?: (def: ConnectorDef) => string;
}

export interface LoadedConnectors {
  tools: Tool[];
  // M35. Listed tools that could not be offered, each carrying its connector's sentence. Same
  // name, description and schema as the real tool, built by the same adapter. Empty unless
  // `notSetUp` was given.
  stubs: Tool[];
  // Lines for main.ts to log: what was switched off and why, and what was ignored. Never
  // contains a key — only the NAME of the variable one was expected in.
  notes: string[];
}

// connectors.json + .env → the connector tools on this run's menu. Everything that decides
// anything is in config.ts and adapter.ts; this is the join, kept out of main.ts so it has a
// test that can fail (CLAUDE.md: anything living in main.ts has none).
export function loadConnectorTools(options: LoadOptions): LoadedConnectors {
  const definitions = options.definitions ?? CONNECTORS;
  const hasKey = (keyName: string): boolean =>
    (options.readKey(keyName) ?? "").trim().length > 0;

  const parsed = parseConnectorsConfig(options.configText);
  const config =
    options.config === undefined
      ? parsed
      : { ...parsed, connectors: withConnectorSettings(parsed.connectors, options.config) };
  const { selected, notes } = selectConnectors(config, definitions, hasKey);

  const tools: Tool[] = [];
  for (const entry of selected) {
    const key = (options.readKey(entry.def.keyName) ?? "").trim();
    for (const tool of buildConnectorTools(entry, options.connect(entry.def, key), options.log)) {
      // Two definitions sharing an id would produce the same namespaced name. First one wins,
      // and it is said out loud rather than left to whichever `find` happens to hit.
      if (tools.some((existing) => existing.name === tool.name)) {
        notes.push(`${tool.name} is defined twice - the second was ignored`);
        continue;
      }
      tools.push(tool);
    }
  }

  const stubs: Tool[] = [];
  if (options.notSetUp !== undefined) {
    for (const def of definitions) {
      const entry = config.connectors[def.id];
      if (entry === undefined || !entry.enabled) continue; // switched off: not a missing setup
      const listed = def.tools.filter(
        (tool) => entry.tools.includes(tool.name) && !tools.some((t) => t.name === `${def.id}__${tool.name}`),
      );
      if (listed.length === 0) continue;
      const sentence = options.notSetUp(def);
      // The SAME adapter builds them, over a connection that can only refuse, so a stub reads to
      // the model exactly as the real tool would once the connector is set up.
      const built = buildConnectorTools(
        { def, tools: listed, settings: entry.settings },
        new UnavailableConnection(def.label),
      );
      // M39b: a connector whose id is a feature the notch knows (Linear, GitHub) names it.
      const feature = isFeature(def.id) ? def.id : undefined;
      for (const tool of built) stubs.push(notSetUpTool(tool, sentence, feature));
    }
  }
  return { tools, stubs, notes };
}
