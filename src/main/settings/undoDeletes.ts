import { HISTORY_UNDO_MS } from "../../core/historySearch.ts";

// Deleting something from the Voice Agent window, with Undo (M39g for History; a routine since M47e).
//
// The page drops it at once and offers Undo for UNDO_MS. The delete itself waits here, in MAIN, for those seconds, and
// then commits; Undo inside them means nothing was ever deleted. It is held in main, not in the page, so closing the
// window or quitting the app cannot lose a delete the person asked for: both commit every waiting one at once
// (`commitAll`), and then nothing is left to undo.

export const UNDO_MS = HISTORY_UNDO_MS;

export interface UndoDeletesDeps {
  // "history entry", "routine": for the log.
  what: string;
  // Deletes it, and says so in one log line with no text of the person's. May throw: a database another program has
  // locked. Logged, never thrown on.
  commit(id: string): string;
  log(line: string): void;
  setTimer?: ((callback: () => void, ms: number) => unknown) | undefined;
  clearTimer?: ((handle: unknown) => void) | undefined;
}

export class UndoDeletes {
  private readonly waiting = new Map<string, unknown>();

  constructor(private readonly deps: UndoDeletesDeps) {}

  // Starts the wait. A second request for the same one keeps the first wait.
  schedule(id: string): void {
    if (this.waiting.has(id)) return;
    const setTimer = this.deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
    this.waiting.set(
      id,
      setTimer(() => this.commit(id), UNDO_MS),
    );
  }

  // True when it was still waiting: nothing has been deleted, and nothing will be.
  undo(id: string): boolean {
    if (!this.waiting.has(id)) return false;
    this.stopTimer(id);
    this.waiting.delete(id);
    this.deps.log(`[settings] ${this.deps.what} delete undone`);
    return true;
  }

  // The window closed, or the app is quitting: every waiting delete goes now.
  commitAll(): void {
    for (const id of [...this.waiting.keys()]) {
      this.stopTimer(id);
      this.commit(id);
    }
  }

  // What a page must not show: it is as good as gone.
  hidden(): ReadonlySet<string> {
    return new Set(this.waiting.keys());
  }

  private stopTimer(id: string): void {
    const clear = this.deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    clear(this.waiting.get(id));
  }

  private commit(id: string): void {
    if (!this.waiting.delete(id)) return;
    try {
      this.deps.log(this.deps.commit(id));
    } catch {
      this.deps.log(`[settings] deleting a ${this.deps.what} failed: the database refused`);
    }
  }
}
