import { RestartBudget } from "../../core/recovery.ts";

// M42b. BRINGS A WINDOW'S PAGE BACK when it crashes or freezes. One per window: the notch, the jobs
// notch, the Voice Agent window. The confirm window is not guarded: there a crash is a No (M39e).
//
// Measured on Electron 45 (scripts/crash-recon.cjs):
//   * a crashed page reports `render-process-gone` in about 10 ms; the window stays up, empty;
//   * `reload()` brings the same page back in about 85 ms, in the same window, its preload run again;
//   * whatever is sent to a page before it has loaded is LOST, with no error. So the owner is told both
//     when the page goes and when it is back, and sends again;
//   * a FROZEN page reports nothing unless someone clicks or types on it, and then after 16 s. So while
//     a window is on screen its page is asked "are you there" (the preload answers), and after two
//     unanswered it is stopped on purpose, which then is an ordinary crash;
//   * `render-process-gone` MAY NEVER COME (scripts/page-lost-recon.cjs). Chromium learns of a page's
//     death from its pipe closing, and a program started in the same moment as the page inherits that
//     pipe and holds it open for as long as it runs. Found live: the key watcher starts with the window,
//     and the window's crash was never reported, 2 times in 2. No reload of any kind works on such a page.
//     So the guard also asks Windows whether the process is there, and if it died in silence has the app
//     let go of its own long-running helpers. That closes the pipe, and the event comes.

export const PING = "page:ping";
export const PONG = "page:pong";
export const PING_EVERY_MS = 10_000;
// Asked twice before it is called frozen: a PC waking from sleep runs out the first wait before the
// page has had a chance to answer.
export const ANSWER_LIMIT_MS = 5_000;
export const LOAD_LIMIT_MS = 15_000;
export const ALIVE_EVERY_MS = 2_000;
// After letting go of the helpers. The event then came in under 10 ms; past this, some other program
// holds the pipe (one the person had opened by voice) and is not ours to close.
export const SILENT_LIMIT_MS = 3_000;
const ABORTED = -3;

export interface GuardedWindow {
  isDestroyed(): boolean;
  isVisible(): boolean;
  on(event: "show" | "hide" | "closed" | "unresponsive", listener: () => void): unknown;
  webContents: GuardedPage;
}

export interface GuardedPage {
  on(event: "render-process-gone", listener: (event: unknown, details: { reason: string }) => void): unknown;
  on(event: "did-finish-load", listener: () => void): unknown;
  on(
    event: "did-fail-load",
    listener: (event: unknown, code: number, text: string, url: string, isMainFrame: boolean) => void,
  ): unknown;
  send(channel: string, ...args: unknown[]): void;
  reload(): void;
  forcefullyCrashRenderer(): void;
  isDevToolsOpened(): boolean;
  getOSProcessId(): number;
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // Signal 0 only asks.
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

export interface PageGuardHooks {
  // For the log: "the notch".
  name: string;
  // The page has just gone. Anything sent to it from now until `onBack` is lost.
  onGone?: () => void;
  onBack?: () => void;
  // Three times in ten minutes: it is not brought back again.
  onGaveUp: () => void;
  alive: (pid: number) => boolean;
  // Stops the app's long-running helper processes, which then start again (recovery/revive.ts).
  release: () => void;
  // Once per failure, when its outcome is known.
  report: (failure: { frozen: boolean; reason: string; recovered: boolean }) => void;
  log: (line: string) => void;
  now: () => number;
}

type Timer = ReturnType<typeof setTimeout>;

export class PageGuard {
  private readonly budget = new RestartBudget();
  private loaded = false;
  private stopped = false;
  // The failure being recovered from, kept until its outcome is known.
  private failure: { frozen: boolean; reason: string } | null = null;
  private frozen = false;
  private asked = 0;
  private unanswered = 0;
  private asking: Timer | undefined;
  private loading: Timer | undefined;
  private missing = 0;
  private readonly checking: ReturnType<typeof setInterval>;

