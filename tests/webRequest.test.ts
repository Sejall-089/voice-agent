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
import { KEY_NOT_PRESSED } from "../src/core/task/keys.ts";
import { TaskLock } from "../src/core/task/lock.ts";
import { PressWaiter } from "../src/core/task/press.ts";
import type { TaskFacts } from "../src/core/task/types.ts";
import { ACT_TOOLS } from "../src/core/tools/task/act.ts";
import { KEY_TOOLS } from "../src/core/tools/task/keys.ts";
import { pointToTool } from "../src/core/tools/task/pointTo.ts";
import type { FrontKind, PlannerOutcome, ToolChoice, WindowElements } from "../src/core/types.ts";
import { buildWebPage } from "../src/core/web/page.ts";
import { webWindow } from "../src/core/web/webControls.ts";
import {
  actsAfterRefusal, asksForAnAct, asksForAPageAct, asksToBeWalkedThrough, needsSite, opensThenActs, planIsOneTask, searchesPlainly, searchesTheSite,
  searchesThisSite, searchStaysOn, TASK_IN_A_PLAN, taskInsteadOf, taskInsteadOfOpen, taskInsteadOfSearch,
} from "../src/core/webRequest.ts";
import { createRunInstruction } from "../src/main/runInstruction.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeElements } from "./FakeElements.ts";
import { FakeLLM } from "./FakeLLM.ts";
import { FakeScreen } from "./FakeScreen.ts";
import { FakeHands, FakePressFeed, FakeTaskModel, FakeTaskWindow, call } from "./fakes/task.ts";
import { capture } from "./fakes/web.ts";

