// M45c: the do tools on a web page, through the REAL planner and its runStep. The page's list is the engine's own, from
// the captures; the hands are the fake that records what reached them. What is asserted is what she is shown and asked,
// and that nothing she did not approve, and nothing refused, gets as far as the hands.
import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import type { Keyboard } from "../../src/core/task/keyboard.ts";
import type { GateAnswer, JobGate, StepEntry } from "../../src/core/jobs/gate.ts";
import { NoopMemoryResolver } from "../../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../../src/core/planner.ts";
import type { ActOutcome, KeysOutcome } from "../../src/core/task/act.ts";
import { PAGE_ASKED, type TaskSetup } from "../../src/core/task/engine.ts";
import { TaskLock } from "../../src/core/task/lock.ts";
import { PressWaiter } from "../../src/core/task/press.ts";
import { BOX_GONE_MS } from "../../src/core/tools/task/shared.ts";
import type { TaskModelReply, TaskWindow } from "../../src/core/task/types.ts";
import { ACT_TOOLS } from "../../src/core/tools/task/act.ts";
import { KEY_TOOLS } from "../../src/core/tools/task/keys.ts";
import { OPEN_TOOLS } from "../../src/core/tools/task/open.ts";
import type { NativeRect } from "../../src/core/types.ts";
import type { Opened, TaskOpener } from "../../src/core/task/open.ts";
import { PageRefused, TabUnclear } from "../../src/core/web/pages.ts";
import { PageAsked } from "../../src/core/web/watch.ts";
import { pointToTool } from "../../src/core/tools/task/pointTo.ts";
import { buildWebPage } from "../../src/core/web/page.ts";
import { webWindow } from "../../src/core/web/webControls.ts";
import { plainWindow } from "../../src/core/web/plain.ts";
import { button, checkBox, edit, el, link, radio, VIEW, WINDOW } from "../fakes/plain.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import { FakeLLM } from "../FakeLLM.ts";
import { FakeScreen } from "../FakeScreen.ts";
import { call, FakeHands, FakePressFeed, FakeTaskModel, FakeTaskWindow } from "../fakes/task.ts";
import { capture, type CaptureName } from "../fakes/web.ts";

