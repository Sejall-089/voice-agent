// M42b. HOW OFTEN SOMETHING MAY BE STARTED AGAIN. One rule for the app, its windows and its helper
// processes: three times in ten minutes, then stop. Without it, a fault that comes back at once (a
// damaged database, a page that always crashes) would restart for ever.
//
// Pure: the app's own times are kept on disk (src/main/recovery/CrashStore.ts), because the process
// that counts them is the one being replaced.

export const MAX_RESTARTS = 3;
export const RESTART_WINDOW_MS = 10 * 60_000;

// The restarts that still count. One dated in the future (the PC's clock was put back) does not.
export function recentRestarts(times: readonly number[], now: number): number[] {
  return times.filter((time) => time <= now && now - time < RESTART_WINDOW_MS);
}

export function mayRestart(times: readonly number[], now: number): boolean {
  return recentRestarts(times, now).length < MAX_RESTARTS;
}

// The same rule, remembered for as long as the app runs (a window, a helper process).
export class RestartBudget {
  private times: number[] = [];

  // Spends one and says yes, or says no and spends nothing.
  take(now: number): boolean {
    if (!mayRestart(this.times, now)) return false;
    this.times = [...recentRestarts(this.times, now), now];
    return true;
  }
}
