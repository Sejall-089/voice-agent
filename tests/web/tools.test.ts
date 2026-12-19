// M45c: the do tools on a web page, through the REAL planner and its runStep. The page's list is the engine's own, from
// the captures; the hands are the fake that records what reached them. What is asserted is what she is shown and asked,
// and that nothing she did not approve, and nothing refused, gets as far as the hands.
import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import type { GateAnswer, JobGate, StepEntry } from "../../src/core/jobs/gate.ts";
import { NoopMemoryResolver } from "../../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../../src/core/planner.ts";
import type { ActOutcome, KeysOutcome } from "../../src/core/task/act.ts";
import { PAGE_ASKED, type TaskSetup } from "../../src/core/task/engine.ts";
import { TaskLock } from "../../src/core/task/lock.ts";
import { PressWaiter } from "../../src/core/task/press.ts";
import type { TaskModelReply, TaskWindow } from "../../src/core/task/types.ts";
import { ACT_TOOLS } from "../../src/core/tools/task/act.ts";
import { KEY_TOOLS } from "../../src/core/tools/task/keys.ts";
import { pointToTool } from "../../src/core/tools/task/pointTo.ts";
import { buildWebPage } from "../../src/core/web/page.ts";
import { webWindow } from "../../src/core/web/webControls.ts";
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

function page(name: CaptureName, host = "www.example.com"): TaskWindow {
  return webWindow(buildWebPage(capture(name), host), {
    handle: 4242, target: "browser", app: "Chrome", windowRect: { x: 0, y: 0, width: 1100, height: 820 }, wanted: "",
  });
}
const numberOf = (window: TaskWindow, name: string): number => window.controls.find((control) => control.name.startsWith(name))!.number;

function world(options: {
  window: TaskWindow;
  replies: TaskModelReply[];
  acts?: ActOutcome[];
  keys?: KeysOutcome[];
  confirms?: boolean[];
}) {
  const shell = new MockShell({
    context: { selectedText: null, activeApp: null, activeWindowTitle: null }, confirms: options.confirms ?? [],
  });
  const log = new InMemoryActionLog();
  const screen = new FakeScreen();
  const model = new FakeTaskModel(options.replies);
  const hands = new FakeHands(options.acts, options.keys);
  const lines: string[] = [];
  const gate = new OpenGate();
  const setup: TaskSetup = {
    model,
    window: new FakeTaskWindow([options.window]),
    tools: [pointToTool, ...ACT_TOOLS, ...KEY_TOOLS],
    facts: () => Promise.resolve({ pointing: true, english: true, browserInFront: false, ownInFront: false }),
    lock: new TaskLock(),
    log: (line) => lines.push(line),
    presses: new PressWaiter(new FakePressFeed(), (then, ms) => {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    }),
    hands,
  };
  const planner = new Planner(
    new FakeLLM({ kind: "task", goal: "do it", mode: "do" }), shell, [], new NoopMemoryResolver(), log,
    undefined, undefined, undefined, undefined, undefined, undefined, screen, undefined, undefined,
    () => Promise.resolve(), undefined, undefined, gate, undefined, () => Date.now(), undefined, undefined, undefined, setup,
  );
  return { shell, log, screen, model, hands, lines, gate, planner };
}
const DONE = call("done", { summary: "Done." });

async function pressed(window: TaskWindow, name: string, confirms: boolean[] = [true], tool = "pressControl", args = {}) {
  const w = world({ window, replies: [call(tool, { number: numberOf(window, name), ...args }), DONE], confirms });
  await w.planner.run("do it");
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

  it("pointing at something in a page, until a page's boxes can be put on the screen", async () => {
    const w = await pressed(page("form"), "Preview", [], "pointTo", { why: "x", say: "Click it." });
    expect(w.screen.pointed).toEqual([]);
    expect(w.model.requests[1]).toContain("I can't point at that in the page");
  });

  it("a key that is for the browser, not the page", async () => {
    for (const keys of ["Alt+F4", "Ctrl+W", "Ctrl+Q", "Alt"]) {
      const w = world({ window: page("form"), replies: [call("pressKeys", { keys }), DONE], confirms: [true] });
      await w.planner.run("do it");
      expect([w.hands.calls, w.shell.confirmMessages, w.gate.said], keys).toEqual([[], [], []]);
      expect(w.model.requests[1]).toContain("That key is for the browser");
    }
  });
});

describe("keys and typing", () => {
  it("Enter and Ctrl+C are confirmed, naming the site; Tab is not", async () => {
    const window = page("form");
    const w = world({
      window, confirms: [true, true],
      replies: [call("pressKeys", { keys: "Enter" }), call("pressKeys", { keys: "Ctrl+C" }), call("pressKeys", { keys: "Tab" }), call("typeText", { text: "hello" }), DONE],
    });
    await w.planner.run("do it");
    expect(w.shell.confirmMessages).toEqual(["Step 1: Press Enter on www.example.com?", "Step 2: Press Ctrl+C on www.example.com?"]);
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
