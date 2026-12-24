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
  Paused,
  SwitchedAway,
  WindowClosed,
  CLOSING_LIMIT_MS,
  appNameOf,
  judgeFront,
} from "../../src/core/task/follow.ts";
import type { TaskElement, TaskWindow } from "../../src/core/task/types.ts";
import { CONFIRM, FakeHost, FONT_DIALOG, ISLAND, NOTEPAD, OTHER, element, facts } from "../fakes/follow.ts";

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
    window.start("do");
    await expect(window.read()).rejects.toThrow();
    expect(host.calls).toEqual([]);
  });
});

describe("after Resume (M45 F18)", () => {
  it("a dialog of the task's she closed meanwhile: the window it belonged to is brought back", async () => {
    const { host, window } = reader();
    await window.read();
    host.bringUp(FONT_DIALOG);
    await window.read();
    host.all.delete(FONT_DIALOG);
    host.bringUp(OTHER);
    window.resumed();
    await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD });
    expect(host.lines).toContain("[task] window brought back");
  });

  it("from the bar: handed back, not brought forward (the empty mouse event is for another app's window)", async () => {
    const { host, window } = reader();
    await window.read();
    host.calls.length = 0;
    host.bringUp(ISLAND);
    window.resumed();
    await window.read();
    expect(host.calls.slice(0, 2)).toEqual(["stepAside", `handBack ${NOTEPAD}`]);
  });

  it("already in front: nothing is moved, and a window she brings up later is hers again", async () => {
    const { host, window } = reader();
    await window.read();
    host.calls.length = 0;
    window.resumed();
    await window.read();
    expect(host.calls.filter((call) => /handBack|bringForward/.test(call))).toEqual([]);
    host.bringUp(OTHER);
    await expect(window.read()).rejects.toBeInstanceOf(SwitchedAway);
  });

  it("paused again on the way back: another app's window keeps the front", async () => {
    const { host, window } = reader();
    let paused = false;
    window.start("do", { tab: null, wanted: "", paused: () => paused });
    await window.read();
    host.bringUp(OTHER);
    window.resumed();
    paused = true;
    await expect(window.read()).rejects.toBeInstanceOf(Paused);
    expect(host.calls.filter((entry) => entry.startsWith("bringForward"))).toEqual([]);
    expect(host.foreground).toBe(OTHER);
  });

  it("not brought back: the run is told it was the keyboard, not her leaving; and the next Resume starts clean", async () => {
    const { host, window } = reader();
    await window.read();
    host.bringUp(OTHER);
    host.handBackWorks = false;
    window.resumed();
    await expect(window.read()).rejects.toBeInstanceOf(NotBroughtBack);
    expect(window.focusLost()).toBe(true);
    expect(host.lines).toContain("[task] window not brought back");
    host.handBackWorks = true;
    window.resumed();
    await window.read();
    expect(window.focusLost()).toBe(false);
  });

  it("in a walkthrough too, where another window would otherwise be followed", async () => {
    const { host, window } = reader("show");
    await window.read();
    host.bringUp(OTHER);
    window.resumed();
    await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD });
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

  // Keys K8 (her look, 2026-12-24, R6). Ctrl+S, Notepad read, and its Save window up by the end of the read: Enter was then asked
  // about for Notepad, and refused after her yes because Notepad was not in front.
  describe("another window comes up in front while one is being read", () => {
    it("one of the task's own is read instead", async () => {
      const { host, window } = await afterFirst("do");
      host.comesUpOver.set(NOTEPAD, [FONT_DIALOG]);
      await expect(window.read()).resolves.toMatchObject({ handle: FONT_DIALOG, title: "Font" });
      expect(await window.stillInFront()).toBe(true);
      expect(host.lines).toContain("[task] another of its windows came up while it was read");
    });

    it("another app's, or one of ours, is not: what was read is what is judged before the act, as before", async () => {
      for (const up of [OTHER, ISLAND]) {
        const { host, window } = await afterFirst("do");
        host.comesUpOver.set(NOTEPAD, [up]);
        await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD });
        expect(host.calls).not.toContain(`read ${OTHER}`);
      }
    });

    it("two that keep covering each other are given up on after two", async () => {
      const { host, window } = await afterFirst("do");
      const other = 102;
      host.all.set(other, { ...host.all.get(FONT_DIALOG)! });
      host.comesUpOver.set(NOTEPAD, [FONT_DIALOG]);
      host.comesUpOver.set(FONT_DIALOG, [other, other]);
      host.comesUpOver.set(other, [FONT_DIALOG, FONT_DIALOG]);
      await window.read();
      expect(host.lines.filter((line) => line.includes("came up while it was read"))).toHaveLength(2);
    });
  });

  // Dialogs D1. As above, but later: up after the read, while the model is answering.
  describe("another window comes up after the read", () => {
    it("one of the task's own is noticed, until it has been read itself", async () => {
      const { host, window } = await afterFirst("do");
      await window.read();
      expect(await window.overtaken()).toBe(false);
      host.bringUp(FONT_DIALOG);
      expect(await window.overtaken()).toBe(true);
      await expect(window.read()).resolves.toMatchObject({ handle: FONT_DIALOG });
      expect(await window.overtaken()).toBe(false);
    });

    it("another app's, or one of ours, says nothing about the task", async () => {
      for (const up of [OTHER, ISLAND]) {
        const { host, window } = await afterFirst("do");
        host.bringUp(up);
        expect(await window.overtaken()).toBe(false);
      }
    });
  });

  // Her live look, 2026-12-24 (3.2): she pressed Save in the Save window, and the task stopped with "couldn't read". Seen
  // again with two real windows: the first read answers, the window goes, the second read fails.
  describe("the window closes while it is being read", () => {
    // Closed between two reads; Windows gives the front to what comes next a moment later.
    async function closing(next: number, mode: "show" | "do" = "do", lagMs = 200) {
      const r = await afterFirst(mode);
      r.host.bringUp(FONT_DIALOG);
      r.host.closesAfterRead = { handle: FONT_DIALOG, next, lagMs };
      return r;
    }

    it("the task's window behind it is read instead", async () => {
      const { host, window } = await closing(NOTEPAD);
      await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD, title: "Untitled - Notepad" });
      expect(host.lines).toContain("[task] the window closed while it was read");
      expect(await window.stillInFront()).toBe(true);
    });

    it("nothing at all in front for a moment is waited out, not taken for her leaving", async () => {
      const { window } = await closing(NOTEPAD, "do", 700);
      await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD });
    });

    it("another app behind it: judged as ever, so Do it stops and Show me follows", async () => {
      const { window } = await closing(OTHER);
      await expect(window.read()).rejects.toBeInstanceOf(SwitchedAway);
      const show = await closing(OTHER, "show");
      await expect(show.window.read()).resolves.toMatchObject({ handle: OTHER });
    });

    it("a window that is still there and can't be read is a failure, at once", async () => {
      const { host, window } = await afterFirst("do");
      host.unreadable.add(NOTEPAD);
      await expect(window.read()).rejects.toThrow("couldn't read");
      expect(host.calls).toEqual([`read ${NOTEPAD}`]);
    });

    it("window after window closing is given up on", async () => {
      const { host, window } = await afterFirst("do");
      for (let handle = 110; handle < 120; handle += 1) host.all.set(handle, { ...host.all.get(FONT_DIALOG)! });
      host.bringUp(110);
      host.closesAfterRead = { handle: 110, next: 111, lagMs: 0, chain: true };
      await expect(window.read()).rejects.toThrow("couldn't read");
      expect(host.all.has(112)).toBe(false);
      expect(host.all.has(113)).toBe(true);
    });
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

  // Keys K7 (her look, 2026-12-24, R4): Alt+F4 closed Notepad, and she was told she had switched windows.
  it("the task's own window is gone: closed, whatever has the front, and the same from a dialog of its", async () => {
    const { host, window } = await afterFirst();
    host.close(NOTEPAD, OTHER);
    expect(await window.afterAct()).toBe("closed");
    const dialog = await afterFirst();
    dialog.host.bringUp(FONT_DIALOG);
    await dialog.window.read();
    dialog.host.close(NOTEPAD, OTHER);
    expect(await dialog.window.afterAct()).toBe("closed");
  });

  it("off the screen a moment before it is gone: waited for, and only for so long", async () => {
    const { host, window } = await afterFirst();
    host.close(NOTEPAD, OTHER, 1_500);
    expect(await window.afterAct()).toBe("closed");
    const hidden = await afterFirst();
    hidden.host.close(NOTEPAD, OTHER, 60_000);
    const from = hidden.host.clock;
    expect(await hidden.window.afterAct()).toBe("switched");
    expect(hidden.host.clock - from).toBeLessThanOrEqual(CLOSING_LIMIT_MS + 500);
  });

  it("still on the screen: her switching is told at once", async () => {
    const { host, window } = await afterFirst();
    host.bringUp(OTHER);
    const from = host.clock;
    expect(await window.afterAct()).toBe("switched");
    expect(host.clock - from).toBeLessThanOrEqual(400);
  });

  it("only a dialog of the task's closes, and another app has the front: switched", async () => {
    const { host, window } = await afterFirst();
    host.bringUp(FONT_DIALOG);
    await window.read();
    host.all.delete(FONT_DIALOG);
    host.bringUp(OTHER);
    expect(await window.afterAct()).toBe("switched");
  });

  it("it goes later, before the next read: closed too, with another app or one of ours in front, and nothing else is read", async () => {
    for (const next of [OTHER, ISLAND]) {
      const { host, window } = await afterFirst();
      host.close(NOTEPAD, next);
      host.handBackWorks = false;
      host.calls.length = 0;
      await expect(window.read()).rejects.toBeInstanceOf(WindowClosed);
      expect(host.calls.filter((entry) => entry.startsWith("read"))).toEqual([]);
    }
  });

  it("Show me goes on to the window she is in, as before", async () => {
    const { host, window } = reader("show");
    await window.read();
    host.close(NOTEPAD, OTHER);
    await expect(window.read()).resolves.toMatchObject({ handle: OTHER });
  });

  it("before any read: switched (there is no task window to be in)", async () => {
    const { window } = reader("do");
    expect(await window.afterAct()).toBe("switched");
  });
});

