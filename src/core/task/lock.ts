// One task at a time (M44b). The app builds a planner per job (M23), so the lock is one object made once in main
// and handed to every planner: a second task, while one runs, is refused before anything is read or asked.
export const ONE_TASK_AT_A_TIME = "I'm already doing a task. Stop it first, then ask again.";

export class TaskLock {
  private held = false;

  // True when this caller now holds the lock. Every true is followed by exactly one `release`.
  tryAcquire(): boolean {
    if (this.held) return false;
    this.held = true;
    return true;
  }

  release(): void {
    this.held = false;
  }

  get busy(): boolean {
    return this.held;
  }
}
