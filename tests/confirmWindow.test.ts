import { describe, expect, it } from "vitest";
import {
  CONFIRM_WINDOW_OPTIONS,
  ConfirmWindow,
  READY_TIMEOUT_MS,
  type ConfirmBrowserWindow,
  type ConfirmWindowOptions,
} from "../src/main/confirm/ConfirmWindow.ts";
import { confirmBounds, type ConfirmView } from "../src/core/notch/confirm.ts";

// M39e. The app's own confirm window, against a fake BrowserWindow (docs/M39-plan.md).
//
// THE FAKE FAILS THE WAY THE REAL ONE DOES (CLAUDE.md: a fake's failure shape drifts; a fake must
// not be more lenient than the real thing):
//   - `load` is ASYNC, as `loadFile` is: it resolves (or rejects) in a later tick, never at once;
//   - `destroy()` fires "closed", as Electron's does — so the code must not take its own cleanup
//     for the person closing the window;
//   - a crash is "render-process-gone" and a load failure "did-fail-load" on webContents, a hang
//     "unresponsive" on the window: the events Electron emits, on the objects it emits them on.

const VIEW: ConfirmView = {
  question: "Send to #social via your Slack webhook?",
  text: "Ship it!",
  approveLabel: "Send",
  service: "slack",
};
const WORK_AREA = { x: 0, y: 0, width: 1536, height: 816 };
const OWNER = { name: "the island" };

type Listener = () => void;

function fakeWindow() {
  const calls: string[] = [];
  const sent: { channel: string; args: unknown[] }[] = [];
  const winListeners = new Map<string, Listener[]>();
  const wcListeners = new Map<string, Listener[]>();
  let destroyed = false;
  const fire = (map: Map<string, Listener[]>, event: string): void => {
    for (const listener of map.get(event) ?? []) listener();
  };
  const webContents = {
    send: (channel: string, ...args: unknown[]): void => void sent.push({ channel, args }),
    on: (event: string, listener: Listener): void => {
      wcListeners.set(event, [...(wcListeners.get(event) ?? []), listener]);
    },
  };
  const win = {
    calls,
    sent,
    bounds: [] as unknown[],
    webContents,
    setContentProtection: (enable: boolean): void => void calls.push(`setContentProtection(${enable})`),
    on: (event: string, listener: Listener): void => {
      winListeners.set(event, [...(winListeners.get(event) ?? []), listener]);
    },
    setBounds: (bounds: unknown): void => {
      calls.push("setBounds");
      win.bounds.push(bounds);
    },
    show: (): void => {
      calls.push("show");
      fire(winListeners, "show");
    },
    focus: (): void => void calls.push("focus"),
    moveTop: (): void => void calls.push("moveTop"),
    isDestroyed: (): boolean => destroyed,
    destroy: (): void => {
      if (destroyed) return;
      calls.push("destroy");
      destroyed = true;
      fire(winListeners, "closed"); // as Electron's destroy() does
    },
    // Test-only: what the OS or Chromium would do.
    userClose: (): void => {
      destroyed = true;
      fire(winListeners, "closed");
    },
    emit: (event: "unresponsive"): void => fire(winListeners, event),
    emitContents: (event: "render-process-gone" | "did-fail-load"): void => fire(wcListeners, event),
  };
  const typed: ConfirmBrowserWindow = win;
  void typed;
  return win;
}

type FakeWindow = ReturnType<typeof fakeWindow>;