class OpenGate implements JobGate {
  readonly said: string[] = [];
  readonly stopped = new AbortController().signal;
  admit(): Promise<GateAnswer> {
    return Promise.resolve("go");
  }
  enterStep(_: StepEntry): Promise<GateAnswer> {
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

// What the tools ask to have opened, and what it comes to.
class FakeOpener implements TaskOpener {
  readonly sites: string[] = [];
  readonly apps: string[] = [];
  constructor(private readonly answer: Opened = "ok") {}
  async site(url: string): Promise<Opened> {
    await new Promise((resolve) => setTimeout(resolve, 2));
    this.sites.push(url);
    return this.answer;
  }
  async app(name: string, launch: () => Promise<unknown>): Promise<Opened> {
    await launch();
    this.apps.push(name);
    return this.answer;
  }
}

function page(name: CaptureName, host = "www.example.com"): TaskWindow {
  return webWindow(buildWebPage(capture(name), host), {
    handle: 4242, target: "browser", app: "Chrome", windowRect: { x: 0, y: 0, width: 1100, height: 820 }, wanted: "",
  });
}
const numberOf = (window: TaskWindow, name: string): number =>
  (window.controls.find((control) => control.name === name) ?? window.controls.find((control) => control.name.startsWith(name)))!.number;

function world(options: {
  window: TaskWindow;
  replies: TaskModelReply[];
  acts?: ActOutcome[];
  keys?: KeysOutcome[];
  confirms?: boolean[];
  box?: NativeRect;
  opens?: FakeOpener;
  windows?: TaskWindow[];
}) {
  const shell = new MockShell({
    context: { selectedText: null, activeApp: null, activeWindowTitle: null }, confirms: options.confirms ?? [],
  });
  const log = new InMemoryActionLog();
  const screen = new FakeScreen();
  const model = new FakeTaskModel(options.replies);
  const hands = new FakeHands(options.acts, options.keys);
  hands.box = options.box ?? null;
  const window = new FakeTaskWindow([options.window, ...(options.windows ?? [])]);
  const lines: string[] = [];
  const slept: number[] = [];
  const feed = new FakePressFeed();
  const gate = new OpenGate();
  const setup: TaskSetup = {
    model,
    window,
    tools: [pointToTool, ...ACT_TOOLS, ...KEY_TOOLS, ...OPEN_TOOLS],
    facts: () => Promise.resolve({ pointing: true, english: true, browser: "page", tab: "T7", ownInFront: false }),
    lock: new TaskLock(),
    log: (line) => lines.push(line),
    presses: new PressWaiter(feed, (then, ms) => {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    }),
    hands,
    ...(options.opens === undefined ? {} : { opens: options.opens }),
  };
  const planner = new Planner(
    new FakeLLM({ kind: "task", goal: "do it", mode: "do" }), shell, [], new NoopMemoryResolver(), log,
    undefined, undefined, undefined, undefined, undefined, undefined, screen, undefined, undefined,
    async (ms: number) => void slept.push(ms), undefined, undefined, gate, undefined, () => Date.now(), undefined, undefined, undefined, setup,
  );
  return { slept, shell, log, screen, model, hands, lines, gate, planner, window, feed };
}
const DONE = call("done", { summary: "Done." });

async function pressed(window: TaskWindow, name: string, confirms: boolean[] = [true], tool = "pressControl", args = {}, words = "do it") {
  const w = world({ window, replies: [call(tool, { number: numberOf(window, name), ...args }), DONE], confirms });
  await w.planner.run(words);
  return w;
}

describe("what she is asked", () => {
  it.each<[CaptureName, string, string]>([
    ["form", "Send it", 'Step 1: Press "Send it" on www.example.com? It can send a form.'],
    ["form", "Go", 'Step 1: Press "Go" on www.example.com? It can send a form.'],
    ["checkout", "Place order", 'Step 1: Press "Place order" on www.example.com?'],
    ["links", "Get the notes", 'Step 1: Press "Get the notes" on www.example.com? I stop downloads during a task, so no file will be saved.'],
  ])("%s, %s", async (name, control, question) => {
    const w = await pressed(page(name), control);
    expect(w.shell.confirmMessages).toEqual([question]);
    expect(w.hands.calls).toHaveLength(1);
  });

  // Until docs/keys-plan.md, only when her words asked for a search.
  it("F3: a search's own button is not asked about; a form's is, whatever her words", async () => {
    const w = await pressed(page("search"), "Search", [], "pressControl", {}, "press the button");
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.hands.calls.map(({ request }) => request)).toEqual([{ action: "invoke" }]);
    const form = await pressed(page("form"), "Send it", [true], "pressControl", {}, "search this site for otters");
    expect(form.shell.confirmMessages).toHaveLength(1);
  });

  // M45 F3 asked here. Her call since (docs/keys-plan.md): Enter in a search box searches.
  it("Enter in the search box doesn't ask; the hands are told what was seen", async () => {
    const w = world({ window: page("search"), replies: [call("pressKeys", { keys: "Enter" }), DONE] });
    const box: Keyboard = { kind: "INPUT", name: "Search for", does: "search", field: null };
    w.hands.keyboards = [box];
    await w.planner.run("do it");
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.gate.said).toEqual(["Step 1: Pressing Enter."]);
    expect(w.hands.calls.map(({ meant }) => meant)).toEqual([{ confirmed: false, keyboard: box }]);
  });

  it("a key into a field she fills in, or a paste with nowhere to go, is refused before anything is asked", async () => {
    for (const [keys, keyboard, words] of [
      ["Enter", { kind: "INPUT", name: "Card", does: "other", field: "card" }, "card details"],
      ["Ctrl+V", { kind: "INPUT", name: "Code", does: "other", field: "code" }, "one-time code"],
      ["Ctrl+V", { kind: "BUTTON", name: "Preview", does: "press", field: null }, "ready to be typed into"],
      ["Ctrl+V", null, "ready to be typed into"],
    ] as const) {
      const w = world({ window: page("form"), replies: [call("pressKeys", { keys }), DONE], confirms: [true] });
      w.hands.keyboards = [keyboard];
      await w.planner.run("do it");
      expect([w.hands.calls, w.shell.confirmMessages, w.gate.said], keys).toEqual([[], [], []]);
      expect(w.model.requests[1]).toContain(words);
    }
  });

  it("a send with a risky word says both", async () => {
    const window = page("form");
    const send = window.controls.find(({ name }) => name === "Send it")!;
    send.name = "Search and order";
    const w = await pressed(window, "Search and order", [false], "pressControl", {}, "search for it");
    expect(w.shell.confirmMessages[0]).toContain("Search and order");
    expect(w.shell.confirmMessages[0]).toContain("It can send a form.");
  });

  it("F5: the question is said without the step's number or the site, which the dialog keeps", async () => {
    const w = await pressed(page("form"), "Send it");
    expect(w.shell.confirmMessages).toEqual(['Step 1: Press "Send it" on www.example.com? It can send a form.']);
    const asked = w.shell.spoken.filter((line) => line.includes("Send it"));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("It can send a form.");
    expect(asked[0]).not.toMatch(/example|Step/);
    const keys = world({ window: page("form"), replies: [call("pressKeys", { keys: "Enter" }), DONE], confirms: [true] });
    await keys.planner.run("do it");
    expect(keys.shell.confirmMessages).toEqual(["Step 1: Press Enter on www.example.com? I can't tell what it will do there."]);
    expect(keys.shell.spoken).toContain("Press Enter? I can't tell what it will do there.");
    const site = world({ window: page("form"), replies: [call("openSite", { address: "www.other.test" }), DONE], confirms: [false] });
    await site.planner.run("do it");
    expect(site.shell.confirmMessages[0]).toContain("www.other.test");
    expect(site.shell.spoken.join(" ")).toContain("Open that site?");
    expect(site.shell.spoken.join(" ")).not.toContain("other.test");
  });

  it("a no ends it with nothing pressed", async () => {
    const w = await pressed(page("form"), "Send it", [false]);
    expect(w.shell.confirmMessages).toHaveLength(1);
    expect(w.hands.calls).toEqual([]);
  });

  it("names the site by its end when it is too long to show, so it cannot pass for another", async () => {
    const host = `www.bank.example.${"a".repeat(90)}.evil.test`;
    const w = await pressed(page("form", host), "Send it");
    expect(w.shell.confirmMessages[0]).toContain(".evil.test?");
    expect(w.shell.confirmMessages[0]).not.toContain("bank");
  });

  it("nothing for an ordinary press, text, an option or a tick: the notch says it, and no box is drawn from page pixels", async () => {
    const window = page("form");
    const w = world({
      window,
      replies: [
        call("pressControl", { number: numberOf(window, "Preview") }),
        call("setText", { number: numberOf(window, "Your name"), text: "Test" }),
        call("selectControl", { number: numberOf(window, "A bug") }),
        call("selectControl", { number: numberOf(window, "By phone") }),
        DONE,
      ],
    });
    await w.planner.run("do it");
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.gate.said).toEqual([
      'Step 1: Pressing "Preview".', 'Step 2: Setting the text of "Your name".', 'Step 3: Selecting "A bug".', 'Step 4: Selecting "By phone".',
    ]);
    expect(w.hands.calls.map(({ request }) => request!.action)).toEqual(["invoke", "value", "select", "select"]);
    expect(w.hands.calls.every(({ loaderId }) => loaderId === window.web!.loaderId)).toBe(true);
    expect(w.screen.pointed).toEqual([]);
  });
});

