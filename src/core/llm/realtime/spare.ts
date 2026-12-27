import type { RealtimeSession } from "./session.ts";

// One connection kept ready for the next press (the 50-task test's fixes, part E, 2026-12-27).
//
// WHY. Every press opened its own connection, so a short command waited for it, and a bad moment on the network was a "couldn't connect". Recon
// (scripts/spare-connection-recon.ts, free): one with nothing said on it stays open for 5 minutes, still answers, and uses no tokens.
//
// THE RULES (Sejal, 2026-12-27; spec.md §2):
//   - Opened when a press is over, kept SPARE_KEEP_MS, then closed. Never at start, and never again by itself.
//   - NOTHING OF HERS IS ON IT before a press: only the settings the app always sends, without the words of "Help it hear my names".
//   - Used once. Each press has a connection of its own, so nothing of one request is on the next one's.
//   - At the press it is set up again, with that press's own settings. That is also the check that it still works: no answer in SPARE_WAIT_MS and a
//     new one is opened, while what she says is kept (stream.ts).
//   - Dropped at once when the PC goes to sleep or she turns Realtime off (main.ts).
export const SPARE_KEEP_MS = 5 * 60_000;
// Setting one up again took 285 to 407 ms in the recon.
export const SPARE_WAIT_MS = 700;

export interface SpareOptions {
  // Opens one with nothing of hers on it.
  open: () => Promise<RealtimeSession>;
  // Whether a press would use one now.
  wanted: () => boolean;
  log: (line: string) => void;
}

interface Held {
  opening: Promise<RealtimeSession | null>;
  session: RealtimeSession | null;
  timer: ReturnType<typeof setTimeout>;
}

export class SpareSession {
  private held: Held | null = null;

  constructor(private readonly options: SpareOptions) {}

  // One is open and set up, so a press would take it.
  get ready(): boolean {
    return this.held !== null && this.held.session !== null;
  }

  // A press is over: have one ready for the next. One that is already waiting, and still works, waits its time again.
  prepare(): void {
    if (!this.options.wanted()) return;
    if (this.held !== null && (this.held.session === null || this.held.session.usable)) {
      clearTimeout(this.held.timer);
      this.held.timer = this.expiry();
      return;
    }
    this.drop(null);
    let opened: Promise<RealtimeSession>;
    try {
      opened = this.options.open();
    } catch {
      return;
    }
    const held: Held = { session: null, timer: this.expiry(), opening: Promise.resolve(null) };
    // A failure here costs nothing: the next press opens its own and says what is wrong.
    held.opening = opened.then(
      (session) => (held.session = session),
      () => {
        if (this.held === held) this.drop(null);
        return null;
      },
    );
    this.held = held;
  }

  // The one that is ready, set up for this press, or else a new one. One still being opened is left for the press after: waiting for it could take
  // longer than opening another.
  async takeOrOpen(setUp: (session: RealtimeSession, withinMs: number) => Promise<void>, fresh: () => Promise<RealtimeSession>): Promise<RealtimeSession> {
    const held = this.held;
    const session = held?.session ?? null;
    if (held === null || session === null) return fresh();
    this.held = null;
    clearTimeout(held.timer);
    const started = Date.now();
    try {
      await setUp(session, SPARE_WAIT_MS);
    } catch {
      session.close();
      this.options.log(`[realtime] the connection kept ready didn't answer in ${Date.now() - started} ms: opening a new one`);
      return fresh();
    }
    this.options.log(`[realtime] the connection kept ready was used, after ${Date.now() - started} ms`);
    return session;
  }

  // `why` is for the log. Null: nothing to say.
  drop(why: string | null): void {
    const held = this.held;
    if (held === null) return;
    this.held = null;
    clearTimeout(held.timer);
    void held.opening.then((session) => session?.close());
    if (why !== null) this.options.log(`[realtime] the connection kept ready was closed: ${why}`);
  }

  private expiry(): ReturnType<typeof setTimeout> {
    return setTimeout(() => this.drop("not used for 5 minutes"), SPARE_KEEP_MS);
  }
}
