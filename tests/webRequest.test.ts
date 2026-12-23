// M45 eval, R1 and R2 (core/webRequest.ts), and the planner applying them with R3 (core/pageRequest.ts,
// readerInsteadOfSummary). The Realtime planner sent "go to YouTube and search for lofi" to openTarget 6 of 6 and
// "search this site for otters" to webSearch 5 of 6 (tests/eval/webTask.eval.test.ts, 2026-12-23). These run what she
// asked for as a task, only on her own words, only when a task can really run, and before any gate.
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import type { GateAnswer, JobGate, StepEntry } from "../src/core/jobs/gate.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../src/core/planner.ts";
import { buildRegistry } from "../src/core/registry.ts";
import type { TaskSetup } from "../src/core/task/engine.ts";
import { TaskLock } from "../src/core/task/lock.ts";
import { PressWaiter } from "../src/core/task/press.ts";
import type { TaskFacts } from "../src/core/task/types.ts";
import { ACT_TOOLS } from "../src/core/tools/task/act.ts";
import { KEY_TOOLS } from "../src/core/tools/task/keys.ts";
import { pointToTool } from "../src/core/tools/task/pointTo.ts";
import type { FrontKind, PlannerOutcome, ToolChoice } from "../src/core/types.ts";
import { buildWebPage } from "../src/core/web/page.ts";
import { webWindow } from "../src/core/web/webControls.ts";
import { chainOpensThenTask, opensThenActs, searchesThisSite, taskInsteadOfOpen, taskInsteadOfSearch } from "../src/core/webRequest.ts";
import { createRunInstruction } from "../src/main/runInstruction.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeElements } from "./FakeElements.ts";
import { FakeLLM } from "./FakeLLM.ts";
import { FakeScreen } from "./FakeScreen.ts";
import { FakeHands, FakePressFeed, FakeTaskModel, FakeTaskWindow, call } from "./fakes/task.ts";
import { capture } from "./fakes/web.ts";

describe("opensThenActs: her words open something, then ask for an act there", () => {
  it.each([
    "go to YouTube and search for lofi",
    "Go to github.com and open the trending page",
    "open YouTube and then search for lofi",
    "please open Wikipedia and look up otters",
    "can you go to amazon.in and add the mug to my basket",
    "visit the test site and fill in the form",
    "take me to YouTube and play lofi",
    "open youtube and go to my subscriptions",
  ])("yes: %s", (instruction) => expect(opensThenActs(instruction)).toBe(true));

  it.each([
    "open YouTube",
    "go to YouTube",
    "open YouTube and Spotify",
    "go to YouTube and tell me what's trending",
    "search YouTube for lofi",
    "find the search box and open YouTube",
    "give me the link for YouTube and search it",
    "what happens if I go to YouTube and search",
    "open and search",
  ])("no: %s", (instruction) => expect(opensThenActs(instruction)).toBe(false));
});

describe("taskInsteadOfOpen", () => {
  const words = "go to YouTube and search for lofi";
  it("only openTarget, and only when a task can run", () => {
    expect(taskInsteadOfOpen(words, "openTarget", true)).toBe(true);
    expect(taskInsteadOfOpen(words, "openTarget", false)).toBe(false);
    expect(taskInsteadOfOpen(words, "openApp", true)).toBe(false);
    expect(taskInsteadOfOpen(words, "webSearch", true)).toBe(false);
    expect(taskInsteadOfOpen("open YouTube", "openTarget", true)).toBe(false);
  });

  it("the plan shape: exactly openTarget then task, under the same words", () => {
    const steps = [{ tool: "openTarget" }, { tool: "task" }];
    expect(chainOpensThenTask(words, steps, true)).toBe(true);
    expect(chainOpensThenTask(words, steps, false)).toBe(false);
    expect(chainOpensThenTask("open YouTube and Spotify", steps, true)).toBe(false);
    expect(chainOpensThenTask(words, [{ tool: "openTarget" }, { tool: "summarize" }], true)).toBe(false);
    expect(chainOpensThenTask(words, [{ tool: "openTarget" }], true)).toBe(false);
    expect(chainOpensThenTask(words, [{ tool: "task" }, { tool: "openTarget" }], true)).toBe(false);
    expect(chainOpensThenTask(words, [{ tool: "openTarget" }, { tool: "task" }, { tool: "task" }], true)).toBe(false);
  });
});

