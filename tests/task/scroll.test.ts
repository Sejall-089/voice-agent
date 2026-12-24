// M45g: controls out of view are listed and scrolled to (scrollTo), and a task that goes round in circles is stopped.
// The out-of-view shapes are the measured ones: a browser menu taller than the screen keeps its last items below it,
// not marked off screen, with ScrollItem (W5, F12); a page's rows below the fold are marked off screen, with a rectangle
// below the page's, with ScrollItem (scripts/uia-scroll-recon.mjs, Chrome, Brave and Edge).
import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import { CdpTaskHands } from "../../src/core/browser/CdpTaskHands.ts";
import type { GateAnswer, JobGate, StepEntry } from "../../src/core/jobs/gate.ts";
import { NoopMemoryResolver } from "../../src/core/memory/NoopMemoryResolver.ts";
import { Planner } from "../../src/core/planner.ts";
import { handsFor, NO_HANDS, type ActOutcome, type TaskHands } from "../../src/core/task/act.ts";
import { GOING_ROUND, goesRound, readKey, stepKey, type PastStep } from "../../src/core/task/circles.ts";
import { MAX_OUT_OF_VIEW, taskWindow } from "../../src/core/task/controls.ts";
import type { TaskSetup } from "../../src/core/task/engine.ts";
import { TaskLock } from "../../src/core/task/lock.ts";
import { menuFor } from "../../src/core/task/menus.ts";
import { PressWaiter } from "../../src/core/task/press.ts";
import { buildTaskRequest, SCROLL_FIRST_WORDS, TASK_SYSTEM } from "../../src/core/task/request.ts";
import type { TaskControl, TaskElement, TaskModelReply, TaskWindow, TaskWindowRead } from "../../src/core/task/types.ts";
import { ACT_TOOLS } from "../../src/core/tools/task/act.ts";
import { KEY_TOOLS } from "../../src/core/tools/task/keys.ts";
import { pointToTool } from "../../src/core/tools/task/pointTo.ts";
import { ALREADY_IN_VIEW, scrollToTool } from "../../src/core/tools/task/scroll.ts";
import { SCROLL_FIRST } from "../../src/core/tools/task/shared.ts";
import { stopDownloads } from "../../src/core/web/downloads.ts";
import { plainWindow } from "../../src/core/web/plain.ts";
import { PLAIN_TAB, PlainPages } from "../../src/core/web/plainPages.ts";
import { PageWatch } from "../../src/core/web/watch.ts";
import { MockShell } from "../../src/main/shell/MockShell.ts";
import { WindowsTaskHands } from "../../src/main/task/WindowsTaskHands.ts";
import type { DoActResult } from "../../src/main/uia/WindowsElements.ts";
import { FakeLLM } from "../FakeLLM.ts";
import { FakeScreen } from "../FakeScreen.ts";
import { BRAVE, button, edit, el, FakePlainHost, OTHER_SITE, page, SITE, VIEW as PAGE_VIEW, WINDOW as BRAVE_WINDOW } from "../fakes/plain.ts";
import { call, FakeHands, FakePressFeed, FakeTaskModel, FakeTaskWindow, fixtureWindow } from "../fakes/task.ts";
import { FakeTab } from "../fakes/webAct.ts";
import { capture } from "../fakes/web.ts";
import { buildWebPage } from "../../src/core/web/page.ts";
import { webWindow } from "../../src/core/web/webControls.ts";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// Her R1 Notepad, with controls added beside it as a menu taller than the screen would have them.
const BASE = fixtureWindow("notepad", "Untitled - Notepad");
const RECT = BASE.windowRect;
const BELOW = RECT.y + RECT.height + 200;

function desktop(name: string, over: Partial<TaskElement> = {}): TaskElement {
  return {
    name,
    controlType: "MenuItem",
    automationId: "",
    rect: { x: RECT.x + 40, y: BELOW, width: 160, height: 30 },
    enabled: true,
    offscreen: false,
    focusable: true,
    actions: ["invoke", "scroll"],
    states: {},
    password: false,
    ...over,
  };
}

