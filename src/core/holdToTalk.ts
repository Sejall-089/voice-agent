// M41d. HOLD TO TALK: keep the hotkey down while you speak, let go to send. A quick tap keeps
// today's meaning: speak, then Enter.
//
// Electron's hotkeys (Win32 RegisterHotKey) report presses only, never a release
// (scripts/hotkey-mechanism-recon.cjs). So while a press is being tracked, a key watcher reads
// whether the hotkey's keys are still down (WindowsKeyWatcher: GetAsyncKeyState, polled). The
// watcher only samples; every decision is here, where a test can reach it (M27's lesson: a rule
// inside the host's C# string survived its mutation).
//
// MEASURED FIRST (her key-hold run, 2026-12-12, docs/M41-plan.md M41b step 2):
//   * Every release was seen, 6 of 6, while RegisterHotKey owned the keys.
//   * A tap lasted about 240 ms from the hotkey to the first key up. Her shortest hold, 1.0 s.
//     So HOLD_MS, 400 ms, sits between them.
//   * A hold REPEATS the hotkey: Electron sets no MOD_NOREPEAT, so the callback fires again about
//     500 ms after the press and then every 30 ms (110 callbacks for a 3.8 s hold). Those are the
//     same press, and `gate` drops them. Decided by the watcher's reading, never by the voice
//     state, and never by the repeat's timing, which is the keyboard's own setting.
//   * The combination's keys came up within about 90 ms of each other. A hold is let go when ALL
//     of them are up: dictation types into another window next, and a Ctrl still down would turn
//     the typing into shortcuts.
//
// M42 live finding F8: with voice off, nothing was tracked, so nothing dropped the repeats: a held
// Alt+Space was accepted 70 times in 3 s, each one starting the bar over. A press can now be tracked
// with no release (`onRelease` null): its keys are watched only so its repeats are dropped, and it
// says nothing in the log about holding or sending, since there is nothing to send.
//
// THE RULE, per accepted press:
//   * Any of the keys up before HOLD_MS: a tap. Nothing more is watched; Enter sends, as before.
//   * All of them still down at HOLD_MS: a hold. When all are up, `onRelease` runs: the same
//     path as Enter. It says whether there was anything to send (typing, Escape or the cap may
//     have ended the recording first).
//   * No reading by HOLD_MS, the watcher not ready, or keys it cannot watch: tap only, and the log
//     says why.
//
// No electron here: the watcher is passed in.

export const HOLD_MS = 400;

// What the watcher reports. Bit i of `down` is the i-th key asked for.
export interface KeySample {
  // The first reading after `watch`.
  first: boolean;
  down: number;
}

export interface KeyWatch {
  // Started and still running. False before its warm-up (about 1.5 s) and after a failure.
  isReady(): boolean;
  // Start reading these virtual-key codes; a new call replaces the last.
  watch(keys: readonly number[], onSample: (sample: KeySample) => void): void;
  stop(): void;
  onFailure(listener: (reason: string) => void): void;
}

export type Log = (line: string) => void;

// The Windows virtual-key codes of an Electron accelerator ("Alt+Space" is Alt and Space), or
// null when one of its parts is not a key this can watch. Never a guess: a combination it cannot
// read is tap-only, and says so.
const MODIFIERS: Readonly<Record<string, number>> = {
  commandorcontrol: 0x11,
  cmdorctrl: 0x11,
  control: 0x11,
  ctrl: 0x11,
  alt: 0x12,
  option: 0x12,
  shift: 0x10,
};

const NAMED_KEYS: Readonly<Record<string, number>> = {
  space: 0x20,
  tab: 0x09,
  backspace: 0x08,
  enter: 0x0d,
  return: 0x0d,
  esc: 0x1b,
  escape: 0x1b,
  insert: 0x2d,
  delete: 0x2e,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  up: 0x26,
  down: 0x28,
  left: 0x25,
  right: 0x27,
};

function keyCode(part: string): number | null {
  const name = part.toLowerCase();
  if (Object.hasOwn(MODIFIERS, name)) return MODIFIERS[name] ?? null;
  if (Object.hasOwn(NAMED_KEYS, name)) return NAMED_KEYS[name] ?? null;
  if (/^[a-z]$/.test(name)) return name.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(name)) return name.charCodeAt(0);
  const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(name);
  if (f !== null) return 0x6f + Number(f[1]);
  // Super/Meta (two Windows keys, left and right), AltGr, punctuation: not watched.
  return null;
}

export function acceleratorKeys(accelerator: string): number[] | null {
  const parts = accelerator.split("+").map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part.length === 0)) return null;
  const codes: number[] = [];
  for (const part of parts) {
    const code = keyCode(part);
    if (code === null) return null;
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}

