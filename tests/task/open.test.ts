// M45d: what a task opens becomes the task's: which window a launch gave (core/task/open.ts), and the follower moving the
// task there (core/task/follow.ts). The host is a fake with its own rules: an app's window comes up a while after the
// launch, and often BEHIND the window in front, which Windows does not give up by itself.
import { describe, expect, it } from "vitest";
import { UserFixableError } from "../../src/core/errors.ts";
import { FollowingTaskWindow, LAUNCH_LIMIT_MS, SwitchedAway, type FollowHost, type Front } from "../../src/core/task/follow.ts";
import { launchedWindow, looksLike, type OpenWindow } from "../../src/core/task/open.ts";
import type { TargetFacts } from "../../src/core/task/targets.ts";
import type { TaskWindow } from "../../src/core/task/types.ts";
import { TaskPages } from "../../src/core/web/taskPages.ts";
import { CHROME, FakeChrome, SCALE } from "../fakes/webBrowser.ts";

const RECT = { x: 0, y: 0, width: 900, height: 700 };
const win = (handle: number, program: string, title = `${program} window`, over: Partial<OpenWindow> = {}): OpenWindow => ({
  handle, pid: handle, title, image: program === "" ? "" : `C:\\Windows\\${program}.exe`, rect: RECT, ...over,
});

describe("is this window the app she named?", () => {
  it.each([
    ["Notepad", win(1, "notepad"), true],
    ["the notepad app", win(1, "Notepad"), true],
    ["Settings", win(1, "ApplicationFrameHost", "Settings"), true],
    ["Calculator", win(1, "ApplicationFrameHost", "Calculator"), true],
    ["Settings", win(1, "SystemSettings", "Settings"), true],
    ["Spotify", win(1, "Spotify", "A song"), true],
    ["Settings", win(1, "ApplicationFrameHost", "Calculator"), false],
    // A title is the app's only in a Store frame: a note about Spotify is not Spotify.
    ["Spotify", win(1, "notepad", "Spotify"), false],
    ["Notepad", win(1, "", "Notepad"), false],
    ["", win(1, "notepad"), false],
    // Too short to be a part of a name.
    ["go", win(1, "mongo"), false],
  ])("%j, %o: %s", (name, window, expected) => {
    expect(looksLike(name, window)).toBe(expected);
  });
});

describe("which window the launch gave", () => {
  const old = win(10, "notepad");
  const second = win(11, "notepad");
  const other = win(20, "mspaint");
  const own = win(900, "Voice Agent");
  const before = new Set([10, 11, 20, 900]);
  const found = (name: string, now: OpenWindow[], front = 20, frontBefore = 20): [number, boolean] | null => {
    const got = launchedWindow({ name, before, frontBefore, now, front, own: [900, 901] });
    return got === null ? null : [got.window.handle, got.fresh];
  };

  it("a new window that looks like it, in front or not", () => {
    expect(found("Spotify", [old, other, win(30, "Spotify")])).toEqual([30, true]);
    expect(found("Spotify", [win(31, "updater"), old, other, win(30, "Spotify")], 31)).toEqual([30, true]);
  });
  it("a new window of another name, when it is the only one or the one in front", () => {
    expect(found("my editor", [old, win(30, "code")])).toEqual([30, true]);
    expect(found("my editor", [win(30, "code"), win(31, "thing")])).toBeNull();
    expect(found("my editor", [win(30, "code"), win(31, "thing")], 31)).toEqual([31, true]);
  });
  it("never one of ours, new or not", () => {
    expect(found("Voice Agent", [win(901, "Voice Agent"), own])).toBeNull();
  });
  it("already open: the one that came to the front, or the only one; never just any of several", () => {
    expect(found("Notepad", [old, other])).toEqual([10, false]);
    expect(found("Notepad", [old, second, other])).toBeNull();
    expect(found("Notepad", [old, second, other], 11)).toEqual([11, false]);
    // She is in Paint, and "Spotify" has no window at all: not Paint.
    expect(found("Spotify", [old, other])).toBeNull();
    expect(found("Spotify", [old, other], 10)).toBeNull();
  });
});

const GO = new AbortController().signal;
const ISLAND = 900;
const NOTEPAD = 100;
const HERS = 4242;

// Windows and its programs. `launchInto` is what a launch puts up, and when.
class Pc implements FollowHost {
  clock = 0;
  foreground = ISLAND;
  bringsForward = true;
  readonly ownPid = 1;
  readonly calls: string[] = [];
  readonly lines: string[] = [];
  readonly list: OpenWindow[] = [win(NOTEPAD, "notepad", "Untitled - Notepad"), win(200, "mspaint", "Paint")];
  private later: { at: number; then: () => void }[] = [];
  chrome: FakeChrome | null = null;