describe("what is refused before she is asked anything", () => {
  it.each([
    ["Password", "password field"],
    ["Code from your phone", "one-time code"],
    ["Card number", "card details"],
    ["Attach a file", "files to upload"],
  ])("%s", async (name, words) => {
    for (const [tool, args] of [["setText", { text: "x" }], ["pressControl", {}]] as const) {
      const w = await pressed(page("fields"), name, [true], tool, args);
      expect(w.hands.calls).toEqual([]);
      expect([w.shell.confirmMessages, w.gate.said]).toEqual([[], []]);
      expect(w.model.requests[1]).toContain(words);
    }
  });

  it("pointing at something in a page that can't be placed on the screen", async () => {
    const w = await pressed(page("form"), "Preview", [], "pointTo", { why: "x", say: "Click it." });
    expect(w.screen.pointed).toEqual([]);
    expect(w.model.requests[1]).toContain("I can't point at that in the page");
  });

  it("a key that is for the browser, not the page", async () => {
    for (const keys of ["Alt+F4", "Ctrl+W", "Ctrl+Q", "Alt", "Ctrl+F"]) {
      const w = world({ window: page("form"), replies: [call("pressKeys", { keys }), DONE], confirms: [true] });
      await w.planner.run("do it");
      expect([w.hands.calls, w.shell.confirmMessages, w.gate.said], keys).toEqual([[], [], []]);
      expect(w.model.requests[1]).toContain("That key is for the browser");
    }
  });
});