function withExtra(...extra: TaskElement[]): TaskWindowRead {
  return { ...BASE, elements: [...BASE.elements, ...extra] };
}

const named = (window: TaskWindow, name: string): TaskControl => window.controls.find((control) => control.name === name)!;

describe("the desktop's list: what is out of view (F12)", () => {
  it("is listed after what is in view, numbered on, and says where; what is in view is unchanged", () => {
    const before = taskWindow(BASE);
    const after = taskWindow(withExtra(desktop("Archive"), desktop("Help", { rect: { x: RECT.x + 40, y: RECT.y - 400, width: 160, height: 30 } })));
    expect(after.controls.slice(0, before.controls.length)).toEqual(before.controls);
    const settings = named(after, "Archive");
    expect(settings).toMatchObject({ number: before.controls.length + 1, position: "out of view, below", outOfView: "below", actions: ["invoke"] });
    expect(named(after, "Help")).toMatchObject({ number: before.controls.length + 2, position: "out of view, above", outOfView: "above" });
    // What is in view carries no mark.
    expect(before.controls.every((control) => control.outOfView === undefined)).toBe(true);
  });

  it("one inside another of its name is listed once, as in view", () => {
    const outer = desktop("Archive", { rect: { x: RECT.x + 40, y: BELOW, width: 300, height: 60 } });
    const inner = desktop("Archive", { rect: { x: RECT.x + 50, y: BELOW + 10, width: 100, height: 30 } });
    expect(taskWindow(withExtra(outer, inner)).controls.filter((control) => control.name === "Archive")).toHaveLength(1);
  });

  it("only if it can be scrolled into view, has a name and a real size; to the side is said so", () => {
    const window = taskWindow(withExtra(
      desktop("No scroll", { actions: ["invoke"] }),
      desktop("", {}),
      desktop("Flat", { rect: { x: RECT.x, y: BELOW, width: 0, height: 30 } }),
      desktop("Endless", { rect: { x: Number.NEGATIVE_INFINITY, y: BELOW, width: 10, height: 10 } }),
      desktop("Right", { rect: { x: RECT.x + RECT.width + 300, y: RECT.y + 50, width: 80, height: 30 } }),
    ));
    const away = window.controls.filter((control) => control.outOfView !== undefined).map((control) => control.name);
    expect(away).toEqual(["Right"]);
    expect(named(window, "Right").position).toBe("out of view, to the side");
  });

  it("not one marked off screen but still over the window: nothing says where it is", () => {
    const window = taskWindow(withExtra(desktop("Hidden", { offscreen: true, rect: { x: RECT.x + 40, y: RECT.y + 60, width: 100, height: 30 } })));
    expect(window.controls.some((control) => control.name === "Hidden")).toBe(false);
  });

  it("at most 50, the rest counted, and the request says so", () => {
    const many = Array.from({ length: MAX_OUT_OF_VIEW + 7 }, (_, i) => desktop(`Item ${i}`, { rect: { x: RECT.x + 40, y: BELOW + i * 40, width: 160, height: 30 } }));
    const window = taskWindow(withExtra(...many));
    expect(window.controls.filter((control) => control.outOfView !== undefined)).toHaveLength(MAX_OUT_OF_VIEW);
    expect(window.outOfViewNotListed).toBe(7);
    const request = buildTaskRequest({ instruction: "x", goal: "x", mode: "show", window, history: [], reask: false });
    expect(request).toContain("(7 more out of view are not listed)");
  });

  it("is shown to the model as something to scroll to first, and the prompt says how", () => {
    const window = taskWindow(withExtra(desktop("Archive")));
    const request = buildTaskRequest({ instruction: "x", goal: "x", mode: "show", window, history: [], reask: false });
    expect(request).toContain(`${named(window, "Archive").number}. MenuItem "Archive" (out of view, below); ${SCROLL_FIRST_WORDS}`);
    expect(TASK_SYSTEM).toContain("call scrollTo on it first, in either mode");
  });
});

