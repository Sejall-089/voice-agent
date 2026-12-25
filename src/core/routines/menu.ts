import { notSetUpTool } from "../setup.ts";
import type { Tool } from "../types.ts";

// What a routine may use (M47b): A CLOSED LIST OF NAMES, not `Tool.background`. That tag says a tool can work with
// nobody at the screen; `createEvent`, `moveEvent` and `remember` carry it and are not here, because they say what they
// are about to do and then do it, and at 9:00 nobody is listening. A tool added later is refused until it is put here.
//
// A refused tool stays on the routine's menu, as itself, with a sentence (core/setup.ts notSetUpTool). Off the menu, the
// model would pick something else or make up a reason in its own words; on it, a plan that names it is refused by code
// before anything runs, when the routine is saved and again at every run.

// The only thing a run does to this PC with nobody at it (M47 part 2; JobShell). It says nothing first, and is undone by
// pressing it again.
const MEDIA_KEYS: readonly string[] = ["systemVolume", "mediaControl"];

// Read something, or say something. These run with no yes.
export const ROUTINE_ALONE: readonly string[] = [
  "webSearch",
  "readSchedule",
  "readInbox",
  "summarize",
  "recall",
  "tellTime",
  "giveLink",
  "linear__search_issues",
  "linear__get_issue",
  "github__list_issues",
  "github__get_issue",
  ...MEDIA_KEYS,
];

// Something other people see. Always `dangerous`, so each waits for her yes at every run, and only those the routine was
// saved with are on a run's menu.
export const ROUTINE_SENDS: readonly string[] = ["sendMessage", "linear__create_issue", "github__create_issue"];

// Something on her screen (M47 part 2), and a task beside them. A run that needs one of these waits for her Start before it is
// even planned, and only a routine saved as needing her has them.
export const ROUTINE_SCREEN: readonly string[] = ["openApp", "openTarget", "searchSpotify"];

export const NOT_IN_A_ROUTINE = "A routine can't do that.";
export const NOT_SAVED_WITH_THAT = "This routine wasn't saved to send or create that. Edit it on the Routines page.";

export const NOT_SAVED_FOR_SCREEN = "This routine wasn't saved to use your screen. Edit it on the Routines page.";

const OPEN_EMAIL = "A routine can't read the email you have open. It can read your inbox: ask for your unread email, or for email from someone.";
const WRITE_EMAIL = "A routine can't write email.";
export const CALENDAR_CHANGES = "A routine can't add or move calendar events. It can read your calendar.";
const COPIED = "A routine can't use what you copied or what is on your screen.";
export const NOTHING_TO_READ = COPIED;

const WHY_NOT: Readonly<Record<string, string>> = {
  readEmail: OPEN_EMAIL,
  draftReply: WRITE_EMAIL,
  reviseDraft: WRITE_EMAIL,
  sendReply: WRITE_EMAIL,
  addToPage: "A routine can't write to Notion yet.",
  createEvent: CALENDAR_CHANGES,
  moveEvent: CALENDAR_CHANGES,
  remember: "A routine can't change what I remember.",
  rewrite: COPIED,
  readPage: COPIED,
  readFile: COPIED,
  pointAt: "A routine can't point at things on your screen.",
  createRoutine: "A routine can't make another routine.",
};

// What one routine may use past looking things up: settled when it was saved, or, while its words are being checked, all of it.
export interface RoutineMay {
  sends: "any" | readonly string[];
  screen: boolean;
}

const refused = (tool: Tool, sentence: string): Tool => {
  // Its own "not set up" button, if it had one, would offer to set up something a routine can't use anyway.
  const { notSetUpFeature: _feature, ...rest } = tool;
  return notSetUpTool(rest, sentence);
};

// The menu a routine is planned against.
export function routineMenu(tools: readonly Tool[], { sends, screen }: RoutineMay): Tool[] {
  return tools.map((tool) => {
    if (ROUTINE_SENDS.includes(tool.name)) {
      // Only ever behind her yes: a send that could run without one is no send for a routine.
      if (tool.risk !== "dangerous") return refused(tool, NOT_IN_A_ROUTINE);
      return sends === "any" || sends.includes(tool.name) ? tool : refused(tool, NOT_SAVED_WITH_THAT);
    }
    if (ROUTINE_SCREEN.includes(tool.name)) return screen ? tool : refused(tool, NOT_SAVED_FOR_SCREEN);
    if (ROUTINE_ALONE.includes(tool.name) && (startsSafe(tool.risk) || (MEDIA_KEYS.includes(tool.name) && tool.risk === "reversible"))) return listed(tool);
    return refused(tool, WHY_NOT[tool.name] ?? NOT_IN_A_ROUTINE);
  });
}

type Risk = Tool["risk"];

// A connector's read is `safe` by its definition, and its server may raise that (core/mcp/tiers.ts).
const startsSafe = (risk: Risk): boolean => (typeof risk === "string" ? risk === "safe" : risk.tiers.includes("safe"));

// Raised, it asks. `caution` says what it is about to do and then does it, and here nobody would hear.
function askWhenRaised(risk: Risk): Risk {
  if (typeof risk === "string") return risk;
  return {
    tiers: ["safe", "dangerous"],
    resolve: async (args, deps) => ((await risk.resolve(args, deps)) === "safe" ? "safe" : "dangerous"),
  };
}

// `statusOnly` keeps a question like "what's the time?" out of the jobs notch. The notch is the only place a routine's
// answer goes, so here it would be lost. And none of these waits for her to be at the screen.
function listed(tool: Tool): Tool {
  const { statusOnly: _statusOnly, ...rest } = tool;
  return { ...rest, background: "ok", risk: askWhenRaised(tool.risk) };
}
