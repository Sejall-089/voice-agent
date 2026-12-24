// M44d, "Do it": the two tools that go through the keyboard (SendInput) into the window in front, not through a
// control's pattern (spec.md §2 "Added after v0 (M44)").
//
//   typeText(text)  types ONE LINE into the focused element of the window read this round. `caution`. Refused
//                   into a password field, outside that window, or when it holds a line break or a tab: a typed
//                   line break is Enter, which is a risky key (it sends, submits, presses the focused button), so
//                   it must go through pressKeys and its confirm, never ride inside text. setText is preferred where
//                   the field has it (her R5: SetValue took 15 ms and read back equal; typing is 40 ms a character).
//   pressKeys(keys) presses ONE combination from the closed list (core/task/keys.ts). Its tier depends on the key, on where
//                   the keyboard is and on her own words (core/task/keyRisk.ts), and what can't be told asks. A key off the
//                   list is refused before anything is sent.
//
// Neither takes a number: they act on whatever has the focus in the window read this round, and the hands check, at
// the moment of sending, that this window is still the one in front (and, for text, that the focus is inside it
// and is not a password field). The text itself is never logged: the action log keeps its length only
// (`loggedArgs`), and the `[task]` line never holds it.
import { UserFixableError } from "../../errors.ts";
import type { RiskPolicy } from "../../risk.ts";
import type { TaskStepDeps } from "../../task/engine.ts";
import { actRefusalSentence } from "../../task/act.ts";
import { isTyped } from "../../task/keyboard.ts";
import { keyQuestion, PASTE, whyKeyAsks, type KeyMeant, type KeyReason } from "../../task/keyRisk.ts";
import { fieldRefusalSentence } from "../../web/risk.ts";
import { isCombo, KEY_NOT_PRESSED, parseKeys, type KeyCombo } from "../../task/keys.ts";
import type { Tool, ToolDeps, ToolInput } from "../../types.ts";
import { LEAVES_A_FIELD, NOT_IN_A_PAGE, NOT_IN_A_PAGE_SENTENCE, NOT_IN_A_PLAIN_PAGE } from "../../web/keys.ts";
import { notDone, placeWords, requireActable, spokenPlace, taskOf } from "./shared.ts";
import { ACTED } from "./act.ts";

export const MAX_TYPE_CHARS = 500;

function typedText(input: ToolInput): string {
  const text = input["text"];
  if (typeof text !== "string" || text.length === 0) throw new UserFixableError("Say what to type.");
  // Any control character: a line break is Enter, a tab moves the focus. Each is a key of its own (pressKeys).
  if (/[\u0000-\u001f\u007f]/.test(text)) {
    throw new UserFixableError("I type one line at a time. Press Enter or Tab as a key of its own.");
  }
  if (text.length > MAX_TYPE_CHARS) throw new UserFixableError(`That's more than ${MAX_TYPE_CHARS} characters, so I didn't type it.`);
  return text;
}

export const typeTextTool: Tool = {
  name: "typeText",
  description:
    "Type one line of `text` into whatever has the focus in the window, as if typed on the keyboard. Use only for " +
    "a field that cannot be set with setText. It never presses Enter: use pressKeys for that.",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string", description: "One line of text. No line breaks or tabs." } },
    required: ["text"],
  },
  risk: "caution",
  background: "foreground-only",
  planPhrase: "type text",
  resolvesReferences: false,
  // F10: the window's kind is judged before the line is shown, not only in the handler.
  narrate: (input: ToolInput, deps: ToolDeps): string => {
    requireActable(taskOf(deps, "typeText"));
    const text = input["text"];
    const count = typeof text === "string" ? text.length : 0;
    return count === 1 ? "Typing 1 character." : `Typing ${count} characters.`;
  },
  narrateAs: "shown",
  loggedArgs: (input: ToolInput): ToolInput => {
    const text = input["text"];
    return { textChars: typeof text === "string" ? text.length : 0 };
  },
  handler: async (input: ToolInput, deps: ToolDeps): Promise<string> => {
    const task = taskOf(deps, "typeText");
    requireActable(task);
    const text = typedText(input);
    const outcome = await task.hands.typeText(task.window, text);
    if (outcome === "ok") return ACTED;
    throw notDone(task, outcome);
  },
};

// The combination, or a refusal in fixed words. Read once by the tier, the narration, the confirm and the handler,
// from the same argument, so they cannot disagree about which keys these are.
function comboOf(input: ToolInput): KeyCombo {
  const keys = input["keys"];
  if (typeof keys !== "string") throw new UserFixableError("Say which keys to press.");
  const parsed = parseKeys(keys);
  if (!isCombo(parsed)) throw new UserFixableError(KEY_NOT_PRESSED);
  return parsed;
}

