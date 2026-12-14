import { RestartBudget } from "../../core/recovery.ts";
import type { KeySample, KeyWatch } from "../../core/holdToTalk.ts";
import type { PointerPoint, PointerPressSource } from "../shell/PointerPressSource.ts";

// M42b. THE KEY AND POINTER WATCHERS COME BACK. Each is a PowerShell process, and until now one that was
// killed (antivirus, Task Manager) or slow to start stayed gone until the app was restarted: hold-to-talk
// quietly became "press Enter", and the job list stopped closing on an outside click. The other three
// helpers (typing, pointing, Piper) already started again the next time they were used.
//
// A new one is started a second after the old one goes, three times in ten minutes at most.

export const REVIVE_DELAY_MS = 1_000;

// A helper that starts once and, when it ends, is done with: the two watchers' own shape.
interface Host {
  prepare(): Promise<void>;
  onFailure(listener: (reason: string) => void): void;
  dispose(): void;
}

export interface ReviveOptions {
  // For the log: "key watcher".
  name: string;
  now: () => number;
  log: (line: string) => void;
  // It stopped, and whether it will be started again.
  report: (recovering: boolean) => void;
}

interface ReviverHooks<H> {
  up: (host: H) => void;
  // One that was running has stopped, whether or not another follows.
  down: (reason: string) => void;
  // There will be no other.
  over: (reason: string) => void;
}

class Reviver<H extends Host> {
  private host: H | null = null;
  private up = false;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private first: Promise<void> | null = null;
  private settle: { resolve: () => void; reject: (error: Error) => void } | null = null;
  private readonly budget = new RestartBudget();

  constructor(
    private readonly create: () => H,
    private readonly options: ReviveOptions,
    private readonly hooks: ReviverHooks<H>,
  ) {}

  // Resolves once one has started, however many tries that took; rejects when there are no tries left.
  prepare(): Promise<void> {
    if (this.first === null) {
      this.first = new Promise<void>((resolve, reject) => {
        this.settle = { resolve, reject };
      });
      this.start();
    }
    return this.first;
  }

  current(): H | null {
    return this.up ? this.host : null;
  }

  // Stopped on purpose and started again, for a page whose pipe it is holding open (PageGuard.ts). Not a
  // failure, so it is not counted or reported. The second's wait keeps the new one from being started in
  // the same moment as the page that is coming back, and holding that one's.
  release(): void {
    if (this.disposed || this.host === null) return;
    const wasUp = this.up;
    const host = this.host;
    this.up = false;
    this.host = null;
    host.dispose();
    if (wasUp) this.hooks.down("restarted");
    this.timer = setTimeout(() => this.start(), REVIVE_DELAY_MS);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.up = false;
    this.host?.dispose();
    this.host = null;
  }

  private start(): void {
    const host = this.create();
    this.host = host;
    // One ending per host, whichever way it is said.
    let over = false;
    const end = (reason: string): void => {
      if (over || this.disposed || this.host !== host) return;
      over = true;
      this.ended(host, reason);
    };
    host.onFailure(end);
    host.prepare().then(
      () => {
        if (over || this.disposed || this.host !== host) return;
        this.up = true;
        this.hooks.up(host);
        this.settle?.resolve();
        this.settle = null;
      },
      (error: unknown) => end(error instanceof Error ? error.message : String(error)),
    );
  }

  private ended(host: H, reason: string): void {
    const wasUp = this.up;
    this.up = false;
    host.dispose();
    this.host = null;
    const again = this.budget.take(this.options.now());
    this.options.log(
      `[recovery] the ${this.options.name} stopped (${reason}): ${again ? "starting it again" : "not started again"}`,
    );
    this.options.report(again);
    if (wasUp) this.hooks.down(reason);
    if (again) {
      this.timer = setTimeout(() => this.start(), REVIVE_DELAY_MS);
      return;
    }
    this.settle?.reject(new Error(reason));
    this.settle = null;
    this.hooks.over(reason);
  }
}

// Hold to talk. The press being tracked when the watcher goes is over (its listeners are told at once, so
// Enter sends it); the next press finds the new one, or Enter sends that too.
export class RevivingKeyWatch implements KeyWatch {
  private readonly listeners: ((reason: string) => void)[] = [];
  private readonly reviver: Reviver<KeyWatch & Host>;

  constructor(create: () => KeyWatch & Host, options: ReviveOptions) {
    this.reviver = new Reviver(create, options, {
      up: () => options.log(`[recovery] the ${options.name} is running`),
      down: (reason) => this.listeners.forEach((listener) => listener(reason)),
      over: () => {},
    });
  }

  prepare(): Promise<void> {
    return this.reviver.prepare();
  }

  isReady(): boolean {
    return this.reviver.current()?.isReady() ?? false;
  }

  watch(keys: readonly number[], onSample: (sample: KeySample) => void): void {
    this.reviver.current()?.watch(keys, onSample);
  }

  stop(): void {
    this.reviver.current()?.stop();
  }

  onFailure(listener: (reason: string) => void): void {
    this.listeners.push(listener);
  }

  release(): void {
    this.reviver.release();
  }

  dispose(): void {
    this.reviver.dispose();
  }
}

// The open job list. What it is watching for is kept, and the new watcher carries on with it; the list is
// told only when there will be no other.
export class RevivingPointerWatch implements PointerPressSource {
  private onPress: ((point: PointerPoint) => void) | null = null;
  private readonly listeners: ((reason: string) => void)[] = [];
  private readonly reviver: Reviver<PointerPressSource>;

  constructor(create: () => PointerPressSource, options: ReviveOptions) {
    this.reviver = new Reviver(create, options, {
      up: (host) => {
        if (this.onPress !== null) host.watch(this.onPress);
      },
      down: () => {},
      over: (reason) => this.listeners.forEach((listener) => listener(reason)),
    });
  }

  prepare(): Promise<void> {
    return this.reviver.prepare();
  }

  watch(onPress: (point: PointerPoint) => void): void {
    this.onPress = onPress;
    this.reviver.current()?.watch(onPress);
  }

  stop(): void {
    this.onPress = null;
    this.reviver.current()?.stop();
  }

  onFailure(listener: (reason: string) => void): void {
    this.listeners.push(listener);
  }

  release(): void {
    this.reviver.release();
  }

  dispose(): void {
    this.onPress = null;
    this.reviver.dispose();
  }
}
