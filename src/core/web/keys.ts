// M45c: the closed list of keys (core/task/keys.ts), as they go into a page. They are CDP key events, so they reach the
// page and nothing else: never the browser around it, and never another window.
import type { KeyCombo, Modifier } from "../task/keys.ts";

// On M44's list, but meant for the window around the page. A key event sent into a page does nothing there, so a
// confirm for one would be asking her to approve something that could not happen (CLAUDE.md, F10). Closing tabs by tool
// is out of M45's scope as well.
export const NOT_IN_A_PAGE: readonly string[] = ["Alt", "Alt+F4", "Ctrl+W", "Ctrl+Q", "Ctrl+F"];
// M45f. Without the extension a key goes to the browser's whole window, as if typed: Ctrl+S there opens the browser's own
// "Save as". The rest of the list reaches the page, or is confirmed.
export const NOT_IN_A_PLAIN_PAGE: readonly string[] = [...NOT_IN_A_PAGE, "Ctrl+S"];
export const NOT_IN_A_PAGE_SENTENCE = "That key is for the browser, not the page, so I don't press it here.";

// What may be pressed while a password, card, code or file field has the keyboard: only what leaves it.
export const LEAVES_A_FIELD: readonly string[] = ["Tab", "Shift+Tab", "Escape"];

const MODIFIER_BITS: Readonly<Record<Modifier, number>> = { alt: 1, ctrl: 2, shift: 8 };

// Label -> the DOM's `key` and `code`, and the text a plain press types.
const DOM_KEYS: Readonly<Record<string, { key: string; code: string; text?: string }>> = {
  Enter: { key: "Enter", code: "Enter", text: "\r" },
  Space: { key: " ", code: "Space", text: " " },
  Delete: { key: "Delete", code: "Delete" },
  Tab: { key: "Tab", code: "Tab" },
  Escape: { key: "Escape", code: "Escape" },
  Up: { key: "ArrowUp", code: "ArrowUp" },
  Down: { key: "ArrowDown", code: "ArrowDown" },
  Left: { key: "ArrowLeft", code: "ArrowLeft" },
  Right: { key: "ArrowRight", code: "ArrowRight" },
  Home: { key: "Home", code: "Home" },
  End: { key: "End", code: "End" },
  "Page Up": { key: "PageUp", code: "PageUp" },
  "Page Down": { key: "PageDown", code: "PageDown" },
  Backspace: { key: "Backspace", code: "Backspace" },
  A: { key: "a", code: "KeyA" },
  C: { key: "c", code: "KeyC" },
  S: { key: "s", code: "KeyS" },
  V: { key: "v", code: "KeyV" },
  Z: { key: "z", code: "KeyZ" },
};

// Input.dispatchKeyEvent's parameters for the key going down, then up. Null for one that is not pressed in a page.
export function keyEventsFor(combo: KeyCombo): [Record<string, unknown>, Record<string, unknown>] | null {
  const known = DOM_KEYS[combo.key.label];
  if (known === undefined || NOT_IN_A_PAGE.includes(combo.label)) return null;
  const { text, ...dom } = known;
  const base = {
    ...dom,
    windowsVirtualKeyCode: combo.key.vk,
    modifiers: combo.modifiers.reduce((bits, modifier) => bits | MODIFIER_BITS[modifier], 0),
  };
  const types = text !== undefined && combo.modifiers.length === 0;
  return [types ? { type: "keyDown", ...base, text } : { type: "rawKeyDown", ...base }, { type: "keyUp", ...base }];
}