describe("searchesThisSite: her words search the site or page in front", () => {
  it.each([
    "search this site for otters",
    "Search the site for the returns policy",
    "search here for lofi",
    "search on here for lofi",
    "look up otters on this page",
    "search this website for opening hours",
    "search the current tab for prices",
  ])("yes: %s", (instruction) => expect(searchesThisSite(instruction)).toBe(true));

  it.each([
    "search the web for otters",
    "search for the weather",
    "search for otters",
    "what's on this site",
    "find the price on this page",
    "look at this page",
  ])("no: %s", (instruction) => expect(searchesThisSite(instruction)).toBe(false));
});

describe("taskInsteadOfSearch", () => {
  const words = "search this site for otters";
  it("only webSearch, only with a browser in front, only when a task can run", () => {
    expect(taskInsteadOfSearch(words, "webSearch", "browser", true)).toBe(true);
    expect(taskInsteadOfSearch(words, "webSearch", "other", true)).toBe(false);
    expect(taskInsteadOfSearch(words, "webSearch", "explorer", true)).toBe(false);
    expect(taskInsteadOfSearch(words, "webSearch", "browser", false)).toBe(false);
    expect(taskInsteadOfSearch(words, "openTarget", "browser", true)).toBe(false);
    expect(taskInsteadOfSearch("search the web for otters", "webSearch", "browser", true)).toBe(false);
  });
});

// --- The planner ----------------------------------------------------------------------------------------------------

const ON: TaskFacts = { pointing: true, english: true, browser: "page", tab: "T7", ownInFront: false };
const SEARCH_PAGE = webWindow(buildWebPage(capture("search"), "www.example.com"), {
  handle: 4242, target: "browser", app: "Chrome", windowRect: { x: 0, y: 0, width: 1100, height: 820 }, wanted: "",
});

class RecordingGate implements JobGate {
  readonly admitted: string[][] = [];
  readonly said: string[] = [];
  readonly stopped = new AbortController().signal;
  admit(request: { tools: readonly string[] }): Promise<GateAnswer> {
    this.admitted.push([...request.tools]);
    return Promise.resolve("go");
  }
  enterStep(_step: StepEntry): Promise<GateAnswer> {
    return Promise.resolve("go");
  }
  leaveStep(): void {}
  beforeConfirm(): Promise<{ answer: GateAnswer; waited: boolean }> {
    return Promise.resolve({ answer: "go", waited: false });
  }
  handlerStarting(): void {}
  handlerFinished(): void {}
  stepSays(text: string): void {
    this.said.push(text);
  }
}

function world(choice: ToolChoice, options: { front?: FrontKind; tasks?: "run" | "stub" | "none"; replies?: ReturnType<typeof call>[]; confirms?: boolean[] } = {}) {
  const shell = new MockShell({ context: { selectedText: "npm run dev", activeApp: null, activeWindowTitle: null }, confirms: options.confirms ?? [] });
  const log = new InMemoryActionLog();
  const gate = new RecordingGate();
  const model = new FakeTaskModel(options.replies ?? [call("done", { summary: "Searched." })]);
  const window = new FakeTaskWindow([SEARCH_PAGE]);
  const feed = new FakePressFeed();
  const lines: string[] = [];
  const setup: TaskSetup = {
    model,
    window,
    tools: [pointToTool, ...ACT_TOOLS, ...KEY_TOOLS],
    facts: () => Promise.resolve(ON),
    lock: new TaskLock(),
    log: (line) => lines.push(line),
    presses: new PressWaiter(feed, (then, ms) => {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    }),
    hands: new FakeHands(),
  };
  const tasks = options.tasks ?? "run";
  const elements = new FakeElements({ trees: [], front: options.front ?? "browser" });
  const planner = new Planner(
    new FakeLLM(choice), shell, buildRegistry({ gmail: false, pointing: true, webSearch: true }), new NoopMemoryResolver(), log,
    undefined, undefined, undefined, undefined, undefined, undefined, new FakeScreen(), elements, undefined,
    () => Promise.resolve(), undefined, undefined, gate, undefined, () => Date.now(), undefined, undefined, undefined,
    tasks === "run" ? setup : undefined,
    tasks === "stub" ? { sentence: "Turn on Pointing to use tasks.", feature: "pointing" } : undefined,
  );
  return { shell, log, gate, model, lines, planner };
}