it("needsSite (F14): only a web search the model picked, with a browser in front, for a plain search", () => {
  expect(needsSite("search for otters", "webSearch", "browser")).toBe(true);
  for (const other of ["openTarget", "readPage", "giveLink", "pointAt"]) expect(needsSite("search for otters", other, "browser"), other).toBe(false);
  for (const front of ["folder", "other"] as FrontKind[]) expect(needsSite("search for otters", "webSearch", front), front).toBe(false);
  expect(needsSite("what is the weather", "webSearch", "browser")).toBe(false);
});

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

  it("the plan shape: openTarget then only tasks, under the same words", () => {
    const steps = ["openTarget", "task"];
    expect(planIsOneTask(words, steps, true)).toBe(true);
    expect(planIsOneTask(words, steps, false)).toBe(false);
    expect(planIsOneTask("open YouTube and Spotify", steps, true)).toBe(false);
    expect(planIsOneTask(words, ["openTarget", "summarize"], true)).toBe(false);
    expect(planIsOneTask(words, ["openTarget"], true)).toBe(false);
    expect(planIsOneTask(words, ["task", "openTarget"], true)).toBe(false);
    // F10 (2026-12-24): two tasks after it are one task too; the rule before was "exactly two steps".
    expect(planIsOneTask(words, ["openTarget", "task", "task"], true)).toBe(true);
  });

  it("F10: only tasks, or an app opened and then only tasks, is one task", () => {
    expect(planIsOneTask("press Save and press Delete", ["task", "task"], true)).toBe(true);
    expect(planIsOneTask("open Settings and turn on night light", ["openApp", "task"], true)).toBe(true);
    expect(planIsOneTask("open Settings and turn on night light", ["openApp", "task"], false)).toBe(false);
    expect(planIsOneTask("open Settings", ["openApp"], true)).toBe(false);
    expect(planIsOneTask("x", ["openApp", "openApp", "task"], true)).toBe(false);
    expect(planIsOneTask("x", ["task", "sendMessage"], true)).toBe(false);
    expect(planIsOneTask("x", ["readPage", "task"], true)).toBe(false);
    expect(planIsOneTask("x", [], true)).toBe(false);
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

describe("her words, for the rules of the live pass (2026-12-24)", () => {
  const yes = (rule: (words: string) => boolean, words: string[]): void => {
    for (const said of words) expect(rule(said), said).toBe(true);
  };
  const no = (rule: (words: string) => boolean, words: string[]): void => {
    for (const said of words) expect(rule(said), said).toBe(false);
  };

  it("F15: searching the site, begun with the search; not reading the page", () => {
    yes(searchesTheSite, ["search this site for lofi", "please search this website for lofi", "search here for lofi", "look up lofi on this site"]);
    no(searchesTheSite, ["search this page for the price", "what's on this site", "read this site and search it", "tell me how to search here", "search for lofi"]);
  });

  it("F14: a plain search names no web, and the site must be a listed one that her words don't contradict", () => {
    yes(searchesPlainly, ["search for lofi", "Search lofi beats", "can you look up otters", "search for my order"]);
    no(searchesPlainly, ["search the web for lofi", "search online for lofi", "search Google for lofi", "search the internet for lofi", "find lofi", "what is lofi"]);
    const on = (host: string | undefined) => searchStaysOn("search for lofi", host);
    for (const host of ["www.youtube.com", "music.youtube.com", "en.wikipedia.org", "en.m.wikipedia.org", "www.amazon.in", "amazon.co.uk", "github.com", "old.reddit.com", "open.spotify.com"]) {
      expect(on(host), host).toBe(true);
    }
    for (const host of [undefined, "", "example.com", "youtube.com.evil.test", "notyoutube.com", "studio.youtube.com", "gist.github.com", "aws.amazon.com", "amazon.evil", "mail.google.com", "wikipedia.org.evil.test"]) {
      expect(on(host), String(host)).toBe(false);
    }
    expect(searchStaysOn("search YouTube for lofi", "www.amazon.in")).toBe(false);
    expect(searchStaysOn("search Amazon for a mug", "www.amazon.in")).toBe(true);
  });

  it("F6b: an act on the page", () => {
    yes(asksForAPageAct, [
      "press the print button", "click Start reading", "tick the box", "untick newsletter", "print the recipe", "open the archive", "open this link",
      "fill in the form", "select the second one", "choose the blue one", "turn on the captions", "turn off this switch", "please add it to my basket",
      "add the mug to the cart",
    ]);
    no(asksForAPageAct, [
      "open YouTube", "print money", "what does the print button do", "turn on night light", "add milk to my list", "add it to my notes", "press", "select all",
      "tell me what to press", "the archive", "how do I print the page",
    ]);
  });

  it("F6a: any act, for a refusal; never her own things, and never a search or a look", () => {
    yes(asksForAnAct, ["open the archive", "open item 150", "play the first video", "sign up", "print it"]);
    no(asksForAnAct, ["open my dashboard", "open our wiki", "where is the archive", "find the archive", "search the archive", "look up the archive", "open", "what is open"]);
  });

  it("F13a: to be shown how is a walkthrough; where and how do I are one box", () => {
    yes(asksToBeWalkedThrough, ["show me how to open Brave's settings", "walk me through opening settings", "teach me to use filters", "guide me to the settings", "can you show me how to print"]);
    no(asksToBeWalkedThrough, ["where is the settings button", "how do I open settings", "show me the settings button", "show me where settings is", "how to open settings"]);
  });

  it("which rule, for which tool and window", () => {
    const why = (words: string, chosen: string | null, front: FrontKind = "browser") => taskInsteadOf(words, chosen, front);
    expect(why("search this site for lofi", "readPage")).toEqual({ why: "search", mode: "do" });
    expect(why("search this page for the price", "readPage")).toBeNull();
    expect(why("search here for lofi", null)).toEqual({ why: "search", mode: "do" });
    expect(why("print the recipe", "readPage")).toEqual({ why: "act", mode: "do" });
    expect(why("print the recipe", null)).toEqual({ why: "act", mode: "do" });
    expect(why("print the recipe", null, "other")).toBeNull();
    expect(why("print the recipe", "readPage", "explorer")).toBeNull();
    // Her live look, 2026-12-24 (3.3): answered with what was on the clipboard, in Notepad.
    for (const front of ["other", "browser", "explorer"] as const) expect(why("paste what I copied here", null, front)).toEqual({ why: "paste", mode: "do" });
    for (const words of ["what did I copy", "how do I paste text", "don't paste it", "what does paste mean"]) expect(why(words, null, "other"), words).toBeNull();
    expect(why("paste what I copied in Slack", "sendMessage", "other")).toBeNull();
    // Another tool it chose for the same words is left to do them.
    for (const chosen of ["summarize", "openApp", "copyToClipboard", "openTarget", "pointAt"]) expect(why("print the recipe", chosen), chosen).toBeNull();
    expect(why("show me how to open settings", "pointAt")).toEqual({ why: "shown", mode: "show" });
    expect(why("show me how to open settings", "pointAt", "other")).toEqual({ why: "shown", mode: "show" });
    expect(why("show me how to open settings", "readPage")).toBeNull();
    expect(actsAfterRefusal("open the archive", "openTarget", "browser")).toBe(true);
    expect(actsAfterRefusal("open the archive", "pointAt", "browser")).toBe(true);
    expect(actsAfterRefusal("open the archive", "openApp", "browser")).toBe(false);
    expect(actsAfterRefusal("open the archive", "openTarget", "other")).toBe(false);
    expect(actsAfterRefusal("open my dashboard", "openTarget", "browser")).toBe(false);
  });
});

// --- The planner ----------------------------------------------------------------------------------------------------

const ON: TaskFacts = { pointing: true, english: true, browser: "page", tab: "T7", ownInFront: false };
const SEARCH_PAGE = webWindow(buildWebPage(capture("search"), "www.example.com"), {
  handle: 4242, target: "browser", app: "Chrome", windowRect: { x: 0, y: 0, width: 1100, height: 820 }, wanted: "",
});

// A window whose controls can't be read: pointAt refuses in it (tests/pointAt.test.ts, "claudeBare").
const BARE: WindowElements = { windowTitle: "The archive", windowClass: "Chrome_WidgetWin_1", windowRect: { x: 0, y: 0, width: 1000, height: 800 }, elements: [] };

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

function world(choice: ToolChoice, options: { front?: FrontKind; tasks?: "run" | "stub" | "none"; replies?: ReturnType<typeof call>[]; confirms?: boolean[]; site?: string } = {}) {
  const shell = new MockShell({ context: { selectedText: "npm run dev", activeApp: null, activeWindowTitle: null }, confirms: options.confirms ?? [] });
  const log = new InMemoryActionLog();
  const gate = new RecordingGate();
  const model = new FakeTaskModel(options.replies ?? [call("done", { summary: "Searched." })]);
  const window = new FakeTaskWindow([SEARCH_PAGE]);
  const feed = new FakePressFeed();
  const lines: string[] = [];
  const asked = { facts: 0 };
  const setup: TaskSetup = {
    model,
    window,
    tools: [pointToTool, ...ACT_TOOLS, ...KEY_TOOLS],
    facts: async () => {
      asked.facts += 1;
      return options.site === undefined ? ON : { ...ON, site: options.site };
    },
    lock: new TaskLock(),
    log: (line) => lines.push(line),
    presses: new PressWaiter(feed, (then, ms) => {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    }),
    hands: new FakeHands(),
  };
  const tasks = options.tasks ?? "run";
  const elements = new FakeElements({ trees: [BARE], probeCounts: [3, 3, 3, 3, 3, 3], front: options.front ?? "browser" });
  const planner = new Planner(
    new FakeLLM(choice), shell, buildRegistry({ gmail: false, pointing: true, webSearch: true }), new NoopMemoryResolver(), log,
    undefined, undefined, undefined, undefined, undefined, undefined, new FakeScreen(), elements, undefined,
    () => Promise.resolve(), undefined, undefined, gate, undefined, () => Date.now(), undefined, undefined, undefined,
    tasks === "run" ? setup : undefined,
    tasks === "stub" ? { sentence: "Turn on Pointing to use tasks.", feature: "pointing" } : undefined,
  );
  return { shell, log, gate, model, lines, planner, asked, elements };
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

  // Pressing the search's own button is never asked about now, whatever her words (docs/keys-plan.md), so what still asks here
  // is a key into a place that can't be told.
  it("a step that may send still asks first (declined, never pressed); the search does not (F3)", async () => {
    const steps = () => [call("setText", { number: 1, text: "lofi" }), call("pressControl", { number: 2 })];
    const w = world(OPEN, { replies: [steps()[0]!, call("pressKeys", { keys: "Enter" })], confirms: [false] });
    const outcome = await w.planner.run("go to example.com and press the first button");
    expect(outcome.taskInstead).toBe("open");
    expect(w.shell.confirmMessages).toHaveLength(1);
    expect(w.shell.confirmMessages[0]).toContain("Press Enter");
    const search = world(OPEN, { replies: [...steps(), call("done", { summary: "Searched." })], confirms: [] });
    expect(await search.planner.run("go to example.com and search for lofi")).toMatchObject({ taskInstead: "open", result: "Searched." });
    expect(search.shell.confirmMessages).toEqual([]);
  });

  it("a paste answered in words is done instead, once and unasked; a question about it stays an answer", async () => {
    const words: ToolChoice = { kind: "none", text: "npm run dev" };
    const w = world(words, { front: "other", replies: [call("pressKeys", { keys: "Ctrl+V" }), call("done", { summary: "Pasted." })] });
    expect(await w.planner.run("paste what I copied here")).toMatchObject({ taskInstead: "paste", result: "Pasted." });
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.lines.some((line) => line.includes("key Ctrl+V"))).toBe(true);
    const asked = world(words, { front: "other" });
    expect((await asked.planner.run("what did I copy")).taskInstead).toBeUndefined();
    const off = world(words, { front: "other", tasks: "none" });
    expect((await off.planner.run("paste what I copied here")).taskInstead).toBeUndefined();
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

describe("the planner: the live pass's rules (2026-12-24)", () => {
  const plan = (...tools: [string, Record<string, unknown>?][]): ToolChoice => ({
    kind: "plan",
    steps: tools.map(([tool, args]) => ({ tool, arguments: args ?? {}, describe: "" })),
  });
  const POINT: ToolChoice = { kind: "tool", name: "pointAt", input: { target: "the archive" } };
  const READ: ToolChoice = { kind: "tool", name: "readPage", input: { ask: "x" } };

  it("F10: a plan of tasks is one task with her whole request", async () => {
    const w = world(plan(["task", { goal: "press Save", mode: "do" }], ["functions.task", { goal: "press Clear", mode: "do" }]));
    const outcome = await w.planner.run("press Save and press Clear");
    expect(outcome).toMatchObject({ tool: "task", taskInstead: "several" });
    expect(w.model.requests[0]).toContain("The task: press Save and press Clear");
  });

  it("F10: a walkthrough among them stays a walkthrough", async () => {
    const w = world(plan(["task", { goal: "a", mode: "do" }], ["task", { goal: "b", mode: "show" }]));
    await w.planner.run("turn on wrap and then the other one");
    expect(w.model.requests[0]).toContain("Mode: show.");
  });

  it("F10: an app opened and then a task is one task; the app is not opened by the plan", async () => {
    const w = world(plan(["openApp", { app: "Settings" }], ["task", { goal: "turn on night light", mode: "do" }]), { front: "other" });
    const outcome = await w.planner.run("open Settings and turn on night light");
    expect(outcome).toMatchObject({ tool: "task", taskInstead: "several" });
    expect(w.shell.actions.map(({ kind }) => kind)).not.toContain("openApp");
  });

  it("F10: a task beside anything else is refused in plain words, with no tool's name", async () => {
    const w = world(plan(["readPage", { ask: "x" }], ["functions.task", { goal: "y", mode: "do" }]));
    const outcome = await w.planner.run("read this page and press Save");
    expect(outcome).toMatchObject({ status: "refused", result: TASK_IN_A_PLAN });
    expect(outcome.result).not.toMatch(/task|functions|tool/i);
    expect(w.model.requests).toEqual([]);
  });

  it("F10: with tasks off, a plan of only tasks says why they are off", async () => {
    const outcome = await world(plan(["task", { goal: "x", mode: "do" }]), { tasks: "stub" }).planner.run("press Save");
    expect(outcome).toMatchObject({ status: "refused", result: "Turn on Pointing to use tasks." });
  });

  it("F15: readPage for a site search is a task; for a search of the page it reads", async () => {
    expect(await world(READ).planner.run("search this site for lofi")).toMatchObject({ tool: "task", taskInstead: "search" });
    expect((await world(READ).planner.run("search this page for the price")).taskInstead).toBeUndefined();
  });

  it("F14: a plain search on a listed site is a task there; elsewhere, or for the web, it is the web's", async () => {
    const on = await world(SEARCH, { site: "www.youtube.com" }).planner.run("search for otters");
    expect(on).toMatchObject({ tool: "task", taskInstead: "site" });
    for (const [site, words] of [["example.com", "search for otters"], ["www.youtube.com", "search the web for otters"], [undefined, "search for otters"]] as const) {
      expect((await world(SEARCH, site === undefined ? {} : { site }).planner.run(words)).tool, `${site} ${words}`).toBe("webSearch");
    }
    // The page is looked at only for a plain search with a browser in front.
    const away = world(SEARCH, { front: "other", site: "www.youtube.com" });
    expect((await away.planner.run("search for otters")).tool).toBe("webSearch");
    expect(away.asked.facts).toBe(0);
  });

  it("F14: a page that can't be looked at leaves the search to the web", async () => {
    const w = world(SEARCH, { site: "www.youtube.com" });
    (w.planner as unknown as { tasks: TaskSetup }).tasks.facts = () => Promise.reject(new Error("gone"));
    expect((await w.planner.run("search for otters")).tool).toBe("webSearch");
  });

  it("F6a: a refused openTarget or pointAt becomes a task, and the refusal is not shown or spoken", async () => {
    for (const choice of [{ kind: "tool", name: "openTarget", input: { target: "the archive" } }, POINT] as ToolChoice[]) {
      const w = world(choice);
      const outcome = await w.planner.run("open the archive");
      expect(outcome).toMatchObject({ tool: "task", taskInstead: "refused", status: "ok" });
      const seen = JSON.stringify([w.shell.actions, w.shell.results]);
      expect(seen).not.toContain("teach me");
      expect(seen).not.toContain("I can't read");
      expect(opened(w.shell)).toEqual([]);
    }
  });

  it("F6a: something of hers, or no browser in front, keeps the refusal", async () => {
    const own = await world({ kind: "tool", name: "openTarget", input: { target: "my dashboard" } }).planner.run("open my dashboard");
    expect(own).toMatchObject({ status: "refused", tool: "openTarget" });
    expect(own.result).toContain("teach me");
    const w = world({ kind: "tool", name: "openTarget", input: { target: "the archive" } }, { front: "other" });
    expect((await w.planner.run("open the archive")).result).toContain("teach me");
  });

  it("F6a: one that works is not a task, and one that breaks is still said", async () => {
    const w = world(OPEN);
    expect(await w.planner.run("open the youtube site")).toMatchObject({ tool: "openTarget", status: "ok" });
    expect(opened(w.shell)).toHaveLength(1);
    const broken = world(OPEN);
    broken.shell.executeAction = ((run) => (action: Parameters<MockShell["executeAction"]>[0]) =>
      action.kind === "openUrl" ? Promise.resolve({ ok: false, error: "no browser" }) : run(action))(broken.shell.executeAction.bind(broken.shell));
    const outcome = await broken.planner.run("open the youtube site");
    expect(outcome).toMatchObject({ status: "error", tool: "openTarget" });
    expect(JSON.stringify(broken.shell.results)).toContain("Something went wrong: no browser");
    expect(broken.model.requests).toEqual([]);
  });

  it("F6b: words for an act on the page become a task; other words stay an answer, without looking at the window", async () => {
    const said: ToolChoice = { kind: "none", text: "I can't press the print button." };
    expect(await world(said).planner.run("print the recipe")).toMatchObject({ tool: "task", taskInstead: "act" });
    const w = world(said);
    let looked = 0;
    w.elements.frontKind = () => Promise.resolve((looked += 1) > 0 ? "browser" : "browser");
    expect((await w.planner.run("why is the sky blue")).status).toBe("answered");
    expect(looked).toBe(0);
    expect((await world(said, { tasks: "stub" }).planner.run("print the recipe")).status).toBe("answered");
  });

  it("F13a: show me how is a walkthrough in any window", async () => {
    const w = world(POINT, { front: "other" });
    expect(await w.planner.run("show me how to turn on word wrap")).toMatchObject({ tool: "task", taskInstead: "shown" });
    expect(w.model.requests[0]).toContain("Mode: show.");
  });

  it("F12: only a key the app never presses is refused before anything starts", async () => {
    const w = world({ kind: "task", goal: "press F5", mode: "do" });
    const outcome = await w.planner.run("press F5");
    expect(outcome).toMatchObject({ status: "refused", result: KEY_NOT_PRESSED });
    expect(w.asked.facts).toBe(0);
    expect(w.shell.actions.map(({ kind }) => kind)).not.toContain("notify");
    expect(await world({ kind: "task", goal: "press Search", mode: "do" }).planner.run("press Search")).toMatchObject({ tool: "task" });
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
  it("each of the tags", async () => {
    expect(await line({ taskInstead: "open" })).toContain("[task for open then act]");
    expect(await line({ taskInstead: "search" })).toContain("[task for a site search]");
    expect(await line({ taskInstead: "several" })).toContain("[one task for several]");
    expect(await line({ taskInstead: "site" })).toContain("[task on the site in front]");
    expect(await line({ taskInstead: "act" })).toContain("[task for an act on the page]");
    expect(await line({ taskInstead: "shown" })).toContain("[walkthrough for show me how]");
    expect(await line({ taskInstead: "paste" })).toContain("[task for a paste]");
    expect(await line({ taskInstead: "refused" })).toContain("[task after a refusal]");
    expect(await line({ tool: "readPage", summaryRead: true })).toContain("[page reader for summarize]");
    expect(await line({})).not.toMatch(/task for|page reader for/);
  });
});
