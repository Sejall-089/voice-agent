// M44e-3. Which window a task works in, round after round, and how the keyboard is given back to it
// (docs/M44-plan.md, "Since approval (M44e's own plan)").
//
// THE TASK'S WINDOW is the one the hotkey snapshotted (M16.9), together with every window it owns: a dialog an
// act opens (Notepad's Font, a Save As) is owned by the window it was opened from, so it has the same ROOT OWNER,
// and when it closes Windows gives the keyboard back to its owner. Judged from what the host reports (the window in
// front and its root owner), never by a process alone: every Store app's frame belongs to one shared process.
//
// THE APP'S OWN WINDOWS (the island, the confirm, the jobs notch, the marker) in front mean the keyboard should go
// back to the task's window: the island stepped aside at the start, or a confirm just closed. It goes back the way
// her four recon runs measured (scripts/ask-recon/focus-handback.ts: Alt then SetForegroundWindow, 8 of 8;
// hiding alone, UI Automation's SetFocus, blur and minimize all failed), and only from one of our own windows:
// a window of hers or another app's in front is never pulled away from.
//
// ANY OTHER WINDOW in front is her moving on. In "Do it" that ends the run ("You switched windows"). In "Show me"
// it is followed: her own click there may open Settings or a dialog.
//
// A WEB PAGE (M45d, "Do it" only): a browser window's tab is found and read by core/web/taskPages.ts, which also says
// whether a pop-up in front came from the task's own tab. "Show me" reads a browser as any other window.
//
// M45f: a browser that is neither of those (no extension in it, and not the agent's Chrome) is read and acted in through UI
// Automation instead (core/web/plainPages.ts), when it is one that was measured.
//
// WHAT THE TASK OPENS BECOMES THE TASK'S (M45d): a site in a new tab, or an app's window (open.ts). Windows often leaves
// such a window behind the one in front, so it is brought forward, but only from the task's own window, one of ours, or a
// window the launch itself put up: never over something she went to meanwhile.
//
// The host only reports and acts; every decision here is TypeScript with tests (CLAUDE.md, M27).
import type { NativeRect } from "../types.ts";
import type { TaskPages } from "../web/taskPages.ts";
import type { PlainPages } from "../web/plainPages.ts";
import { launchedWindow, NO_BROWSER, WINDOW_NOT_FOUND, type Opened, type OpenWindow, type TaskOpener } from "./open.ts";
import { classifyTarget, type TargetFacts } from "./targets.ts";
import type { TaskElement, TaskMode, TaskStart, TaskWindow, TaskWindowRead, TaskWindowReader } from "./types.ts";

// The window in front, as the host read it: its handle (0: none) and its root owner (itself when it has none).
export interface Front {
  handle: number;
  rootOwner: number;
}

export type FrontJudgement = "task" | "ours" | "elsewhere";

// Whose window is in front. `root` is the task's window's root owner; `own` the app's own windows.
export function judgeFront(front: Front, root: number, own: readonly number[]): FrontJudgement {
  if (front.handle === 0) return "elsewhere";
  if (own.includes(front.handle)) return "ours";
  if (front.rootOwner === root) return "task";
  return "elsewhere";
}

// The keyboard could not be given back to the task's window. Ends the run with FOCUS_NOT_BACK; nothing is acted on.
export class NotBroughtBack extends Error {
  constructor() {
    super("the task's window could not be brought back to the front");
    this.name = "NotBroughtBack";
  }
}

// M45 F18. She has paused the task, so the keyboard stays where she has it. The engine waits for Resume and reads again.
export class Paused extends Error {
  constructor() {
    super("the task is paused");
    this.name = "Paused";
  }
}

// Another window is in front, not one of the app's own: she has moved on. Ends the run as switched.
export class SwitchedAway extends Error {
  constructor() {
    super("another window is in front");
    this.name = "SwitchedAway";
  }
}

// Keys K7. The task's own window is gone: a step closed it, or it closed. Not her moving on, though the run ends either way.
export class WindowClosed extends Error {
  constructor() {
    super("the task's window closed");
    this.name = "WindowClosed";
  }
}

