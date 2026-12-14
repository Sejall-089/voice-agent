// M39g. The hotkeys on the Status page: what Windows actually granted this run, written the way
// Windows writes them. main.ts registers the hotkeys after the Settings IPC, so the page reads
// them through a getter, at each load.

export interface HotkeyRow {
  label: string;
  // "Ctrl+Shift+Space", or null when every choice was taken by another program.
  keys: string | null;
}

// M42c. What the hotkey picker shows (src/main/HotkeyPicker.ts decides all of it). `combo` is
// Electron's spelling, sent back to choose one; `label` is the person's.
export interface HotkeyChoice {
  current: { combo: string; label: string } | null;
  options: readonly { combo: string; label: string }[];
  fromEnv: boolean;
  taken: string | null;
}

// An Electron accelerator as a person reads it: "CommandOrControl+Shift+Space" is
// "Ctrl+Shift+Space". Only the parts this app registers are renamed; the rest are left as they are.
const NAMES: Readonly<Record<string, string>> = {
  CommandOrControl: "Ctrl",
  CmdOrCtrl: "Ctrl",
  Control: "Ctrl",
  Super: "Win",
  Meta: "Win",
};

export function hotkeyLabel(accelerator: string | null): string | null {
  if (accelerator === null || accelerator.trim() === "") return null;
  return accelerator
    .split("+")
    .map((part) => NAMES[part] ?? part)
    .join("+");
}

export function hotkeyRows(granted: { instruction: string | null; dictation: string | null; dictationAvailable: boolean }): HotkeyRow[] {
  const rows: HotkeyRow[] = [{ label: "Open the notch and listen", keys: hotkeyLabel(granted.instruction) }];
  if (granted.dictationAvailable) rows.push({ label: "Dictate into any app", keys: hotkeyLabel(granted.dictation) });
  return rows;
}
