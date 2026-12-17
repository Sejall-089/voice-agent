// The task loop's bounds (M44b), enforced in code: 15 steps, 5 minutes of the run's own time, 20 model calls
// (spec.md §2, "Added after v0 (M44)"; CLAUDE.md's Non-negotiables). The time is the run's OWN: waiting on her (a
// confirm, a paused job, her click in "Show me") does not count.

export interface TaskLimits {
  steps: number;
  ms: number;
  calls: number;
}

export const TASK_LIMITS: TaskLimits = { steps: 15, ms: 5 * 60_000, calls: 20 };

export type Bound = "steps" | "time" | "calls" | "spend";

// A stopwatch that stops while the run waits on her. `pause` and `resume` nest: the engine and a tool may both
// pause it, and it runs again only when every pause has been resumed.
export class TaskClock {
  private spent = 0;
  private since: number | null;
  private pauses = 0;

  constructor(private readonly now: () => number) {
    this.since = now();
  }

  pause(): void {
    this.pauses += 1;
    if (this.pauses === 1 && this.since !== null) {
      this.spent += this.now() - this.since;
      this.since = null;
    }
  }

  resume(): void {
    if (this.pauses === 0) return;
    this.pauses -= 1;
    if (this.pauses === 0) this.since = this.now();
  }

  // Resume every pause at once: after a step, whatever its tool left paused.
  resumeAll(): void {
    if (this.pauses === 0) return;
    this.pauses = 0;
    this.since = this.now();
  }

  elapsed(): number {
    return this.spent + (this.since === null ? 0 : this.now() - this.since);
  }

  // Wait on her: the clock stops BEFORE the wait is started (a wait can do its first part at once, before it
  // first awaits), and runs again when it settles.
  async waitingOnUser<T>(start: () => Promise<T>): Promise<T> {
    this.pause();
    try {
      return await start();
    } finally {
      this.resume();
    }
  }
}

export class TaskBudget {
  steps = 0;
  calls = 0;

  constructor(
    readonly clock: TaskClock,
    readonly limits: TaskLimits = TASK_LIMITS,
    private readonly overSpend: () => boolean = () => false,
  ) {}

  // May another model call be made? Checked before every call, a re-ask included.
  beforeCall(): Bound | null {
    if (this.overSpend()) return "spend";
    if (this.calls >= this.limits.calls) return "calls";
    if (this.clock.elapsed() >= this.limits.ms) return "time";
    return null;
  }

  // May another step run? Checked before every step.
  beforeStep(): Bound | null {
    if (this.steps >= this.limits.steps) return "steps";
    if (this.clock.elapsed() >= this.limits.ms) return "time";
    return null;
  }
}

function stepsWord(steps: number): string {
  return steps === 1 ? "1 step" : `${steps} steps`;
}

// What she is told when a bound ends the run: which bound, and how far it got. Fixed sentences from code.
export function boundSentence(bound: Bound, limits: TaskLimits, steps: number): string {
  const done = steps === 0 ? "Nothing was done." : `I did ${stepsWord(steps)} before that.`;
  switch (bound) {
    case "steps":
      return `I stopped: a task can take at most ${limits.steps} steps, and this one needed more. ${done}`;
    case "time":
      return `I stopped: a task can take at most ${Math.round(limits.ms / 60_000)} minutes, and this one took longer. ${done}`;
    case "calls":
      return `I stopped: I had asked the model ${limits.calls} times without finishing. ${done}`;
    case "spend":
      return `I stopped: this month's spending limit has been reached. ${done}`;
  }
}
