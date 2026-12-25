import { describe, expect, it } from "vitest";
import { CONNECTORS, loadConnectorTools } from "../../src/core/mcp/load.ts";
import { UnavailableConnection } from "../../src/core/mcp/SdkConnection.ts";
import { buildRegistry } from "../../src/core/registry.ts";
import { declaredTiers, resolveRisk } from "../../src/core/risk.ts";
import { NOT_IN_A_ROUTINE, NOT_SAVED_WITH_THAT, NOT_SAVED_FOR_SCREEN, ROUTINE_ALONE, ROUTINE_SCREEN, ROUTINE_SENDS, routineMenu } from "../../src/core/routines/menu.ts";
import { notSetUpTool } from "../../src/core/setup.ts";
import type { Tool, ToolDeps } from "../../src/core/types.ts";

// What a routine may use (M47b), over the app's whole real menu, every connector included. The table is written out by
// hand: a tool that becomes usable with nobody watching, or a new one, fails here until someone edits this on purpose.

const connectors = loadConnectorTools({
  configText: JSON.stringify({
    connectors: Object.fromEntries(
      CONNECTORS.map((def) => [
        def.id,
        { enabled: true, tools: def.tools.map((tool) => tool.name), settings: { defaultTeam: "Engineering", owner: "acme", repo: "tracker" } },
      ]),
    ),
  }),
  readKey: () => "unused",
  connect: (def) => new UnavailableConnection(def.label),
}).tools;
const APP = buildRegistry({ gmail: true, notion: true, calendar: true, email: true, speech: true, pointing: true, connectors, jobs: true, routines: true, webSearch: true });

// As her words are checked at saving.
const CHECK = { sends: "any", screen: true } as const;
const OPEN_EMAIL = "A routine can't read the email you have open. It can read your inbox: ask for your unread email, or for email from someone.";
const EMAIL = "A routine can't write email.";
const EVENTS = "A routine can't add or move calendar events. It can read your calendar.";
const COPIED = "A routine can't use what you copied or what is on your screen.";
const EXPECTED: Readonly<Record<string, string>> = {
  webSearch: "alone", readSchedule: "alone", summarize: "alone", recall: "alone", tellTime: "alone", giveLink: "alone",
  linear__search_issues: "alone", linear__get_issue: "alone", github__list_issues: "alone", github__get_issue: "alone",
  sendMessage: "asks", linear__create_issue: "asks", github__create_issue: "asks",
  readInbox: "alone", readEmail: OPEN_EMAIL, draftReply: EMAIL, reviseDraft: EMAIL, sendReply: EMAIL,
  addToPage: "A routine can't write to Notion yet.",
  createEvent: EVENTS, moveEvent: EVENTS,
  remember: "A routine can't change what I remember.",
  rewrite: COPIED, readPage: COPIED, readFile: COPIED,
  systemVolume: "alone", mediaControl: "alone",
  pointAt: "A routine can't point at things on your screen.",
  openTarget: "start", openApp: "start", searchSpotify: "start",
  createRoutine: "A routine can't make another routine.",
  elaborate: NOT_IN_A_ROUTINE, jobStatus: NOT_IN_A_ROUTINE,
};

