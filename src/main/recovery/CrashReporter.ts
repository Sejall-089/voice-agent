import {
  buildCrashReport,
  crashRequest,
  sameFault,
  type CrashEnvironment,
  type CrashFacts,
  type CrashReport,
  type CrashRequest,
} from "../../core/crashReport.ts";
import type { CrashStore } from "./CrashStore.ts";

// M42b. Writes a crash report down, then sends it: at once if the app is still running, else the next
// time it starts. What a report may hold is core/crashReport.ts's; whether one may go, and how many, is
// decided here. Nothing about a report is ever shown to the person, and a failure to send is silent
// except for one log line.

export const SEND_TIMEOUT_MS = 10_000;

export interface CrashReporterDeps {
  store: CrashStore;
  // False from source: a developer's crashes are not reports.
  installed: boolean;
  environment: () => Omit<CrashEnvironment, "now">;
  now: () => Date;
  // The status it was answered with. Throws when it did not get there.
  post: (request: CrashRequest) => Promise<number>;
  log: (line: string) => void;
}

export class CrashReporter {
  private sending: Promise<void> | null = null;
  // Sent since the app started. A fault that keeps happening is said once, or it would use up the day.
  private readonly sent: CrashReport[] = [];

  constructor(private readonly deps: CrashReporterDeps) {}

  isOn(): boolean {
    return this.deps.store.reportsOn();
  }

  setOn(on: boolean): void {
    this.deps.store.setReportsOn(on);
  }

  // Only written down. The same fault still waiting is replaced, so a restart loop is one report, and it
  // says how the last one ended.
  record(facts: CrashFacts): void {
    if (!this.deps.installed || !this.isOn()) return;
    const report = buildCrashReport(facts, { ...this.deps.environment(), now: this.deps.now() });
    if (this.sent.some((other) => sameFault(other, report) && other.recovered === report.recovered)) return;
    const { store } = this.deps;
    store.setPending([...store.pending().filter((other) => !sameFault(other, report)), report]);
  }

  report(facts: CrashFacts): Promise<void> {
    this.record(facts);
    return this.sendWaiting();
  }

  // One at a time, oldest first; stops at the first that can't go now. Never rejects.
  sendWaiting(): Promise<void> {
    this.sending ??= this.sendAll().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async sendAll(): Promise<void> {
    const { store, log } = this.deps;
    for (;;) {
      // Asked again each time round: the switch can be turned off while one is on its way.
      if (!this.deps.installed || !this.isOn()) return;
      const report = store.pending()[0];
      if (report === undefined) return;
      if (!store.takeOneForToday(this.deps.now())) {
        log("[crash] no more reports today: the rest wait");
        return;
      }
      const name = `${report.kind}${report.part === null ? "" : ` ${report.part}`}`;
      let status: number;
      try {
        status = await this.deps.post(crashRequest(report));
      } catch {
        log(`[crash] report not sent (${name}): no connection; it waits`);
        return;
      }
      // Busy or broken on their side: later. Anything else refused will be refused again: dropped.
      if (status === 429 || status >= 500) {
        log(`[crash] report not sent (${name}): ${status}; it waits`);
        return;
      }
      this.sent.push(report);
      store.setPending(store.pending().filter((waiting) => waiting.id !== report.id));
      log(status < 300 ? `[crash] report sent: ${name}` : `[crash] report refused (${name}): ${status}`);
    }
  }
}

// The real one: Node's fetch, which sends no cookies and names no person or PC.
export async function postCrash(request: CrashRequest): Promise<number> {
  const response = await fetch(request.url, {
    method: "POST",
    headers: request.headers,
    body: request.body,
    redirect: "error",
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  await response.body?.cancel();
  return response.status;
}
