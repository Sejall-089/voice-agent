import { hotkeyLabel, type HotkeyChoice } from "../core/hotkeyLabel.ts";
import type { SettingsStore } from "../core/settings.ts";

// WHICH HOTKEY opens the notch and listens: the first of these Windows grants, and (M42c) changing it.
// What a press then does is instructionHotkey.ts.
//
// Global shortcuts are first come, first served across the whole PC, so this is a list: the one the person
// chose, then the rest. The one granted is used, and named. A hotkey that silently never fires is the worst
// failure there is; it happened here with Ctrl+Alt+Space, which the Microsoft IME owns.
//
// Alt+Space first (Sejal, 2026-12-12, for M41's hold-to-talk): two keys that touch, held by one thumb, and
// a registered hotkey, so it fires on the press. Ctrl+Alt and Ctrl+Shift alone were weighed and not taken:
// a modifier-only press needs an always-on keyboard watcher and a wait to rule out a longer shortcut.
// Alt+Space replaces Windows' window menu (move, minimise) and is PowerToys Run's default, which is why
// there is a choice. Ctrl+Shift+Space, the old first choice, is the fallback.
export const HOTKEYS: readonly string[] = [
  "Alt+Space",
  "CommandOrControl+Shift+Space",
  "CommandOrControl+Alt+Space",
  "CommandOrControl+Alt+M",
  "Alt+Shift+Space",
];

const STORED_AS = "hotkey.instruction";

export interface HotkeyPickerDeps {
  // False when another program has it. Both are Electron's globalShortcut.
  register(combo: string, onTrigger: () => void): boolean;
  unregister(combo: string): void;
  store: SettingsStore;
  // HOTKEY in .env: the only one tried, and it can't be changed in the window.
  fromEnv: string | undefined;
  onTrigger: () => void;
  log: (line: string) => void;
}

export class HotkeyPicker {
  private granted: string | null = null;
  private readonly env: string | null;

  constructor(private readonly deps: HotkeyPickerDeps) {
    const pinned = deps.fromEnv?.trim() ?? "";
    this.env = pinned === "" ? null : pinned;
  }

  // The combination this run holds, as Electron writes it. Null: every one was taken.
  current(): string | null {
    return this.granted;
  }

  start(): string | null {
    const { deps } = this;
    const saved = this.saved();
    const candidates =
      this.env !== null ? [this.env] : saved === null ? HOTKEYS : [saved, ...HOTKEYS.filter((combo) => combo !== saved)];
    for (const combo of candidates) {
      if (!deps.register(combo, deps.onTrigger)) continue;
      if (combo !== candidates[0]) deps.log(`[main] hotkey fell back to ${combo} - earlier choices were taken`);
      this.granted = combo;
      return combo;
    }
    deps.log(`[main] no hotkey available - all of ${candidates.join(", ")} are already in use`);
    return null;
  }

  // At once, with no restart. The new one is taken before the old one is let go, so a refusal leaves the
  // person with the hotkey they had.
  choose(combo: string): { ok: boolean; sentence: string | null } {
    const { deps } = this;
    if (this.env !== null) return { ok: false, sentence: "HOTKEY in .env sets this." };
    if (!HOTKEYS.includes(combo)) return { ok: false, sentence: null };
    if (combo !== this.granted) {
      if (!deps.register(combo, deps.onTrigger)) {
        const kept = this.granted === null ? "" : ` Your hotkey is still ${hotkeyLabel(this.granted)}.`;
        return { ok: false, sentence: `Another program is using ${hotkeyLabel(combo)}.${kept}` };
      }
      if (this.granted !== null) deps.unregister(this.granted);
      this.granted = combo;
      deps.log(`[main] hotkey changed to ${combo}`);
    }
    deps.store.set(STORED_AS, combo);
    return { ok: true, sentence: null };
  }

  choice(): HotkeyChoice {
    const saved = this.saved();
    return {
      current: this.granted === null ? null : { combo: this.granted, label: hotkeyLabel(this.granted)! },
      options: HOTKEYS.map((combo) => ({ combo, label: hotkeyLabel(combo)! })),
      fromEnv: this.env !== null,
      // Chosen before, but another program had it when the app started.
      taken: this.env === null && saved !== null && saved !== this.granted ? hotkeyLabel(saved) : null,
    };
  }

  private saved(): string | null {
    const saved = this.deps.store.get(STORED_AS);
    return saved !== null && HOTKEYS.includes(saved) ? saved : null;
  }
}
