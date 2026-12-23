// M44e-3. Which window a task works in, and how the keyboard is given back to it (core/task/follow.ts).
//
// The host is a fake with its OWN rules, written from what her focus-handback runs measured, not from the reader:
// - the window in front changes only when something makes it (a hand-back that works, or the test's own "her click");
// - a hand-back works only while one of the app's own windows is in front (the input host sends the Alt only then),
//   and lands a little later, as the real one does (her runs read it 400 ms after the call);
// - every call is async with a delay (CLAUDE.md: an async fake must have one).
import { describe, expect, it } from "vitest";
import { PLAIN_TAB, PlainPages } from "../../src/core/web/plainPages.ts";
import { PageAsked } from "../../src/core/web/watch.ts";
import { BRAVE as PLAIN_BRAVE, button as plainButton, FakePlainHost, look as plainLook, WINDOW as PLAIN_WINDOW } from "../fakes/plain.ts";
import {
  FollowingTaskWindow,
  NotBroughtBack,
  SwitchedAway,
  appNameOf,
  judgeFront,
  type FollowHost,
  type Front,
} from "../../src/core/task/follow.ts";
import type { OpenWindow } from "../../src/core/task/open.ts";
import type { TargetFacts } from "../../src/core/task/targets.ts";
import type { TaskElement, TaskWindow } from "../../src/core/task/types.ts";
import type { NativeRect } from "../../src/core/types.ts";

const ISLAND = 900;
const CONFIRM = 901;
const NOTEPAD = 100;
const FONT_DIALOG = 101; // owned by Notepad
const OTHER = 200;
const OWN_PID = 4242;

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));

const element = (name: string): TaskElement =>
  ({ name, controlType: "Button", rect: { x: 0, y: 0, width: 10, height: 10 }, actions: ["invoke"], states: {}, password: false }) as unknown as TaskElement;

interface FakeWindow {
  rootOwner: number;
  facts: TargetFacts;
  title: string;
  rect: NativeRect;
  // Each read takes the next list; the last repeats.
  reads: (readonly TaskElement[])[];
}

const facts = (processName: string, pid: number): TargetFacts => ({
  className: "Notepad",
  processName,
  image: `C:\\Windows\\${processName}.exe`,
  pid,
  integrity: 8192,
  ownIntegrity: 8192,
});

class FakeHost implements FollowHost {
  clock = 0;
  foreground = ISLAND;
  snapshotHandle: number | null = NOTEPAD;
  handBackWorks = true;
  // How long a hand-back takes to land (ms of the fake's clock).
  handBackLagMs = 200;
  private landsAt: { at: number; handle: number } | null = null;
  readonly calls: string[] = [];
  readonly lines: string[] = [];
  readonly ownPid = OWN_PID;
  readonly all = new Map<number, FakeWindow>([
    [NOTEPAD, { rootOwner: NOTEPAD, facts: facts("notepad", 10), title: "Untitled - Notepad", rect: { x: 10, y: 10, width: 800, height: 600 }, reads: [[element("File"), element("View")]] }],
    [FONT_DIALOG, { rootOwner: NOTEPAD, facts: facts("notepad", 10), title: "Font", rect: { x: 50, y: 50, width: 300, height: 200 }, reads: [[element("OK")]] }],
    [OTHER, { rootOwner: OTHER, facts: facts("mspaint", 20), title: "Paint", rect: { x: 0, y: 0, width: 500, height: 500 }, reads: [[element("Brush")]] }],
    [ISLAND, { rootOwner: ISLAND, facts: facts("Voice Agent", OWN_PID), title: "", rect: { x: 0, y: 0, width: 400, height: 60 }, reads: [[]] }],
  ]);