describe("a page seen without the extension: what is out of view", () => {
  const off = (name: string, y: number, extra = {}): ReturnType<typeof el> =>
    button(name, { offscreen: true, actions: ["invoke", "scroll"], rect: { x: 40, y, width: 160, height: 16 }, ...extra });
  const from = { handle: BRAVE, target: "browser" as const, app: "Brave", windowRect: BRAVE_WINDOW, wanted: "" };
  const seen = { tab: "uia:42.1", page: page("p1", `${SITE}/long`), host: "127.0.0.1:4100" };
  const below = PAGE_VIEW.y + PAGE_VIEW.height + 100;

  it("a row below the fold is listed as such; another site's row is not, wherever it is", () => {
    const window = plainWindow(
      { frames: [null, `${OTHER_SITE}/pay`], elements: [button("Open item 1", { actions: ["invoke", "scroll"] }), off("Open the archive", below), off("Pay now", below, { frames: [0, 1] })] },
      seen,
      from,
    );
    expect(window.controls.map((control) => [control.name, control.position])).toEqual([
      ["Open item 1", expect.any(String)],
      ["Open the archive", "out of view, below"],
    ]);
    expect(named(window, "Open the archive").outOfView).toBe("below");
  });

  it("a field she fills in out of view says what it is, and where", () => {
    const window = plainWindow({ frames: [], elements: [edit("Card number", { offscreen: true, actions: ["value", "scroll"], rect: { x: 40, y: below, width: 160, height: 16 } })] }, seen, from);
    const request = buildTaskRequest({ instruction: "x", goal: "x", mode: "do", window, history: [], reask: false });
    expect(request).toContain('1. Edit "Card number" (out of view, below); a card field: only the user fills this in');
  });

  it("over 50, the ones her words name are kept first", () => {
    const rows = Array.from({ length: 60 }, (_, i) => off(i === 57 ? "Open the archive" : `Open item ${i}`, below + i * 20));
    const window = plainWindow({ frames: [], elements: rows }, seen, { ...from, wanted: "open the archive" });
    expect(window.controls).toHaveLength(MAX_OUT_OF_VIEW);
    expect(window.controls.some((control) => control.name === "Open the archive")).toBe(true);
    expect(window.outOfViewNotListed).toBe(10);
  });
});

// ---- The planner, with the tools ----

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

function world(options: { windows: (TaskWindowRead | TaskWindow)[]; replies: TaskModelReply[]; mode?: "show" | "do"; confirms?: boolean[]; scrolls?: ActOutcome[] }) {
  const shell = new MockShell({ context: { selectedText: null, activeApp: null, activeWindowTitle: null }, confirms: options.confirms ?? [] });
  const screen = new FakeScreen();
  const model = new FakeTaskModel(options.replies);
  const hands = new FakeHands([], [], options.scrolls ?? []);
  const window = new FakeTaskWindow(options.windows);
  const lines: string[] = [];
  const gate = new OpenGate();
  const setup: TaskSetup = {
    model,
    window,
    tools: [pointToTool, scrollToTool, ...ACT_TOOLS, ...KEY_TOOLS],
    facts: () => Promise.resolve({ pointing: true, english: true, browser: "none", tab: null, ownInFront: false }),
    lock: new TaskLock(),
    log: (line) => lines.push(line),
    presses: new PressWaiter(new FakePressFeed(), (then, ms) => {
      const timer = setTimeout(then, ms);
      return () => clearTimeout(timer);
    }),
    hands,
  };
  const planner = new Planner(
    new FakeLLM({ kind: "task", goal: "do it", mode: options.mode ?? "do" }), shell, [], new NoopMemoryResolver(), new InMemoryActionLog(),
    undefined, undefined, undefined, undefined, undefined, undefined, screen, undefined, undefined,
    () => Promise.resolve(), undefined, undefined, gate, undefined, () => Date.now(), undefined, undefined, undefined, setup,
  );
  return { shell, screen, model, hands, lines, gate, planner, window };
}
const DONE = call("done", { summary: "Done." });

