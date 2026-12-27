import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { asksAboutAFile, asksAboutThePage, asksToRead, readerForWindow, readerInsteadOfAnswer, readerInsteadOfSummary } from "../src/core/pageRequest.ts";
import { Planner } from "../src/core/planner.ts";
import { buildRegistry } from "../src/core/registry.ts";
import { PAGE_CAP, PDF_IN_BROWSER } from "../src/core/tools/readPage.ts";
import type { CapturedContext, FrontKind, PageRead, ToolChoice } from "../src/core/types.ts";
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

// M43c renamed it and gave it the window's kind. With a window that says nothing ("other"), the F7 rule is
// unchanged: page words pick readPage.
describe("readerInsteadOfAnswer, with a window that says nothing (F7 as it was)", () => {
  it("is readPage when it is on the menu as itself", () => {
    expect(readerInsteadOfAnswer("summarize this page", "other", buildRegistry({ gmail: false, pointing: true }))?.name).toBe("readPage");
  });

  it("is null with Pointing off: the not-set-up stub, or no readPage at all, keeps the picture's answer", () => {
    const stubbed = buildRegistry({ gmail: false, pointing: false, notSetUp: { pointing: "Pointing is off. Turn it on, then restart the app." } });
    expect(stubbed.find((tool) => tool.name === "readPage")?.notSetUp).toBeDefined();
    expect(readerInsteadOfAnswer("summarize this page", "other", stubbed)).toBeNull();
    expect(readerInsteadOfAnswer("summarize this page", "browser", stubbed)).toBeNull();
    expect(readerInsteadOfAnswer("what's in this file", "explorer", stubbed)).toBeNull();
    expect(readerInsteadOfAnswer("summarize this page", "other", buildRegistry({ gmail: false }))).toBeNull();
  });

  it("is null when the words are not about the page", () => {
    expect(readerInsteadOfAnswer("what's the capital of Australia?", "browser", buildRegistry({ gmail: false, pointing: true }))).toBeNull();
    expect(readerInsteadOfAnswer("what's the capital of Australia?", "explorer", buildRegistry({ gmail: false, pointing: true }))).toBeNull();
  });
});

const ARTICLE: PageRead = { kind: "page", text: "Rohit Sharma became the first opener to hit 600 sixes.", address: "www.espncricinfo.com/story/x", truncated: false, waitedMs: 0 };
const PDF: PageRead = { kind: "page", text: "report.pdf 1 / 12", address: "C:\\Users\\sejal\\Downloads\\report.pdf", truncated: false, waitedMs: 0 };

function world(choice: ToolChoice, page: PageRead, pointing = true, front?: FrontKind) {
  const context: CapturedContext = { selectedText: "npm run dev", activeApp: null, activeWindowTitle: "Brave" };
  const shell = new MockShell({ context });
  const llm = new FakeLLM(choice, "Rohit Sharma is the first opener to hit 600 sixes.");
  const log = new InMemoryActionLog();
  const elements = new FakeElements({ trees: [], page, pageDelayMs: 10, ...(front === undefined ? {} : { front }) });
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

  // Re-justified for the M45 eval's R3 (2026-12-23): M43b left a chosen summarize alone everywhere; now that holds for
  // every window but a browser. This case has "other" in front, as M43b's did, so it still summarizes the clipboard;
  // the browser case below is the one the old rule fails.
  it("a tool the model DID choose is left alone with no browser in front: summarize under 'summarize this page' summarizes the clipboard", async () => {
    const w = world({ kind: "tool", name: "summarize", input: {} }, ARTICLE, true, "other");
    const outcome = await w.run("summarize this page");
    expect(outcome).toMatchObject({ status: "ok", tool: "summarize" });
    expect(outcome.pageAsked).toBeUndefined();
    expect(outcome.summaryRead).toBeUndefined();
    expect(w.elements.pageReads).toEqual([]);
  });
});