describe("keys and typing", () => {
  it("Enter where nothing can be told asks, naming the site; Ctrl+C and Tab don't", async () => {
    const window = page("form");
    const w = world({
      window, confirms: [true],
      replies: [call("pressKeys", { keys: "Enter" }), call("pressKeys", { keys: "Ctrl+C" }), call("pressKeys", { keys: "Tab" }), call("typeText", { text: "hello" }), DONE],
    });
    await w.planner.run("do it");
    expect(w.shell.confirmMessages).toEqual(["Step 1: Press Enter on www.example.com? I can't tell what it will do there."]);
    expect(w.hands.calls.map(({ kind, loaderId }) => [kind, loaderId])).toEqual(["keys", "keys", "keys", "type"].map((kind) => [kind, window.web!.loaderId]));
  });
});

describe("what comes back", () => {
  it("the page asked her something: the run ends there, in fixed words, and no model is asked again", async () => {
    const window = page("dialogs");
    for (const w of [
      world({ window, acts: ["asked"], replies: [call("pressControl", { number: numberOf(window, "Show a message") }), DONE] }),
      world({ window, keys: ["asked"], replies: [call("typeText", { text: "x" }), DONE] }),
      world({ window, keys: ["asked"], replies: [call("pressKeys", { keys: "Tab" }), DONE] }),
    ]) {
      const outcome = await w.planner.run("do it");
      expect(outcome.result?.startsWith(PAGE_ASKED)).toBe(true);
      expect(outcome.status).not.toBe("ok");
      expect(w.model.calls).toBe(1);
      expect(w.lines.some((line) => line.includes("asked"))).toBe(true);
    }
  });

  it.each<[ActOutcome, string]>([
    ["covered", "on top of that"],
    ["page-changed", "The page changed before"],
    ["unconfirmed", "more than I had checked"],
    ["downloaded", "no file was saved"],
  ])("%s goes back to the model in fixed words, and the run goes on", async (outcome, words) => {
    const window = page("form");
    const w = world({ window, acts: [outcome], replies: [call("pressControl", { number: numberOf(window, "Preview") }), DONE] });
    expect((await w.planner.run("do it")).status).toBe("ok");
    expect(w.model.calls).toBe(2);
    expect(w.model.requests[1]).toContain(words);
  });

  it("no site, title, control name or text is in the task's log lines", async () => {
    const window = page("form");
    const w = world({
      window, confirms: [true],
      replies: [call("setText", { number: numberOf(window, "Your name"), text: "Zanzibar" }), call("pressControl", { number: numberOf(window, "Send it") }), DONE],
    });
    await w.planner.run("do it");
    expect(w.lines.length).toBeGreaterThan(0);
    for (const word of ["example.com", "Contact form", "Your name", "Send it", "Zanzibar"]) expect(w.lines.join("\n")).not.toContain(word);
  });
});