describe("scrollTo", () => {
  const read = withExtra(desktop("Archive"), desktop("Delete everything"));
  const listed = taskWindow(read);
  const number = (name: string): number => named(listed, name).number;

  it("is offered in Show me as well as Do it, never confirmed", () => {
    expect(menuFor("show", [pointToTool, scrollToTool, ...ACT_TOOLS]).map((tool) => tool.name)).toEqual(["pointTo", "scrollTo", "done", "cannot"]);
    expect(menuFor("do", [pointToTool, scrollToTool, ...ACT_TOOLS]).map((tool) => tool.name).slice(0, 3)).toEqual(["pointTo", "scrollTo", "pressControl"]);
    expect(scrollToTool.risk).toBe("caution");
  });

  it.each(["show", "do"] as const)("in %s mode: the hands scroll the control, the notch says so, and the next round is told it worked", async (mode) => {
    const w = world({ mode, windows: [read], replies: [call("scrollTo", { number: number("Archive") }), DONE] });
    await w.planner.run("open settings");
    expect(w.hands.calls.map(({ kind, control }) => [kind, control?.name])).toEqual([["scroll", "Archive"]]);
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.gate.said).toContain('Step 1: Scrolling to "Archive".');
    expect(w.model.requests[1]).toContain('1. scrollTo on "Archive": it worked.');
  });

  it("a page read over CDP: its control out of view is scrolled by the page's hands", async () => {
    const page = webWindow(buildWebPage(capture("long"), "www.example.com"), {
      handle: 4242, target: "browser", app: "Chrome", windowRect: { x: 0, y: 0, width: 1100, height: 820 }, wanted: "open the archive",
    });
    const archive = named(page, "Open the archive");
    expect(archive.web?.outOfView).toBe("below");
    const w = world({ windows: [page], replies: [call("scrollTo", { number: archive.number }), DONE] });
    await w.planner.run("x");
    expect(w.hands.calls.map(({ kind, loaderId }) => [kind, loaderId])).toEqual([["scroll", page.web!.loaderId]]);
  });

  it("the window changed before the scroll: nothing is done, and the run ends as switched", async () => {
    const w = world({ windows: [read], replies: [call("scrollTo", { number: number("Archive") }), DONE] });
    w.window.inFront = [false];
    const outcome = await w.planner.run("x");
    expect(w.hands.calls).toEqual([]);
    expect(outcome.result).toContain("switched");
  });

  it("a control already in view is not scrolled; the model is told", async () => {
    const w = world({ windows: [read], replies: [call("scrollTo", { number: 12 }), DONE] });
    await w.planner.run("x");
    expect(w.hands.calls).toEqual([]);
    expect(w.model.requests[1]).toContain(ALREADY_IN_VIEW);
  });

  it("what the hands refuse goes back in fixed words", async () => {
    const w = world({ windows: [read], scrolls: ["none"], replies: [call("scrollTo", { number: number("Archive") }), DONE] });
    await w.planner.run("x");
    expect(w.model.requests[1]).toContain("That control isn't there any more.");
  });

  it("not in her app's own windows, a terminal or the like", async () => {
    const w = world({ windows: [{ ...read, target: "terminal" }], replies: [call("scrollTo", { number: number("Archive") }), DONE] });
    await w.planner.run("x");
    expect(w.hands.calls).toEqual([]);
  });

  it("a control out of view is not pointed at, pressed or asked about until it is scrolled to", async () => {
    const w = world({
      windows: [read],
      confirms: [true],
      replies: [
        call("pointTo", { number: number("Archive") }),
        call("pressControl", { number: number("Delete everything") }),
        call("cannot", { reason: "x" }),
      ],
    });
    await w.planner.run("x");
    expect(w.screen.pointed).toEqual([]);
    // Refused before any line in the notch (F10).
    expect(w.gate.said).toEqual([]);
    expect(w.shell.confirmMessages).toEqual([]);
    expect(w.hands.calls).toEqual([]);
    expect(w.model.requests[1]).toContain(SCROLL_FIRST);
    expect(w.model.requests[2]).toContain(SCROLL_FIRST);
  });

  it("then, read in view, it is pressed as usual", async () => {
    const inView = withExtra(desktop("Archive", { rect: { x: RECT.x + 40, y: RECT.y + 300, width: 160, height: 30 } }));
    const w = world({
      windows: [read, inView],
      replies: [call("scrollTo", { number: number("Archive") }), call("pressControl", { number: named(taskWindow(inView), "Archive").number }), DONE],
    });
    await w.planner.run("x");
    expect(w.hands.calls.map(({ kind }) => kind)).toEqual(["scroll", "act"]);
  });
});

