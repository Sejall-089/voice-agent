// M42 live finding F4. "not connected (timeout)" said nothing about where the time went. One press's
// connection is two steps under ONE 5 s wait (CONNECT_TIMEOUT_MS, press.ts): the socket opening, then
// OpenAI setting the session up (`session.updated`). This records when each step ended, so the log
// says which one stalled and how long the other took. Times only: nothing of the person's.

export class ConnectTiming {
  private readonly started: number;
  private openedAt: number | null = null;
  private readyAt: number | null = null;

  constructor(private readonly now: () => number) {
    this.started = now();
  }

  socketOpened(): void {
    this.openedAt ??= this.now() - this.started;
  }

  sessionReady(): void {
    this.readyAt ??= this.now() - this.started;
  }

  // "connected in 812 ms (socket open at 640 ms)", for a press that connected.
  connected(): string {
    const total = this.readyAt ?? this.now() - this.started;
    return this.openedAt === null ? `connected in ${total} ms` : `connected in ${total} ms (socket open at ${this.openedAt} ms)`;
  }

  // Why a press has no session, with how far it got: "(timeout) after 5003 ms: the socket opened at
  // 4120 ms, the session wasn't set up".
  failed(code: string): string {
    const elapsed = this.now() - this.started;
    const where =
      this.openedAt === null
        ? "the socket hadn't opened"
        : this.readyAt === null
          ? `the socket opened at ${this.openedAt} ms, the session wasn't set up`
          : `the session was set up at ${this.readyAt} ms`;
    return `(${code}) after ${elapsed} ms: ${where}`;
  }
}