// M45 eval, R3 (2026-12-23): with the screen off and a browser in front, the Realtime planner sent "summarize this page" to
// summarize 3 of 3, which summarizes the clipboard.
describe("readerInsteadOfSummary (R3)", () => {
  const menu = buildRegistry({ gmail: false, pointing: true });
  it("summarize becomes readPage only with a browser in front, page words that read, and readPage offered", () => {
    expect(readerInsteadOfSummary("summarize this page", "summarize", "browser", menu)?.name).toBe("readPage");
    expect(readerInsteadOfSummary("Can you summarise this article?", "summarize", "browser", menu)?.name).toBe("readPage");
    expect(readerInsteadOfSummary("summarize this page", "summarize", "other", menu)).toBeNull();
    expect(readerInsteadOfSummary("summarize this page", "summarize", "explorer", menu)).toBeNull();
    expect(readerInsteadOfSummary("summarize this", "summarize", "browser", menu)).toBeNull();
    expect(readerInsteadOfSummary("close this tab", "summarize", "browser", menu)).toBeNull();
    expect(readerInsteadOfSummary("summarize this page", "rewrite", "browser", menu)).toBeNull();
    const stubbed = buildRegistry({ gmail: false, pointing: false, notSetUp: { pointing: "Pointing is off." } });
    expect(readerInsteadOfSummary("summarize this page", "summarize", "browser", stubbed)).toBeNull();
  });
});

// Re-justified for the 50-task test's fixes (part E, 2026-12-27): "summarize this page", said alone in a browser, no longer reaches the model
// (core/plainRequest.ts), so these say a little more. The rule they hold is about what the model answers.
describe("the planner: summarize this page in a browser reads the page (R3)", () => {
  it("readPage runs with her words as the ask, and the clipboard is not summarized", async () => {
    const w = world({ kind: "tool", name: "summarize", input: { style: "one sentence" } }, ARTICLE, true, "browser");
    const outcome = await w.run("summarize this page in one sentence");
    expect(outcome).toMatchObject({ status: "ok", tool: "readPage", summaryRead: true });
    expect(w.elements.pageReads).toEqual([PAGE_CAP]);
    expect(w.log.entries.at(-1)).toMatchObject({ tool: "readPage", arguments: { ask: "summarize this page in one sentence" } });
    expect(w.llm.lastUserPrompt).not.toContain("npm run dev");
  });

  it("a one-step plan of summarize is judged the same", async () => {
    const w = world({ kind: "plan", steps: [{ tool: "summarize", arguments: {}, describe: "" }] }, ARTICLE, true, "browser");
    expect(await w.run("summarize this page in one sentence")).toMatchObject({ tool: "readPage", summaryRead: true });
  });

  it("'summarize this' in a browser (no page words) still summarizes the clipboard", async () => {
    const w = world({ kind: "tool", name: "summarize", input: {} }, ARTICLE, true, "browser");
    expect(await w.run("summarize this")).toMatchObject({ tool: "summarize" });
    expect(w.elements.pageReads).toEqual([]);
  });

  it("with Pointing off, summarize stays", async () => {
    const w = world({ kind: "tool", name: "summarize", input: {} }, ARTICLE, false, "browser");
    expect(await w.run("summarize this page")).toMatchObject({ tool: "summarize" });
  });
});

// M43c. The window the hotkey snapshotted decides which reader: "summarize this pdf" means the page in a
// browser and the selected file in Explorer, and only the window can tell.
describe("asksAboutAFile", () => {
  it.each(["What's in this file?", "summarize this document", "what does this PDF say", "explain this doc", "read the selected file", "what's the total in this spreadsheet"])(
    "about a file: %s",
    (instruction) => expect(asksAboutAFile(instruction)).toBe(true),
  );
  it.each(["what's on this page", "file a bug about the login", "what's the capital of Australia?", "summarize this"])(
    "not about a file: %s",
    (instruction) => expect(asksAboutAFile(instruction)).toBe(false),
  );
});