// M45 R5: she saw steps 1, 3 and 4; the second was a scroll.
describe("a scroll has the number of the step it is for", () => {
  it("so the numbers she sees have no gap; it still counts towards the 15", async () => {
    const read = withExtra(desktop("Archive"));
    const number = named(taskWindow(read), "Archive").number;
    const w = world({ windows: [read], replies: [call("pressControl", { number: 12 }), call("scrollTo", { number }), call("pressControl", { number: 11 }), call("pressControl", { number: 10 }), DONE] });
    const outcome = await w.planner.run("x");
    expect(outcome.result).toBe("Done.");
    expect(w.screen.pointed.map(({ label }) => label.split(":")[0])).toEqual(["Step 1", "Step 2", "Step 3"]);
    expect(w.gate.said.map((line) => line.split(":")[0])).toEqual(["Step 1", "Step 2", "Step 2", "Step 3"]);

    const only = Array.from({ length: 16 }, () => call("scrollTo", { number }));
    const reads = only.map((_, i) => ({ ...read, title: `Untitled ${i} - Notepad` }));
    const many = world({ windows: reads, replies: only });
    await many.planner.run("x");
    expect(many.hands.calls).toHaveLength(15);
    expect(many.lines.at(-1)).toContain("outcome bound");
  });
});

describe("whose hands scroll", () => {
  it("each surface's own, and none says it can't", async () => {
    const said: string[] = [];
    const named = (who: string): TaskHands => ({ ...NO_HANDS, scroll: async () => { said.push(who); return "ok"; } });
    const hands = handsFor(named("web"), named("desktop"), named("plain"));
    const control = named as never;
    await hands.scroll!({ handle: 1, windowRect: RECT }, control);
    await hands.scroll!({ handle: 1, windowRect: RECT, plain: { host: "h", page: "p", notListed: 0, framesNotRead: 0 } }, control);
    await hands.scroll!({ handle: 1, windowRect: RECT, web: { host: "h", loaderId: "L", outline: [], notListed: { inView: 0, outOfView: 0, unnamed: 0 }, framesNotRead: 0 } }, control);
    expect(said).toEqual(["desktop", "plain", "web"]);
    // M45 R1: asked of its own surface; one that can't say never calls a control gone.
    const away: TaskHands = { ...NO_HANDS, stillThere: async () => false };
    expect(await handsFor(NO_HANDS, away).stillThere!({ handle: 1, windowRect: RECT }, control)).toBe(false);
    expect(await handsFor(away, NO_HANDS).stillThere!({ handle: 1, windowRect: RECT }, control)).toBe(true);
    // M45 F7: and what is told when the act is sent reaches it.
    let told = 0;
    const telling = handsFor({ ...NO_HANDS, act: async (_window, _control, _request, sent) => (sent?.(), "ok") }, NO_HANDS);
    await telling.act({ handle: 1, windowRect: RECT, web: { host: "h", loaderId: "L", outline: [], notListed: { inView: 0, outOfView: 0, unnamed: 0 }, framesNotRead: 0 } }, control, { action: "invoke" }, () => void (told += 1));
    expect(told).toBe(1);
    expect(await handsFor(NO_HANDS, NO_HANDS).scroll!({ handle: 1, windowRect: RECT }, control)).toBe("unavailable");
  });
});