// What the reader needs from main (the UIA host, the input host, the island). Async throughout, as the real ones are.
export interface FollowHost {
  // The window the hotkey snapshotted for this instruction, or null when there was none.
  snapshot(): number | null;
  front(): Promise<Front>;
  // The app's own windows a person does not open: the island, the confirm, the jobs notch, the marker. NOT the
  // Voice Agent window, which she opens herself: her going there is her moving on.
  ownWindows(): readonly number[];
  // The window's controls and title (the host's TASKENUM).
  read(handle: number): Promise<{ title: string; windowRect: NativeRect; elements: readonly TaskElement[] }>;
  facts(handle: number): Promise<TargetFacts>;
  // Where the window is now, or null when it cannot be read.
  rectOf(handle: number): Promise<NativeRect | null>;
  // Give `target` the keyboard: Alt, then SetForegroundWindow, from the input host, which sends the Alt only while
  // one of `own` is in front. Says nothing about whether it worked: `front()` is read back for that.
  handBack(target: number, own: readonly number[]): Promise<void>;
  // M45d. The windows on screen, top first (core/task/open.ts).
  windows(): Promise<readonly OpenWindow[]>;
  // M45d. Put `target` in front, while `from` is the window in front. Like handBack, it says nothing about whether it
  // worked.
  bringForward(target: number, from: number): Promise<void>;
  // The island steps aside for the task (hidden).
  stepAside(): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
  ownPid: number;
  log(line: string): void;
}

// Recon R5 (M44a): a window settles within 3 s; it is taken as settled once its control count and title have not
// changed over 300 ms.
export const SETTLE_LIMIT_MS = 3_000;
export const SETTLE_STEADY_MS = 300;
// How long the foreground is watched after a hand-back. Her runs read it 400 ms after the call.
export const HAND_BACK_WAIT_MS = 600;
const HAND_BACK_POLL_MS = 100;
// How long "no window is in front" is asked again before it is believed (`frontNow`).
export const NONE_LIMIT_MS = 300;
const NONE_POLL_MS = 20;
// How many windows may close while they are being read before it is a failure after all.
const CLOSED_LIMIT = 2;
// How many times a window that came up over the one just read is read instead.
const COVERED_LIMIT = 2;
// How long a window that has left the screen is given to be gone (scripts/alt-f4-recon.ps1: Notepad was, within 2 s).
export const CLOSING_LIMIT_MS = 2_000;
// M45d. How long an app's window is waited for, and how long before one that was already open is taken as the answer.
export const LAUNCH_LIMIT_MS = 8_000;
export const ALREADY_OPEN_MS = 2_500;
const LAUNCH_POLL_MS = 250;
// A site's window, after its page has loaded.
export const SITE_WINDOW_MS = 3_000;
// A window that moved by more than this between the read and the check has moved (DIP rounding aside).
const RECT_SLACK = 2;

// The app as the model is told it: the process, or the title for a Store app (whose frame is ApplicationFrameHost's).
export function appNameOf(facts: TargetFacts, title: string): string {
  const process = facts.processName;
  if (process.toLowerCase() === "applicationframehost") return title.length > 0 ? title : "An app";
  if (process.toLowerCase() === "systemsettings") return "Settings";
  return process.length === 0 ? "An app" : process.charAt(0).toUpperCase() + process.slice(1);
}

function near(a: NativeRect, b: NativeRect): boolean {
  return (
    Math.abs(a.x - b.x) <= RECT_SLACK &&
    Math.abs(a.y - b.y) <= RECT_SLACK &&
    Math.abs(a.width - b.width) <= RECT_SLACK &&
    Math.abs(a.height - b.height) <= RECT_SLACK
  );
}

const NEVER = new AbortController().signal;

