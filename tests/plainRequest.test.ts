import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import { SqliteMemory } from "../src/core/memory/SqliteMemory.ts";
import { plainRequest } from "../src/core/plainRequest.ts";
import { Planner } from "../src/core/planner.ts";
import { buildRegistry, registry } from "../src/core/registry.ts";
import type { CapturedContext, ElementSurface, FrontKind, LLMClient, Tool, ToolChoice } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeSender } from "./FakeSender.ts";

// Part E (docs/speed-and-accuracy-plan.md): a request that can only mean one thing needs no model to pick its tool.
const MENU = buildRegistry({ gmail: false, pointing: true });
const asked = (instruction: string, front: FrontKind = "other", menu: readonly Tool[] = MENU) => plainRequest(instruction, menu, () => Promise.resolve(front));

describe("a plain request", () => {
  it.each([
    ["What time is it?", "tellTime", { what: "time" }],
    ["what's the time right now", "tellTime", { what: "time" }],
    ["Tell me the time, please.", "tellTime", { what: "time" }],
    ["What’s today’s date?", "tellTime", { what: "date" }],
    ["what day is it today", "tellTime", { what: "date" }],
    ["What's the date and time?", "tellTime", { what: "both" }],
    ["Can you turn the volume up", "systemVolume", { direction: "up" }],
    ["Volume down.", "systemVolume", { direction: "down" }],
    ["Mute.", "systemVolume", { direction: "mute" }],
    ["please mute my computer", "systemVolume", { direction: "mute" }],
    ["Pause the music", "mediaControl", { action: "playPause" }],
    ["resume the podcast", "mediaControl", { action: "playPause" }],
    ["Next song.", "mediaControl", { action: "next" }],
    ["skip this track", "mediaControl", { action: "next" }],
    ["go back to the previous song", "mediaControl", { action: "previous" }],
  ])("%j", async (instruction, tool, input) => {
    expect(await asked(instruction)).toEqual({ tool, input });
  });

  it.each([
    "what time is it in London",
    "what time is my meeting",
    "what's the time difference with Tokyo",
    "what's the date of the demo",
    "what day is Christmas",
    "turn the volume up by 20",
    "set the volume to 50%",
    "volume up and play the music",
    "unmute",
    "mute the call",
    "mute Rahul",
    "turn it up",
    "pause",
    "play",
    "next",
    "play music",
    "play some jazz",
    "pause the timer",
    "play the song Yesterday",
    "next slide",
    "every day at 9 tell me the time",
    // A word this list can't read is not one to skip over.
    "volume up नहीं",
    "mute करो",
  ])("%j is the model's", async (instruction) => {
    expect(await asked(instruction, "browser")).toBeNull();
  });

  it.each([
    ["Summarize this page.", "browser", "readPage"],
    ["What does this article say?", "browser", "readPage"],
    ["what's this page about", "browser", "readPage"],
    ["read this file to me", "explorer", "readFile"],
    ["Explain this document", "desktop", "readFile"],
  ] as const)("%j with %s in front", async (instruction, front, tool) => {
    expect(await asked(instruction, front)).toEqual({ tool, input: { ask: instruction } });
  });

  it.each([
    ["summarize this page", "other"],
    ["summarize this page", "explorer"],
    ["summarize this file", "browser"],
    ["summarize this file", "other"],
    ["summarize this", "browser"],
    ["summarize this page and send it to the team", "browser"],
    ["summarize this page in one line", "browser"],
    ["what does this page say about refunds", "browser"],
    ["translate this page", "browser"],
    ["close this page", "browser"],
    ["read my email", "browser"],
  ] as const)("%j with %s in front is the model's", async (instruction, front) => {
    expect(await asked(instruction, front)).toBeNull();
  });

  it("asks which window is in front only for a page or a file", async () => {
    let looked = 0;
    const look = (): Promise<FrontKind> => ((looked += 1), Promise.resolve("browser"));
    await plainRequest("what time is it", MENU, look);
    await plainRequest("close this page", MENU, look);
    expect(looked).toBe(0);
    await plainRequest("summarize this page", MENU, look);
    expect(looked).toBe(1);
  });

  it("picks only what is on the menu as itself", async () => {
    expect(await asked("what time is it", "other", [])).toBeNull();
    const stub = buildRegistry({ gmail: false, notSetUp: { pointing: "Pointing is off." } });
    expect(await asked("summarize this page", "browser", stub)).toBeNull();
  });
});

class Asked implements LLMClient {
  readonly planned: string[] = [];
  chooseTool(instruction: string): Promise<ToolChoice> {
    this.planned.push(instruction);
    return Promise.resolve({ kind: "none", text: "An answer." });
  }
  complete = (): Promise<string> => Promise.resolve("What the page says.");
}

function world(options: { front?: FrontKind; page?: string } = {}) {
  const context: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: null };
  const shell = new MockShell({ context });
  const llm = new Asked();
  const log = new InMemoryActionLog();
  const elements = {
    frontKind: () => Promise.resolve(options.front ?? "other"),
    readPage: () => Promise.resolve({ kind: "page", text: options.page ?? "Text.", title: "T", address: "https://example.com", truncated: false }),
  } as unknown as ElementSurface;
  const none = undefined;
  const planner = new Planner(llm, shell, [...registry, ...MENU.filter((tool) => tool.name === "readPage")], new SqliteMemory(createDatabase(":memory:")), log, new FakeSender(), none, none, none, none, none, none, elements);
  return { planner, shell, llm, log };
}

describe("run with no planning call", () => {
  it("presses the key, and logs it as any other request", async () => {
    const w = world();
    const outcome = await w.planner.run("Turn the volume up.");
    expect(w.shell.actions).toMatchObject([{ kind: "mediaKey", payload: "volumeUp" }]);
    expect(outcome).toMatchObject({ status: "ok", tool: "systemVolume", picked: "a plain request" });
    expect(w.log.getLast()).toMatchObject({ instruction: "Turn the volume up.", tool: "systemVolume", status: "ok" });
    expect(w.llm.planned).toEqual([]);
  });

  it("reads the page in front of her", async () => {
    const w = world({ front: "browser" });
    const outcome = await w.planner.run("Summarize this page");
    expect(outcome).toMatchObject({ status: "ok", tool: "readPage", result: "What the page says." });
    expect(w.llm.planned).toEqual([]);
  });

  it("leaves the rest to the model", async () => {
    const w = world({ front: "browser" });
    await w.planner.run("what time is it in London");
    expect(w.llm.planned).toEqual(["what time is it in London"]);
  });
});