// ---- The hands ----

describe("the desktop's hands scroll what FIND finds again, exactly once", () => {
  it("M45 R1: look for a control she is shown the same way, and act on nothing", async () => {
    const { hands, done } = hosts({ foreground: 4242, found: [found] });
    const window = { handle: 4242, windowRect: RECT };
    expect(await hands.stillThere(window, settings)).toBe(true);
    expect(await hosts({ foreground: 4242, found: [] }).hands.stillThere(window, settings)).toBe(false);
    expect(done).toEqual([]);
  });

  const settings = named(taskWindow(withExtra(desktop("Archive"))), "Archive");
  const found = { name: "Archive", controlType: "MenuItem", automationId: "", rect: settings.rect, enabled: true, password: false, readOnly: null, actions: ["invoke", "scroll"] };

  function hosts(reply: { foreground: number; found: (typeof found)[] }) {
    const done: { index: number; action: string }[] = [];
    const reader = {
      findForAct: async () => {
        await sleep(2);
        return { foreground: reply.foreground, windowRect: RECT, found: reply.found };
      },
      doAct: async (index: number, request: { action: string }): Promise<DoActResult> => {
        await sleep(2);
        done.push({ index, action: request.action });
        return "ok";
      },
      focusIn: async () => ({ foreground: 4242, inside: true, password: false, element: null }),
    };
    const typist = { typeInto: async () => ({ kind: "ok" as const }), pressCombo: async () => ({ kind: "ok" as const }) };
    return { hands: new WindowsTaskHands(reader as never, typist as never), done };
  }

  it("found once: ScrollItem on it", async () => {
    const { hands, done } = hosts({ foreground: 4242, found: [{ ...found, name: "Other" }, found] });
    expect(await hands.scroll({ handle: 4242, windowRect: RECT }, settings)).toBe("ok");
    expect(done).toEqual([{ index: 1, action: "scroll" }]);
  });

  it("not found once, not in front, or with no ScrollItem: nothing done", async () => {
    for (const [reply, why] of [
      [{ foreground: 4242, found: [found, found] }, "several"],
      [{ foreground: 77, found: [found] }, "not-front"],
      [{ foreground: 4242, found: [{ ...found, actions: ["invoke"] }] }, "unsupported"],
    ] as const) {
      const { hands, done } = hosts(reply as never);
      expect(await hands.scroll({ handle: 4242, windowRect: RECT }, settings)).toBe(why);
      expect(done).toEqual([]);
    }
  });
});

describe("the page's hands without the extension", () => {
  const below = PAGE_VIEW.y + PAGE_VIEW.height + 100;
  async function started(extra: ReturnType<typeof el>[] = []) {
    const host = new FakePlainHost({
      frames: [],
      elements: [
        button("Open item 1", { actions: ["invoke", "scroll"] }),
        button("Open the archive", { offscreen: true, actions: ["invoke", "scroll"], rect: { x: 40, y: below, width: 160, height: 16 } }),
        edit("Secret", { password: true, offscreen: true, actions: ["value", "scroll"], rect: { x: 40, y: below + 40, width: 160, height: 16 } }),
        ...extra,
      ],
    });
    const pages = new PlainPages(host);
    pages.start(`${PLAIN_TAB}42.1`);
    const window = (await pages.read(BRAVE, BRAVE, { app: "Brave", wanted: "", program: "brave" }))!;
    const at = { handle: window.handle, windowRect: window.windowRect, plain: window.plain! };
    return { host, pages, window, at };
  }

  it("scrolls among the controls off screen, by place in what it found; an act looks on screen only", async () => {
    const { host, pages, window, at } = await started();
    expect(await pages.hands.scroll!(at, named(window, "Open the archive"))).toBe("ok");
    expect(host.done).toEqual([{ what: "act", detail: "scroll Open the archive" }]);
    expect(await pages.hands.act(at, named(window, "Open item 1"), { action: "invoke" })).toBe("ok");
    expect(host.finds).toEqual([true, false]);
  });

  it("may bring a field she fills in into view: it sets nothing", async () => {
    const { host, pages, window, at } = await started();
    expect(await pages.hands.scroll!(at, named(window, "Secret"))).toBe("ok");
    expect(host.done.map(({ detail }) => detail)).toEqual(["scroll Secret"]);
  });

  it("an element that can't be scrolled is refused", async () => {
    const { host, pages, window, at } = await started();
    const archive = named(window, "Open the archive");
    host.pages.get("p1")!.elements[1]!.actions = ["invoke"];
    expect(await pages.hands.scroll!(at, archive)).toBe("unsupported");
    expect(host.done).toEqual([]);
  });

  it("a scroll is not an act: a tab that opens after it is not taken as the task's", async () => {
    const { host, pages, window, at } = await started();
    await pages.hands.scroll!(at, named(window, "Open the archive"));
    host.current = { ...host.current, tabs: [{ id: "42.1", selected: false }, { id: "42.2", selected: false }, { id: "42.9", selected: true }] };
    await expect(pages.read(BRAVE, BRAVE, { app: "Brave", wanted: "", program: "brave" })).rejects.toThrow();
  });
});

