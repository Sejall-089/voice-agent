import type { VoiceState } from "./shell/VoiceShell.ts";

// The bar's gear (M35), handled here rather than in main.ts so a test can reach it.
//
// M36 fix (Sejal's live H5). The hotkey opens the bar LISTENING, and the gear used to open
// Settings and nothing else. A recording bar is pinned against blur, so it stayed always on top
// of Settings with the microphone live, until the 90 s cap. Now the bar's own capture is ended
// first, as a dismissal (WindowsShell.leaveCaptureForSettings: what Escape does), and only then
// does Settings open — so by the time Settings takes focus the bar is already hidden and the
// blur that focus causes finds nothing to do. With no capture under way nothing changes.

export interface SettingsGearShell {
  leaveCaptureForSettings(): VoiceState | null;
}

export function onSettingsGear(options: {
  // The sender check: the gear on the bar's own page, and nothing else (M35).
  fromBar: boolean;
  shell: SettingsGearShell;
  openSettings: () => void;
  log?: (line: string) => void;
}): void {
  if (!options.fromBar) return;
  const ended = options.shell.leaveCaptureForSettings();
  if (ended !== null) (options.log ?? console.log)(`[main] settings gear ended the ${ended} capture`);
  options.openSettings();
}