export class FollowingTaskWindow implements TaskWindowReader, TaskOpener {
  private mode: TaskMode = "show";
  private wanted = "";
  // The window she asked in. Taken as the task starts: pausing it is a hotkey press, which takes a snapshot of its own.
  private asked: number | null = null;
  private paused: () => boolean = () => false;
  // She pressed Resume, and the task's window has not been brought back yet.
  private returning = false;
  // The task's window's root owner, set at round 1 (and moved, in "Show me", when she brings another forward).
  private root: number | null = null;
  // The window read last, and where it was.
  private current: number | null = null;
  private currentRect: NativeRect | null = null;
  // Its title then, for a window read through UI Automation.
  private currentTitle: string | null = null;
  private lost = false;
  // M45d. What was read last is a web page of `pages`.
  private onPage = false;
  // The browser window that page was in. Kept when a later look at it fails, which `onPage` is not.
  private pageRoot: number | null = null;
  // M45f. What was read last is a page of `plain`; and the window that was, so `pages` is not asked of it every round.
  private onPlain = false;
  private plainRoot: number | null = null;

  // `pages`: null when there is no browser to work in.
  constructor(
    private readonly host: FollowHost,
    private readonly pages: TaskPages | null = null,
    private readonly plain: PlainPages | null = null,
  ) {}

  start(mode: TaskMode, from: TaskStart = { tab: null, wanted: "" }): void {
    this.mode = mode;
    this.wanted = from.wanted;
    this.asked = this.host.snapshot();
    this.paused = () => from.paused?.() ?? false;
    this.returning = false;
    this.onPage = false;
    this.pageRoot = null;
    this.onPlain = false;
    this.plainRoot = null;
    this.pages?.start(from.tab);
    this.plain?.start(from.tab);
    this.root = null;
    this.current = null;
    this.currentRect = null;
    this.lost = false;
  }

  focusLost(): boolean {
    return this.lost;
  }

  resumed(): void {
    this.returning = true;
  }

  async finish(): Promise<void> {
    this.plain?.finish();
    await this.pages?.finish();
  }

  cancelled(): AbortSignal {
    return this.pages?.cancelled ?? NEVER;
  }

  async read(): Promise<TaskWindowRead | TaskWindow> {
    try {
      return await this.readNext();
    } catch (error) {
      const elsewhere = error instanceof SwitchedAway || error instanceof NotBroughtBack;
      if (elsewhere && this.mode === "do" && (await this.closed())) throw new WindowClosed();
      throw error;
    }
  }

  // Is the window the task was in gone altogether? Asked only once the run is ending: it says why, never whether to go on.
  // A closing window can be off the screen a moment before it is gone, and it still has a place until then. One that is on the
  // screen is not closing, so her switching is told at once.
  private async closed(): Promise<boolean> {
    const { root } = this;
    if (root === null) return false;
    for (const until = this.host.now() + CLOSING_LIMIT_MS; ; await this.host.sleep(HAND_BACK_POLL_MS)) {
      if ((await this.host.rectOf(root)) === null) return true;
      if (this.host.now() >= until || (await this.host.windows()).some(({ handle }) => handle === root)) return false;
    }
  }

  private async readNext(): Promise<TaskWindowRead | TaskWindow> {
    if (this.returning) await this.comeBack();
    if (this.current === null || this.root === null) return await this.readFirst();
    // She pressed Save in the window that was being read, and it closed (her live look, 2026-12-24, 3.2). That is no failure:
    // what comes to the front in its place is judged and read instead.
    let covered = 0;
    for (let closed = 0; ; ) {
      const handle = await this.inFront(this.current, this.root);
      let read: TaskWindowRead | TaskWindow;
      try {
        read = await this.readAt(handle, true);
      } catch (error) {
        if (closed === CLOSED_LIMIT || (await this.host.rectOf(handle)) !== null) throw error;
        closed += 1;
        this.host.log("[task] the window closed while it was read");
        await this.cameToFront((now) => now.handle !== 0 && now.handle !== handle);
        continue;
      }
      if (covered === COVERED_LIMIT || !(await this.isCovered(handle))) return read;
      covered += 1;
      this.host.log("[task] another of its windows came up while it was read");
    }
  }

