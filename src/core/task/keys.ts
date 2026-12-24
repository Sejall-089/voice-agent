// M44d, "Do it": the CLOSED list of keys a task may press (docs/M44-plan.md, spec.md §2 "Added after v0 (M44)").
// A key or combination not on it is refused before anything is sent.
//
// WHICH ONES ASK FIRST (her call, 2026-12-24; docs/keys-plan.md, spec.md §2 Keys). Each key has one of four rules, read from
// the parsed combination and never from a model's argument:
//   never:  it moves, looks, edits or undoes;
//   always: it sends, or deletes for good;
//   where:  it depends on where the keyboard is (keyRisk.ts);
//   wished: it saves, closes or pastes, so it asks unless her own words asked for it (keyWords.ts).
//
// Each combination goes to the OS as ONE SendInput (modifiers down, the key down and up, modifiers up in reverse):
// her R5 run measured Ctrl+Z that way (3 ms, the window read back as expected). The virtual-key codes are here, in
// core, so the transport (WindowsInputInjector) sends what it is given and decides no policy; it re-checks the
// codes' range only, as its pressKey does.

export type Modifier = "ctrl" | "shift" | "alt";

export interface KeySpec {
  // The canonical name shown to her and logged: "Ctrl+S", "Page Down".
  label: string;
  vk: number;
  // A navigation key that needs KEYEVENTF_EXTENDEDKEY, so it is not read as its number-pad twin (arrows, Home, End,
  // Page Up and Down, Delete).
  extended: boolean;
}

export interface KeyCombo {
  // "Ctrl+Shift+Tab"-style, modifiers in the fixed order Ctrl, Shift, Alt.
  label: string;
  modifiers: readonly Modifier[];
  key: KeySpec;
  asks: KeyAsks;
}

export type KeyAsks = "never" | "always" | "where" | "wished";

const MODIFIER_VK: Readonly<Record<Modifier, number>> = { ctrl: 0x11, shift: 0x10, alt: 0x12 };
const MODIFIER_ORDER: readonly Modifier[] = ["ctrl", "shift", "alt"];
const MODIFIER_LABEL: Readonly<Record<Modifier, string>> = { ctrl: "Ctrl", shift: "Shift", alt: "Alt" };

export function modifierVk(modifier: Modifier): number {
  return MODIFIER_VK[modifier];
}

// Every key a combination may end in, by the names a model or a person might write for it.
const KEYS: readonly (KeySpec & { names: readonly string[] })[] = [
  { label: "Enter", vk: 0x0d, extended: false, names: ["enter", "return"] },
  { label: "Space", vk: 0x20, extended: false, names: ["space", "spacebar", "space bar"] },
  { label: "Delete", vk: 0x2e, extended: true, names: ["delete", "del"] },
  { label: "Tab", vk: 0x09, extended: false, names: ["tab"] },
  { label: "Escape", vk: 0x1b, extended: false, names: ["escape", "esc"] },
  { label: "Up", vk: 0x26, extended: true, names: ["up", "arrowup", "up arrow", "arrow up"] },
  { label: "Down", vk: 0x28, extended: true, names: ["down", "arrowdown", "down arrow", "arrow down"] },
  { label: "Left", vk: 0x25, extended: true, names: ["left", "arrowleft", "left arrow", "arrow left"] },
  { label: "Right", vk: 0x27, extended: true, names: ["right", "arrowright", "right arrow", "arrow right"] },
  { label: "Home", vk: 0x24, extended: true, names: ["home"] },
  { label: "End", vk: 0x23, extended: true, names: ["end"] },
  { label: "Page Up", vk: 0x21, extended: true, names: ["page up", "pageup", "pgup"] },
  { label: "Page Down", vk: 0x22, extended: true, names: ["page down", "pagedown", "pgdn", "pgdown"] },
  { label: "Backspace", vk: 0x08, extended: false, names: ["backspace", "back space"] },
  { label: "A", vk: 0x41, extended: false, names: ["a"] },
  { label: "C", vk: 0x43, extended: false, names: ["c"] },
  { label: "F", vk: 0x46, extended: false, names: ["f"] },
  { label: "Q", vk: 0x51, extended: false, names: ["q"] },
  { label: "S", vk: 0x53, extended: false, names: ["s"] },
  { label: "V", vk: 0x56, extended: false, names: ["v"] },
  { label: "W", vk: 0x57, extended: false, names: ["w"] },
  { label: "Z", vk: 0x5a, extended: false, names: ["z"] },
  { label: "F4", vk: 0x73, extended: false, names: ["f4"] },
  // Alt on its own: the key is Alt itself, pressed and released with no other key.
  { label: "Alt", vk: 0x12, extended: false, names: ["alt"] },
];