  constructor(
    private readonly window: GuardedWindow,
    private readonly hooks: PageGuardHooks,
  ) {
    const page = window.webContents;
    page.on("render-process-gone", (_event, details) => this.gone(details.reason));
    page.on("did-finish-load", () => this.arrived());
    page.on("did-fail-load", (_event, code, _text, _url, isMainFrame) => {
      // Only while bringing it back. Our own reload cancelling an earlier load is not a failure.
      if (this.failure !== null && isMainFrame && code !== ABORTED) this.gone("launch-failed");
    });
    window.on("unresponsive", () => this.freeze("it ignored input"));
    window.on("show", () => {
      this.unanswered = 0;
      this.ask();
    });
    window.on("hide", () => clearTimeout(this.asking));
    window.on("closed", () => this.stop());
    this.checking = setInterval(() => this.check(), ALIVE_EVERY_MS);
  }

  // The app is closing, or Windows is: a page that goes now is not a failure.
  stop(): void {
    this.stopped = true;
    clearTimeout(this.asking);
    clearTimeout(this.loading);
    clearInterval(this.checking);
  }

  // On screen or not. Missing twice, because the event is normally only milliseconds behind.
  private check(): void {
    if (this.stopped || !this.loaded || this.window.isDestroyed()) return;
    this.missing = this.hooks.alive(this.window.webContents.getOSProcessId()) ? 0 : this.missing + 1;
    if (this.missing < 2) return;
    clearTimeout(this.asking);
    this.hooks.log(`[recovery] ${this.hooks.name}'s page died and Electron did not say so: restarting the helpers`);
    this.lost("silent");
    this.loading = setTimeout(() => this.giveUp("silent"), SILENT_LIMIT_MS);
    this.hooks.release();
  }

  // `page:pong`, from any window: only this page's answer to the latest question counts.
  answered(sender: unknown, number: unknown): void {
    if (this.stopped || !this.loaded || number !== this.asked) return;
    if (this.window.isDestroyed() || sender !== this.window.webContents) return;
    this.unanswered = 0;
    this.askIn(PING_EVERY_MS);
  }

  private askIn(ms: number): void {
    clearTimeout(this.asking);
    this.asking = setTimeout(() => this.ask(), ms);
  }

  private ask(): void {
    clearTimeout(this.asking);
    if (this.stopped || !this.loaded || this.window.isDestroyed() || !this.window.isVisible()) return;
    // A page paused in the debugger is not frozen.
    if (this.window.webContents.isDevToolsOpened()) return this.askIn(PING_EVERY_MS);
    this.asked += 1;
    this.window.webContents.send(PING, this.asked);
    this.asking = setTimeout(() => {
      this.unanswered += 1;
      if (this.unanswered >= 2) this.freeze("it stopped answering");
      else this.ask();
    }, ANSWER_LIMIT_MS);
  }

  private freeze(why: string): void {
    if (this.stopped || !this.loaded || this.window.isDestroyed()) return;
    this.hooks.log(`[recovery] ${this.hooks.name} froze (${why}): stopping its page`);
    this.frozen = true;
    clearTimeout(this.asking);
    this.window.webContents.forcefullyCrashRenderer();
  }

  private gone(reason: string): void {
    if (this.stopped || this.window.isDestroyed()) return;
    clearTimeout(this.asking);
    clearTimeout(this.loading);
    this.lost(reason);
    if (!this.budget.take(this.hooks.now())) return this.giveUp(reason);
    this.hooks.log(`[recovery] ${this.hooks.name}'s page went away (${reason}): bringing it back`);
    this.window.webContents.reload();
    this.loading = setTimeout(() => this.gone("launch-failed"), LOAD_LIMIT_MS);
  }

  private lost(reason: string): void {
    this.loaded = false;
    this.unanswered = 0;
    this.missing = 0;
    if (this.failure !== null) return;
    this.failure = { frozen: this.frozen, reason };
    this.frozen = false;
    this.hooks.onGone?.();
  }

  private giveUp(reason: string): void {
    const failure = this.failure ?? { frozen: false, reason };
    this.stop();
    this.hooks.log(`[recovery] ${this.hooks.name}'s page is gone (${reason}): not brought back`);
    this.hooks.report({ ...failure, recovered: false });
    this.hooks.onGaveUp();
  }

  private arrived(): void {
    if (this.stopped) return;
    clearTimeout(this.loading);
    this.loaded = true;
    const failure = this.failure;
    this.failure = null;
    if (failure !== null) {
      this.hooks.log(`[recovery] ${this.hooks.name} is back`);
      this.hooks.onBack?.();
      this.hooks.report({ ...failure, recovered: true });
    }
    this.ask();
  }
}
