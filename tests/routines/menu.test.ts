import { describe, expect, it } from "vitest";
import { CONNECTORS, loadConnectorTools } from "../../src/core/mcp/load.ts";
import { UnavailableConnection } from "../../src/core/mcp/SdkConnection.ts";
import { buildRegistry } from "../../src/core/registry.ts";
import { declaredTiers, resolveRisk } from "../../src/core/risk.ts";
import { NOT_IN_A_ROUTINE, NOT_SAVED_WITH_THAT, ROUTINE_ALONE, ROUTINE_SENDS, routineMenu } from "../../src/core/routines/menu.ts";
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
const APP = buildRegistry({ gmail: true, notion: true, calendar: true, speech: true, pointing: true, connectors, jobs: true, routines: true, webSearch: true });

const EMAIL = "A routine can't read or write email yet.";
const EVENTS = "A routine can't add or move calendar events. It can read your calendar.";
const COPIED = "A routine can't use what you copied or what is on your screen.";
const SCREEN = "A routine can't open or control anything on your screen.";
const EXPECTED: Readonly<Record<string, string>> = {
  webSearch: "alone", readSchedule: "alone", summarize: "alone", recall: "alone", tellTime: "alone", giveLink: "alone",
  linear__search_issues: "alone", linear__get_issue: "alone", github__list_issues: "alone", github__get_issue: "alone",
  sendMessage: "asks", linear__create_issue: "asks", github__create_issue: "asks",
  readEmail: EMAIL, draftReply: EMAIL, reviseDraft: EMAIL, sendReply: EMAIL,
  addToPage: "A routine can't write to Notion yet.",
  createEvent: EVENTS, moveEvent: EVENTS,
  remember: "A routine can't change what I remember.",
  rewrite: COPIED, readPage: COPIED, readFile: COPIED,
  pointAt: SCREEN, openTarget: SCREEN, openApp: SCREEN, searchSpotify: SCREEN, systemVolume: SCREEN, mediaControl: SCREEN,
  createRoutine: "A routine can't make another routine.",
  elaborate: NOT_IN_A_ROUTINE, jobStatus: NOT_IN_A_ROUTINE,
};

describe("a routine's menu", () => {
  it("is the app's own, tool for tool, with each one allowed, asking or refused as listed", () => {
    const menu = routineMenu(APP, "any");
    expect(menu.map((tool) => tool.name)).toEqual(APP.map((tool) => tool.name));
    const got = Object.fromEntries(
      menu.map((tool) => [tool.name, tool.notSetUp ?? (tool.risk === "dangerous" ? "asks" : "alone")]),
    );
    expect(got).toEqual(EXPECTED);
  });

  it("names no tool the app doesn't have", () => {
    for (const name of [...ROUTINE_ALONE, ...ROUTINE_SENDS]) expect(APP.some((tool) => tool.name === name)).toBe(true);
  });

  it("refuses a tool it has never heard of, however safe that tool says it is", () => {
    const stranger = { ...APP.find((tool) => tool.name === "tellTime")!, name: "somethingNew" };
    expect(routineMenu([stranger], "any")[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
  });

  it("nothing on it announces and then acts: every usable tool is a read or asks", () => {
    for (const tool of routineMenu(APP, "any").filter((entry) => entry.notSetUp === undefined)) {
      expect(declaredTiers(tool.risk).every((tier) => tier === "safe" || tier === "dangerous"), tool.name).toBe(true);
    }
  });

  it("a listed tool that stops being a read, or a send that stops asking, is refused", () => {
    const as = (name: string, risk: Tool["risk"]): Tool => ({ ...APP.find((tool) => tool.name === name)!, risk });
    expect(routineMenu([as("webSearch", "caution")], "any")[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
    expect(routineMenu([as("sendMessage", "caution")], "any")[0]?.notSetUp).toBe(NOT_IN_A_ROUTINE);
  });

  it("a connector's read whose server raises it asks, instead of announcing it to nobody", async () => {
    const raised = (to: "safe" | "caution" | "dangerous"): Tool => ({
      ...APP.find((tool) => tool.name === "linear__get_issue")!,
      risk: { tiers: ["safe", "caution", "dangerous"], resolve: () => Promise.resolve(to) },
    });
    const tierOf = async (to: "safe" | "caution" | "dangerous"): Promise<unknown> =>
      await resolveRisk(routineMenu([raised(to)], "any")[0]!.risk, {}, {} as ToolDeps);
    const tiers = await Promise.all([tierOf("safe"), tierOf("caution"), tierOf("dangerous")]);
    expect(tiers.map((tier) => (typeof tier === "string" ? tier : (tier as { tier: string }).tier))).toEqual(["safe", "dangerous", "dangerous"]);
  });

  it("a run gets only the sending tools it was saved with", () => {
    const refusals = (sends: readonly string[]): Record<string, string | undefined> =>
      Object.fromEntries(routineMenu(APP, sends).filter((tool) => ROUTINE_SENDS.includes(tool.name)).map((tool) => [tool.name, tool.notSetUp]));
    expect(refusals([])).toEqual({ sendMessage: NOT_SAVED_WITH_THAT, linear__create_issue: NOT_SAVED_WITH_THAT, github__create_issue: NOT_SAVED_WITH_THAT });
    expect(refusals(["sendMessage"])).toEqual({ sendMessage: undefined, linear__create_issue: NOT_SAVED_WITH_THAT, github__create_issue: NOT_SAVED_WITH_THAT });
    // Being saved with a tool that isn't a send lets nothing in.
    expect(routineMenu(APP, ["openApp"]).find((tool) => tool.name === "openApp")?.notSetUp).toBe(SCREEN);
  });

  it("a refused tool can't be run or prepared, and a feature that isn't set up keeps its own reason", () => {
    const menu = routineMenu(APP, "any");
    const reply = menu.find((tool) => tool.name === "sendReply")!;
    expect(reply.prepare).toBeUndefined();
    expect(() => reply.handler({}, {} as ToolDeps)).toThrow(EMAIL);
    const slack = notSetUpTool(APP.find((tool) => tool.name === "sendMessage")!, "Slack isn't set up yet.", "slack");
    expect(routineMenu([slack], "any")[0]).toMatchObject({ notSetUp: "Slack isn't set up yet.", notSetUpFeature: "slack" });
    const gmail = notSetUpTool(APP.find((tool) => tool.name === "readEmail")!, "Gmail isn't set up yet.", "gmail");
    expect(routineMenu([gmail], "any")[0]?.notSetUp).toBe(EMAIL);
    expect(routineMenu([gmail], "any")[0]?.notSetUpFeature).toBeUndefined();
  });

  it("'what's the time?' is work here, or its answer would never reach the jobs notch", () => {
    expect(APP.find((tool) => tool.name === "tellTime")?.statusOnly).toBe(true);
    expect(routineMenu(APP, "any").some((tool) => tool.notSetUp === undefined && tool.statusOnly === true)).toBe(false);
  });
});