const OPEN: ToolChoice = { kind: "tool", name: "openTarget", input: { target: "youtube", url: "https://youtube.com" } };
const SEARCH: ToolChoice = { kind: "tool", name: "webSearch", input: { query: "otters", care: "quick" } };
const opened = (shell: MockShell): unknown[] => shell.actions.filter((a) => a.kind === "openUrl");

describe("the planner: open then act runs as a task (R1)", () => {
  it("the model's openTarget becomes a task with her words; nothing is opened by openTarget; the gate admits the task", async () => {
    const w = world(OPEN, { front: "other" });
    const outcome = await w.planner.run("go to YouTube and search for lofi");
    expect(outcome).toMatchObject({ tool: "task", taskInstead: "open" });
    expect(opened(w.shell)).toEqual([]);
    expect(w.model.requests[0]).toContain("The task: go to YouTube and search for lofi");
    expect(w.gate.admitted).toEqual([["task"]]);
  });

  it("a submit inside the task still asks first (declined, never pressed)", async () => {
    const w = world(OPEN, { replies: [call("setText", { number: 1, text: "lofi" }), call("pressControl", { number: 2 })], confirms: [false] });
    const outcome = await w.planner.run("go to example.com and search for lofi");
    expect(outcome.taskInstead).toBe("open");
    expect(w.shell.confirmMessages).toHaveLength(1);
    expect(w.shell.confirmMessages[0]).toContain('Press "Search"');
  });

  it("opening alone, or open with no act, stays openTarget", async () => {
    for (const words of ["open YouTube", "open YouTube and Spotify"]) {
      const w = world(OPEN);
      const outcome = await w.planner.run(words);
      expect(outcome).toMatchObject({ tool: "openTarget" });
      expect(outcome.taskInstead).toBeUndefined();
      expect(opened(w.shell)).toHaveLength(1);
    }
  });

  it("with no task engine, or only its stub, the site opens as before", async () => {
    for (const tasks of ["none", "stub"] as const) {
      const w = world(OPEN, { tasks });
      const outcome = await w.planner.run("go to YouTube and search for lofi");
      expect(outcome).toMatchObject({ tool: "openTarget" });
      expect(outcome.taskInstead).toBeUndefined();
      expect(opened(w.shell)).toHaveLength(1);
    }
  });

  it("the plan openTarget > task (with the provider's prefix) is the task, not a refused plan", async () => {
    const plan: ToolChoice = {
      kind: "plan",
      steps: [
        { tool: "openTarget", arguments: { target: "youtube", url: "https://youtube.com" }, describe: "" },
        { tool: "functions.task", arguments: { goal: "search for lofi on YouTube", mode: "do" }, describe: "" },
      ],
    };
    const w = world(plan);
    const outcome = await w.planner.run("go to YouTube and search for lofi");
    expect(outcome).toMatchObject({ tool: "task", taskInstead: "open" });
    expect(opened(w.shell)).toEqual([]);
    // Her words, not the goal the model wrote into the plan's task step.
    expect(w.model.requests[0]).toContain("The task: go to YouTube and search for lofi");
    expect(w.model.requests[0]).not.toContain("search for lofi on YouTube");
  });

  it("with only the task stub, the plan openTarget > task is refused by validation as before, not turned into the stub's task", async () => {
    const plan: ToolChoice = {
      kind: "plan",
      steps: [
        { tool: "openTarget", arguments: { target: "youtube", url: "https://youtube.com" }, describe: "" },
        { tool: "task", arguments: { goal: "x", mode: "do" }, describe: "" },
      ],
    };
    const outcome = await world(plan, { tasks: "stub" }).planner.run("go to YouTube and search for lofi");
    expect(outcome.status).toBe("refused");
    expect(outcome.taskInstead).toBeUndefined();
    expect(outcome.result).not.toContain("Turn on Pointing");
  });

  it("the same plan under words with no act is still refused, and a plan of openTarget > summarize is not a task", async () => {
    const plan: ToolChoice = {
      kind: "plan",
      steps: [
        { tool: "openTarget", arguments: { target: "youtube", url: "https://youtube.com" }, describe: "" },
        { tool: "task", arguments: { goal: "x", mode: "do" }, describe: "" },
      ],
    };
    const refused = await world(plan).planner.run("open YouTube and Spotify");
    expect(refused.status).toBe("refused");
    expect(refused.taskInstead).toBeUndefined();
    const other: ToolChoice = {
      kind: "plan",
      steps: [
        { tool: "openTarget", arguments: { target: "youtube", url: "https://youtube.com" }, describe: "" },
        { tool: "summarize", arguments: {}, describe: "" },
      ],
    };
    const w = world(other);
    const outcome = await w.planner.run("go to YouTube and search for lofi");
    expect(outcome.taskInstead).toBeUndefined();
    expect(w.model.requests).toEqual([]);
  });

  it("a one-step plan of openTarget is judged as a lone call", async () => {
    const plan: ToolChoice = { kind: "plan", steps: [{ tool: "openTarget", arguments: { target: "youtube", url: "https://youtube.com" }, describe: "" }] };
    const w = world(plan);
    expect(await w.planner.run("go to YouTube and search for lofi")).toMatchObject({ tool: "task", taskInstead: "open" });
    expect(opened(w.shell)).toEqual([]);
  });
});