  // Keys K8. Has another of the task's own windows come up in front of the one just read? Notepad's Save window came up while
  // Notepad was read: its controls were in Notepad's list, and every key and press meant for them was then for a window that
  // was not in front. A page is read by its browser's window, whatever bubble is over it.
  private async isCovered(handle: number): Promise<boolean> {
    if (this.onPage || this.onPlain) return false;
    const front = await this.host.front();
    return front.handle !== handle && judgeFront(front, this.root!, this.host.ownWindows()) === "task";
  }

  async overtaken(): Promise<boolean> {
    return this.current !== null && this.root !== null && (await this.isCovered(this.current));
  }

  // The window in front, for deciding whose it is. Dialogs D2: as one window closes and the next comes up, Windows says for up to
  // 1 ms that none is in front (measured 15 times in 15 as a question closed). Asked just then, her yes was taken for her leaving.
  private async frontNow(): Promise<Front> {
    for (const until = this.host.now() + NONE_LIMIT_MS; ; await this.host.sleep(NONE_POLL_MS)) {
      const front = await this.host.front();
      if (front.handle !== 0 || this.host.now() >= until) return front;
    }
  }

  // The window to read this round, judged by whose is in front.
  private async inFront(current: number, root: number): Promise<number> {
    const front = await this.frontNow();
    let handle: number;
    switch (judgeFront(front, root, this.host.ownWindows())) {
      case "task":
        handle = front.handle;
        break;
      case "ours":
        await this.bringToFront(current);
        handle = current;
        break;
      case "elsewhere":
        // "Show me": she brought it forward herself, so it is followed. "Do it": only a pop-up of the task's own page.
        if (this.mode === "do" && !(await this.popUp(front))) throw new SwitchedAway();
        this.root = front.rootOwner;
        handle = front.handle;
        break;
    }
    return handle;
  }

  // Round 1: the island steps aside, the snapshot window gets the keyboard back, and it is read.
  private async readFirst(): Promise<TaskWindowRead | TaskWindow> {
    const target = this.asked;
    if (target === null) throw new Error("no window was snapshotted");
    await this.host.stepAside();
    await this.bringToFront(target);
    const front = await this.frontNow();
    this.root = front.rootOwner;
    return await this.readAt(target, false);
  }

  // Give `target` the keyboard, if one of our own windows has it. Throws SwitchedAway when someone else's has it.
  private async bringToFront(target: number): Promise<void> {
    const own = this.host.ownWindows();
    const front = await this.frontNow();
    if (front.handle === target) return;
    if (!own.includes(front.handle)) throw new SwitchedAway();
    // Asked last, with nothing awaited between it and the hand-back: the bar she just opened is one of ours too.
    if (this.paused()) throw new Paused();
    await this.host.handBack(target, own);
    if (await this.cameToFront((now) => now.handle === target)) {
      this.host.log("[task] focus handed back");
      return;
    }
    this.lost = true;
    this.host.log("[task] focus not handed back");
    throw new NotBroughtBack();
  }

  private async cameToFront(there: (front: Front) => boolean): Promise<boolean> {
    const until = this.host.now() + HAND_BACK_WAIT_MS;
    for (;;) {
      if (there(await this.host.front())) return true;
      if (this.host.now() >= until) return false;
      await this.host.sleep(HAND_BACK_POLL_MS);
    }
  }

  // M45 F18. After Resume. She may be anywhere: the bar, another app, another tab. Pressing Resume asks for the task's
  // window, so it is brought forward from any of them, and read back. A dialog of its that she closed meanwhile is
  // gone; the window it belonged to is then the task's.
  private async comeBack(): Promise<void> {
    this.returning = false;
    this.lost = false;
    await this.host.stepAside();
    const last = this.current ?? this.asked;
    if (last === null) return;
    const target = this.root !== null && (await this.host.rectOf(last)) === null ? this.root : last;
    const front = await this.frontNow();
    const its = (now: Front): boolean => now.handle === target || (this.root !== null && now.handle !== 0 && now.rootOwner === this.root);
    if (!its(front)) {
      if (this.host.ownWindows().includes(front.handle)) await this.bringToFront(target);
      else {
        if (this.paused()) throw new Paused();
        await this.host.bringForward(target, front.handle);
        if (!(await this.cameToFront(its))) {
          this.lost = true;
          this.host.log("[task] window not brought back");
          throw new NotBroughtBack();
        }
      }
      this.host.log("[task] window brought back");
    }
    if (this.pageRoot !== null && this.pageRoot === this.root) await this.pages?.comeBack();
  }