  snapshot(): number | null {
    return this.snapshotHandle;
  }
  async front(): Promise<Front> {
    await tick();
    this.land();
    const handle = this.foreground;
    return { handle, rootOwner: this.all.get(handle)?.rootOwner ?? handle };
  }
  ownWindows(): readonly number[] {
    return [ISLAND, CONFIRM];
  }
  async read(handle: number) {
    await tick();
    this.calls.push(`read ${handle}`);
    const window = this.all.get(handle);
    if (window === undefined) throw new Error("gone");
    const elements = window.reads.length > 1 ? window.reads.shift()! : window.reads[0]!;
    return { title: window.title, windowRect: window.rect, elements };
  }
  async facts(handle: number): Promise<TargetFacts> {
    await tick();
    const window = this.all.get(handle);
    if (window === undefined) throw new Error("gone");
    return window.facts;
  }
  async rectOf(handle: number): Promise<NativeRect | null> {
    await tick();
    return this.all.get(handle)?.rect ?? null;
  }
  async handBack(target: number, own: readonly number[]): Promise<void> {
    await tick();
    this.calls.push(`handBack ${target}`);
    // The input host's own rule: the Alt and the call only while one of ours is in front.
    if (!own.includes(this.foreground)) return;
    if (this.handBackWorks) this.landsAt = { at: this.clock + this.handBackLagMs, handle: target };
  }
  // What Windows lists: the windows there are, owned ones left out. Which is in front says nothing about the order here.
  async windows(): Promise<readonly OpenWindow[]> {
    await tick();
    return [...this.all]
      .filter(([handle, window]) => window.rootOwner === handle && window.title !== "")
      .map(([handle, window]) => ({ handle, pid: window.facts.pid, title: window.title, image: window.facts.image, rect: window.rect }));
  }
  // The input host's own rule: only while the window it was told of is the one in front.
  async bringForward(target: number, from: number): Promise<void> {
    await tick();
    this.calls.push(`bringForward ${target}`);
    if (this.foreground !== from) return;
    if (this.handBackWorks) this.landsAt = { at: this.clock + this.handBackLagMs, handle: target };
  }
  async stepAside(): Promise<void> {
    await tick();
    this.calls.push("stepAside");
  }
  async sleep(ms: number): Promise<void> {
    await tick();
    this.clock += ms;
  }
  now(): number {
    return this.clock;
  }
  log(line: string): void {
    this.lines.push(line);
  }
  // Her own click, or a window an act opened, coming to the front.
  bringUp(handle: number): void {
    this.foreground = handle;
  }
  private land(): void {
    if (this.landsAt !== null && this.clock >= this.landsAt.at) {
      this.foreground = this.landsAt.handle;
      this.landsAt = null;
    }
  }
}

function reader(mode: "show" | "do" = "do") {
  const host = new FakeHost();
  const window = new FollowingTaskWindow(host);
  window.start(mode);
  return { host, window };
}

describe("judgeFront: whose window is in front", () => {
  it("the task's window, or one it owns, is the task's; ours is ours; anything else is elsewhere", () => {
    expect(judgeFront({ handle: NOTEPAD, rootOwner: NOTEPAD }, NOTEPAD, [ISLAND])).toBe("task");
    expect(judgeFront({ handle: FONT_DIALOG, rootOwner: NOTEPAD }, NOTEPAD, [ISLAND])).toBe("task");
    expect(judgeFront({ handle: ISLAND, rootOwner: ISLAND }, NOTEPAD, [ISLAND])).toBe("ours");
    expect(judgeFront({ handle: OTHER, rootOwner: OTHER }, NOTEPAD, [ISLAND])).toBe("elsewhere");
    expect(judgeFront({ handle: 0, rootOwner: 0 }, NOTEPAD, [ISLAND])).toBe("elsewhere");
  });

  it("NOTHING in front is never the task's, even for a root that could not be read (0)", () => {
    expect(judgeFront({ handle: 0, rootOwner: 0 }, 0, [])).toBe("elsewhere");
  });

  it("one of ours is ours even when it reports the task's root (a confirm owned by nothing of hers)", () => {
    expect(judgeFront({ handle: CONFIRM, rootOwner: NOTEPAD }, NOTEPAD, [CONFIRM])).toBe("ours");
  });
});

