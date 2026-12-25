import { webSearchTool } from "./tools/webSearch.ts";
import { SEARCH_NOT_SET_UP } from "./search/UnavailableWebSearch.ts";
import type { Tool, ToolSchema } from "./types.ts";
import { notSetUpTool, type Feature } from "./setup.ts";
import { summarizeTool } from "./tools/summarize.ts";
import { rewriteTool } from "./tools/rewrite.ts";
import { openTargetTool } from "./tools/openTarget.ts";
import { giveLinkTool } from "./tools/giveLink.ts";
import { openAppTool } from "./tools/openApp.ts";
import { systemVolumeTool } from "./tools/systemVolume.ts";
import { mediaControlTool } from "./tools/mediaControl.ts";
import { searchSpotifyTool } from "./tools/searchSpotify.ts";
import { rememberTool } from "./tools/remember.ts";
import { sendMessageTool } from "./tools/sendMessage.ts";
import { recallTool } from "./tools/recall.ts";
import { draftReplyTool } from "./tools/draftReply.ts";
import { reviseDraftTool } from "./tools/reviseDraft.ts";
import { sendReplyTool } from "./tools/sendReply.ts";
import { readEmailTool } from "./tools/readEmail.ts";
import { readInboxTool } from "./tools/readInbox.ts";
import { addToPageTool } from "./tools/addToPage.ts";
import { readScheduleTool } from "./tools/readSchedule.ts";
import { createEventTool } from "./tools/createEvent.ts";
import { moveEventTool } from "./tools/moveEvent.ts";
import { elaborateTool } from "./tools/elaborate.ts";
import { pointAtTool } from "./tools/pointAt.ts";
import { readPageTool } from "./tools/readPage.ts";
import { readFileTool } from "./tools/readFile.ts";
import { createRoutineTool } from "./tools/createRoutine.ts";
import { jobStatusTool } from "./tools/jobStatus.ts";
import { tellTimeTool } from "./tools/tellTime.ts";

// The closed-world menu of tools the app can do (spec.md §6). Adding a tool is additive:
// a handler file plus an entry here. The planner never changes.
export const registry: Tool[] = [
  summarizeTool,
  rewriteTool,
  openTargetTool,
  // M43a follow-up (F3, F5). UNGATED like openTarget: a site's address needs nothing configured.
  giveLinkTool,
  rememberTool,
  sendMessageTool,
  recallTool,
  // M18. UNGATED, unlike every tool added since M10, and the asymmetry is deliberate: three of
  // the four built-in apps ship with Windows, so there is no "is it configured?" question to
  // answer and nothing to be unreachable. Spotify is the one that may be absent, and that is
  // reported by the OS at launch time rather than predicted — there is no cheap, synchronous
  // check for "is this installed" to gate on, and guessing would hide an app the user has.
  openAppTool,
  // M18's local controls. UNGATED for the same reason `openApp` is, and a stronger one: a
  // media key needs no configuration at all — every Windows machine has a volume, and the
  // injector that presses them is built unconditionally (main.ts) precisely so these are never
  // silently unavailable.
  //
  // `searchSpotify` sits with them rather than in a Spotify group because it needs no Spotify
  // credentials: it opens a search URL in the browser. The two Web API tools that WOULD have
  // needed a group are parked — see spec.md §9's "Parked: Spotify Web API tools".
  systemVolumeTool,
  mediaControlTool,
  searchSpotifyTool,
  // M25. UNGATED: every machine has a clock, and there is nothing to configure.
  tellTimeTool,
];

// The Gmail tools (M10). They only work against a Chrome started with remote debugging, so they
// are added by `buildRegistry` rather than listed above.
//
// `readEmail` joined them in M19. It needs the same Chrome, and it is what lets a chain start from
// an email's content ("file this as a Linear issue") rather than only reply to it.
export const gmailTools: Tool[] = [draftReplyTool, reviseDraftTool, sendReplyTool, readEmailTool];

// The Notion tool (M11). Same gating idea as Gmail's, same debug Chrome — a different tab.
// Just one tool, not three: see spec.md §6b for why Notion's shape doesn't mirror Gmail's.
export const notionTools: Tool[] = [addToPageTool];