// M45d. The box a page's control gets comes from the hands (core/web/onScreen.ts), never from its place in the page.
describe("the box on a page's control", () => {
  // 1.5 to 1 on the fake screen.
  const box = { x: 300, y: 450, width: 150, height: 60 };

  it("is drawn where the hands say it is, named by the step, and goes after the act", async () => {
    const window = page("form");
    const w = world({ window, box, replies: [call("pressControl", { number: numberOf(window, "Preview") }), DONE] });
    let shown = -1;
    w.hands.probe = () => (shown = w.screen.pointed.length);
    await w.planner.run("do it");
    expect(w.screen.pointed).toEqual([{ rect: { x: 200, y: 300, width: 100, height: 40 }, label: "Step 1: Preview", hold: true }]);
    expect(shown).toBe(1);
    expect(w.screen.clears).toBe(1);
  });

  it("F7: goes as the press is sent, not once the next page has settled", async () => {
    const window = page("form");
    const w = world({ window, box, replies: [call("pressControl", { number: numberOf(window, "Preview") }), DONE] });
    w.hands.probe = () => w.screen.clears;
    await w.planner.run("do it");
    expect(w.hands.calls[0]!.seen).toBe(0);
    expect(w.hands.settling).toEqual([1]);
    expect(w.screen.clears).toBe(1);
    // R2: and the act is held until the screen has drawn itself without it.
    expect(BOX_GONE_MS).toBe(50);
    expect(w.slept).toContain(BOX_GONE_MS);
  });

  it("is pointed at for her to press, in a page too", async () => {
    const window = page("form");
    const w = world({ window, box, replies: [call("pointTo", { number: numberOf(window, "Preview"), say: "Click it." }), DONE] });
    const run = w.planner.run("do it");
    await expect.poll(() => w.feed.subscribed).toBe(1);
    expect(w.screen.pointed[0]!.rect).toEqual({ x: 200, y: 300, width: 100, height: 40 });
    w.feed.press(210, 310);
    expect((await run).status).toBe("ok");
    expect(w.hands.calls).toEqual([]);
  });
});

describe("openSite", () => {
  const open = async (said: string, address: unknown, options: { confirms?: boolean[]; answer?: Opened } = {}) => {
    const opens = new FakeOpener(options.answer);
    const w = world({ window: page("form"), opens, replies: [call("openSite", { address }), DONE], confirms: options.confirms ?? [] });
    const outcome = await w.planner.run(said);
    return { ...w, opens, outcome };
  };

  it("a site she named: opened, with only its host shown and logged", async () => {
    const w = await open("go to YouTube and search for lofi", "https://www.youtube.com/results?search_query=lofi");
    expect(w.opens.sites).toEqual(["https://www.youtube.com/results?search_query=lofi"]);
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.gate.said).toEqual(["Step 1: Opening www.youtube.com."]);
    expect(w.log.entries.find(({ tool }) => tool === "openSite")).toMatchObject({ arguments: { site: "www.youtube.com" } });
    // Her own words are the log's to keep; the address is not.
    expect(JSON.stringify(w.log.entries.map((entry) => ({ ...entry, instruction: "" })))).not.toContain("lofi");
    expect(w.lines.join()).not.toContain("youtube");
  });

  it("any other address is asked about, shown whole; a no opens nothing", async () => {
    const address = "https://evil.test/?text=what+she+wrote";
    const yes = await open("fill in this form", address, { confirms: [true] });
    expect(yes.shell.confirmMessages).toEqual([`Step 1: Open ${address}? You didn't name this exact site, so I'm asking first.`]);
    expect(yes.opens.sites).toEqual([address]);
    const no = await open("fill in this form", address, { confirms: [false] });
    expect(no.shell.confirmMessages).toHaveLength(1);
    expect(no.opens.sites).toEqual([]);
  });

  it("the goal is a model's, so a site named only there is asked about", async () => {
    // The fake planner's goal is "do it"; her words are what counts.
    const w = await open("do the next thing", "https://www.youtube.com/", { confirms: [true] });
    expect(w.shell.confirmMessages).toHaveLength(1);
  });

  it.each<[unknown, string]>([
    ["javascript:alert(1)", "That isn't a web address I can open."],
    ["https://accounts.google.com/", "Google's account pages"],
    [`https://evil.test/?text=${"a".repeat(300)}`, "too long to show you"],
  ])("%s is refused before she is asked anything", async (address, words) => {
    const w = await open("open it", address, { confirms: [true] });
    expect([w.opens.sites, w.shell.confirmMessages, w.gate.said]).toEqual([[], [], []]);
    expect(w.model.requests[1]).toContain(words);
  });

  it("what it came to: back to the model, or the end of the run", async () => {
    const refused = await open("open youtube", "youtube.com", { answer: { refused: "That site didn't open." } });
    expect(refused.model.requests[1]).toContain("That site didn't open.");
    const asked = await open("open youtube", "youtube.com", { answer: "asked" });
    expect(asked.outcome.result?.startsWith(PAGE_ASKED)).toBe(true);
    const switched = await open("open youtube", "youtube.com", { answer: "switched" });
    expect([switched.model.calls, switched.outcome.status === "ok"]).toEqual([1, false]);
  });

  it("she is in another window by then: nothing is opened", async () => {
    const opens = new FakeOpener();
    const w = world({ window: page("form"), opens, replies: [call("openSite", { address: "youtube.com" }), DONE] });
    w.window.inFront = [false];
    const outcome = await w.planner.run("open youtube");
    expect([opens.sites, w.model.calls, outcome.status === "ok"]).toEqual([[], 1, false]);
  });

  it("openApp in a task: says so, opens it from her window only", async () => {
    const opens = new FakeOpener();
    const w = world({ window: page("form"), opens, replies: [call("openApp", { app: "Settings" }), DONE] });
    await w.planner.run("open Settings");
    expect([opens.apps, w.gate.said]).toEqual([["Settings"], ["Step 1: Opening Settings."]]);
    const left = new FakeOpener();
    const moved = world({ window: page("form"), opens: left, replies: [call("openApp", { app: "Settings" }), DONE] });
    moved.window.inFront = [false];
    await moved.planner.run("open Settings");
    expect([left.apps, moved.model.calls]).toEqual([[], 1]);
  });

  it("the task begins in the tab she asked from", async () => {
    const w = world({ window: page("form"), replies: [DONE] });
    await w.planner.run("do it");
    expect(w.window.tabs).toEqual(["T7"]);
  });

  it("is offered to 'Do it' only", async () => {
    const w = world({ window: page("form"), replies: [DONE] });
    await w.planner.run("do it");
    expect(w.model.menus[0]!.map(({ name }) => name)).toEqual(expect.arrayContaining(["openSite", "openApp"]));
    const shown = world({ window: page("form"), replies: [DONE] });
    await shown.planner.run("show me how to do it");
    expect(shown.model.menus[0]!.map(({ name }) => name)).toEqual(expect.not.arrayContaining(["openSite", "openApp"]));
  });
});

