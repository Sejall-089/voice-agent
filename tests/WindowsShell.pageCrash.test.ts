import { afterEach, describe, expect, it, vi } from "vitest";

// M42b. What the shell does while the notch's page is away (recovery/PageGuard.ts brings it back). The
// fake page is as strict as the real one was measured to be (scripts/crash-recon.cjs): what is sent to
// it before it has loaded is LOST, with no error. So anything these tests find on the new page was
// really sent to it.

const { ipcMain, makeWindow } = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  const makeWindow = () => {
    const win = Object.assign(new EventEmitter(), {
      visible: false,
      focused: false,
      pageUp: true,
      page: [] as [channel: string, ...args: unknown[]][],
      show: (): void => void ((win.visible = win.focused = true), win.emit("show")),
      showInactive: (): void => void ((win.visible = true), win.emit("show")),
      hide: (): void => void ((win.visible = win.focused = false), win.emit("hide")),
      focus: (): void => void (win.focused = true),
      isVisible: () => win.visible,
      isFocused: () => win.focused,
      isDestroyed: () => false,
      webContents: Object.assign(new EventEmitter(), {
        send: (channel: string, ...args: unknown[]): void => void (win.pageUp && win.page.push([channel, ...args])),
        getURL: () => "file:///index.html",
        setWindowOpenHandler: () => {},
      }),
    });
    return win;
  };
  return { ipcMain: new EventEmitter(), makeWindow };
});

vi.mock("electron", () => ({
  ipcMain,
  BrowserWindow: class {},
  globalShortcut: { register: () => true, unregister: () => {}, unregisterAll: () => {} },
  clipboard: { readText: () => Promise.resolve(""), writeText: () => Promise.resolve() },
  shell: { openExternal: () => Promise.resolve() },
}));

const { WindowsShell, PAGE_LOST_INPUT } = await import("../src/main/shell/WindowsShell.ts");
const { VoiceSession } = await import("../src/main/shell/VoiceSession.ts");

afterEach(() => void ipcMain.removeAllListeners());
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function world() {
  const win = makeWindow();
  const shell = new WindowsShell(win as never);
  return {
    win,
    shell,
    crash(): void {
      win.pageUp = false;
      win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 2 });
      shell.pageGone();
    },
    // A new page: it has been told nothing.
    back(): void {
      win.page.length = 0;
      win.pageUp = true;
      shell.pageBack();
    },
    last: (channel: string) => win.page.filter(([name]) => name === channel).at(-1)?.slice(1),
  };
}

describe("the notch's page crashes", () => {
  it("while typing: the box closes with nothing sent, and once back it says to ask again", async () => {
    const w = world();
    const typed = w.shell.showInput();
    w.crash();
    expect(await typed).toBe(""); // "" is what Escape gives: nothing is run
    expect(w.win.visible).toBe(false);
    w.back();
    expect(w.win.visible).toBe(true);
    expect(w.last("commandbar:echo")).toMatchObject([{ text: PAGE_LOST_INPUT }]);
  });

  it("while it asks a question: answered with nothing, never with a guess", async () => {
    const w = world();
    const answer = w.shell.askUser("Which channel?");
    w.crash();
    expect(await answer).toBeNull();
  });

  it("while recording: thrown away, never transcribed, and the recorder is not waited for", async () => {
    const w = world();
    const transcribe = vi.fn(() => Promise.resolve("send it"));
    const voice = new VoiceSession(w.shell, { transcribe } as never);
    w.shell.onDismissed(() => void voice.abandon());
    const begun = voice.begin();
    ipcMain.emit("voice:started", {}, undefined);
    await begun;
    const finished = voice.finish(); // waits for the page's audio, which will never come
    w.crash();
    expect(await finished).toBe("");
    expect(transcribe).not.toHaveBeenCalled();
    expect(voice.getState()).toBe("idle");
    w.back();
    expect(w.last("commandbar:echo")).toMatchObject([{ text: PAGE_LOST_INPUT }]);
  });

  it("while thinking: stays up, is drawn thinking again, and the answer comes as it would have", () => {
    const w = world();
    void w.shell.showInput();
    ipcMain.emit("commandbar:submit", {}, "what is a notch?");
    w.shell.showThinking(true);
    w.crash();
    expect(w.win.visible).toBe(true);
    w.back();
    expect(w.win.page).toEqual([["commandbar:thinking", true], ["commandbar:opened"]]);
    w.shell.showResult("A small cut-out.");
    expect(w.last("commandbar:echo")).toMatchObject([{ text: "A small cut-out." }]);
  });

  it("an answer that arrives while the page is away is not lost, and is drawn after what was before it", () => {
    const w = world();
    void w.shell.showInput();
    ipcMain.emit("commandbar:submit", {}, "what is a notch?");
    w.shell.showThinking(true);
    w.crash();
    w.shell.showResult("A small cut-out.");
    w.shell.showThinking(false);
    w.back();
    expect(w.win.visible).toBe(true);
    expect(w.last("commandbar:echo")).toMatchObject([{ text: "A small cut-out." }]);
    expect(w.last("commandbar:thinking")).toEqual([false]);
  });

  it("while what was said is being written down: the words are in main already, so nothing is lost", () => {
    const w = world();
    const dismissed = vi.fn();
    w.shell.onDismissed(dismissed);
    w.win.showInactive();
    w.shell.showVoiceState("transcribing");
    w.crash();
    expect(dismissed).not.toHaveBeenCalled();
    w.back();
    expect(w.last("voice:state")).toEqual(["transcribing"]);
    expect(w.last("commandbar:echo")).toBeUndefined();
  });

  it("with nothing going on, hidden or showing an answer: quietly", () => {
    const hidden = world();
    hidden.crash();
    hidden.back();
    expect(hidden.win.visible).toBe(false);
    expect(hidden.last("commandbar:echo")).toBeUndefined();

    const answered = world();
    answered.shell.showResult("42");
    answered.crash();
    answered.back();
    expect(answered.win.visible).toBe(false);
    expect(answered.last("commandbar:echo")).toBeUndefined();
  });

  it("the hotkey pressed while it is away opens the box as usual, and is not told it was lost", async () => {
    const w = world();
    void w.shell.showInput();
    w.crash();
    const second = w.shell.showInput();
    await flush();
    w.back();
    expect(w.win.page.map(([channel]) => channel)).toContain("commandbar:show");
    expect(w.win.page.at(-1)).toEqual(["commandbar:opened"]);
    expect(w.last("commandbar:echo")).toBeUndefined();
    ipcMain.emit("commandbar:submit", {}, "hello");
    expect(await second).toBe("hello");
  });

  it("its own recorder's late answer does not end a new recording's wait", async () => {
    const w = world();
    const first = w.shell.startRecording();
    const ended = first.catch((error: unknown) => (error as Error).message);
    w.crash();
    expect(await ended).toBe("The recorder stopped.");
    expect(ipcMain.listenerCount("voice:started")).toBe(0);
  });
});
