// The system-wide synthetic-input contract (M12; widened at M18 to cover real key presses -
// see `pressKey`). Dictation types into whatever OS window
// currently has focus, in ANY app — there is no CDP-equivalent for that on Windows, so this
// is the primitive Chrome's `Input.dispatchMouseEvent`/`Input.dispatchKeyEvent` played for
// Gmail/Notion (spec.md §3, §6b): real device-level input, not a JS/DOM call the target can
// silently ignore.
//
// M11's expensive lesson applies again here, harder: `document.execCommand()` reported
// success on Notion's editor and saved nothing. The reason SendInput is the right primitive
// (over UI Automation's ValuePattern.SetValue, over clipboard+Ctrl+V, over SendKeys) is that
// it has a REAL success signal — it returns the count of events the OS actually accepted —
// and this contract is written so that signal can never be swallowed: `typeText` throws
// rather than returning a boolean, so a short write is a thrown error every caller must
// confront, not a silently-ignorable `{ ok: false }`.
//
// No electron import (same discipline as VoiceShell.ts) — this is main-process wiring, not
// something /core touches.

export interface ForegroundWindow {
  // The raw HWND. Only ever compared for equality (has focus moved since we captured this?)
  // — never rendered, never used as an identity beyond that one check.
  handle: number;
  // Best-effort window title, for narration ("Dictating into — Untitled - Notepad"). Null
  // when the OS could not name it; that is not a reason to refuse, only to narrate blindly.
  title: string | null;
  // M39 live 3.6 (P9): the window's process runs at a higher integrity level than this app (run as
  // administrator). Windows then delivers no keys to this app (Enter cannot finish dictation) and
  // blocks typing into it, so dictation refuses before it records. Absent means not known to.
  aboveUs?: boolean;
}

export interface InputInjector {
  // A snapshot of whatever currently has OS focus. Null only in the rare case nothing does
  // (bare desktop, a secure-desktop UAC prompt) — callers treat that as "nowhere to type".
  getForegroundWindow(): Promise<ForegroundWindow | null>;

  // Insert text at the caret of whatever currently has OS focus, via SendInput +
  // KEYEVENTF_UNICODE — the same signal a physical keyboard produces, keyboard-layout
  // independent, and correct for supplementary-plane characters (emoji) because a UTF-16
  // surrogate pair is just two consecutive code units, each one its own event.
  //
  // Throws if fewer keystrokes were accepted than requested. This is not a fallback path to
  // recover from — it means the OS refused some of the input (most commonly UIPI blocking an
  // unelevated process from typing into an elevated window), and the honest response is a
  // refusal, never a partially-typed, uncorrectable mess left in the user's document.
  typeText(text: string): Promise<void>;

  // Press a real virtual key, `count` times, via SendInput with a genuine `wVk` and a
  // KEYEVENTF_KEYUP after each press (M18). NOT the KEYEVENTF_UNICODE path `typeText` uses:
  // that one deliberately sends `wVk = 0` with the character in `wScan`, which types a
  // character and is exactly the wrong signal for a key that has no character - a media key is
  // meaningful as a KEY, and the shell that owns the media session is listening for the
  // keycode.
  //
  // WHY THIS BELONGS ON THE TEXT-INSERTION CONTRACT RATHER THAN A NEW ONE. It is the same
  // primitive (SendInput), through the same persistent PowerShell host, with the same
  // un-swallowable success signal, and the whole argument in the comment above applies to it
  // word for word. A second contract would mean either a second host process - another ~500ms
  // Add-Type compile and another thing to dispose - or one class implementing two interfaces
  // for no gain. So the contract's name outgrew "text" and its reasoning did not.
  //
  // Throws on a short write, for the identical reason `typeText` does. `count` is expected to
  // be already resolved (`core/media.ts`'s `pressesFor`); this is the transport, not the place
  // that decides policy.
  pressKey(vk: number, count: number): Promise<void>;

  // Releases the persistent host process backing this injector. Call once, at app shutdown.
  dispose(): void;
}