// The closed list, as canonical labels. Nothing else is ever pressed.
export const KEY_RULES: Readonly<Record<string, KeyAsks>> = {
  Enter: "where",
  Space: "where",
  Delete: "where",
  "Ctrl+Enter": "always",
  "Shift+Delete": "always",
  "Ctrl+S": "wished",
  "Ctrl+V": "wished",
  "Ctrl+W": "wished",
  "Ctrl+Q": "wished",
  "Alt+F4": "wished",
  Tab: "never",
  "Shift+Tab": "never",
  Up: "never",
  Down: "never",
  Left: "never",
  Right: "never",
  Escape: "never",
  Home: "never",
  End: "never",
  "Page Up": "never",
  "Page Down": "never",
  Backspace: "never",
  "Ctrl+A": "never",
  "Ctrl+C": "never",
  "Ctrl+F": "never",
  "Ctrl+Z": "never",
  Alt: "never",
};

const MODIFIER_NAMES: Readonly<Record<string, Modifier>> = { ctrl: "ctrl", control: "ctrl", shift: "shift", alt: "alt" };

export type KeyRefusal = "empty" | "unknown" | "not-allowed";

// "ctrl + s", "Control+S", "ESC", "page down" -> the combination, or why not. Pure: tested from literal strings.
export function parseKeys(raw: string): KeyCombo | { refused: KeyRefusal } {
  const parts = raw
    .split("+")
    .map((part) => part.replace(/\s+/g, " ").trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return { refused: "empty" };

  const last = parts[parts.length - 1]!;
  const modifiers = new Set<Modifier>();
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIER_NAMES[part];
    // A repeated modifier, or a key in a modifier's place: not a combination this list knows.
    if (modifier === undefined || modifiers.has(modifier)) return { refused: "unknown" };
    modifiers.add(modifier);
  }
  // "Alt" alone is a key; "Ctrl" or "Shift" alone is not one this list presses.
  const key = KEYS.find((entry) => entry.names.includes(last));
  if (key === undefined) return { refused: "unknown" };
  if (key.label === "Alt" && modifiers.size > 0) return { refused: "unknown" };

  const ordered = MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier));
  const label = [...ordered.map((modifier) => MODIFIER_LABEL[modifier]), key.label].join("+");
  const asks = Object.hasOwn(KEY_RULES, label) ? KEY_RULES[label] : undefined;
  if (asks === undefined) return { refused: "not-allowed" };
  return { label, modifiers: ordered, key: { label: key.label, vk: key.vk, extended: key.extended }, asks };
}

// The tool that presses them (core/tools/task/keys.ts).
export const KEY_PRESSER = "pressKeys";

// The combination a step of it names, or null when it is none of these.
export function comboIn(input: Readonly<Record<string, unknown>>): KeyCombo | null {
  const keys = input["keys"];
  const parsed = typeof keys === "string" ? parseKeys(keys) : null;
  return parsed !== null && isCombo(parsed) ? parsed : null;
}

// M45 F12. What is said about a key off the list, whether a step named it or the whole request did.
export const KEY_NOT_PRESSED = "I can't press that key. I only press a short list of keys.";

const KEY_VERBS: ReadonlySet<string> = new Set(["press", "hit"]);
const NEVER_ALONE = /^(f([1-9]|1[0-9]|2[0-4])|caps ?lock|num ?lock|scroll ?lock|print ?screen|prtsc)$/;
const WINDOWS_KEY: ReadonlySet<string> = new Set(["win", "windows"]);

// Her whole request is one key or combination the app never presses ("press F5", "hit ctrl+t"), so it can be refused before
// a task starts. `words` are the request's own, lower case, past its fillers. Anything that could name a button ("press
// Send", "press control panel") is not one: a task then finds out what it is.
export function asksForAKeyNeverPressed(words: readonly string[]): boolean {
  if (!KEY_VERBS.has(words[0] ?? "")) return false;
  const rest = words.slice(words[1] === "the" ? 2 : 1);
  const saysKey = ["key", "keys"].includes(rest[rest.length - 1] ?? "");
  if (saysKey) rest.pop();
  const parts = rest.flatMap((word) => word.split("+")).filter((part) => part.length > 0 && part !== "plus" && part !== "and");
  if (NEVER_ALONE.test(parts.join(" "))) return true;
  let at = 0;
  while (parts[at] !== undefined && (MODIFIER_NAMES[parts[at]!] !== undefined || WINDOWS_KEY.has(parts[at]!))) at += 1;
  const windows = parts.slice(0, at).some((part) => WINDOWS_KEY.has(part));
  const last = parts.slice(at).join(" ");
  if (at === 0) return false;
  if (last === "") return windows && saysKey && at === 1;
  const isKey = /^[a-z0-9]$/.test(last) || NEVER_ALONE.test(last) || KEYS.some(({ names }) => names.includes(last));
  if (!isKey) return false;
  return !isCombo(parseKeys(parts.slice(0, at).concat(last).join("+")));
}

export function isCombo(parsed: KeyCombo | { refused: KeyRefusal }): parsed is KeyCombo {
  return !("refused" in parsed);
}
