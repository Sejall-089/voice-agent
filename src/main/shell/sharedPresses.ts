import type { PressFeed, PressPoint } from "../../core/task/press.ts";
import type { PointerPoint, PointerPressSource } from "./PointerPressSource.ts";

// ONE pointer watcher for everything that listens for mouse presses (M44c). Until M44 only the jobs notch did
// (M27: a press outside its open list closes it), and `PointerPressSource` takes one listener at a time. "Show
// me" now waits for her press inside a step's box, and both can be listening at once: a walkthrough step is up
// while she opens the jobs notch's list.
//
// Shared rather than a second watcher, on purpose: each watcher is its own PowerShell host polling
// GetAsyncKeyState, and Windows documents that another process polling the same state can take a press's
// low bit first, so a short tap could be seen by one and missed by the other (WindowsPointerWatcher.ts). One host
// polls; this hands each press to every listener. The source watches while anyone listens and stops when nobody
// does, so nothing is polled while nothing is waiting (M27's rule, kept).
//
// No electron here, so tests/sharedPresses.test.ts drives it against a fake source.
export class SharedPointerPresses {
  private readonly listeners = new Set<Listener>();
  private watching = false;
  // The source has finished starting. WindowsPointerWatcher IGNORES a `watch` made before its host is ready
  // (found by the task-step check, 2026-12-17: a listener added during the ~0.5 s start-up left this thinking it
  // watched while nothing did, and no press ever came). So nothing is watched until `prepare` has resolved.
  private started = false;
  private preparing: Promise<void> | null = null;
  private readonly failureListeners: ((reason: string) => void)[] = [];

  constructor(private readonly source: PointerPressSource) {
    source.onFailure((reason) => {
      // The source has given up (its host died and was not revived). Nothing it watched for will be reported:
      // every listener is told, and none is kept.
      this.watching = false;
      const waiting = [...this.listeners];
      this.listeners.clear();
      for (const listener of waiting) listener.lost?.(reason);
      for (const listener of this.failureListeners) listener(reason);
    });
  }

  prepare(): Promise<void> {
    if (this.preparing === null) {
      this.preparing = this.source.prepare().then(() => {
        this.started = true;
        this.sync();
      });
      // A failed start is reported to whoever awaits prepare(); it must not go unhandled here.
      this.preparing.catch(() => undefined);
    }
    return this.preparing;
  }

  // Report each press to `onPress` until the returned function is called. `lost` is told if the source fails.
  subscribe(onPress: (point: PointerPoint) => void, lost?: (reason: string) => void): () => void {
    const listener: Listener = lost === undefined ? { onPress } : { onPress, lost };
    this.listeners.add(listener);
    // Starts the source if nobody has yet; the watch itself waits until it is ready (sync).
    void this.prepare().catch(() => undefined);
    this.sync();
    return () => {
      this.listeners.delete(listener);
      this.sync();
    };
  }

  // The jobs notch's view: a `PointerPressSource` of its own, so PillController is unchanged. Its `watch` and
  // `stop` add and remove only its own listener; disposing it leaves the shared source to the others.
  client(): PointerPressSource {
    let unsubscribe: (() => void) | null = null;
    const stop = (): void => {
      unsubscribe?.();
      unsubscribe = null;
    };
    return {
      prepare: () => this.prepare(),
      watch: (onPress) => {
        stop();
        unsubscribe = this.subscribe(onPress);
      },
      stop,
      onFailure: (listener) => {
        this.failureListeners.push(listener);
      },
      dispose: stop,
    };
  }

  // "Show me"'s view (core/task/press.ts): ready when the host is, a press to each subscriber.
  feed(): PressFeed {
    return {
      ready: () => this.prepare(),
      subscribe: (onPress: (point: PressPoint) => void, lost?: (reason: string) => void) => this.subscribe(onPress, lost),
    };
  }

  dispose(): void {
    this.listeners.clear();
    this.watching = false;
    this.source.dispose();
  }

  private sync(): void {
    const want = this.started && this.listeners.size > 0;
    if (want && !this.watching) {
      this.watching = true;
      // Each press to every listener subscribed at that moment. A listener added later never gets a press made
      // before it subscribed: the source reports a press once, when it happens.
      this.source.watch((point) => {
        for (const listener of [...this.listeners]) listener.onPress(point);
      });
    } else if (!want && this.watching) {
      this.watching = false;
      this.source.stop();
    }
  }
}

interface Listener {
  onPress: (point: PointerPoint) => void;
  lost?: (reason: string) => void;
}