describe("the CDP hands scroll the same node in the same document", () => {
  async function scroll(tab: FakeTab, control: TaskControl, inFront = true): Promise<ActOutcome> {
    const watch = await PageWatch.start(tab);
    const hands = new CdpTaskHands({
      cdp: tab, watch, downloads: await stopDownloads(tab), inFront: async () => inFront,
      pageRect: async () => null, sleep: async () => sleep(1), now: () => 0,
    });
    return await hands.scroll(tab.window(), control);
  }

  it("into view, with no click and no key", async () => {
    const tab = new FakeTab("long");
    const control = tab.control("Open the archive");
    expect(await scroll(tab, control)).toBe("ok");
    expect(tab.sent.map(({ method }) => method)).toContain("DOM.scrollIntoViewIfNeeded");
    expect(tab.inputs()).toEqual([]);
  });

  it("not in another document, or while her window is not in front", async () => {
    const moved = new FakeTab("long");
    const control = moved.control("Open the archive");
    moved.goElsewhere();
    expect(await scroll(moved, control)).toBe("page-changed");
    const behind = new FakeTab("long");
    expect(await scroll(behind, behind.control("Open the archive"), false)).toBe("not-front");
    expect(behind.sent.some(({ method }) => method === "DOM.scrollIntoViewIfNeeded")).toBe(false);
  });
});

// ---- Going round ----