  after(ms: number, then: () => void): void {
    this.later.push({ at: this.clock + ms, then });
  }
  private async turn(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
    const due = this.later.filter(({ at }) => at <= this.clock);
    this.later = this.later.filter(({ at }) => at > this.clock);
    for (const { then } of due) then();
  }
  all(): OpenWindow[] {
    return [...this.list, ...(this.chrome?.list() ?? [])];
  }
  snapshot(): number {
    return NOTEPAD;
  }
  async front(): Promise<Front> {
    await this.turn();
    return { handle: this.foreground, rootOwner: this.foreground };
  }
  ownWindows(): readonly number[] {
    return [ISLAND];
  }
  async windows(): Promise<readonly OpenWindow[]> {
    await this.turn();
    return this.all();
  }
  async read(handle: number) {
    await this.turn();
    const window = this.all().find((entry) => entry.handle === handle)!;
    return { title: window.title, windowRect: window.rect, elements: [] };
  }
  async facts(handle: number): Promise<TargetFacts> {
    await this.turn();
    const { pid, image } = this.all().find((entry) => entry.handle === handle)!;
    return { pid, image, className: image === CHROME ? "Chrome_WidgetWin_1" : "x", processName: image.split("\\").pop()!.replace(".exe", ""), integrity: 8192, ownIntegrity: 8192 };
  }
  async rectOf(handle: number) {
    await this.turn();
    return this.all().find((entry) => entry.handle === handle)?.rect ?? null;
  }
  async handBack(target: number): Promise<void> {
    await this.turn();
    this.calls.push(`handBack ${target}`);
    if (this.foreground === ISLAND) this.foreground = target;
  }
  async bringForward(target: number, from: number): Promise<void> {
    await this.turn();
    this.calls.push(`bringForward ${target} from ${from}`);
    if (this.bringsForward && this.foreground === from) this.after(150, () => (this.foreground = target));
  }
  async stepAside(): Promise<void> {
    await this.turn();
  }
  async sleep(ms: number): Promise<void> {
    this.clock += ms;
    await this.turn();
  }
  now(): number {
    return this.clock;
  }
  log(line: string): void {
    this.lines.push(line);
  }
}

async function inNotepad() {
  const pc = new Pc();
  const window = new FollowingTaskWindow(pc);
  window.start("do");
  await window.read();
  pc.calls.length = 0;
  return { pc, window };
}

