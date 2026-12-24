// The host behind core/task/follow.ts, for tests: the windows on her desktop and what the input host does to them.
// The host is a fake with its OWN rules, written from what her focus-handback runs measured, not from the reader:
// - the window in front changes only when something makes it (a hand-back that works, or the test's own "her click");
// - a hand-back works only while one of the app's own windows is in front (the input host sends the Alt only then),
//   and lands a little later, as the real one does (her runs read it 400 ms after the call);
// - every call is async with a delay (CLAUDE.md: an async fake must have one).
import { ElementNotFoundError } from "../../src/core/errors.ts";
import type { FollowHost, Front } from "../../src/core/task/follow.ts";
import type { OpenWindow } from "../../src/core/task/open.ts";
import type { TargetFacts } from "../../src/core/task/targets.ts";
import type { TaskElement } from "../../src/core/task/types.ts";
import type { NativeRect } from "../../src/core/types.ts";

export const ISLAND = 900;
export const CONFIRM = 901;
export const NOTEPAD = 100;
export const FONT_DIALOG = 101; // owned by Notepad
export const OTHER = 200;
export const OWN_PID = 4242;

export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));

export const element = (name: string): TaskElement =>
  ({ name, controlType: "Button", rect: { x: 0, y: 0, width: 10, height: 10 }, actions: ["invoke"], states: {}, password: false }) as unknown as TaskElement;

export interface FakeWindow {
  rootOwner: number;
  facts: TargetFacts;
  title: string;
  rect: NativeRect;
  // Each read takes the next list; the last repeats.
  reads: (readonly TaskElement[])[];
}

export const facts = (processName: string, pid: number): TargetFacts => ({
  className: "Notepad",
  processName,
  image: `C:\\Windows\\${processName}.exe`,
  pid,
  integrity: 8192,
  ownIntegrity: 8192,
});

export class FakeHost implements FollowHost {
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

  // This window closes just after it is read, and `next` has the front `lagMs` later (nothing has it until then). As her
  // reader reports it: the next read of it fails, and it has no place. `chain`: so does each one that comes up after it.
  closesAfterRead: { handle: number; next: number; lagMs: number; chain?: boolean } | null = null;
  // Each time `over` is read, the next of these comes up in front of it, as Notepad's Save window does a moment after Ctrl+S.
  readonly comesUpOver = new Map<number, number[]>();
  // Still there, and can't be read.
  readonly unreadable = new Set<number>();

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
    if (window === undefined || this.unreadable.has(handle)) throw new ElementNotFoundError("unreadable", "I couldn't read that window's controls just then.");
    if (this.closesAfterRead?.handle === handle) {
      const { next, lagMs, chain } = this.closesAfterRead;
      this.all.delete(handle);
      this.foreground = 0;
      this.landsAt = { at: this.clock + lagMs, handle: next };
      this.closesAfterRead = chain === true ? { handle: next, next: next + 1, lagMs, chain } : null;
    }
    const up = this.comesUpOver.get(handle)?.shift();
    if (up !== undefined) this.foreground = up;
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
    this.land();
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
      .filter(([handle, window]) => window.rootOwner === handle && window.title !== "" && !this.hidden.has(handle))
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
  // Off the screen, and still there until this time: it has a place, and is not listed (measured on a real window, 2026-12-24).
  readonly hidden = new Map<number, number>();
  // A window closes, with the ones it owns, and `next` has the front. It is gone `lagMs` after it leaves the screen.
  close(root: number, next: number, lagMs = 0): void {
    for (const [handle, { rootOwner }] of [...this.all]) if (rootOwner === root) this.hidden.set(handle, this.clock + lagMs);
    this.foreground = next;
    this.land();
  }
  // One window closes and `next` has the front `ms` later; until then none has it.
  noneInFront(next: number, ms: number): void {
    this.foreground = 0;
    this.landsAt = { at: this.clock + ms, handle: next };
  }
  // Her own click, or a window an act opened, coming to the front.
  bringUp(handle: number): void {
    this.foreground = handle;
  }
  private land(): void {
    for (const [handle, goneAt] of [...this.hidden]) if (this.clock >= goneAt) (this.hidden.delete(handle), this.all.delete(handle));
    if (this.landsAt !== null && this.clock >= this.landsAt.at) {
      this.foreground = this.landsAt.handle;
      this.landsAt = null;
    }
  }
}