describe("the planner: search this site runs as a task (R2)", () => {
  it("with a browser in front, webSearch becomes a task with her words", async () => {
    const w = world(SEARCH);
    const outcome = await w.planner.run("search this site for otters");
    expect(outcome).toMatchObject({ tool: "task", taskInstead: "search" });
    expect(w.model.requests[0]).toContain("The task: search this site for otters");
    expect(w.gate.admitted).toEqual([["task"]]);
  });

  it("with no browser in front, or words that name the web, webSearch stays", async () => {
    const notBrowser = await world(SEARCH, { front: "other" }).planner.run("search this site for otters");
    expect(notBrowser.tool).toBe("webSearch");
    expect(notBrowser.taskInstead).toBeUndefined();
    const web = await world(SEARCH).planner.run("search the web for otters");
    expect(web.tool).toBe("webSearch");
    expect(web.taskInstead).toBeUndefined();
  });

  it("with only the task stub, webSearch stays", async () => {
    const outcome = await world(SEARCH, { tasks: "stub" }).planner.run("search this site for otters");
    expect(outcome.tool).toBe("webSearch");
  });
});

describe("the [main] line names the swap", () => {
  afterEach(() => vi.restoreAllMocks());
  const line = async (outcome: Partial<PlannerOutcome>): Promise<string> => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((text: string) => void lines.push(text));
    const planner = { run: (): Promise<PlannerOutcome> => Promise.resolve({ status: "ok", tool: "task", result: "Done.", ...outcome }) };
    await createRunInstruction(planner, { showThinking: () => undefined, showResult: () => undefined })("x");
    return lines.find((text) => text.startsWith("[main]")) ?? "";
  };
  it("each of the three tags", async () => {
    expect(await line({ taskInstead: "open" })).toContain("[task for open then act]");
    expect(await line({ taskInstead: "search" })).toContain("[task for a site search]");
    expect(await line({ tool: "readPage", summaryRead: true })).toContain("[page reader for summarize]");
    expect(await line({})).not.toMatch(/task for|page reader for/);
  });
});