describe("a routine's menu", () => {
  it("is the app's own, tool for tool, with each one allowed, asking or refused as listed", () => {
    const menu = routineMenu(APP, CHECK);
    expect(menu.map((tool) => tool.name)).toEqual(APP.map((tool) => tool.name));
    const got = Object.fromEntries(
      menu.map((tool) => [tool.name, tool.notSetUp ?? (tool.risk === "dangerous" ? "asks" : tool.background === "foreground-only" ? "start" : "alone")]),
    );
    expect(got).toEqual(EXPECTED);
  });

  it("names no tool the app doesn't have", () => {
    for (const name of [...ROUTINE_ALONE, ...ROUTINE_SCREEN, ...ROUTINE_SENDS]) expect(APP.some((tool) => tool.name === name)).toBe(true);
  });

  it("refuses a tool it has never heard of, however safe that tool says it is", () => {
    const stranger = { ...APP.find((tool) => tool.name === "tellTime")!, name: "somethingNew" };
    expect(routineMenu([stranger], CHECK)[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
  });

  it("with nobody there, nothing announces and then acts: every usable tool is a read, asks, or is a media key", () => {
    for (const tool of routineMenu(APP, { sends: "any", screen: false }).filter((entry) => entry.notSetUp === undefined)) {
      expect(tool.background, tool.name).toBe("ok");
      if (["systemVolume", "mediaControl"].includes(tool.name)) continue;
      expect(declaredTiers(tool.risk).every((tier) => tier === "safe" || tier === "dangerous"), tool.name).toBe(true);
    }
  });

  it("a listed tool that stops being a read, or a send that stops asking, is refused", () => {
    const as = (name: string, risk: Tool["risk"]): Tool => ({ ...APP.find((tool) => tool.name === name)!, risk });
    expect(routineMenu([as("webSearch", "caution")], CHECK)[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
    expect(routineMenu([as("webSearch", "reversible")], CHECK)[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
    expect(routineMenu([as("systemVolume", "caution")], CHECK)[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
    expect(routineMenu([as("sendMessage", "caution")], CHECK)[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
  });

  it("a connector's read whose server raises it asks, instead of announcing it to nobody", async () => {
    const raised = (to: "safe" | "caution" | "dangerous"): Tool => ({
      ...APP.find((tool) => tool.name === "linear__get_issue")!,
      risk: { tiers: ["safe", "caution", "dangerous"], resolve: () => Promise.resolve(to) },
    });
    const tierOf = async (to: "safe" | "caution" | "dangerous"): Promise<unknown> =>
      await resolveRisk(routineMenu([raised(to)], CHECK)[0]!.risk, {}, {} as ToolDeps);
    const tiers = await Promise.all([tierOf("safe"), tierOf("caution"), tierOf("dangerous")]);
    expect(tiers.map((tier) => (typeof tier === "string" ? tier : (tier as { tier: string }).tier))).toEqual(["safe", "dangerous", "dangerous"]);
  });

  it("a run gets only the sending tools it was saved with", () => {
    const refusals = (sends: readonly string[]): Record<string, string | undefined> =>
      Object.fromEntries(routineMenu(APP, { sends, screen: false }).filter((tool) => ROUTINE_SENDS.includes(tool.name)).map((tool) => [tool.name, tool.notSetUp]));
    expect(refusals([])).toEqual({ sendMessage: NOT_SAVED_WITH_THAT, linear__create_issue: NOT_SAVED_WITH_THAT, github__create_issue: NOT_SAVED_WITH_THAT });
    expect(refusals(["sendMessage"])).toEqual({ sendMessage: undefined, linear__create_issue: NOT_SAVED_WITH_THAT, github__create_issue: NOT_SAVED_WITH_THAT });
    // Being saved with a tool that isn't a send lets nothing in.
    expect(routineMenu(APP, { sends: ["openApp"], screen: false }).find((tool) => tool.name === "openApp")?.notSetUp).toBe(NOT_SAVED_FOR_SCREEN);
  });

  it("what is on her screen is only for one saved as needing her", () => {
    const screen = (on: boolean) => routineMenu(APP, { sends: [], screen: on }).filter((tool) => ROUTINE_SCREEN.includes(tool.name)).map((tool) => tool.notSetUp);
    expect(screen(false)).toEqual([NOT_SAVED_FOR_SCREEN, NOT_SAVED_FOR_SCREEN, NOT_SAVED_FOR_SCREEN]);
    expect(screen(true)).toEqual([undefined, undefined, undefined]);
  });

  it("a refused tool can't be run or prepared, and a feature that isn't set up keeps its own reason", () => {
    const menu = routineMenu(APP, CHECK);
    const reply = menu.find((tool) => tool.name === "sendReply")!;
    expect(reply.prepare).toBeUndefined();
    expect(() => reply.handler({}, {} as ToolDeps)).toThrow(EMAIL);
    const slack = notSetUpTool(APP.find((tool) => tool.name === "sendMessage")!, "Slack isn't set up yet.", "slack");
    expect(routineMenu([slack], CHECK)[0]).toMatchObject({ notSetUp: "Slack isn't set up yet.", notSetUpFeature: "slack" });
    const gmail = notSetUpTool(APP.find((tool) => tool.name === "readEmail")!, "Gmail isn't set up yet.", "gmail");
    expect(routineMenu([gmail], CHECK)[0]?.notSetUp).toBe(OPEN_EMAIL);
    expect(routineMenu([gmail], CHECK)[0]?.notSetUpFeature).toBeUndefined();
  });

  it("'what's the time?' is work here, or its answer would never reach the jobs notch", () => {
    expect(APP.find((tool) => tool.name === "tellTime")?.statusOnly).toBe(true);
    expect(routineMenu(APP, CHECK).some((tool) => tool.notSetUp === undefined && tool.statusOnly === true)).toBe(false);
  });
});