describe("round 1: the island steps aside and the snapshot window gets the keyboard back", () => {
  it("steps aside first, hands the keyboard back from the island, then reads the snapshot window", async () => {
    const { host, window } = reader();
    const read = await window.read();
    expect(host.calls).toEqual(["stepAside", `handBack ${NOTEPAD}`, `read ${NOTEPAD}`]);
    expect(read).toMatchObject({ handle: NOTEPAD, target: "ordinary", app: "Notepad", title: "Untitled - Notepad" });
    expect(host.lines).toContain("[task] focus handed back");
    expect(window.focusLost()).toBe(false);
  });

  it("waits for a hand-back that lands late (500 ms), within its 600 ms", async () => {
    const { host, window } = reader();
    host.handBackLagMs = 500;
    await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD });
  });

  it("asks nothing of the input host when the snapshot window is already in front", async () => {
    const { host, window } = reader();
    host.foreground = NOTEPAD;
    await window.read();
    expect(host.calls).toEqual(["stepAside", `read ${NOTEPAD}`]);
  });

  it("ANOTHER APP'S window in front: switched, and the keyboard is NOT pulled from it", async () => {
    const { host, window } = reader();
    host.foreground = OTHER;
    await expect(window.read()).rejects.toBeInstanceOf(SwitchedAway);
    expect(host.calls.filter((call) => call.startsWith("handBack"))).toEqual([]);
    expect(host.foreground).toBe(OTHER);
  });

  it("a hand-back that never lands: NotBroughtBack, focus lost, nothing read", async () => {
    const { host, window } = reader();
    host.handBackWorks = false;
    await expect(window.read()).rejects.toBeInstanceOf(NotBroughtBack);
    expect(window.focusLost()).toBe(true);
    expect(host.calls.some((call) => call.startsWith("read"))).toBe(false);
    expect(host.lines).toContain("[task] focus not handed back");
  });

  it("a hand-back that lands after its 600 ms is not waited for", async () => {
    const { host, window } = reader();
    host.handBackLagMs = 800;
    await expect(window.read()).rejects.toBeInstanceOf(NotBroughtBack);
  });

  it("no snapshot: it cannot know her window, so it reads nothing and steps nothing aside", async () => {
    const { host, window } = reader();
    host.snapshotHandle = null;
    await expect(window.read()).rejects.toThrow();
    expect(host.calls).toEqual([]);
  });
});

describe("later rounds", () => {
  async function afterFirst(mode: "show" | "do") {
    const r = reader(mode);
    await r.window.read();
    r.host.calls.length = 0;
    return r;
  }

  it("Do it: a dialog the task's window owns is followed", async () => {
    const { host, window } = await afterFirst("do");
    host.bringUp(FONT_DIALOG);
    await expect(window.read()).resolves.toMatchObject({ handle: FONT_DIALOG, title: "Font" });
  });

  it("Do it: another app's window in front ends the run as switched, and is not taken from her", async () => {
    const { host, window } = await afterFirst("do");
    host.bringUp(OTHER);
    await expect(window.read()).rejects.toBeInstanceOf(SwitchedAway);
    expect(host.calls).toEqual([]);
  });

  it("one of ours in front (a confirm just closed): the keyboard goes back to the window read last", async () => {
    const { host, window } = await afterFirst("do");
    host.bringUp(CONFIRM);
    await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD });
    expect(host.calls[0]).toBe(`handBack ${NOTEPAD}`);
  });

  it("Show me: a window she brought forward herself is followed, and becomes the task's", async () => {
    const { host, window } = await afterFirst("show");
    host.bringUp(OTHER);
    await expect(window.read()).resolves.toMatchObject({ handle: OTHER, app: "Mspaint" });
    // From now on Paint is the task's window: Notepad coming back is "elsewhere", followed again in Show me.
    expect(await window.afterAct()).toBe("same");
  });

  it("waits for the window to settle: the control count changing is read again until it holds for 300 ms", async () => {
    const { host, window } = await afterFirst("do");
    host.all.get(NOTEPAD)!.reads = [[element("a")], [element("a"), element("b")], [element("a"), element("b"), element("c")], [element("a"), element("b"), element("c")]];
    const read = await window.read();
    expect("elements" in read && read.elements.length).toBe(3);
    expect(host.calls.filter((call) => call === `read ${NOTEPAD}`).length).toBe(4);
  });

  it("settling is bounded at 3 s of a window that never holds still", async () => {
    const { host, window } = await afterFirst("do");
    const always: (readonly TaskElement[])[] = [];
    for (let n = 1; n <= 40; n += 1) always.push(Array.from({ length: n }, (_, i) => element(String(i))));
    host.all.get(NOTEPAD)!.reads = always;
    const started = host.clock;
    await window.read();
    expect(host.clock - started).toBeLessThanOrEqual(3_000);
    expect(host.calls.filter((call) => call === `read ${NOTEPAD}`).length).toBe(11);
  });

  it("round 1 does not wait to settle (the window has been still since the hotkey)", async () => {
    const { host, window } = reader();
    host.all.get(NOTEPAD)!.reads = [[element("a")], [element("a"), element("b")]];
    const read = await window.read();
    expect("elements" in read && read.elements.length).toBe(1);
  });

  it("start() begins a new task: the next read is round 1 again", async () => {
    const { host, window } = await afterFirst("do");
    host.foreground = ISLAND;
    window.start("do");
    await window.read();
    expect(host.calls).toEqual(["stepAside", `handBack ${NOTEPAD}`, `read ${NOTEPAD}`]);
  });
});