// One hotkey's handle on the tracker: `gate` wraps its callback, `press` starts tracking an
// accepted press.
export interface HoldBinding {
  gate(handler: () => void): () => void;
  // `null`: watch only to drop the repeats (a typed bar, voice off); letting go does nothing.
  press(onRelease: (() => boolean) | null): void;
}

interface Active {
  id: string;
  label: string;
  full: number;
  phase: "pressing" | "holding";
  latest: number | null;
  pressedAt: number;
  timer: ReturnType<typeof setTimeout>;
  onRelease: (() => boolean) | null;
  repeatsLogged: boolean;
}

export interface HoldToTalkOptions {
  now?: () => number;
  log?: Log;
  holdMs?: number;
}

export class HoldToTalk {
  private active: Active | null = null;
  private readonly now: () => number;
  private readonly log: Log;
  private readonly holdMs: number;

  constructor(
    private readonly watcher: KeyWatch,
    options: HoldToTalkOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => console.log(line));
    this.holdMs = options.holdMs ?? HOLD_MS;
    watcher.onFailure((reason) => {
      if (this.active === null) return;
      this.clear();
      this.log(`[hold] the key watcher stopped (${reason}): Enter sends`);
    });
  }

  // `accelerator` is read at each press: it is the combination Windows actually granted (a
  // fallback, or HOTKEY from .env), known only after registration.
  bind(id: string, accelerator: () => string | null): HoldBinding {
    return {
      gate: (handler) => () => {
        const active = this.active;
        if (active !== null && active.id === id) {
          // The same press, auto-repeating. Said once per press, not once per repeat.
          if (!active.repeatsLogged) {
            active.repeatsLogged = true;
            this.log(`[hold] ${active.label} repeats ignored while it is held`);
          }
          return;
        }
        handler();
      },
      press: (onRelease) => this.press(id, accelerator(), onRelease),
    };
  }

  private press(id: string, accelerator: string | null, onRelease: (() => boolean) | null): void {
    // Only one press is tracked: a new one replaces whatever an earlier one left.
    this.clear();
    const label = accelerator ?? "the hotkey";
    const keys = accelerator === null ? null : acceleratorKeys(accelerator);
    // Untracked, its repeats get through, as before F8. Said only where a hold could have sent.
    if (keys === null) {
      if (onRelease !== null) this.log(`[hold] ${label} cannot be watched: Enter sends`);
      return;
    }
    if (!this.watcher.isReady()) {
      if (onRelease !== null) this.log("[hold] the key watcher is not ready: Enter sends");
      return;
    }
    const active: Active = {
      id,
      label,
      full: (1 << keys.length) - 1,
      phase: "pressing",
      latest: null,
      pressedAt: this.now(),
      timer: setTimeout(() => this.decide(active), this.holdMs),
      onRelease,
      repeatsLogged: false,
    };
    this.active = active;
    this.watcher.watch(keys, (sample) => this.sample(active, sample));
  }

  private sample(active: Active, sample: KeySample): void {
    // A reading for a press that has since ended or been replaced.
    if (this.active !== active) return;
    active.latest = sample.down;
    if (active.phase === "pressing") {
      // Any key up before the hold line: a tap.
      if ((sample.down & active.full) !== active.full) {
        this.clear();
        if (active.onRelease !== null) this.log(`[hold] ${active.label} tapped: Enter sends`);
      }
      return;
    }
    // Holding: let go when every key is up.
    if ((sample.down & active.full) === 0) {
      this.clear();
      if (active.onRelease === null) return;
      const seconds = ((this.now() - active.pressedAt) / 1000).toFixed(1);
      const sent = active.onRelease();
      this.log(`[hold] ${active.label} let go after ${seconds} s: ${sent ? "sending" : "nothing to send"}`);
    }
  }

  private decide(active: Active): void {
    if (this.active !== active) return;
    if (active.latest === null) {
      this.clear();
      if (active.onRelease !== null) this.log(`[hold] no key reading in ${this.holdMs} ms: Enter sends`);
      return;
    }
    // Every reading is judged as it arrives, and one with any key up has already ended the press
    // as a tap. So a press still here, with a reading, has every key down: a hold. (The mutation
    // pass found the check this replaced could never fail.)
    active.phase = "holding";
    if (active.onRelease !== null) this.log(`[hold] ${active.label} held: let go to send`);
  }

  private clear(): void {
    const active = this.active;
    if (active === null) return;
    clearTimeout(active.timer);
    this.active = null;
    this.watcher.stop();
  }

  dispose(): void {
    this.clear();
  }
}
