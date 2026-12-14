import { useState } from "react";
import type { HotkeyChoice } from "../../core/hotkeyLabel.ts";

// M42c. Choosing the hotkey that opens the notch, on Status and in the setup. It applies at once. Main
// decides (src/main/HotkeyPicker.ts): when another program has the one picked, the old one stays, and
// this says so.
export function HotkeySelect({ hotkey, reload }: { hotkey: HotkeyChoice; reload: () => Promise<void> }): JSX.Element {
  const [refused, setRefused] = useState<string | null>(null);
  const current = hotkey.current?.combo ?? "";

  // prettier-ignore
  if (hotkey.fromEnv) return <span><kbd>{hotkey.current?.label ?? "None"}</kbd> <span className="env-note">Set by HOTKEY in .env, which overrides this.</span></span>;

  const onPick = async (combo: string): Promise<void> => {
    const reply = await window.settings.setHotkey(combo);
    setRefused(reply?.sentence ?? null);
    await reload();
  };

  const taken =
    hotkey.taken === null
      ? null
      : `Another program was using ${hotkey.taken} when Voice Agent started${hotkey.current === null ? "." : `, so it's using ${hotkey.current.label}.`}`;
  const note = refused ?? taken ?? (hotkey.current === null ? "Other programs are using all of these. Close one, then pick its hotkey." : null);

  return (
    <span className="hotkey-select">
      <select aria-label="Hotkey" value={current} onChange={(e) => void onPick(e.target.value)}>
        {hotkey.current === null && (
          <option value="" disabled>
            None
          </option>
        )}
        {hotkey.options.map((option) => (
          <option key={option.combo} value={option.combo}>
            {option.label}
          </option>
        ))}
      </select>
      {note !== null && (
        <span className="hotkey-note" role="status">
          {note}
        </span>
      )}
    </span>
  );
}
