import { win32 } from "node:path";
import { readCrashReport, type CrashReport } from "../../core/crashReport.ts";
import { recentRestarts } from "../../core/recovery.ts";

// M42b. <userData>\crash-state.json: when the app last restarted itself, whether crash reports are on,
// and the reports still to send. A small file, not the settings table, because it is needed when the
// database is exactly what broke. Electron-free: tests/crashStore.test.ts uses a temporary folder.
//
// THE SWITCH LIVES HERE AND NOWHERE ELSE, so there is no second copy to disagree with it. No file means
// never touched, which is on (the default). A file that can't be read means the answer is unknown, and
// then nothing is sent: turning it off must hold even when the file is damaged.

export const CRASH_STATE_FILE = "crash-state.json";
export const MAX_REPORTS_A_DAY = 10;
export const MAX_PENDING = 10;

export interface CrashStoreFs {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: "utf8"): string;
  writeFileSync(path: string, data: string, encoding: "utf8"): void;
  renameSync(from: string, to: string): void;
}

interface State {
  reports: boolean;
  restarts: number[];
  // The day the count is for (the PC's own date), and how many were sent on it.
  day: string;
  sent: number;
  pending: CrashReport[];
}

const FRESH: State = { reports: true, restarts: [], day: "", sent: 0, pending: [] };
const UNREADABLE: State = { ...FRESH, reports: false };

export class CrashStore {
  private readonly path: string;

  constructor(
    folder: string,
    private readonly fs: CrashStoreFs,
  ) {
    this.path = win32.join(folder, CRASH_STATE_FILE);
  }

  reportsOn(): boolean {
    return this.read().reports;
  }

  // Off also forgets whatever had not been sent yet.
  setReportsOn(on: boolean): void {
    const state = this.read();
    this.write({ ...state, reports: on, pending: on ? state.pending : [] });
  }

  restarts(now: number): number[] {
    return recentRestarts(this.read().restarts, now);
  }

  // False when it could not be written down. The caller must then not restart: an uncounted restart is
  // one that can repeat for ever.
  noteRestart(now: number): boolean {
    const state = this.read();
    return this.write({ ...state, restarts: [...recentRestarts(state.restarts, now), now] });
  }

  pending(): CrashReport[] {
    return this.read().pending;
  }

  // The newest are kept.
  setPending(reports: readonly CrashReport[]): void {
    this.write({ ...this.read(), pending: reports.slice(-MAX_PENDING) });
  }

  // One of today's ten, counted before the send so that nothing can send an eleventh.
  takeOneForToday(now: Date): boolean {
    const state = this.read();
    const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const sent = state.day === day ? state.sent : 0;
    if (sent >= MAX_REPORTS_A_DAY) return false;
    return this.write({ ...state, day, sent: sent + 1 });
  }

  private read(): State {
    try {
      if (!this.fs.existsSync(this.path)) return FRESH;
      const value: unknown = JSON.parse(this.fs.readFileSync(this.path, "utf8"));
      if (typeof value !== "object" || value === null) return UNREADABLE;
      const { reports, restarts, day, sent, pending } = value as Record<string, unknown>;
      return {
        reports: reports === true,
        restarts: Array.isArray(restarts) ? restarts.filter((time): time is number => Number.isFinite(time)) : [],
        day: typeof day === "string" ? day : "",
        sent: typeof sent === "number" && Number.isInteger(sent) && sent >= 0 ? sent : MAX_REPORTS_A_DAY,
        pending: Array.isArray(pending)
          ? pending.map(readCrashReport).filter((report): report is CrashReport => report !== null).slice(-MAX_PENDING)
          : [],
      };
    } catch {
      return UNREADABLE;
    }
  }

  // Written beside it, then moved over it, so a crash part-way leaves the old one whole.
  private write(state: State): boolean {
    try {
      this.fs.writeFileSync(`${this.path}.tmp`, JSON.stringify(state), "utf8");
      this.fs.renameSync(`${this.path}.tmp`, this.path);
      return true;
    } catch {
      return false;
    }
  }
}