describe("openApp in a task", () => {
  it("the app's window comes up behind hers: brought forward, and read next", async () => {
    const { pc, window } = await inNotepad();
    const opened = await window.app("Settings", async () => pc.after(600, () => pc.list.push(win(300, "ApplicationFrameHost", "Settings"))), GO);
    expect(opened).toBe("ok");
    expect(pc.calls).toEqual([`bringForward 300 from ${NOTEPAD}`]);
    expect(await window.afterAct()).toBe("same");
    expect(await window.read()).toMatchObject({ handle: 300, title: "Settings" });
    // The window it left is now another window.
    pc.foreground = NOTEPAD;
    await expect(window.read()).rejects.toBeInstanceOf(SwitchedAway);
  });

  it("the app came to the front by itself: nothing is done to it", async () => {
    const { pc, window } = await inNotepad();
    const launch = async (): Promise<void> => pc.after(300, () => {
      pc.list.push(win(300, "Spotify"));
      pc.foreground = 300;
    });
    expect(await window.app("Spotify", launch, GO)).toBe("ok");
    expect(pc.calls).toEqual([]);
  });

  it("a splash screen that goes is not the app", async () => {
    const { pc, window } = await inNotepad();
    const launch = async (): Promise<void> => {
      pc.after(200, () => pc.list.push(win(299, "Spotify", "Starting")));
      pc.after(400, () => pc.list.pop());
      pc.after(1500, () => pc.list.push(win(300, "Spotify")));
    };
    expect(await window.app("Spotify", launch, GO)).toBe("ok");
    expect(await window.read()).toMatchObject({ handle: 300 });
  });

  it("an app that was already open is waited on a while for a new window, then is the answer", async () => {
    const { pc, window } = await inNotepad();
    pc.list.push(win(300, "Spotify"));
    expect(await window.app("Spotify", async () => undefined, GO)).toBe("ok");
    expect(await window.read()).toMatchObject({ handle: 300 });
    const slow = await inNotepad();
    slow.pc.list.push(win(300, "Spotify"));
    await slow.window.app("Spotify", async () => slow.pc.after(2000, () => slow.pc.list.push(win(301, "Spotify"))), GO);
    expect(await slow.window.read()).toMatchObject({ handle: 301 });
  });

  it("no window in the time it has: said, and the task is still where it was", async () => {
    const { pc, window } = await inNotepad();
    const began = pc.clock;
    expect(await window.app("Spotify", async () => undefined, GO)).toEqual({ refused: "I opened it, but I couldn't find its window." });
    expect(pc.clock - began).toBeLessThan(LAUNCH_LIMIT_MS + 1000);
    expect(await window.read()).toMatchObject({ handle: NOTEPAD });
  });

  it("the launch's own refusal is the tool's to say", async () => {
    const { window } = await inNotepad();
    await expect(window.app("Photoshop", () => Promise.reject(new UserFixableError("I can't open Photoshop.")), GO)).rejects.toThrow("Photoshop");
  });

  it("she went to another window meanwhile: nothing is put over it", async () => {
    const { pc, window } = await inNotepad();
    const launch = async (): Promise<void> => {
      pc.after(300, () => (pc.foreground = 200));
      pc.after(600, () => pc.list.push(win(300, "Spotify")));
    };
    expect(await window.app("Spotify", launch, GO)).toBe("switched");
    expect(pc.calls).toEqual([]);
    expect(window.focusLost()).toBe(false);
  });

  it("Stop, while it is still opening: nothing is brought forward any more", async () => {
    const { pc, window } = await inNotepad();
    const stop = new AbortController();
    const launch = async (): Promise<void> => {
      pc.after(300, () => pc.list.push(win(300, "Spotify")));
      pc.after(500, () => stop.abort());
    };
    const began = pc.clock;
    expect(await window.app("Spotify", launch, stop.signal)).not.toBe("ok");
    expect(pc.calls).toEqual([]);
    // One that never shows a window is not waited for either.
    const never = new AbortController();
    const slow = async (): Promise<void> => pc.after(500, () => never.abort());
    expect(await window.app("Photoshop", slow, never.signal)).not.toBe("ok");
    expect(pc.clock - began).toBeLessThan(2000);
    const w = withChrome(pc);
    w.chrome.tab(HERS, "links");
    pc.foreground = ISLAND;
    w.window.start("do");
    await w.window.read();
    pc.calls.length = 0;
    expect(await w.window.site("https://www.example.org/", stop.signal)).not.toBe("ok");
    expect(pc.calls).toEqual([]);
  });

  it("Windows will not bring it forward: the run ends, saying so", async () => {
    const { pc, window } = await inNotepad();
    pc.bringsForward = false;
    expect(await window.app("Spotify", async () => pc.after(300, () => pc.list.push(win(300, "Spotify"))), GO)).toBe("switched");
    expect(window.focusLost()).toBe(true);
    expect(pc.lines.join("\n")).not.toContain("Spotify");
  });
});

function withChrome(pc: Pc) {
  const chrome = new FakeChrome();
  pc.chrome = chrome;
  chrome.window(HERS);
  const window: FollowingTaskWindow = new FollowingTaskWindow(
    pc,
    new TaskPages({
      connect: () => chrome.connect(),
      windows: () => pc.windows(),
      toDip: (rect) => ({ x: rect.x / SCALE, y: rect.y / SCALE, width: rect.width / SCALE, height: rect.height / SCALE }),
      inFront: () => window.stillInFront(),
      pageRect: async () => null,
      sleep: (ms) => pc.sleep(ms),
      now: () => pc.now(),
    }),
  );
  return { chrome, window };
}