// M45 F16. Asked after she clicks outside a walkthrough's box.
describe("movedOn: did her click change the window in front?", () => {
  it("another window, a dialog of the same app, or a new title has; the same window has not", async () => {
    const { host, window } = reader("show");
    expect(await window.movedOn()).toBe(false);
    await window.read();
    expect(await window.movedOn()).toBe(false);
    host.bringUp(FONT_DIALOG);
    expect(await window.movedOn()).toBe(true);
    host.bringUp(OTHER);
    expect(await window.movedOn()).toBe(true);
    host.bringUp(NOTEPAD);
    expect(await window.movedOn()).toBe(false);
    host.all.get(NOTEPAD)!.title = "Settings";
    expect(await window.movedOn()).toBe(true);
    // Read again: that is the title it has now.
    await window.read();
    expect(await window.movedOn()).toBe(false);
  });

  it("the bar, or nothing at all, in front has not; and nothing is moved by looking", async () => {
    const { host, window } = reader("show");
    await window.read();
    const calls = host.calls.length;
    for (const handle of [ISLAND, CONFIRM, 0]) {
      host.bringUp(handle);
      expect(await window.movedOn()).toBe(false);
    }
    expect(host.calls.length).toBe(calls);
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

  // Dialogs D2 (her live look, 2026-12-25, box 3): she pressed Yes, and was told she had switched windows.
  it("no window in front for a moment, as the question closes: asked again, then true", async () => {
    const { host, window } = await afterFirst();
    host.noneInFront(NOTEPAD, 1);
    expect(await window.stillInFront()).toBe(true);
    expect(host.calls).toEqual([]);
  });

  it("what comes up after that moment is judged as ever: hers elsewhere is false, and none at all is false in the end", async () => {
    const { host, window } = await afterFirst();
    host.noneInFront(OTHER, 1);
    expect(await window.stillInFront()).toBe(false);
    host.noneInFront(NOTEPAD, 5_000);
    expect(await window.stillInFront()).toBe(false);
    host.bringUp(FONT_DIALOG);
    expect(await window.stillInFront()).toBe(false);
    host.bringUp(NOTEPAD);
    host.all.get(NOTEPAD)!.rect = { x: 90, y: 10, width: 800, height: 600 };
    expect(await window.stillInFront()).toBe(false);
    // The log says which it was, and nothing of whose.
    expect(host.lines.slice(-4)).toEqual(["[task] not in front: another app", "[task] not in front: none is", "[task] not in front: another window of the task", "[task] not in front: it moved"]);
    expect(host.clock).toBeLessThan(1_500);
  });

  it("the next round's read waits it out too, and so does the hand-back", async () => {
    const { host, window } = await afterFirst();
    host.noneInFront(NOTEPAD, 1);
    await expect(window.read()).resolves.toMatchObject({ handle: NOTEPAD });
    const first = reader("do");
    first.host.noneInFront(ISLAND, 1);
    await expect(first.window.read()).resolves.toMatchObject({ handle: NOTEPAD });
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

  it("a page is judged by its window, never by a title that was not read", async () => {
    const { window, host } = inBrave();
    await window.read();
    host.all.get(PLAIN_BRAVE)!.title = "Another title - Brave";
    expect(await window.movedOn()).toBe(false);
    host.bringUp(OTHER);
    expect(await window.movedOn()).toBe(true);
  });

  it("nor by the title of the window read before it", async () => {
    const { window, browser, host } = inBrave();
    browser.current = plainLook({ name: "Test page" });
    expect("plain" in (await window.read())).toBe(false);
    browser.current = plainLook();
    // What was read as a desktop window is remembered as one only until the next task.
    window.start("do", { tab: `${PLAIN_TAB}42.1`, wanted: "" });
    expect("plain" in (await window.read())).toBe(true);
    host.all.get(PLAIN_BRAVE)!.title = "Another title - Brave";
    expect(await window.movedOn()).toBe(false);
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