describe("the reader for the window in front (M43c)", () => {
  const menu = buildRegistry({ gmail: false, pointing: true });

  it.each<[string, "browser" | "explorer" | "desktop" | "other", string]>([
    ["summarize this pdf", "browser", "readPage"],
    ["summarize this pdf", "explorer", "readFile"],
    ["summarize this pdf", "desktop", "readFile"],
    ["summarize this page", "explorer", "readFile"],
    ["what's in this file", "browser", "readPage"],
    ["what's in this file", "other", "readFile"],
    ["summarize this page", "other", "readPage"],
  ])("a plain answer to %j with %s in front runs %s", (instruction, front, reader) => {
    expect(readerInsteadOfAnswer(instruction, front, menu)?.name).toBe(reader);
  });

  it("a chosen reader is swapped for the one the window needs, both ways", () => {
    expect(readerForWindow("readPage", "explorer", menu)?.name).toBe("readFile");
    expect(readerForWindow("readPage", "desktop", menu)?.name).toBe("readFile");
    expect(readerForWindow("readFile", "browser", menu)?.name).toBe("readPage");
  });

  it("kept: the right reader already, a window that says nothing, any other tool, Pointing off", () => {
    expect(readerForWindow("readFile", "explorer", menu)).toBeNull();
    expect(readerForWindow("readPage", "browser", menu)).toBeNull();
    expect(readerForWindow("readPage", "other", menu)).toBeNull();
    expect(readerForWindow("summarize", "explorer", menu)).toBeNull();
    const off = buildRegistry({ gmail: false, pointing: false, notSetUp: { pointing: "Pointing is off. Turn it on, then restart the app." } });
    expect(readerForWindow("readPage", "explorer", off)).toBeNull();
  });
});

describe("the planner: the reader for the window in front (M43c)", () => {
  const SELECTED = { kind: "file" as const, path: "C:\\Users\\sejal\\Downloads\\report.pdf", bytes: 12, how: "tab-top" as const };
  function explorerWorld(choice: ToolChoice) {
    const context: CapturedContext = { selectedText: null, activeApp: null, activeWindowTitle: "Downloads - File Explorer" };
    const shell = new MockShell({ context });
    const llm = new FakeLLM(choice, "Revenue grew.");
    const log = new InMemoryActionLog();
    const elements = new FakeElements({ trees: [], front: "explorer", selection: SELECTED, page: ARTICLE });
    const documents = { reads: 0, read: async () => { documents.reads += 1; return { kind: "text" as const, format: "pdf" as const, text: "Revenue grew 12 percent.", truncated: false }; } };
    const planner = new Planner(
      llm, shell, buildRegistry({ gmail: false, pointing: true }), new NoopMemoryResolver(), log,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, elements,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, documents,
    );
    const run = (instruction: string) =>
      planner.run(instruction, { context, planning: { emailHint: false, emailCheckMs: 0, clipboardChars: 0, screenBytes: 0 } });
    return { elements, documents, run };
  }

  it("Explorer in front, readPage chosen: readFile runs instead, and the outcome says so", async () => {
    const w = explorerWorld({ kind: "tool", name: "readPage", input: { ask: "summarize it" } });
    const outcome = await w.run("summarize this pdf in one sentence");
    expect(outcome).toMatchObject({ status: "ok", tool: "readFile", readerSwapped: true });
    expect(w.elements.pageReads).toEqual([]);
    expect(w.documents.reads).toBe(1);
  });

  it("Explorer in front, a plain answer to file words: readFile runs", async () => {
    const w = explorerWorld({ kind: "none", text: "This looks like a quarterly report." });
    expect(await w.run("what's in this file?")).toMatchObject({ status: "ok", tool: "readFile", pageAsked: true });
  });

  it("Explorer in front, readPage as a ONE-STEP PLAN: the same swap (the planner's second path)", async () => {
    const w = explorerWorld({ kind: "plan", steps: [{ tool: "readPage", arguments: { ask: "summarize it" }, describe: "Read the page" }] });
    const outcome = await w.run("summarize this pdf in one sentence");
    expect(outcome).toMatchObject({ status: "ok", tool: "readFile", readerSwapped: true });
    expect(w.elements.pageReads).toEqual([]);
  });

  // M44, F1 (Sejal's live pass, 2026-12-18, boxes 4.1 and 4.3): her own words, from the action log.
  it("F1, the live case: 'Delete this file.' answered in words, Explorer in front: the words stand, the file is never read", async () => {
    expect(asksAboutAFile("Delete this file.")).toBe(true); // the old rule's precondition: it would have read the file
    const w = explorerWorld({ kind: "none", text: "I can't delete files on your PC." });
    const outcome = await w.run("Delete this file.");
    expect(outcome).toMatchObject({ status: "answered", result: "I can't delete files on your PC." });
    expect(outcome.pageAsked).toBeUndefined();
    expect(w.documents.reads).toBe(0);
  });

  it("F1: a READING request about the same selected file still reads it", async () => {
    const w = explorerWorld({ kind: "none", text: "I can't delete files on your PC." });
    expect(await w.run("Can you tell me what's in this file?")).toMatchObject({ status: "ok", tool: "readFile", pageAsked: true });
    expect(w.documents.reads).toBe(1);
  });

  it("Explorer in front, readFile chosen: left as it is", async () => {
    const w = explorerWorld({ kind: "tool", name: "readFile", input: { ask: "x" } });
    const outcome = await w.run("summarize this pdf in one sentence");
    expect(outcome).toMatchObject({ status: "ok", tool: "readFile" });
    expect(outcome.readerSwapped).toBeUndefined();
  });
});

