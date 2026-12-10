// Is the window pointing read still the one in front, just before the marker is drawn? (M16.9)
//
// The command bar holds focus for the whole of a pointAt call, so "the target is foreground" is
// too strict: focus on one of this app's own windows was taken as "still current". M39 live pass
// 2 (Sejal, 2026-12-10) found the hole in that. She asked to be pointed at Claude's microphone and,
// while it thought, opened the Voice Agent window. That window is the app's own too, so the check
// passed, and the marker was drawn over the Voice Agent window, at the place Claude's button had
// been before it was covered.
//
// The Voice Agent window is not one the call puts in front: a person opens it and works in it,
// like any third application. Focus there means they have moved away, so the call refuses, as it
// does for an alt-tab.
export interface ForegroundNow {
  // The window in front right now.
  foreground: number;
  // The window that was read, captured at hotkey time.
  target: number;
  // Every top-level window this app owns.
  ours: readonly number[];
  // Those of ours a person opens and works in (the Voice Agent window).
  userOpened: readonly number[];
}

export function isStillCurrent({ foreground, target, ours, userOpened }: ForegroundNow): boolean {
  if (foreground === target) return true;
  if (userOpened.includes(foreground)) return false;
  return ours.includes(foreground);
}
