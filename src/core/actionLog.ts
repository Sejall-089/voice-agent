import type { ActionLog, ActionLogEntry } from "./types.ts";

// M1 in-memory action log. Public arrays are inspectable by tests. M3 replaces this
// with the SQLite action_log table (spec.md §7); the ActionLog interface stays the same.
export class InMemoryActionLog implements ActionLog {
  public readonly entries: ActionLogEntry[] = [];
  public readonly misses: string[] = [];

  logAction(entry: ActionLogEntry): void {
    this.entries.push(entry);
  }

  logMiss(instruction: string, stamp?: { jobId: string; detached: boolean }): void {
    this.misses.push(instruction);
    this.entries.push({
      ts: new Date().toISOString(),
      instruction,
      tool: null,
      arguments: null,
      result: null,
      status: "no_tool",
      ...(stamp ?? {}),
    });
  }

  // Rows a detached job wrote are skipped (M23), exactly as SqliteMemory.getLast skips them.
  getLast(): ActionLogEntry | null {
    return this.getRecent(1)[0] ?? null;
  }

  // M36. Oldest first, detached rows skipped — the same rule as SqliteMemory.getRecent.
  getRecent(limit: number): ActionLogEntry[] {
    const kept = this.entries.filter((entry) => entry.detached !== true);
    const count = Math.max(0, Math.floor(limit));
    return count === 0 ? [] : kept.slice(-count);
  }
}
