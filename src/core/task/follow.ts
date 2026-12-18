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
// The host only reports and acts; every decision here is TypeScript with tests (CLAUDE.md, M27).
import type { NativeRect } from "../types.ts";
import { classifyTarget, type TargetFacts } from "./targets.ts";
import type { TaskElement, TaskMode, TaskWindowRead, TaskWindowReader } from "./types.ts";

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

// Another window is in front, not one of the app's own: she has moved on. Ends the run as switched.
export class SwitchedAway extends Error {
  constructor() {
    super("another window is in front");
    this.name = "SwitchedAway";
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

export class FollowingTaskWindow implements TaskWindowReader {
  private mode: TaskMode = "show";
  // The task's window's root owner, set at round 1 (and moved, in "Show me", when she brings another forward).
  private root: number | null = null;
  // The window read last, and where it was.
  private current: number | null = null;
  private currentRect: NativeRect | null = null;
  private lost = false;

  constructor(private readonly host: FollowHost) {}

  start(mode: TaskMode): void {
    this.mode = mode;
    this.root = null;
    this.current = null;
    this.currentRect = null;
    this.lost = false;
  }

  focusLost(): boolean {
    return this.lost;
  }

  async read(): Promise<TaskWindowRead> {
    if (this.current === null || this.root === null) return await this.readFirst();
    const front = await this.host.front();
    let handle: number;
    switch (judgeFront(front, this.root, this.host.ownWindows())) {
      case "task":
        handle = front.handle;
        break;
      case "ours":
        await this.bringToFront(this.current);
        handle = this.current;
        break;
      case "elsewhere":
        if (this.mode === "do") throw new SwitchedAway();
        // "Show me": she brought it forward herself, so it is followed.
        this.root = front.rootOwner;
        handle = front.handle;
        break;
    }
    return await this.readAt(handle, true);
  }

  // Round 1: the island steps aside, the snapshot window gets the keyboard back, and it is read.
  private async readFirst(): Promise<TaskWindowRead> {
    const target = this.host.snapshot();
    if (target === null) throw new Error("no window was snapshotted");
    await this.host.stepAside();
    await this.bringToFront(target);
    const front = await this.host.front();
    this.root = front.rootOwner;
    return await this.readAt(target, false);
  }

  // Give `target` the keyboard, if one of our own windows has it. Throws SwitchedAway when someone else's has it.
  private async bringToFront(target: number): Promise<void> {
    const own = this.host.ownWindows();
    const front = await this.host.front();
    if (front.handle === target) return;
    if (!own.includes(front.handle)) throw new SwitchedAway();
    await this.host.handBack(target, own);
    const until = this.host.now() + HAND_BACK_WAIT_MS;
    for (;;) {
      if ((await this.host.front()).handle === target) {
        this.host.log("[task] focus handed back");
        return;
      }
      if (this.host.now() >= until) break;
      await this.host.sleep(HAND_BACK_POLL_MS);
    }
    this.lost = true;
    this.host.log("[task] focus not handed back");
    throw new NotBroughtBack();
  }

  private async readAt(handle: number, settle: boolean): Promise<TaskWindowRead> {
    const facts = await this.host.facts(handle);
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
    return {
      handle,
      target: classifyTarget(facts, this.host.ownPid),
      app: appNameOf(facts, raw.title),
      title: raw.title,
      windowRect: raw.windowRect,
      elements: raw.elements,
    };
  }

  // After an act in "Do it": a window the act opens takes a moment to come up, so the front is watched until it
  // has not changed for SETTLE_STEADY_MS (at most SETTLE_LIMIT_MS), then judged.
  async afterAct(): Promise<"same" | "switched"> {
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
    return judgeFront(last, this.root, this.host.ownWindows()) === "elsewhere" ? "switched" : "same";
  }

  // Is the window read this round still in front, where it was? One of our own windows in front (a confirm just
  // closed) gets the keyboard handed back first. A check that cannot say is false.
  async stillInFront(): Promise<boolean> {
    const current = this.current;
    const rect = this.currentRect;
    if (current === null || rect === null) return false;
    let front = await this.host.front();
    if (this.host.ownWindows().includes(front.handle)) {
      try {
        await this.bringToFront(current);
      } catch {
        return false;
      }
      front = await this.host.front();
    }
    if (front.handle !== current) return false;
    const now = await this.host.rectOf(current);
    return now !== null && near(now, rect);
  }
}