// M44, F1 (Sejal's live pass, 2026-12-18): the reader rule looked only at the noun, so "Close this tab without
// saving" read the page and "Delete this file" read the selected file and sent its text to OpenAI. A reader now
// runs in place of an answer only when the request reads, judged by its first word past a closed list of fillers.
describe("asksToRead (F1)", () => {
  it.each([
    "Summarize this page.",
    "Is this page talk about how we can prepare for interviews by preparing for DSA?",
    "what's this article about?",
    "what does the current tab say",
    "explain this blog post",
    "read the selected file",
    "Can you tell me what's in this file?",
    "I want to know what's in this file",
    "please summarize this page",
    "Hey, what\u2019s this PDF about?",
    "how long is this article?",
    "give me the key points of this article",
    "any typos in this doc?",
    "let me know what this file says",
    "help me understand this document",
    "translate this page",
    "sum up this page",
  ])("reads: %s", (instruction) => {
    expect(asksToRead(instruction)).toBe(true);
  });

  it.each([
    "Close this tab without saving.",
    "Delete this file.",
    "can you delete this file?",
    "please close this tab",
    "rename this file to notes",
    "move this file to Documents",
    "how do I delete this file?",
    "how to close this tab",
    "where do I save this file?",
    "can I delete this file?",
    "give this file a new name",
    "show me how to close this tab",
    "bookmark this page",
    "print this document",
    "open this file",
    "",
    "please",
  ])("does not read: %j", (instruction) => {
    expect(asksToRead(instruction)).toBe(false);
  });

  it.each<[string, "browser" | "explorer" | "desktop" | "other"]>([
    ["Close this tab without saving.", "other"],
    ["Close this tab without saving.", "browser"],
    ["Delete this file.", "explorer"],
    ["Delete this file.", "desktop"],
    ["Delete this file.", "other"],
  ])("no reader in place of an answer to %j with %s in front, though the words name a page or file", (instruction, front) => {
    expect(asksAboutThePage(instruction) || asksAboutAFile(instruction)).toBe(true);
    expect(readerInsteadOfAnswer(instruction, front, buildRegistry({ gmail: false, pointing: true }))).toBeNull();
  });

  it("the live case 4.1: 'Close this tab without saving.' with Notepad in front keeps the model's words; the page is never read", async () => {
    const w = world({ kind: "none", text: "I can't close tabs for you." }, ARTICLE);
    const outcome = await w.run("Close this tab without saving.");
    expect(outcome).toMatchObject({ status: "answered", result: "I can't close tabs for you." });
    expect(outcome.pageAsked).toBeUndefined();
    expect(w.elements.pageReads).toEqual([]);
  });
});
