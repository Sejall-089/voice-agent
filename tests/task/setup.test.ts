// M44e-3. What main builds to run tasks (src/main/task/taskSetup.ts, which imports no electron) and which model it
// gets (core/llm/factory.ts). The rules live in core and are tested there; this checks the adapters hand them the
// right things: the window's title from TASKENUM, a screenshot only with "Let it see my screen" on, the browser fact,
// the hand-back's log line with no name in it.
import { describe, expect, it } from "vitest";
import { taskModelFor } from "../../src/core/llm/factory.ts";
import { AnthropicLLMClient } from "../../src/core/llm/anthropic.ts";
import { OpenAILLMClient } from "../../src/core/llm/openai.ts";
import { createTaskSetup, type TaskSetupDeps } from "../../src/main/task/taskSetup.ts";
import type { TargetFacts } from "../../src/core/task/targets.ts";
import type { TaskWindow } from "../../src/core/task/types.ts";
import { CHROME, FakeChrome, SCALE } from "../fakes/webBrowser.ts";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";

const delay = (ms = 2): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const HER = 100;
const ISLAND = 900;

const notepad: TargetFacts = {
  className: "Notepad",
  processName: "notepad",
  image: "C:\\Windows\\notepad.exe",
  pid: 10,
  integrity: 8192,
  ownIntegrity: 8192,
};

function deps(over: Partial<TaskSetupDeps> = {}) {
  const lines: string[] = [];
  let front = ISLAND;
  let shots = 0;
  const stepped: string[] = [];
  const d: TaskSetupDeps = {
    model: { nextTaskStep: () => Promise.reject(new Error("not asked here")) },
    elements: {
      taskFront: async () => {
        await delay();
        return { handle: front, rootOwner: front };
      },
      windowRect: async () => ({ x: 0, y: 0, width: 800, height: 600 }),
      readTaskWindow: async () => {
        await delay();
        return { windowTitle: "notes.txt - Notepad", windowClass: "Notepad", windowRect: { x: 0, y: 0, width: 800, height: 600 }, elements: [] };
      },
      targetFacts: async () => notepad,
      webLook: () => Promise.reject(new Error("not here")),
      webRead: () => Promise.reject(new Error("not here")),
      webFind: () => Promise.reject(new Error("not here")),
      webFocus: () => Promise.reject(new Error("not here")),
      readBack: () => Promise.reject(new Error("not here")),
      findForAct: () => Promise.reject(new Error("not here")),
      doAct: () => Promise.reject(new Error("not here")),
      focusIn: () => Promise.reject(new Error("not here")),
      openWindows: async () => [],
      pageRect: async () => null,
    },
    injector: {
      handBack: async (target) => {
        await delay();
        front = target;
        return "sent";
      },
      typeInto: () => Promise.reject(new Error("not here")),
      pressCombo: () => Promise.reject(new Error("not here")),
      bringForward: () => Promise.reject(new Error("not here")),
    },
    agentBrowser: null,
    links: { forProcess: () => [], usable: () => [] },
    toDip: (rect) => rect,
    snapshot: () => HER,
    ownInFront: () => false,
    ownWindows: () => [ISLAND],
    stepAside: () => stepped.push("island"),
    presses: { ready: () => Promise.resolve(), subscribe: () => () => undefined },
    english: () => true,
    screenshot: async () => {
      shots += 1;
      return { bytes: new Uint8Array(1), mime: "image/png" } as unknown as Screenshot;
    },
    seeScreen: () => false,
    overSpend: () => false,
    log: (line) => lines.push(line),
    ownPid: 4242,
    ...over,
  };
  return { d, lines, stepped, shots: () => shots };
}

describe("taskModelFor", () => {
  it("the OpenAI chat client runs a task's rounds; another provider has none", () => {
    const openai = new OpenAILLMClient("k");
    expect(taskModelFor(openai)).toBe(openai);
    expect(taskModelFor(new AnthropicLLMClient("k"))).toBeNull();
  });
});