  private async readAt(handle: number, settle: boolean): Promise<TaskWindowRead | TaskWindow> {
    const facts = await this.host.facts(handle);
    const target = classifyTarget(facts, this.host.ownPid);
    this.onPage = false;
    this.onPlain = false;
    this.currentTitle = null;
    if (target === "browser" && this.mode === "do") {
      // The browser's window, not a bubble or a list of its that may be in front of it.
      const root = this.root!;
      const about = { app: appNameOf(facts, ""), wanted: this.wanted };
      const page = this.plainRoot === root || this.pages === null ? null : await this.pages.read(root, about);
      if (page !== null) {
        this.onPage = true;
        this.pageRoot = root;
        this.current = root;
        this.currentRect = page.windowRect;
        return page;
      }
      const plain = this.plain === null ? null : await this.plain.read(root, handle, { ...about, program: facts.processName });
      if (plain !== null) {
        this.onPlain = true;
        this.plainRoot = root;
        this.current = root;
        this.currentRect = plain.windowRect;
        return plain;
      }
    }
    let raw = await this.host.read(handle);
    if (settle) {
      const until = this.host.now() + SETTLE_LIMIT_MS;
      while (this.host.now() < until) {
        await this.host.sleep(SETTLE_STEADY_MS);
        const again = await this.host.read(handle);
        const steady = again.elements.length === raw.elements.length && again.title === raw.title;
        raw = again;
        if (steady) break;
      }
    }
    this.current = handle;
    this.currentRect = raw.windowRect;
    this.currentTitle = raw.title;
    return {
      handle,
      target,
      app: appNameOf(facts, raw.title),
      title: raw.title,
      windowRect: raw.windowRect,
      elements: raw.elements,
    };
  }

  // After an act in "Do it": a window the act opens takes a moment to come up, so the front is watched until it
  // has not changed for SETTLE_STEADY_MS (at most SETTLE_LIMIT_MS), then judged.
  async afterAct(): Promise<"same" | "switched" | "closed"> {
    if (this.root === null) return "switched";
    let last = await this.host.front();
    let steadySince = this.host.now();
    const until = steadySince + SETTLE_LIMIT_MS;
    while (this.host.now() - steadySince < SETTLE_STEADY_MS && this.host.now() < until) {
      await this.host.sleep(HAND_BACK_POLL_MS);
      const front = await this.host.front();
      if (front.handle !== last.handle) {
        last = front;
        steadySince = this.host.now();
      }
    }
    // One of ours in front is not her moving on: the next read gives the keyboard back.
    if (judgeFront(last, this.root, this.host.ownWindows()) !== "elsewhere") return "same";
    if (await this.popUp(last)) return "same";
    return (await this.closed()) ? "closed" : "switched";
  }

  // M45d. Is the window in front one the task's own page opened, or went back to?
  private async popUp(front: Front): Promise<boolean> {
    return this.onPage && front.handle !== 0 && (await this.pages!.wentTo(front.rootOwner));
  }

  // M45 F16. Looks only: the keyboard is not touched, as she has just clicked somewhere.
  async movedOn(): Promise<boolean> {
    const { current, currentTitle } = this;
    if (current === null) return false;
    const front = await this.host.front();
    // No window has it for a moment as one closes and the next comes up.
    if (front.handle === 0 || this.host.ownWindows().includes(front.handle)) return false;
    if (front.handle !== current) return true;
    return currentTitle !== null && (await this.host.read(current)).title !== currentTitle;
  }