describe("going round in circles: the rules", () => {
  const step = (key: string, read = "r"): PastStep => ({ key, read });
  const run = (...keys: string[]): boolean => goesRound(keys.slice(0, -1).map((key) => step(key)), step(keys.at(-1)!));

  it("the same step a third time on the same read", () => {
    expect(goesRound([step("A"), step("A")], step("A"))).toBe(true);
    expect(goesRound([step("A")], step("A"))).toBe(false);
    // The read changed in between: whatever it did, it did something.
    expect(goesRound([step("A", "1"), step("A", "2")], step("A", "3"))).toBe(false);
    expect(goesRound([step("A", "1"), step("A", "2")], step("A", "1"))).toBe(false);
  });

  it("two steps in turn, a step repeated at once counted once (F12's menu and address bar)", () => {
    expect(run("A", "B", "A", "B")).toBe(true);
    expect(goesRound(["M", "A", "A", "M"].map((key, i) => step(key, String(i))), step("A", "9"))).toBe(true);
    expect(run("A", "B", "A")).toBe(false);
    expect(run("A", "A", "B", "B")).toBe(false);
    expect(run("A", "B", "C", "A", "B")).toBe(false);
    expect(run("A", "B", "C", "B", "C")).toBe(true);
  });

  // M45 R4: View, Word wrap (she opened File, so it closed), View, and Word wrap was never pointed at again.
  it("a step she never took is left out of two in turn, and still counts as the same step on the same read", () => {
    const gone = (key: string, read = "r"): PastStep => ({ key, read, gone: true });
    expect(goesRound([step("V"), gone("W"), step("V")], step("W"))).toBe(false);
    expect(goesRound([step("V"), step("W"), step("V")], step("W"))).toBe(true);
    // The same mistake twice more: View a third time on the same bar is where it ends.
    expect(goesRound([step("V"), gone("W", "open"), step("V"), gone("W", "open")], step("V"))).toBe(true);
    // A control that goes each time by itself.
    expect(goesRound([gone("W"), gone("W")], step("W"))).toBe(true);
  });

  it("a control is the same by where it is, its type, name and id; a step with no control by its tool and input", () => {
    const window = taskWindow(BASE);
    const view = window.controls[11]!;
    expect(stepKey(window, "pointTo", view, { number: 12 })).toBe(stepKey(window, "pressControl", view, { number: 12 }));
    expect(stepKey({ ...window, handle: 9 }, "pressControl", view, {})).not.toBe(stepKey(window, "pressControl", view, {}));
    expect(stepKey(window, "pressControl", { ...view, automationId: "x" }, {})).not.toBe(stepKey(window, "pressControl", view, {}));
    expect(stepKey(window, "typeText", null, { text: "a" })).not.toBe(stepKey(window, "typeText", null, { text: "b" }));
  });

  it("a read differs by anything shown, or where a control is", () => {
    const window = taskWindow(BASE);
    const changed = (over: Partial<TaskControl>): TaskWindow => ({ ...window, controls: window.controls.map((c, i) => (i === 3 ? { ...c, ...over } : c)) });
    expect(readKey(taskWindow(BASE))).toBe(readKey(window));
    for (const over of [{ toggled: "on" as const }, { expanded: true }, { selected: true }, { enabled: false }, { name: "Other" }, { rect: { x: 1, y: 2, width: 3, height: 4 } }]) {
      expect(readKey(changed(over))).not.toBe(readKey(window));
    }
    expect(readKey({ ...window, title: "Other" })).not.toBe(readKey(window));
  });
});

describe("going round in circles: the run", () => {
  it("the same control a third time on an unchanged window is not run, and she is told", async () => {
    const w = world({ windows: [BASE], replies: Array.from({ length: 5 }, () => call("pressControl", { number: 12 })) });
    const outcome = await w.planner.run("x");
    expect(w.hands.calls).toHaveLength(2);
    expect(outcome.result).toBe(`${GOING_ROUND} I did 2 steps before that.`);
    expect(w.lines.at(-1)).toContain("outcome circles");
  });

  it("not when the window changed between", async () => {
    const reads = [0, 1, 2].map((i) => ({ ...BASE, title: `Untitled ${i} - Notepad` }));
    const w = world({ windows: reads, replies: [...Array.from({ length: 3 }, () => call("pressControl", { number: 12 })), DONE] });
    await w.planner.run("x");
    expect(w.hands.calls).toHaveLength(3);
  });

  it("two controls in turn: the fourth is not run", async () => {
    const w = world({ windows: [BASE], replies: [10, 11, 10, 11, 10].map((number) => call("pressControl", { number })) });
    const outcome = await w.planner.run("x");
    expect(w.hands.calls).toHaveLength(3);
    expect(outcome.result).toBe(`${GOING_ROUND} I did 3 steps before that.`);
  });

  it("in Show me too", async () => {
    const read = withExtra(desktop("Archive"));
    const number = named(taskWindow(read), "Archive").number;
    const w = world({ mode: "show", windows: [read], replies: Array.from({ length: 4 }, () => call("scrollTo", { number })) });
    const outcome = await w.planner.run("x");
    expect(w.hands.calls).toHaveLength(2);
    expect(outcome.result).toContain(GOING_ROUND);
  });
});
