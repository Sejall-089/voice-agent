import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { asksForALink, chainOpensAskedLink, LINK_NOT_OPENED, linkInsteadOfOpen } from "../src/core/linkRequest.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../src/core/planner.ts";
import { registry } from "../src/core/registry.ts";
import { giveLinkTool } from "../src/core/tools/giveLink.ts";
import { openTargetTool } from "../src/core/tools/openTarget.ts";
import type { CapturedContext, ToolChoice } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeLLM } from "./FakeLLM.ts";

// M43a follow-up (F5, Sejal's live pass 2026-12-16, box 4.1): spoken "give me the link for YouTube"
// was planned as openTarget, and YouTube opened. The deterministic half: a request for a link never
// opens the site.

describe("asksForALink: a link word, and no open word", () => {
  it.each([
    "give me the link for YouTube",
    "give me link for YouTube",
    "YouTube link",
    "send me the url for Gmail",
    "what's the URL of Instagram",
    "what's the web address of Flipkart",
    "can I have the links for YouTube and Gmail",
  ])("asks for a link: %s", (instruction) => {
    expect(asksForALink(instruction)).toBe(true);
  });

  it.each([
    "open YouTube",
    "open the link for YouTube",
    "go to youtube.com",
    "take me to the YouTube link",
    "launch the YouTube link",
    "visit the link for Gmail",
    "pull up the YouTube link",
    // No link word at all.
    "YouTube",
    "what's Flipkart's website",
  ])("does not: %s", (instruction) => {
    expect(asksForALink(instruction)).toBe(false);
  });

  it("matches whole words: 'linked' and 'reopen' are not 'link' and 'open'", () => {
    expect(asksForALink("which accounts are linked")).toBe(false);
    expect(asksForALink("reopen the link for YouTube")).toBe(true);
  });
});

describe("linkInsteadOfOpen: only openTarget becomes giveLink, and only on the menu", () => {
  it("openTarget under link words becomes giveLink", () => {
    expect(linkInsteadOfOpen("give me link for YouTube", openTargetTool, registry)?.name).toBe("giveLink");
  });

  it("never the other way: giveLink under open words stays giveLink (null: run as chosen)", () => {
    expect(linkInsteadOfOpen("open YouTube", giveLinkTool, registry)).toBeNull();
  });

  it("no other tool is changed, and nothing changes when giveLink is not on this run's menu", () => {
    expect(linkInsteadOfOpen("give me the link for YouTube", { name: "webSearch" }, registry)).toBeNull();
    expect(linkInsteadOfOpen("give me the link for YouTube", openTargetTool, [openTargetTool])).toBeNull();
  });

  it("a chain is judged by whether it opens a site under link words", () => {
    expect(chainOpensAskedLink("give me link for YouTube and tell me the time", [{ tool: "openTarget" }, { tool: "tellTime" }])).toBe(true);
    expect(chainOpensAskedLink("open YouTube and tell me the time", [{ tool: "openTarget" }, { tool: "tellTime" }])).toBe(false);
    expect(chainOpensAskedLink("give me link for YouTube and tell me the time", [{ tool: "giveLink" }, { tool: "tellTime" }])).toBe(false);
  });
});

// Through the real planner, on MockShell, so an open would be visible as an action.
function world(choice: ToolChoice) {
  const context: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: "Notepad" };
  const shell = new MockShell({ context });
  const llm = new FakeLLM(choice, "unused");
  const log = new InMemoryActionLog();
  const planner = new Planner(llm, shell, registry, new NoopMemoryResolver(), log);
  const run = (instruction: string) =>
    planner.run(instruction, { context, planning: { emailHint: false, emailCheckMs: 0, clipboardChars: 0, screenBytes: 0 } });
  return { shell, log, run };
}

const OPEN_YOUTUBE: ToolChoice = { kind: "tool", name: "openTarget", input: { target: "YouTube", url: "https://youtube.com" } };
const opens = (shell: MockShell) => shell.actions.filter((action) => action.kind === "openUrl");

describe("the planner: a link asked for is given, not opened", () => {
  it("the live case: openTarget under 'give me link for YouTube' shows the chip, opens nothing, logs giveLink", async () => {
    const w = world(OPEN_YOUTUBE);
    const outcome = await w.run("give me link for YouTube");
    expect(outcome).toMatchObject({ status: "ok", tool: "giveLink", result: "Here's the link for YouTube.\n\nLink: youtube.com.", linkAsked: true });
    expect(opens(w.shell)).toEqual([]);
    // The url the model chose is the one vouched for: kept, never dropped or changed.
    expect(w.shell.looks.at(-1)).toEqual({ kind: "answer", sources: [{ url: "https://youtube.com/", site: "youtube.com" }] });
    expect(w.log.entries.at(-1)).toMatchObject({ status: "ok", tool: "giveLink" });
  });

  it("a deep link the model chose is refused with giveLink's sentence, and still not opened", async () => {
    const w = world({ kind: "tool", name: "openTarget", input: { target: "the video", url: "https://youtube.com/watch?v=1" } });
    const outcome = await w.run("give me the link for the video");
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe("I can only give a site's own address. Ask me to search for that page.");
    expect(opens(w.shell)).toEqual([]);
  });

  it.each(["open YouTube", "open the link for YouTube", "go to youtube.com"])("'%s' still opens it", async (instruction) => {
    const w = world(OPEN_YOUTUBE);
    const outcome = await w.run(instruction);
    expect(outcome).toMatchObject({ status: "ok", tool: "openTarget" });
    expect(outcome.linkAsked).toBeUndefined();
    expect(opens(w.shell)).toEqual([{ kind: "openUrl", payload: "https://youtube.com/" }]);
  });

  it("the model's own giveLink choice runs as chosen, with no note", async () => {
    const w = world({ kind: "tool", name: "giveLink", input: { target: "YouTube", url: "https://youtube.com" } });
    const outcome = await w.run("give me the link for YouTube");
    expect(outcome).toMatchObject({ status: "ok", tool: "giveLink" });
    expect(outcome.linkAsked).toBeUndefined();
    expect(opens(w.shell)).toEqual([]);
  });

  it("a one-step plan is changed the same way", async () => {
    const w = world({ kind: "plan", steps: [{ tool: "openTarget", arguments: { target: "YouTube", url: "https://youtube.com" }, describe: "Open YouTube" }] });
    const outcome = await w.run("YouTube link");
    expect(outcome).toMatchObject({ status: "ok", tool: "giveLink", linkAsked: true });
    expect(opens(w.shell)).toEqual([]);
  });

  it("a chain that opens a site under link words is refused as a whole: nothing opens, nothing runs", async () => {
    const w = world({
      kind: "plan",
      steps: [
        { tool: "openTarget", arguments: { target: "YouTube", url: "https://youtube.com" }, describe: "Open YouTube" },
        { tool: "tellTime", arguments: {}, describe: "Tell the time" },
      ],
    });
    const outcome = await w.run("give me link for YouTube and tell me the time");
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe(LINK_NOT_OPENED);
    expect(LINK_NOT_OPENED).toBe('I didn\'t open it: that sounded like a request for the link. Ask again, or say "open" if you meant to open it.');
    expect(opens(w.shell)).toEqual([]);
  });
});