describe("afterAct: did the act keep her in the task's window?", () => {
  async function afterFirst() {
    const r = reader("do");
    await r.window.read();
    return r;
  }

  it("same window, an owned dialog, or one of ours: same", async () => {
    const { host, window } = await afterFirst();
    expect(await window.afterAct()).toBe("same");
    host.bringUp(FONT_DIALOG);
    expect(await window.afterAct()).toBe("same");
    host.bringUp(CONFIRM);
    expect(await window.afterAct()).toBe("same");
  });

  it("another app's window: switched", async () => {
    const { host, window } = await afterFirst();
    host.bringUp(OTHER);
    expect(await window.afterAct()).toBe("switched");
  });

  it("waits until the front holds still: a window coming up 150 ms after the act is seen", async () => {
    const { host, window } = await afterFirst();
    const realSleep = host.sleep.bind(host);
    host.sleep = async (ms: number) => {
      await realSleep(ms);
      if (host.clock >= 150 + host.handBackLagMs && host.foreground === NOTEPAD) host.bringUp(OTHER);
    };
    expect(await window.afterAct()).toBe("switched");
  });

  it("before any read: switched (there is no task window to be in)", async () => {
    const { window } = reader("do");
    expect(await window.afterAct()).toBe("switched");
  });
});

describe("stillInFront: just before a box or an act", () => {
  async function afterFirst() {
    const r = reader("do");
    await r.window.read();
    r.host.calls.length = 0;
    return r;
  }

  it("true while the window read is in front where it was", async () => {
    const { window } = await afterFirst();
    expect(await window.stillInFront()).toBe(true);
  });

  it("false once it has moved by more than 2", async () => {
    const { host, window } = await afterFirst();
    host.all.get(NOTEPAD)!.rect = { x: 13, y: 10, width: 800, height: 600 };
    expect(await window.stillInFront()).toBe(false);
  });

  it("2 or less is rounding, not a move", async () => {
    const { host, window } = await afterFirst();
    host.all.get(NOTEPAD)!.rect = { x: 12, y: 8, width: 802, height: 598 };
    expect(await window.stillInFront()).toBe(true);
  });

  it("a confirm just closed (ours in front): the keyboard is handed back first, then true", async () => {
    const { host, window } = await afterFirst();
    host.bringUp(CONFIRM);
    expect(await window.stillInFront()).toBe(true);
    expect(host.calls).toEqual([`handBack ${NOTEPAD}`]);
  });

  it("the hand-back failing: false, and focusLost says why", async () => {
    const { host, window } = await afterFirst();
    host.bringUp(CONFIRM);
    host.handBackWorks = false;
    expect(await window.stillInFront()).toBe(false);
    expect(window.focusLost()).toBe(true);
  });

  it("her own window elsewhere: false, nothing handed back, and not counted as focus lost", async () => {
    const { host, window } = await afterFirst();
    host.bringUp(OTHER);
    expect(await window.stillInFront()).toBe(false);
    expect(host.calls).toEqual([]);
    expect(window.focusLost()).toBe(false);
  });

  it("an owned dialog in front is not the window read: false", async () => {
    const { host, window } = await afterFirst();
    host.bringUp(FONT_DIALOG);
    expect(await window.stillInFront()).toBe(false);
  });

  it("before any read: false", async () => {
    const { window } = reader("do");
    expect(await window.stillInFront()).toBe(false);
  });

  it("a new task forgets the last one's window: false until its own first read", async () => {
    const { host, window } = await afterFirst();
    expect(await window.stillInFront()).toBe(true);
    window.start("do");
    expect(await window.stillInFront()).toBe(false);
    expect(host.calls).toEqual([]);
  });
});