function harness(options: { loadFails?: boolean } = {}) {
  const created: { options: ConfirmWindowOptions & { parent: unknown }; win: FakeWindow }[] = [];
  const opened: number[] = [];
  const timers: { callback: () => void; ms: number; cleared: boolean }[] = [];
  let nonces = 0;
  const confirm = new ConfirmWindow<FakeWindow, typeof OWNER>({
    owner: () => OWNER,
    create: (opts) => {
      const win = fakeWindow();
      created.push({ options: opts, win });
      return win;
    },
    // ASYNC, like loadFile.
    load: () =>
      new Promise<void>((resolve, reject) =>
        setTimeout(() => (options.loadFails === true ? reject(new Error("ERR_FILE_NOT_FOUND")) : resolve()), 0),
      ),
    workArea: () => WORK_AREA,
    onOpen: () => void opened.push(created.length),
    makeNonce: () => `nonce-${(nonces += 1)}`,
    setTimer: (callback, ms) => {
      const timer = { callback, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      (handle as { cleared: boolean }).cleared = true;
    },
  });
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  const win = (i = 0): FakeWindow => {
    const entry = created[i];
    if (entry === undefined) throw new Error(`no window ${i}`);
    return entry.win;
  };
  // Present, let the page load, and have it say it is ready: a question on screen.
  const onScreen = async (view: ConfirmView = VIEW, height = 220) => {
    let settled: { value?: boolean; error?: Error } | null = null;
    const promise = confirm.present(view).then(
      (value) => {
        settled = { value };
        return value;
      },
      (error: Error) => {
        settled = { error };
        throw error;
      },
    );
    promise.catch(() => undefined);
    await tick();
    const w = win(created.length - 1);
    const nonce = `nonce-${nonces}`;
    confirm.ready(w.webContents, nonce, height);
    return { promise, w, nonce, settled: () => settled };
  };
  return { confirm, created, opened, timers, tick, win, onScreen };
}

describe("ConfirmWindow — what the window is", () => {
  it("is created hidden, frameless, FOCUSABLE, on top and off the taskbar, and OWNED BY THE ISLAND", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen();
    const options = h.created[0]?.options;
    expect(options).toEqual({ ...CONFIRM_WINDOW_OPTIONS, parent: OWNER });
    // Spelled out, so loosening any one fails by name.
    expect(options?.parent).toBe(OWNER); // M19's bug, prevented by ownership (own-confirm-recon: 9 of 9)
    expect(options?.show).toBe(false);
    expect(options?.frame).toBe(false);
    expect(options?.focusable).toBe(true); // it must take Tab, Enter and Esc
    expect(options?.alwaysOnTop).toBe(true);
    expect(options?.skipTaskbar).toBe(true);
    h.confirm.answer(w.webContents, nonce, false);
    await promise;
  });

  it("turns content protection on at creation, and again every time it is shown", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen();
    expect(w.calls[0]).toBe("setContentProtection(true)");
    const at = w.calls.indexOf("show");
    expect(w.calls[at + 1]).toBe("setContentProtection(true)");
    h.confirm.answer(w.webContents, nonce, false);
    await promise;
  });

  it("is a NEW window for every question, with a new nonce", async () => {
    const h = harness();
    const first = await h.onScreen();
    h.confirm.answer(first.w.webContents, first.nonce, false);
    await first.promise;
    const second = await h.onScreen();
    expect(h.created).toHaveLength(2);
    expect(second.w).not.toBe(first.w);
    expect(second.nonce).not.toBe(first.nonce);
    expect(first.w.isDestroyed()).toBe(true);
    h.confirm.answer(second.w.webContents, second.nonce, false);
    await second.promise;
  });
});