  // Is the window read this round still in front, where it was? One of our own windows in front (a confirm just
  // closed) gets the keyboard handed back first. A check that cannot say is false.
  async stillInFront(): Promise<boolean> {
    const current = this.current;
    const rect = this.currentRect;
    if (current === null || rect === null) return false;
    let front = await this.frontNow();
    if (this.host.ownWindows().includes(front.handle)) {
      try {
        await this.bringToFront(current);
      } catch {
        return false;
      }
      front = await this.frontNow();
    }
    // Said in the log, since "switched" alone could not tell her leaving from anything else (D2). No handle and no title.
    const not = (why: string): false => {
      this.host.log(`[task] not in front: ${why}`);
      return false;
    };
    const whose = front.handle === 0 ? "none is" : judgeFront(front, this.root ?? current, this.host.ownWindows()) === "task" ? "another window of the task" : "another app";
    // M45d. A page: its own window in front, and its tab the one showing. Where the window is does not matter, because
    // nothing in a page is found by its place on the screen.
    if (this.onPage) return front.rootOwner === current && (await this.pages!.showing());
    // M45f. The browser's own frame in front (not a dialog of it), and the task's tab showing.
    if (this.onPlain) return front.handle === current && (await this.plain!.showing());
    if (front.handle !== current) return not(whose);
    const now = await this.host.rectOf(current);
    if (now === null) return not("it closed");
    return near(now, rect) || not("it moved");
  }

  // M45d. A site in a new tab, which becomes the task's, with its window in front.
  async site(url: string, signal: AbortSignal): Promise<Opened> {
    const { pages } = this;
    if (pages === null) return { refused: NO_BROWSER };
    const opened = await pages.open(url);
    if (opened !== "ok") return opened;
    let window = await pages.window();
    for (const until = this.host.now() + SITE_WINDOW_MS; window === null && !signal.aborted && this.host.now() < until; window = await pages.window()) {
      await this.host.sleep(LAUNCH_POLL_MS);
    }
    if (window === null) return { refused: WINDOW_NOT_FOUND };
    const moved = await this.moveTo(window, () => false, signal);
    // Until the next read: the tab showing is this one, so a check in between asks about it.
    this.onPage = moved === "ok";
    return moved;
  }

  // M45d. An app's window, which becomes the task's. `launch`'s own refusal passes through.
  async app(name: string, launch: () => Promise<unknown>, signal: AbortSignal): Promise<Opened> {
    const before = new Set((await this.host.windows()).map(({ handle }) => handle));
    const frontBefore = (await this.host.front()).handle;
    await launch();
    const started = this.host.now();
    let seen = 0;
    while (!signal.aborted && this.host.now() - started < LAUNCH_LIMIT_MS) {
      await this.host.sleep(LAUNCH_POLL_MS);
      const [now, front] = [await this.host.windows(), await this.host.front()];
      const found = launchedWindow({ name, before, frontBefore, now, front: front.rootOwner, own: this.host.ownWindows() });
      // Twice running, so a splash screen that is already going is not taken for the app.
      const steady = found !== null && found.window.handle === seen;
      seen = found?.window.handle ?? 0;
      if (found === null || !steady) continue;
      if (!found.fresh && this.host.now() - started < ALREADY_OPEN_MS) continue;
      return await this.moveTo(found.window, (handle) => !before.has(handle), signal);
    }
    return { refused: WINDOW_NOT_FOUND };
  }

  // The task goes on in this window, brought to the front when it is not. `launched`: was this window in front put up by
  // what the task just opened?
  private async moveTo(window: OpenWindow, launched: (handle: number) => boolean, signal: AbortSignal): Promise<Opened> {
    const { handle } = window;
    const front = await this.host.front();
    if (front.rootOwner !== handle) {
      if (signal.aborted) return "switched";
      const theirs = judgeFront(front, this.root!, this.host.ownWindows()) === "elsewhere" && !launched(front.rootOwner);
      if (theirs) return "switched";
      await this.host.bringForward(handle, front.handle);
      if (!(await this.cameToFront((now) => now.rootOwner === handle))) {
        this.lost = true;
        this.host.log("[task] opened window not brought forward");
        return "switched";
      }
      this.host.log("[task] opened window brought forward");
    }
    this.root = handle;
    this.current = handle;
    this.currentRect = window.rect;
    this.onPage = false;
    this.onPlain = false;
    this.plainRoot = null;
    return "ok";
  }
}