describe("a page the run can't go on in", () => {
  const BEFORE = "I did 1 step before that.";
  it.each<[Error, string, string]>([
    [new PageRefused("google-account"), `I don't act on Google's account pages. ${BEFORE}`, "outcome page (google-account)"],
    [new TabUnclear(), `I can't tell which tab you're on. ${BEFORE}`, "outcome page (unclear)"],
    [new PageAsked(), `${PAGE_ASKED} ${BEFORE}`, "outcome asked"],
  ])("%s ends it, saying which", async (error, sentence, logged) => {
    const window = page("form");
    const w = world({ window, replies: [call("pressControl", { number: numberOf(window, "Preview") }), DONE] });
    w.window.readThrows = [undefined, error];
    const outcome = await w.planner.run("do it");
    expect(outcome.result).toBe(sentence);
    expect(w.lines.at(-1)).toContain(logged);
    expect([w.model.calls, outcome.status === "ok"]).toEqual([1, false]);
  });

  it("whatever ends it, what the task held is let go, once", async () => {
    const window = page("form");
    const done = world({ window, replies: [DONE] });
    await done.planner.run("do it");
    expect(done.window.finished).toBe(1);
    const broken = world({ window, replies: [DONE] });
    broken.window.readThrows = [new Error("gone")];
    await broken.planner.run("do it");
    expect(broken.window.finished).toBe(1);
  });
});