// The calendar tools (M13). Gated like the others, on a different thing: not a browser to drive
// but a connected Google account. The check is cheap and synchronous — is there a refresh token
// in the environment — so no network call decides what is on the menu.
export const calendarTools: Tool[] = [readScheduleTool, createEventTool, moveEventTool];

// Her inbox (M47 part 2). Its own Google sign-in, apart from the calendar's.
export const inboxTools: Tool[] = [readInboxTool];

// The speech tool (M14). Gated on the app being able to SPEAK, which is a different kind of
// gate again: not a browser to drive or an account to reach, but whether this install has a
// synthesizer configured at all. With no voice nothing ever fills the store `elaborate` reads
// from, so the tool could only ever refuse — and an unofferable capability does not belong on
// the menu the model chooses from.
export const speechTools: Tool[] = [elaborateTool];

// The pointing tool (M15, regrounded in M16). Gated on the one capability in this app that is
// opt-in rather than merely configured: POINTING_ENABLED.
//
// Every other gate above asks "is there a thing to talk to?" — a debug Chrome, a refresh token,
// a piper binary — and answers itself from config that exists for no other purpose. This one
// cannot: the API key it would otherwise key off is very likely already present for the planner,
// and its presence must never be read as permission to read the contents of whatever window the
// user was last looking at. So main.ts requires an explicit flag, and an install that has not
// set it is never even offered the tool.
//
// (Through M15 the flag was VISION_ENABLED and what it authorised was a SCREENSHOT. M16 replaced
// the grounding: no picture is taken, and what leaves the machine is a list of control names.
// The gate stayed because the smaller disclosure is still a disclosure.)
//
// M43b: `readPage` too (her call, 2026-12-16). It reads the page in the same window through the same
// reader, and sends its text when asked, so it sits behind the same opt-in.
// M43c: `readFile` too, for the same reason: the selection is read through the same host, and the file's
// text is sent when asked.
export const pointingTools: Tool[] = [pointAtTool, readPageTool, readFileTool];

// The job-status tool (M23). Gated on there being job records to read: main.ts builds a
// JobManager and passes `jobs: true`. A planner built without one — every test and eval that
// predates M23 — is never offered a tool that could only ever say "nothing is running".
export const jobTools: Tool[] = [jobStatusTool];

// Routines (M47d). Gated on there being somewhere to keep them, as `jobTools` is.
export const routineTools: Tool[] = [createRoutineTool];

export interface RegistryOptions {
  // Whether a Chrome to drive is actually configured.
  gmail: boolean;
  // Optional (defaults to not offered) — independent of `gmail` in principle, though in the
  // running app both currently derive from the same CHROME_DEBUG_URL in main.ts (one debug
  // Chrome, two app surfaces in it).
  notion?: boolean;
  // Optional (defaults to not offered) — whether the app has credentials for a Google account.
  calendar?: boolean;
  // Optional (defaults to not offered) — whether she has signed in with Google to have her email read (M47 part 2).
  email?: boolean;
  // Optional (defaults to not offered) — whether this install can speak (M14). Decided in
  // main.ts by the same "is it configured?" check the others use, on the piper paths.
  speech?: boolean;
  // Optional (defaults to not offered) — whether this install may read a window's controls
  // (M16). True only when BOTH halves exist: something to READ with and something to ASK. See
  // `pointingTools` above for why this gate is an explicit opt-in rather than inferred config.
  //
  // Renamed from `vision` at M16.10: nothing is photographed any more, and an option named for a
  // capability that no longer exists is a trap for whoever reads it next.
  pointing?: boolean;
  // Optional (defaults to none) — the connector tools for this run (M19), ALREADY BUILT by
  // core/mcp/load.ts from connectors.json and .env. They arrive as a list rather than a flag
  // because, unlike every group above, they are not constants of this file: which ones exist
  // depends on a config file. They are still a closed list — only tools a connector definition
  // in core/mcp/connectors/ pins can be in it.
  connectors?: readonly Tool[];
  // Optional (defaults to not offered) — whether this run has job records (M23).
  jobs?: boolean;
  // M47d. Optional (defaults to not offered) — whether this run keeps routines.
  routines?: boolean;
  // M35. A feature that is NOT configured, with its fixed "not set up" sentence (core/setup.ts).
  // Its tools go on the menu as themselves, carrying the sentence, and the planner refuses any
  // plan naming one before anything runs (core/chain.ts, `checkNotSetUp`). A feature passed as
  // `true` above is never stubbed, and with this option absent the menu is exactly what it was.
  // `slack` swaps `sendMessage` for its stub (it was always on the menu, configured or not).
  notSetUp?: Partial<Record<"gmail" | "notion" | "calendar" | "email" | "pointing" | "slack", string>>;
  // M35. Connector tools whose connector is NOT configured, already stubbed (core/mcp/load.ts).
  connectorStubs?: readonly Tool[];
  // M43a. Web search: true when this run has a search (OpenAI as the provider), false when it hasn't
  // (the tool goes on the menu as a stub saying so), absent (every test and eval before M43) when it
  // isn't offered at all.
  webSearch?: boolean;
}

