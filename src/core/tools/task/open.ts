// M45d, "Do it": the two tools that open something and go on there (core/task/open.ts, core/task/follow.ts).
//
//   openSite(address)  a site, in a new tab of the browser the task can use. A site she named is `caution`: shown in the
//                      notch. Any other address came from a model, so it is `dangerous`: confirmed, with the whole address
//                      shown (core/web/sites.ts says why).
//   openApp(app)       the existing tool (core/tools/openApp.ts), and its window becomes the task's. Shown in the notch, so
//                      `caution` here.
//
// The action log keeps the site's host only: a path or a query can hold what she searched for.
import { UserFixableError } from "../../errors.ts";
import type { RiskPolicy } from "../../risk.ts";
import type { Opened } from "../../task/open.ts";
import type { TaskStepDeps } from "../../task/engine.ts";
import type { Tool, ToolDeps, ToolInput } from "../../types.ts";
import { ADDRESS_TOO_LONG, MAX_SHOWN_ADDRESS, namesSite, siteAddress } from "../../web/sites.ts";
import { openAppTool } from "../openApp.ts";
import { actRefusalSentence } from "../../task/act.ts";
import { notDone, taskOf } from "./shared.ts";

export const OPENED = "Opened.";

function siteOf(input: ToolInput): URL {
  const site = siteAddress(input["address"]);
  if ("refused" in site) throw new UserFixableError(site.refused);
  return site.url;
}

function opened(task: TaskStepDeps, outcome: Opened): string {
  if (outcome === "ok") return OPENED;
  if (outcome === "asked") throw notDone(task, "asked");
  if (outcome === "switched") return leftAlone(task);
  throw new UserFixableError(outcome.refused);
}

// She is in another window: nothing is opened over it, and the run ends.
function leftAlone(task: TaskStepDeps): never {
  task.end("switched");
  throw new UserFixableError(actRefusalSentence("not-front"));
}

const siteRisk: RiskPolicy<ToolInput, ToolDeps> = {
  tiers: ["caution", "dangerous"],
  // An address that can't be opened throws, which resolveRisk makes `dangerous`; the confirm's own summary then refuses it
  // before anything is asked.
  resolve: (input, deps) => (namesSite(taskOf(deps, "openSite").instruction, siteOf(input)) ? "caution" : "dangerous"),
};

export const openSiteTool: Tool = {
  name: "openSite",
  description:
    "Open a website in a new browser tab and carry on there. Use it when the task needs a site that is not in front: its " +
    "page is then what you are shown next. Never for the site that is already in front.",
  inputSchema: {
    type: "object",
    properties: { address: { type: "string", description: "The site's address, e.g. \"www.youtube.com\"." } },
    required: ["address"],
  },
  risk: siteRisk,
  background: "foreground-only",
  planPhrase: "open a website",
  resolvesReferences: false,
  confirmLabel: "Open it",
  confirmSummary: (input: ToolInput): string => {
    const { href } = siteOf(input);
    if (href.length > MAX_SHOWN_ADDRESS) throw new UserFixableError(ADDRESS_TOO_LONG);
    return `Open ${href}? You didn't name this exact site, so I'm asking first.`;
  },
  speakConfirm: (): string => "Open that site? You didn't name it, so I'm asking first.",
  narrate: (input: ToolInput): string => `Opening ${siteOf(input).host}.`,
  narrateAs: "shown",
  loggedArgs: (input: ToolInput): ToolInput => {
    const site = siteAddress(input["address"]);
    return { site: "refused" in site ? null : site.url.host };
  },
  handler: async (input: ToolInput, deps: ToolDeps): Promise<string> => {
    const task = taskOf(deps, "openSite");
    const { href } = siteOf(input);
    if (!(await task.stillInFront())) return leftAlone(task);
    return opened(task, await task.opens.site(href, task.signal));
  },
};

const MAX_APP_CHARS = 40;

function appOf(input: ToolInput): string {
  const app = typeof input["app"] === "string" ? input["app"].replace(/\s+/g, " ").trim() : "";
  return app.length > MAX_APP_CHARS ? `${app.slice(0, MAX_APP_CHARS)}…` : app;
}

export const openAppInTaskTool: Tool = {
  ...openAppTool,
  description: `${openAppTool.description} Its window is then what you are shown next.`,
  risk: "caution",
  narrate: (input: ToolInput): string => `Opening ${appOf(input)}.`,
  narrateAs: "shown",
  handler: async (input: ToolInput, deps: ToolDeps): Promise<string> => {
    const task = taskOf(deps, "openApp");
    if (!(await task.stillInFront())) return leftAlone(task);
    return opened(task, await task.opens.app(appOf(input), () => openAppTool.handler(input, deps), task.signal));
  },
};

export const OPEN_TOOLS: readonly Tool[] = [openAppInTaskTool, openSiteTool];