describe("appNameOf", () => {
  it("the process, capitalised; Settings by name; a Store app by its title", () => {
    expect(appNameOf(facts("notepad", 1), "x.txt - Notepad")).toBe("Notepad");
    expect(appNameOf(facts("SystemSettings", 1), "Settings")).toBe("Settings");
    expect(appNameOf(facts("ApplicationFrameHost", 1), "Calculator")).toBe("Calculator");
    expect(appNameOf(facts("ApplicationFrameHost", 1), "")).toBe("An app");
    expect(appNameOf(facts("", 1), "")).toBe("An app");
  });
});

// M45f. A browser without the extension: the round's page is read by the UI Automation tier, and stays the task's only
// while the browser's own frame is in front with the task's tab showing.
describe("a page seen without the extension", () => {
  const BUBBLE = 7002;
  function inBrave(mode: "show" | "do" = "do") {
    const host = new FakeHost();
    const browser = new FakePlainHost({ frames: [], elements: [plainButton("Send it")] });
    host.all.set(PLAIN_BRAVE, { rootOwner: PLAIN_BRAVE, facts: { ...facts("brave", 30), className: "Chrome_WidgetWin_1" }, title: "Test page - Brave", rect: PLAIN_WINDOW, reads: [[element("Address and search bar")]] });
    host.all.set(BUBBLE, { rootOwner: PLAIN_BRAVE, facts: { ...facts("brave", 30), className: "Chrome_WidgetWin_1" }, title: "", rect: { x: 900, y: 40, width: 300, height: 200 }, reads: [[element("Save")]] });
    host.snapshotHandle = PLAIN_BRAVE;
    host.foreground = PLAIN_BRAVE;
    const window = new FollowingTaskWindow(host, null, new PlainPages(browser));
    window.start(mode, { tab: `${PLAIN_TAB}42.1`, wanted: "" });
    return { host, browser, window };
  }

  it("Do it reads the page's own controls, never the browser's", async () => {
    const { window, host } = inBrave();
    const read = (await window.read()) as TaskWindow;
    expect(read.controls.map(({ name }) => name)).toEqual(["Send it"]);
    expect(read.plain?.page).toBe("p1");
    expect(host.calls.filter((call) => call.startsWith("read"))).toEqual([]);
  });

  it("Show me walks the browser's window as before", async () => {
    const { window } = inBrave("show");
    const read = await window.read();
    expect("plain" in read).toBe(false);
  });

  it("it is the task's while the browser's frame is in front with the task's tab showing", async () => {
    const { window, browser, host } = inBrave();
    await window.read();
    expect(await window.stillInFront()).toBe(true);
    browser.current = plainLook({ tabs: [{ id: "42.1", selected: false }, { id: "42.2", selected: true }] });
    expect(await window.stillInFront()).toBe(false);
    browser.current = plainLook();
    host.bringUp(BUBBLE);
    expect(await window.stillInFront()).toBe(false);
  });

  it("a window of the browser's over its frame stops the run", async () => {
    const { window, host } = inBrave();
    await window.read();
    host.bringUp(BUBBLE);
    await expect(window.read()).rejects.toBeInstanceOf(PageAsked);
  });

  it("after a site is opened elsewhere it is read as a desktop window again", async () => {
    const { window, browser } = inBrave();
    browser.current = plainLook({ name: "Test page" });
    const read = await window.read();
    expect("plain" in read).toBe(false);
  });
});
