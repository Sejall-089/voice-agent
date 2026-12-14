import { mayRestart } from "../../core/recovery.ts";
import { describeFailure } from "../runInstruction.ts";

// M42b. THE MAIN PROCESS HIT AN ERROR NOTHING CAUGHT. Before this, Electron showed its own box of code
// and the app carried on half working, or, if it broke while starting, sat there with no window and no
// hotkey. Now it restarts by itself and says nothing; after three restarts in ten minutes it stops and
// says so.
//
// A RESTART NEVER RE-RUNS ANYTHING. The first thing the new copy does with the jobs is `restore()`,
// which marks whatever was running "interrupted" (core/jobs/JobManager.ts). Nothing is handed over.
//
// It restarts with relaunch + quit, never exit: quitting is what releases the PowerShell helpers and
// Piper (main.ts will-quit). If quitting itself is stuck, it exits after five seconds.

export const QUIT_LIMIT_MS = 5_000;
export const LAST_SEND_LIMIT_MS = 3_000;

export const STOPPED_TITLE = "Voice Agent has stopped";
export const STOPPED_TEXT =
  "It ran into a problem and couldn't recover after three tries.\n\n" +
  "Start it again from the Start menu. If it keeps stopping, restart your PC and try once more.";

export interface AppRecoveryDeps {
  store: { restarts(now: number): number[]; noteRestart(now: number): boolean };
  now: () => number;
  // Written down only: the new copy sends it once it is up.
  record: (error: unknown, recovered: boolean) => void;
  sendWaiting: () => Promise<void>;
  relaunch: () => void;
  quit: () => void;
  exit: (code: number) => void;
  // A box with an OK button. Returns once it is closed.
  say: (title: string, text: string) => void;
  log: (line: string) => void;
}

export class AppRecovery {
  private failed = false;
  private quitting = false;

  constructor(private readonly deps: AppRecoveryDeps) {}

  // The app is closing because someone asked. An error on the way out must not bring it back.
  noteQuitting(): void {
    this.quitting = true;
  }

  // Only the first counts: the rest are the same failure, coming apart.
  fatal(error: unknown): void {
    if (this.failed) return;
    this.failed = true;
    const { deps } = this;
    if (this.quitting) {
      deps.log(`[recovery] an error while closing: ${describeFailure(error)}`);
      deps.record(error, true);
      deps.exit(1);
      return;
    }
    const now = deps.now();
    if (mayRestart(deps.store.restarts(now), now) && deps.store.noteRestart(now)) {
      deps.log(`[recovery] restarting the app after: ${describeFailure(error)}`);
      deps.record(error, true);
      deps.relaunch();
      this.leave();
      return;
    }
    deps.log(`[recovery] giving up after: ${describeFailure(error)}`);
    deps.record(error, false);
    // No new copy will send it, so it gets a moment now.
    const limit = new Promise<void>((resolve) => setTimeout(resolve, LAST_SEND_LIMIT_MS));
    void Promise.race([deps.sendWaiting(), limit]).then(() => {
      deps.say(STOPPED_TITLE, STOPPED_TEXT);
      this.leave();
    });
  }

  private leave(): void {
    setTimeout(() => this.deps.exit(1), QUIT_LIMIT_MS);
    this.deps.quit();
  }
}
