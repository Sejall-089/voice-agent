import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { asksAboutThePage, pageInsteadOfAnswer } from "../src/core/pageRequest.ts";
import { Planner } from "../src/core/planner.ts";
import { buildRegistry } from "../src/core/registry.ts";
import { PAGE_CAP, PDF_IN_BROWSER } from "../src/core/tools/readPage.ts";
import type { CapturedContext, PageRead, ToolChoice } from "../src/core/types.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeElements } from "./FakeElements.ts";
import { FakeLLM } from "./FakeLLM.ts";

// M43b, F7 (Sejal's live pass, 2026-12-16, box 9.6): "summarize this page" on a PDF in Brave was answered
// by the Realtime planner in words, from the screenshot, with no tool, so readPage and its PDF check never
// ran. When the words ask about the page in front and the model answers in words (or says nothing),
// readPage runs instead, with the user's words.

describe("asksAboutThePage", () => {
  it.each([
    "Summarize this page.",
    "summarize this page",
    "Is this page talk about how we can prepare for interviews by preparing for DSA?",
    "what's this article about?",
    "what's on this website",
    "what does this web page say",
    "summarize this PDF",
    "what does the current tab say",
    "explain this blog post",
  ])("about the page: %s", (instruction) => {
    expect(asksAboutThePage(instruction)).toBe(true);
  });

  it.each([
    "what's the page count of Harry Potter",
    "summarize this",
    "what's on the page",
    "add a note to the page",
    "what's the capital of Australia?",
    "open this pages app",
    "summarize the article I copied",
  ])("not about the page in front: %s", (instruction) => {
    expect(asksAboutThePage(instruction)).toBe(false);
  });
});

describe("pageInsteadOfAnswer", () => {
  it("is readPage when it is on the menu as itself", () => {
    expect(pageInsteadOfAnswer("summarize this page", buildRegistry({ gmail: false, pointing: true }))?.name).toBe("readPage");
  });

  it("is null with Pointing off: the not-set-up stub, or no readPage at all, keeps the picture's answer", () => {
    const stubbed = buildRegistry({ gmail: false, pointing: false, notSetUp: { pointing: "Pointing is off. Turn it on, then restart the app." } });
    expect(stubbed.find((tool) => tool.name === "readPage")?.notSetUp).toBeDefined();
    expect(pageInsteadOfAnswer("summarize this page", stubbed)).toBeNull();
    expect(pageInsteadOfAnswer("summarize this page", buildRegistry({ gmail: false }))).toBeNull();
  });

  it("is null when the words are not about the page", () => {
    expect(pageInsteadOfAnswer("what's the capital of Australia?", buildRegistry({ gmail: false, pointing: true }))).toBeNull();
  });
});

const ARTICLE: PageRead = { kind: "page", text: "Rohit Sharma became the first opener to hit 600 sixes.", address: "www.espncricinfo.com/story/x", truncated: false, waitedMs: 0 };
const PDF: PageRead = { kind: "page", text: "report.pdf 1 / 12", address: "C:\\Users\\sejal\\Downloads\\report.pdf", truncated: false, waitedMs: 0 };

function world(choice: ToolChoice, page: PageRead, pointing = true) {
  const context: CapturedContext = { selectedText: "npm run dev", activeApp: null, activeWindowTitle: "Brave" };
  const shell = new MockShell({ context });
  const llm = new FakeLLM(choice, "Rohit Sharma is the first opener to hit 600 sixes.");
  const log = new InMemoryActionLog();
  const elements = new FakeElements({ trees: [], page, pageDelayMs: 10 });
  const registry = pointing
    ? buildRegistry({ gmail: false, pointing: true })
    : buildRegistry({ gmail: false, pointing: false, notSetUp: { pointing: "Pointing is off. Turn it on, then restart the app." } });
  const planner = new Planner(
    llm,
    shell,
    registry,
    new NoopMemoryResolver(),
    log,
    undefined, // sender
    undefined, // gmail
    undefined, // draft
    undefined, // notion
    undefined, // calendar
    undefined, // speech store
    undefined, // screen
    elements,
  );
  const run = (instruction: string) =>
    planner.run(instruction, { context, planning: { emailHint: false, emailCheckMs: 0, clipboardChars: 11, screenBytes: 0 } });
  return { shell, log, llm, elements, run };
}

const FROM_THE_PICTURE: ToolChoice = { kind: "none", text: "This page shows a speech analysis report for a WhatsApp video." };

describe("the planner: a page question answered from the picture reads the page (F7)", () => {
  it("the live case, a PDF: readPage runs and refuses with its PDF sentence; the picture's answer is not shown", async () => {
    const w = world(FROM_THE_PICTURE, PDF);
    const outcome = await w.run("Summarize this page.");
    expect(outcome).toMatchObject({ status: "refused", tool: "readPage", result: PDF_IN_BROWSER, pageAsked: true });
    expect(w.elements.pageReads).toEqual([PAGE_CAP]);
    expect(JSON.stringify(w.shell.actions)).not.toContain("speech analysis report");
  });

  it("an ordinary page: answered from the page, with the user's words as the ask", async () => {
    const w = world(FROM_THE_PICTURE, ARTICLE);
    const outcome = await w.run("What's this article about?");
    expect(outcome).toMatchObject({ status: "ok", tool: "readPage", result: "Rohit Sharma is the first opener to hit 600 sixes.", pageAsked: true });
    expect(w.llm.lastUserPrompt?.startsWith("Request: What's this article about?\n")).toBe(true);
    expect(w.log.entries.at(-1)).toMatchObject({ tool: "readPage", arguments: { ask: "What's this article about?" } });
  });

  it("an empty reply under page words reads the page too, rather than the fixed refusal", async () => {
    const w = world({ kind: "none", text: null }, ARTICLE);
    expect(await w.run("summarize this page")).toMatchObject({ status: "ok", tool: "readPage", pageAsked: true });
  });

  it("other questions keep their answer from the picture or from the model", async () => {
    const w = world({ kind: "none", text: "Canberra." }, ARTICLE);
    const outcome = await w.run("What's the capital of Australia?");
    expect(outcome).toMatchObject({ status: "answered", result: "Canberra." });
    expect(outcome.pageAsked).toBeUndefined();
    expect(w.elements.pageReads).toEqual([]);
  });

  it("with Pointing off the picture's answer stands, as before M43b", async () => {
    const w = world(FROM_THE_PICTURE, ARTICLE, false);
    const outcome = await w.run("Summarize this page.");
    expect(outcome).toMatchObject({ status: "answered", result: "This page shows a speech analysis report for a WhatsApp video." });
    expect(w.elements.pageReads).toEqual([]);
  });

  it("a tool the model DID choose is left alone: summarize under 'summarize this page' summarizes the clipboard", async () => {
    const w = world({ kind: "tool", name: "summarize", input: {} }, ARTICLE);
    const outcome = await w.run("summarize this page");
    expect(outcome).toMatchObject({ status: "ok", tool: "summarize" });
    expect(outcome.pageAsked).toBeUndefined();
    expect(w.elements.pageReads).toEqual([]);
  });
});
