// "Show me" waits for her press inside the box it drew (M44c, docs/M44-plan.md "The task tools").
//
// The decision lives here, in core, where a test can reach it: whether a press is inside the box, how long the
// wait lasts, and what ends it. The presses come from main (`PressFeed`): the same `WindowsPointerWatcher` the jobs
// notch uses, shared through main/shell/sharedPresses.ts, so there is one host polling the mouse, not two (Windows
// documents that a second process polling the same state can take a short tap's low bit first).
//
// HER R4 RUNS (2026-12-17, spec.md §9 M44), each number used below:
//   - the watcher reports DIP, not native pixels (20 of 20 within 1 px as DIP, 0 of 20 as native). So the box is
//     a `ScreenRect`, the overlay's own DIP rect from `toScreenRect`, never UI Automation's native one;
//   - inside or outside was right for all 20 presses, with a 1 px rounding gap at the edge: `PRESS_SLACK_DIP`;
//   - every press passed through the overlay to the window beneath, so her click both advances the walkthrough
//     and does what she clicked;
//   - the host takes about 0.5 s to start, so it is prepared once per task (`PressFeed.ready`), not per step.
import type { ScreenRect } from "../types.ts";

// How long one step waits for her press (the plan: up to 2 minutes). The wait is hers: the task's clock is
// paused during it (core/task/bounds.ts), so it never counts against the 5 minutes.
export const PRESS_WAIT_MS = 120_000;

// R4: the watcher's point and the converted box can differ by 1 px of rounding at the edge.
export const PRESS_SLACK_DIP = 1;

export interface PressPoint {
  x: number;
  y: number;
}

// Mouse presses, in DIP, from main. Only presses made after `subscribe` are reported.
export interface PressFeed {
  // Resolves once presses can be watched; rejects if they cannot (the host did not start).
  ready(): Promise<void>;
  // Report each press until the returned function is called. `lost` is told if presses stop being watchable
  // (the host died and was not revived), so a wait never sits out its 2 minutes on a dead watcher.
  subscribe(onPress: (point: PressPoint) => void, lost?: (reason: string) => void): () => void;
}

//   pressed:     she pressed inside the box;
//   timeout:     no press inside it within the wait;
//   stopped:     the job was stopped (the notch's ×) while waiting;
//   unavailable: presses cannot be watched, so the walkthrough cannot go on;
//   elsewhere:   M45 F16. She pressed outside the box, and the window in front changed because of it.
//   gone:        M45 R1. The control is no longer where the box is.
export type PressResult = "pressed" | "timeout" | "stopped" | "unavailable" | "elsewhere" | "gone";

// M45 F16 (her 6.1, 2026-12-24). She got there another way, and the box stayed where it was until its 2 minutes ran out. So
// a press outside the box is followed for this long, and if the window in front has changed the wait is over. A press that
// changes nothing leaves it waiting, as before (M44's box 2.2).
export const LOOK_AFTER_PRESS_MS = 300;
export const LOOKS_AFTER_PRESS = 10;

// M45 R1 (her re-watch, 2026-12-24: 11.9 and 11.13). While the box is up, the control under it is looked for this often, and
// the box goes when it has moved or closed. Her own click can be what closed it, and the click is told a moment later than
// it is made, so it gets GONE_GRACE_MS to arrive first.
export const CONTROL_LOOK_MS = 250;
export const GONE_GRACE_MS = 150;

export interface PressWatch {
  waitForPressIn(
    rect: ScreenRect,
    timeoutMs: number,
    signal: AbortSignal,
    movedOn?: () => Promise<boolean>,
    stillThere?: () => Promise<boolean>,
  ): Promise<PressResult>;
}

// Inside the box, with the slack at every edge. A press outside never advances a step.
export function pressInside(point: PressPoint, rect: ScreenRect, slack: number = PRESS_SLACK_DIP): boolean {
  return (
    point.x >= rect.x - slack &&
    point.x <= rect.x + rect.width + slack &&
    point.y >= rect.y - slack &&
    point.y <= rect.y + rect.height + slack
  );
}

export class PressWaiter implements PressWatch {
  constructor(
    private readonly feed: PressFeed,
    private readonly setTimer: (then: () => void, ms: number) => () => void = (then, ms) => {
      const id = setTimeout(then, ms);
      return () => clearTimeout(id);
    },
  ) {}

  async waitForPressIn(
    rect: ScreenRect,
    timeoutMs: number,
    signal: AbortSignal,
    movedOn?: () => Promise<boolean>,
    stillThere?: () => Promise<boolean>,
  ): Promise<PressResult> {
    if (signal.aborted) return "stopped";
    try {
      await this.feed.ready();
    } catch {
      return "unavailable";
    }
    if (signal.aborted) return "stopped";
    return await new Promise<PressResult>((resolve) => {
      let settled = false;
      let unsubscribe: () => void = () => undefined;
      let cancelTimer: () => void = () => undefined;
      let cancelLook: () => void = () => undefined;
      let looks = 0;
      let looking = false;
      const look = (): void => {
        if (settled || movedOn === undefined || looks === 0) {
          looking = false;
          return;
        }
        looking = true;
        looks -= 1;
        cancelLook = this.setTimer(() => {
          void movedOn().then(
            (moved) => (moved ? finish("elsewhere") : look()),
            look,
          );
        }, LOOK_AFTER_PRESS_MS);
      };
      let cancelWatch: () => void = () => undefined;
      const watch = (): void => {
        if (settled || stillThere === undefined) return;
        cancelWatch = this.setTimer(() => {
          void stillThere().then((there) => {
            if (there) return watch();
            if (!settled) cancelWatch = this.setTimer(() => finish("gone"), GONE_GRACE_MS);
          }, watch);
        }, CONTROL_LOOK_MS);
      };
      const finish = (result: PressResult): void => {
        if (settled) return;
        settled = true;
        unsubscribe();
        cancelTimer();
        cancelLook();
        cancelWatch();
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const onAbort = (): void => finish("stopped");
      signal.addEventListener("abort", onAbort, { once: true });
      cancelTimer = this.setTimer(() => finish("timeout"), timeoutMs);
      unsubscribe = this.feed.subscribe(
        (point) => {
          if (pressInside(point, rect)) return finish("pressed");
          looks = LOOKS_AFTER_PRESS;
          if (!looking) look();
        },
        () => finish("unavailable"),
      );
      // A press reported during `subscribe` finished it before `unsubscribe` was set.
      if (settled) unsubscribe();
      watch();
    });
  }
}

// With nothing to watch presses with (no pointer watcher), a walkthrough cannot advance.
export const NO_PRESSES: PressWatch = {
  waitForPressIn: () => Promise.resolve("unavailable"),
};
