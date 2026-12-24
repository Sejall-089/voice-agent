// The keys plan (docs/keys-plan.md; spec.md §2, Keys): does this key ask first? Judged by what it would do WHERE THE
// KEYBOARD IS, by code. No model and no argument reaches this, and anything that can't be told asks.
import type { Keyboard, KeyPlace } from "./keyboard.ts";
import { isTyped, samePlace } from "./keyboard.ts";
import type { KeyCombo } from "./keys.ts";

// Where each key that depends on the place doesn't ask.
const FREE_IN: Readonly<Record<string, readonly KeyPlace[]>> = {
  Enter: ["search", "press"],
  Space: ["search", "press", "text"],
  Delete: ["search", "text"],
};

export const PASTE = "Ctrl+V";

// Why it asks, for the question and the log. Null: it doesn't.
export type KeyReason = "always" | "not-asked" | "no-keyboard" | KeyPlace;

// `wished`: her own words asked for it, and that has not been used yet (keyWords.ts).
export function whyKeyAsks(combo: KeyCombo, keyboard: Keyboard | null, wished: boolean): KeyReason | null {
  switch (combo.asks) {
    case "never":
      return null;
    case "always":
      return "always";
    case "wished":
      return wished ? null : "not-asked";
    case "where":
      if (keyboard === null) return "no-keyboard";
      return (FREE_IN[combo.label] ?? []).includes(keyboard.does) ? null : keyboard.does;
  }
}

// Does it matter to this key where the keyboard is? Saving and closing are the window's, wherever it is.
export function placeMatters(combo: KeyCombo): boolean {
  return combo.asks === "where" || combo.asks === "always" || combo.label === PASTE;
}

// What the press was let through on, for the hands to hold it to.
export interface KeyMeant {
  // She said yes to the question.
  confirmed: boolean;
  // Where the keyboard was then. Null: she was told it can't be said.
  keyboard: Keyboard | null;
}

// Asked again just before the press, of where the keyboard is now. A yes was for one place: Enter on "Send" is no yes to
// Enter on "Delete".
export function stillMeant(combo: KeyCombo, now: Keyboard | null, meant: KeyMeant): boolean {
  if (combo.asks === "never" || combo.asks === "wished") return true;
  if (meant.confirmed) return meant.keyboard === null || samePlace(now, meant.keyboard);
  return whyKeyAsks(combo, now, false) === null;
}

// What a key lands on, so its name says what the key does. A document's, a pane's or a text box's name doesn't.
const LANDED_ON = ["Button", "Hyperlink", "MenuItem", "CheckBox", "RadioButton", "TabItem", "ComboBox", "BUTTON", "A", "INPUT", "SELECT"];

// Things in a list: Delete takes everything that is selected there, and the keyboard is on only one of them.
const IN_A_LIST = ["ListItem", "DataItem", "TreeItem"];

// The question, up to its place ("in Slack"). It names what the key lands on when that has a name, and otherwise says that
// it can't tell.
export function keyQuestion(combo: KeyCombo, keyboard: Keyboard | null, place: string): string {
  if (combo.asks === "wished") return `Press ${combo.label}${place}?${combo.label === PASTE ? " It pastes what's on your clipboard." : ""}`;
  const named = keyboard !== null && !isTyped(keyboard.does) && keyboard.name !== "" && [...LANDED_ON, ...IN_A_LIST].includes(keyboard.kind);
  const on = named ? keyboard : null;
  if (on === null) return `Press ${combo.label}${place}?${combo.asks === "where" ? " I can't tell what it will do there." : ""}`;
  const more = combo.key.label === "Delete" && IN_A_LIST.includes(on.kind) ? " Anything else selected there goes too." : "";
  return `Press ${combo.label} on "${on.name}"${place}?${more}`;
}

// The `[task]` line's part: codes only. Never the name.
export function keyNote(combo: KeyCombo, keyboard: Keyboard | null, why: KeyReason | null): string {
  const on = !placeMatters(combo) ? "" : ` | on ${keyboard === null ? "-" : `${keyboard.kind} (${keyboard.does})`}`;
  return `key ${combo.label}${on} | asks ${why ?? "no"}`;
}