// The menu for one app run.
//
// Until M35 an unconfigured capability was never shown to the model at all, to remove a class of
// wrong answers and keep the miss log honest. M35 keeps the second half of that and changes the
// first: an unconfigured feature is now shown, as a stub that refuses with a sentence saying what
// to set up (`notSetUp` above). The refusal is not a miss, so the miss log stays honest; and the
// generic "I don't have a tool for that" it replaces was untrue. Speech stays unoffered when it
// is not configured: not speaking is a supported state, not a missing setup.
export function buildRegistry(options: RegistryOptions): Tool[] {
  const missing = options.notSetUp ?? {};
  // M39b: each stub names its feature, for the notch's logo and "Set up" button.
  const stubs = (group: readonly Tool[], sentence: string | undefined, feature: Feature): Tool[] =>
    sentence === undefined ? [] : group.map((tool) => notSetUpTool(tool, sentence, feature));
  const slack = missing.slack;
  const tools =
    slack === undefined
      ? [...registry]
      : registry.map((tool) => (tool.name === sendMessageTool.name ? notSetUpTool(tool, slack, "slack") : tool));
  if (options.gmail) tools.push(...gmailTools);
  else tools.push(...stubs(gmailTools, missing.gmail, "gmail"));
  if (options.notion === true) tools.push(...notionTools);
  else tools.push(...stubs(notionTools, missing.notion, "notion"));
  if (options.calendar === true) tools.push(...calendarTools);
  else tools.push(...stubs(calendarTools, missing.calendar, "calendar"));
  if (options.email === true) tools.push(...inboxTools);
  else tools.push(...stubs(inboxTools, missing.email, "email"));
  if (options.speech === true) tools.push(...speechTools);
  if (options.pointing === true) tools.push(...pointingTools);
  else tools.push(...stubs(pointingTools, missing.pointing, "pointing"));
  if (options.jobs === true) tools.push(...jobTools);
  if (options.routines === true) tools.push(...routineTools);
  if (options.webSearch === true) tools.push(webSearchTool);
  else if (options.webSearch === false) tools.push(notSetUpTool(webSearchTool, SEARCH_NOT_SET_UP));
  // A connector tool is namespaced (`linear__create_issue`), so it cannot share a name with a
  // hand-built one by accident. If one ever did, the HAND-BUILT TOOL WINS and the other is left
  // off: the planner resolves a name with `find`, and which of two same-named tools ran must
  // never depend on the order they were pushed in. A real connector tool wins over a stub.
  for (const tool of [...(options.connectors ?? []), ...(options.connectorStubs ?? [])]) {
    if (!tools.some((existing) => existing.name === tool.name)) tools.push(tool);
  }
  return tools;
}

// Look up a tool by the name the LLM proposed. Returns undefined for unknown names,
// which the planner treats as a hallucinated tool (graceful refusal).
export function findTool(name: string): Tool | undefined {
  return [
    ...registry,
    ...gmailTools,
    ...notionTools,
    ...calendarTools,
    ...inboxTools,
    ...speechTools,
    ...pointingTools,
    ...jobTools,
    ...routineTools,
    webSearchTool,
  ].find((tool) => tool.name === name);
}

// The subset of each tool the LLM sees (name + description + input schema).
export function toToolSchemas(tools: Tool[]): ToolSchema[] {
  return tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}
