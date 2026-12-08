import type { ConfirmPresenter } from "../src/main/confirm/ConfirmWindow.ts";
import type { ConfirmView } from "../src/core/notch/confirm.ts";

// M39e. WindowsShell asks every confirm through a ConfirmPresenter (the app's own window) where it
// used to call `dialog.showMessageBox`. The shell tests that drive a confirm keep the control they
// had — a function each test sets to answer at once, later, never, or by throwing — and answer in
// the message box's terms, so their timing is unchanged: `{ response: 0 }` is the approve button,
// anything else Cancel.
//
// What that function is now handed is the presenter's input, a ConfirmView (question, text,
// approve label, service), not a window and a message-box options object. Tests that asserted on
// those were re-justified, not re-run (CLAUDE.md: a changed rule): see the M39e notes in
// WindowsShell.capture.test.ts.
//
// The real presenter's own rules (fail closed on close, crash, load failure, timeout; one answer;
// only its own window's message) are tested against a fake window in tests/confirmWindow.test.ts.
export function presenterFrom(show: (view: ConfirmView) => Promise<{ response: number }>): ConfirmPresenter {
  return {
    present: async (view) => (await show(view)).response === 0,
  };
}