describe("ConfirmWindow — shown only once its page has drawn the question", () => {
  it("sends the question with its nonce after the page loads, and not before", async () => {
    const h = harness();
    const promise = h.confirm.present(VIEW);
    expect(h.win().sent).toEqual([]); // the page does not exist yet
    await h.tick();
    expect(h.win().sent).toEqual([{ channel: "confirm:request", args: [{ nonce: "nonce-1", view: VIEW }] }]);
    expect(h.win().calls).not.toContain("show");
    h.confirm.ready(h.win().webContents, "nonce-1", 200);
    h.confirm.answer(h.win().webContents, "nonce-1", false);
    await promise;
  });

  it("is placed by confirmBounds, shown, focused and reported open when its own page says ready", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen(VIEW, 260);
    expect(w.bounds).toEqual([confirmBounds(WORK_AREA, 260)]);
    const order = w.calls.filter((call) => ["setBounds", "show", "focus"].includes(call));
    expect(order).toEqual(["setBounds", "show", "focus"]);
    expect(h.opened).toEqual([1]); // main clears the pointer marker here
    expect(h.timers[0]?.cleared).toBe(true); // the ready timeout is over
    h.confirm.answer(w.webContents, nonce, false);
    await promise;
  });

  it("ignores ready from another window, with a wrong nonce, and a second ready", async () => {
    const h = harness();
    const promise = h.confirm.present(VIEW);
    await h.tick();
    const w = h.win();
    const other = fakeWindow();
    h.confirm.ready(other.webContents, "nonce-1", 200);
    h.confirm.ready(w.webContents, "nonce-0", 200);
    expect(w.calls).not.toContain("show");
    h.confirm.ready(w.webContents, "nonce-1", 200);
    h.confirm.ready(w.webContents, "nonce-1", 900);
    expect(w.calls.filter((call) => call === "show")).toHaveLength(1);
    expect(w.bounds).toHaveLength(1);
    expect(h.opened).toHaveLength(1);
    h.confirm.answer(w.webContents, "nonce-1", false);
    await promise;
  });

  it("a height that is not a number is the smallest window, never NaN bounds", async () => {
    const h = harness();
    const promise = h.confirm.present(VIEW);
    await h.tick();
    h.confirm.ready(h.win().webContents, "nonce-1", "tall");
    expect(h.win().bounds).toEqual([confirmBounds(WORK_AREA, Number.NaN)]);
    h.confirm.answer(h.win().webContents, "nonce-1", false);
    await promise;
  });
});

describe("ConfirmWindow — the answer: once, from its own window, with its nonce", () => {
  it("the approve button (true) approves, and the window goes", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen();
    h.confirm.answer(w.webContents, nonce, true);
    await expect(promise).resolves.toBe(true);
    expect(w.isDestroyed()).toBe(true);
    expect(h.confirm.isOpen()).toBe(false);
  });

  it("Cancel (false) is No", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen();
    h.confirm.answer(w.webContents, nonce, false);
    await expect(promise).resolves.toBe(false);
  });

  it("IGNORES another window's answer, a wrong nonce, and anything that is not a boolean", async () => {
    const h = harness();
    const { promise, w, nonce, settled } = await h.onScreen();
    const other = fakeWindow();
    h.confirm.answer(other.webContents, nonce, true);
    h.confirm.answer(w.webContents, "nonce-999", true);
    h.confirm.answer(w.webContents, undefined, true);
    for (const value of ["true", 1, null, undefined, { approved: true }]) {
      h.confirm.answer(w.webContents, nonce, value);
    }
    await h.tick();
    expect(settled()).toBeNull(); // still waiting
    expect(w.isDestroyed()).toBe(false);
    h.confirm.answer(w.webContents, nonce, false);
    await expect(promise).resolves.toBe(false);
  });

  it("IGNORES an answer before the window was shown: nobody has seen the question", async () => {
    const h = harness();
    const promise = h.confirm.present(VIEW);
    await h.tick();
    const w = h.win();
    h.confirm.answer(w.webContents, "nonce-1", true);
    expect(w.isDestroyed()).toBe(false);
    h.confirm.ready(w.webContents, "nonce-1", 200);
    h.confirm.answer(w.webContents, "nonce-1", false);
    await expect(promise).resolves.toBe(false);
  });

  it("a SECOND answer is ignored, even a yes after a no", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen();
    h.confirm.answer(w.webContents, nonce, false);
    h.confirm.answer(w.webContents, nonce, true);
    await expect(promise).resolves.toBe(false);
    // And it does not reach the NEXT question either.
    const next = await h.onScreen();
    h.confirm.answer(w.webContents, nonce, true); // the old window, the old nonce
    h.confirm.answer(next.w.webContents, nonce, true); // the new window, the old nonce
    await h.tick();
    expect(next.settled()).toBeNull();
    h.confirm.answer(next.w.webContents, next.nonce, false);
    await expect(next.promise).resolves.toBe(false);
  });
});