// M45c. The combination where this task is: some on the list are for the window around a web page, and a key sent into the
// page never reaches it (core/web/keys.ts).
function comboHere(input: ToolInput, task: TaskStepDeps): KeyCombo {
  const combo = comboOf(input);
  if (task.window.web !== undefined && NOT_IN_A_PAGE.includes(combo.label)) throw new UserFixableError(NOT_IN_A_PAGE_SENTENCE);
  // M45f. Without the extension a key goes to the browser's window, not into the page alone.
  if (task.window.plain !== undefined && NOT_IN_A_PLAIN_PAGE.includes(combo.label)) throw new UserFixableError(NOT_IN_A_PAGE_SENTENCE);
  refuseWhereItIs(combo, task);
  return combo;
}

// What the hands would refuse where the keyboard is, said before the question (M44 F10): she is never asked to approve a press
// that can't happen.
function refuseWhereItIs(combo: KeyCombo, { window, keyboard }: TaskStepDeps): void {
  const inPage = window.web !== undefined || window.plain !== undefined;
  const field = keyboard?.field ?? null;
  if (field !== null && (combo.label === PASTE || (inPage && !LEAVES_A_FIELD.includes(combo.label)))) throw new UserFixableError(fieldRefusalSentence(field));
  if (combo.label === PASTE && inPage && (keyboard === null || !isTyped(keyboard.does))) throw new UserFixableError(actRefusalSentence("no-focus"));
}

const keysRisk: RiskPolicy<ToolInput, ToolDeps> = {
  tiers: ["caution", "dangerous"],
  // A key off the list throws here, and resolveRisk escalates a throw to `dangerous`; the handler then refuses it
  // before anything is sent.
  resolve: (input, deps) => (whyAsks(comboOf(input), taskOf(deps, "pressKeys")) === null ? "caution" : "dangerous"),
};

// The one answer that the tier, the question and the handler all use: nothing it reads changes between them.
function whyAsks(combo: KeyCombo, task: TaskStepDeps): KeyReason | null {
  return whyKeyAsks(combo, task.keyboard, task.wishes.allows(combo.label));
}

export const pressKeysTool: Tool = {
  name: "pressKeys",
  description:
    "Press one key or combination in the window: Tab, Shift+Tab, Up, Down, Left, Right, Escape, Home, End, " +
    "Page Up, Page Down, Backspace, Ctrl+A, Ctrl+C, Ctrl+V, Ctrl+Z, Alt, Enter, Space, Ctrl+Enter, Delete, Shift+Delete, " +
    "Ctrl+S, Ctrl+F (not in a web page), Alt+F4, Ctrl+W or Ctrl+Q. No other key can be pressed.",
  inputSchema: {
    type: "object",
    properties: { keys: { type: "string", description: "One key or combination from the list, e.g. \"Ctrl+Z\"." } },
    required: ["keys"],
  },
  risk: keysRisk,
  background: "foreground-only",
  planPhrase: "press keys",
  resolvesReferences: false,
  confirmLabel: "Press keys",
  // F10: the window's kind is judged before the dialog and the line, not only in the handler: on the desktop, "Press
  // Delete…?" was asked, approved, and then refused.
  confirmSummary: (input: ToolInput, deps: ToolDeps): string => {
    const task = taskOf(deps, "pressKeys");
    requireActable(task);
    return keyQuestion(comboHere(input, task), task.keyboard, ` ${placeWords(task)}`);
  },
  speakConfirm: (input: ToolInput, deps: ToolDeps): string => {
    const task = taskOf(deps, "pressKeys");
    return keyQuestion(comboHere(input, task), task.keyboard, spokenPlace(task));
  },
  narrate: (input: ToolInput, deps: ToolDeps): string => {
    const task = taskOf(deps, "pressKeys");
    requireActable(task);
    return `Pressing ${comboHere(input, task).label}.`;
  },
  narrateAs: "shown",
  handler: async (input: ToolInput, deps: ToolDeps): Promise<string> => {
    const task = taskOf(deps, "pressKeys");
    requireActable(task);
    const combo = comboHere(input, task);
    // One that asks has been confirmed: the planner runs no `dangerous` step without her yes.
    const meant: KeyMeant = { confirmed: whyAsks(combo, task) !== null, keyboard: task.keyboard };
    // Before the press, so that one that may have gone through is never pressed twice on one request.
    task.wishes.use(combo.label);
    const outcome = await task.hands.pressKeys(task.window, combo, meant);
    if (outcome === "ok") return ACTED;
    throw notDone(task, outcome);
  },
};

export const KEY_TOOLS: readonly Tool[] = [typeTextTool, pressKeysTool];