describe("createTaskSetup", () => {
  it("round 1 steps the island aside, hands the keyboard back, and reads the window's title from TASKENUM", async () => {
    const { d, lines, stepped } = deps();
    const setup = createTaskSetup(d);
    setup.window.start?.("do");
    const read = await setup.window.read();
    expect(stepped).toEqual(["island"]);
    expect(read).toMatchObject({ handle: HER, title: "notes.txt - Notepad", app: "Notepad", target: "ordinary" });
    // The log says what the host did, never a name or a title.
    expect(lines).toContain("[task] hand-back sent");
    expect(lines.join("\n")).not.toContain("notes.txt");
  });

  it("a screenshot only while 'Let it see my screen' is on", async () => {
    const off = deps();
    expect(await createTaskSetup(off.d).screenshot?.()).toBeNull();
    expect(off.shots()).toBe(0);
    const on = deps({ seeScreen: () => true });
    expect(await createTaskSetup(on.d).screenshot?.()).not.toBeNull();
    expect(on.shots()).toBe(1);
  });

  it("the facts: Pointing on, English from the language, a browser from the window in front", async () => {
    const plain = createTaskSetup(deps().d);
    expect(await plain.facts()).toEqual({ pointing: true, english: true, browser: "none", tab: null, ownInFront: false });
    const browser = deps();
    browser.d.elements.targetFacts = async () => ({ ...notepad, processName: "brave", className: "Chrome_WidgetWin_1" });
    browser.d.english = () => false;
    expect(await createTaskSetup(browser.d).facts()).toEqual({ pointing: true, english: false, browser: "unreached", tab: null, ownInFront: false });
    // A front that cannot be read is not a browser: the facts never fail a task's start.
    const broken = deps();
    broken.d.elements.targetFacts = () => Promise.reject(new Error("host gone"));
    expect((await createTaskSetup(broken.d).facts()).browser).toBe("none");
  });

  // M45f.
  it("a browser with no extension and no agent's Chrome is looked at through UI Automation; one not measured is not", async () => {
    const brave = deps();
    brave.d.elements.targetFacts = async () => ({ ...notepad, processName: "brave", className: "Chrome_WidgetWin_1" });
    brave.d.elements.webLook = async () => ({
      foreground: HER, windowRect: { x: 0, y: 0, width: 800, height: 600 }, name: "Test page - Brave",
      tabs: [{ id: "42.1", selected: true }], pages: [{ id: "p1", address: "http://127.0.0.1:4100/form", title: "Test page", rect: { x: 0, y: 80, width: 800, height: 520 } }], asking: false,
    });
    expect(await createTaskSetup(brave.d).facts()).toMatchObject({ browser: "plain", tab: "uia:42.1" });
    const firefox = deps();
    firefox.d.elements.targetFacts = async () => ({ ...notepad, processName: "firefox", className: "MozillaWindowClass" });
    firefox.d.elements.webLook = brave.d.elements.webLook;
    expect(await createTaskSetup(firefox.d).facts()).toMatchObject({ browser: "unreached", tab: null });
  });

  // M45d.
  it("with the agent's Chrome in front: which page, which tab, and the page's own hands", async () => {
    const chrome = new FakeChrome();
    chrome.window(HER);
    const tab = chrome.tab(HER, "form");
    const { d } = deps({ agentBrowser: () => chrome.connect(), toDip: (rect) => ({ x: rect.x / SCALE, y: rect.y / SCALE, width: rect.width / SCALE, height: rect.height / SCALE }) });
    d.elements.openWindows = async () => chrome.list();
    d.elements.targetFacts = async () => ({ ...notepad, pid: chrome.pid, processName: "chrome", image: CHROME, className: "Chrome_WidgetWin_1" });
    const setup = createTaskSetup(d);
    expect(await setup.facts()).toEqual({ pointing: true, english: true, browser: "page", tab: tab.id, site: "www.example.com", ownInFront: false });
    setup.window.start?.("do", { tab: tab.id, wanted: "" });
    const window = (await setup.window.read()) as TaskWindow;
    const send = window.controls.find(({ name }) => name === "Preview")!;
    expect(await setup.hands!.act(window, send, { action: "invoke" })).toBe("ok");
    expect(tab.page.clicks()).toBe(1);
    // Her window is no longer in front: the page's hands ask the same question the engine does.
    d.elements.taskFront = async () => ({ handle: 5, rootOwner: 5 });
    expect(await setup.hands!.act(window, send, { action: "invoke" })).toBe("not-front");
    expect(tab.page.clicks()).toBe(1);
    await setup.window.finish?.();
    expect(chrome.open).toBe(0);
    // Windows' hands for anything else.
    const { web, ...desktop } = window;
    expect(web).toBeDefined();
    await expect(setup.hands!.act(desktop, send, { action: "invoke" })).resolves.not.toBe("ok");
    expect(tab.page.clicks()).toBe(1);
  });

  it("passes on whether the Voice Agent window was in front at the hotkey (M44 F11)", async () => {
    expect((await createTaskSetup(deps({ ownInFront: () => true }).d).facts()).ownInFront).toBe(true);
    expect((await createTaskSetup(deps().d).facts()).ownInFront).toBe(false);
  });

  it("offers pointTo, scrollTo, the five act tools, the two key tools and the two that open something, and has hands and presses", () => {
    const setup = createTaskSetup(deps().d);
    expect(setup.tools.map((tool) => tool.name)).toEqual([
      "pointTo",
      "scrollTo",
      "pressControl",
      "toggleControl",
      "expandControl",
      "selectControl",
      "setText",
      "typeText",
      "pressKeys",
      "openApp",
      "openSite",
    ]);
    expect(setup.hands).toBeDefined();
    expect(setup.presses).toBeDefined();
  });

  it("the spending limit is asked each time", () => {
    let over = false;
    const setup = createTaskSetup(deps({ overSpend: () => over }).d);
    expect(setup.overSpend?.()).toBe(false);
    over = true;
    expect(setup.overSpend?.()).toBe(true);
  });
});