describe("ConfirmWindow — FAILS CLOSED: nothing but the approve button approves", () => {
  it("the person closing the window (Alt+F4) is No", async () => {
    const h = harness();
    const { promise, w } = await h.onScreen();
    w.userClose();
    await expect(promise).resolves.toBe(false);
    expect(h.confirm.isOpen()).toBe(false);
  });

  it("closed before it was ever shown is No too", async () => {
    const h = harness();
    const promise = h.confirm.present(VIEW);
    h.win().userClose();
    await expect(promise).resolves.toBe(false);
  });

  it.each([
    ["its page crashed", (w: FakeWindow) => w.emitContents("render-process-gone")],
    ["its page did not load", (w: FakeWindow) => w.emitContents("did-fail-load")],
    ["its page stopped responding", (w: FakeWindow) => w.emit("unresponsive")],
  ])("a window that FAILS (%s) is an error, never a yes and never taken for the person's no", async (why, fail) => {
    const h = harness();
    const { promise, w } = await h.onScreen();
    fail(w);
    await expect(promise).rejects.toThrow(`The confirmation window failed: ${why}. Nothing was approved.`);
    // Destroying it fired "closed": that must not have turned the failure into a No first.
    expect(w.isDestroyed()).toBe(true);
    expect(h.confirm.isOpen()).toBe(false);
  });

  it("a page whose load REJECTS is an error", async () => {
    const h = harness({ loadFails: true });
    const promise = h.confirm.present(VIEW);
    await expect(promise).rejects.toThrow("its page did not load");
    expect(h.win().isDestroyed()).toBe(true);
    expect(h.win().calls).not.toContain("show");
  });

  it(`a page that never says it is ready is an error after ${READY_TIMEOUT_MS} ms, and the window goes`, async () => {
    const h = harness();
    const promise = h.confirm.present(VIEW);
    promise.catch(() => undefined);
    await h.tick();
    expect(h.timers[0]?.ms).toBe(READY_TIMEOUT_MS);
    h.timers[0]?.callback();
    await expect(promise).rejects.toThrow("it was not ready in time");
    expect(h.win().isDestroyed()).toBe(true);
    // A ready arriving late shows nothing.
    h.confirm.ready(h.win().webContents, "nonce-1", 200);
    expect(h.win().calls).not.toContain("show");
  });

  it("an answer after a failure changes nothing", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen();
    w.emitContents("render-process-gone");
    h.confirm.answer(w.webContents, nonce, true);
    await expect(promise).rejects.toThrow("crashed");
  });

  it("a second question while one is up is REFUSED, and the first is untouched", async () => {
    const h = harness();
    const { promise, w, nonce } = await h.onScreen();
    await expect(h.confirm.present(VIEW)).rejects.toThrow("A confirmation is already on screen.");
    expect(h.created).toHaveLength(1);
    h.confirm.answer(w.webContents, nonce, true);
    await expect(promise).resolves.toBe(true);
  });

  it("quitting with a question up is No", async () => {
    const h = harness();
    const { promise } = await h.onScreen();
    h.confirm.dispose();
    await expect(promise).resolves.toBe(false);
  });
});

describe("ConfirmWindow — raise", () => {
  it("moves the question back on top only while it is on screen", async () => {
    const h = harness();
    h.confirm.raise(); // nothing open: nothing to do
    const promise = h.confirm.present(VIEW);
    await h.tick();
    h.confirm.raise(); // not shown yet
    expect(h.win().calls).not.toContain("moveTop");
    h.confirm.ready(h.win().webContents, "nonce-1", 200);
    h.confirm.raise();
    expect(h.win().calls.filter((call) => call === "moveTop")).toHaveLength(1);
    h.confirm.answer(h.win().webContents, "nonce-1", false);
    await promise;
    h.confirm.raise(); // gone
    expect(h.win().calls.filter((call) => call === "moveTop")).toHaveLength(1);
  });
});