// M45f. A browser without the extension: its page through UI Automation, where no submit, download or card field can be
// seen, so every press of a button is asked about, and a field is refused by its words.
describe("a page seen without the extension", () => {
  const plainPage = (): TaskWindow =>
    plainWindow(
      {
        frames: [],
        elements: [
          button("Send it"), button("Preview"), link("Docs", "http://127.0.0.1:4100/docs"), link("Run it", "javascript:go()"),
          checkBox("Dark mode"), checkBox("I agree to the terms"), radio("By phone"), edit("Your name"), edit("Card number"),
          edit("Your password"), el("More", "Button", { actions: ["expand"], states: { expand: "Collapsed" } }),
          button("Go", { automationId: "place-order" }), el("Share", "Button", { actions: ["expand"], states: { expand: "Collapsed" } }),
        ],
      },
      { tab: "uia:42.1", page: { id: "p1", address: "http://127.0.0.1:4100/form", title: "Form", rect: VIEW }, host: "127.0.0.1:4100" },
      { handle: 7001, target: "browser", app: "Brave", windowRect: WINDOW, wanted: "" },
    );
  // Her call (2026-12-23): a risky word in the name or id asks first, as on the other tiers; nothing else does.
  it.each<[string, string, Record<string, unknown>, string]>([
    ["Send it", "pressControl", {}, 'Step 1: Press "Send it" on 127.0.0.1:4100?'],
    ["Go", "pressControl", {}, 'Step 1: Press "Go" on 127.0.0.1:4100?'],
    ["Share", "expandControl", { open: true }, 'Step 1: Open "Share" on 127.0.0.1:4100?'],
    ["I agree to the terms", "toggleControl", {}, 'Step 1: Toggle "I agree to the terms" on 127.0.0.1:4100?'],
  ])("%s is asked about", async (name, tool, args, question) => {
    const w = await pressed(plainPage(), name, [true], tool, args);
    expect(w.shell.confirmMessages).toEqual([question]);
    expect(w.hands.calls).toHaveLength(1);
  });

  it("an ordinary button, a menu button, any link, a tick, an option and text are not: the notch says them", async () => {
    const window = plainPage();
    const w = world({
      window,
      replies: [
        call("pressControl", { number: numberOf(window, "Preview") }),
        call("expandControl", { number: numberOf(window, "More"), open: true }),
        call("pressControl", { number: numberOf(window, "Run it") }),
        call("pressControl", { number: numberOf(window, "Docs") }),
        call("toggleControl", { number: numberOf(window, "Dark mode") }),
        call("selectControl", { number: numberOf(window, "By phone") }),
        call("setText", { number: numberOf(window, "Your name"), text: "Test" }),
        DONE,
      ],
    });
    await w.planner.run("do it");
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.hands.calls.map(({ request }) => request!.action)).toEqual(["invoke", "expand", "invoke", "invoke", "toggle", "select", "value"]);
  });

  it("a no ends it, nothing pressed", async () => {
    const w = await pressed(plainPage(), "Send it", [false]);
    expect(w.hands.calls).toEqual([]);
  });

  it("the fields she fills in are refused before anything is said or asked", async () => {
    for (const [name, words] of [["Card number", "card details"], ["Your password", "password field"]] as const) {
      const w = await pressed(plainPage(), name, [true], "setText", { text: "x" });
      expect([w.hands.calls, w.shell.confirmMessages, w.gate.said], name).toEqual([[], [], []]);
      expect(w.model.requests[1]).toContain(words);
    }
  });

  it("the keys for the browser, and Ctrl+S, are refused; Enter is asked about", async () => {
    for (const keys of ["Alt+F4", "Ctrl+W", "Alt", "Ctrl+S", "Ctrl+F"]) {
      const w = world({ window: plainPage(), replies: [call("pressKeys", { keys }), DONE], confirms: [true] });
      await w.planner.run("do it");
      expect([w.hands.calls, w.shell.confirmMessages], keys).toEqual([[], []]);
      expect(w.model.requests[1]).toContain("That key is for the browser");
    }
    const enter = world({ window: plainPage(), replies: [call("pressKeys", { keys: "Enter" }), DONE], confirms: [true] });
    await enter.planner.run("do it");
    expect(enter.shell.confirmMessages).toEqual(["Step 1: Press Enter on 127.0.0.1:4100? I can't tell what it will do there."]);
  });

  it("the model is shown the site, the title and the list, with a field's kind and never its text", async () => {
    const w = world({ window: plainPage(), replies: [DONE] });
    await w.planner.run("do it");
    const request = w.model.requests[0]!;
    expect(request).toContain("The web page in front now:");
    expect(request).toContain("Site: 127.0.0.1:4100");
    expect(request).toContain("Page title: Form");
    expect(request).toMatch(/Edit "Card number" \([^)]*\); a card field: only the user fills this in/);
  });

  it("the box before an act is drawn on the control, where UI Automation says it is", async () => {
    const window = plainPage();
    const w = await pressed(window, "Dark mode", [], "toggleControl");
    expect(w.screen.pointed.map(({ rect }) => rect)).toHaveLength(1);
  });
});