describe("openSite in a task", () => {
  it("with no browser to open it in, says so", async () => {
    const { window } = await inNotepad();
    expect(await window.site("https://www.example.org/", GO)).toEqual({ refused: "I have no browser I can open that in." });
  });

  it("from Notepad: the browser's window is brought forward, and the page is read next", async () => {
    const pc = new Pc();
    const { chrome, window } = withChrome(pc);
    chrome.tab(HERS, "links");
    window.start("do", { tab: null, wanted: "" });
    await window.read();
    pc.calls.length = 0;
    expect(await window.site("https://www.example.org/", GO)).toBe("ok");
    expect(pc.calls).toEqual([`bringForward ${HERS} from ${NOTEPAD}`]);
    expect(await window.stillInFront()).toBe(true);
    const page = (await window.read()) as TaskWindow;
    expect(page.web).toBeDefined();
    await window.finish();
    expect([chrome.open, chrome.downloads]).toEqual([0, "on"]);
  });

  it("the site did not open: the task is still in Notepad", async () => {
    const pc = new Pc();
    const { chrome, window } = withChrome(pc);
    chrome.tab(HERS, "links");
    window.start("do");
    await window.read();
    chrome.next = { page: "search", title: "x", navigated: { errorText: "net::ERR_NAME_NOT_RESOLVED" } };
    expect(await window.site("https://nowhere.test/", GO)).toEqual({ refused: "That site didn't open." });
    expect(await window.read()).toMatchObject({ handle: NOTEPAD });
  });
});

describe("a browser window, round after round", () => {
  async function inChrome(mode: "do" | "show" = "do") {
    const pc = new Pc();
    const { chrome, window } = withChrome(pc);
    const other = chrome.tab(HERS, "widgets");
    const tab = chrome.tab(HERS, "links");
    pc.snapshot = () => HERS;
    window.start(mode, { tab: tab.id, wanted: "" });
    const read = await window.read();
    return { pc, chrome, window, tab, other, read };
  }

  // M45 F18.
  it("after Resume: her window in front again, and the task's tab in it", async () => {
    const { pc, chrome, window, other } = await inChrome();
    chrome.show(other.id);
    pc.foreground = NOTEPAD;
    pc.calls.length = 0;
    window.resumed();
    const read = (await window.read()) as TaskWindow;
    expect(pc.calls).toEqual([`bringForward ${HERS} from ${NOTEPAD}`]);
    expect(read.title).toBe("Links");
    expect(await window.stillInFront()).toBe(true);
  });

  it("paused in the middle of a look that failed: the tab still comes back", async () => {
    const { chrome, window, other } = await inChrome();
    chrome.show(other.id);
    await expect(window.read()).rejects.toThrow();
    window.resumed();
    expect(((await window.read()) as TaskWindow).title).toBe("Links");
  });

  it("'Do it' reads the page; 'Show me' reads the window, and connects to nothing", async () => {
    const doing = await inChrome();
    expect("web" in doing.read && doing.read.web).toBeDefined();
    const showing = await inChrome("show");
    expect("elements" in showing.read).toBe(true);
    expect(showing.chrome.connections).toBe(0);
  });

  it("just before an act: her window in front with the task's tab showing, wherever the window is", async () => {
    const { pc, chrome, window, tab, other } = await inChrome();
    expect(await window.stillInFront()).toBe(true);
    chrome.windows[0]!.bounds = { x: 300, y: 200, width: 900, height: 700 };
    expect(await window.stillInFront()).toBe(true);
    chrome.show(other.id);
    expect(await window.stillInFront()).toBe(false);
    chrome.show(tab.id);
    pc.foreground = NOTEPAD;
    expect(await window.stillInFront()).toBe(false);
  });

  it("a pop-up its page opened is followed; another window is not", async () => {
    const { pc, chrome, window, tab } = await inChrome();
    chrome.window(5, { x: 200, y: 200, width: 500, height: 400 });
    chrome.tab(5, "form", { openedBy: tab.id });
    pc.foreground = 5;
    expect(await window.afterAct()).toBe("same");
    expect(await window.read()).toMatchObject({ handle: 5 });
    pc.foreground = NOTEPAD;
    expect(await window.afterAct()).toBe("switched");
    await expect(window.read()).rejects.toBeInstanceOf(SwitchedAway);
  });

  // Keys K8. A list or bubble of the browser's own is in front of its window: the page is still what is read, and once.
  it("a bubble of the browser's over the page: the page is read once, not again and again", async () => {
    const { pc, window } = await inChrome();
    pc.list.push({ ...pc.all().find(({ handle }) => handle === HERS)!, handle: 77, title: "" });
    // Up only once the read has begun.
    let looks = 0;
    pc.front = async () => ({ handle: (looks += 1) === 1 ? HERS : 77, rootOwner: HERS });
    pc.lines.length = 0;
    expect(((await window.read()) as TaskWindow).title).toBe("Links");
    expect(pc.lines.filter((line) => line.includes("came up while it was read"))).toEqual([]);
  });

  it("a tab she opened herself ends it", async () => {
    const { chrome, window } = await inChrome();
    chrome.tab(HERS, "form");
    await expect(window.read()).rejects.toBeInstanceOf(SwitchedAway);
  });
});
