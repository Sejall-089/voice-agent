// The keys plan (docs/keys-plan.md): where the keyboard is, as the rules for keys see it (keyRisk.ts). Built by code from
// what UI Automation or the page reports, never by a model. "other" is everything these rules don't know, and it asks.
import { candidateName } from "../screen/elements.ts";
import { fieldOf } from "../web/plain.ts";
import { webRiskyWordIn } from "../web/risk.ts";
import type { RefusedField } from "../web/types.ts";
import type { FocusReply } from "./act.ts";
import { containsPhrase, idWords, wordsOf } from "./riskyNames.ts";
import type { TaskElement } from "./types.ts";

// What a key would meet there:
//   search: a search box, where Enter searches;
//   text:   a place that is typed into, and nothing says what Enter does;
//   press:  a button, link or menu item with nothing risky about it;
//   risky:  one that may send, buy, delete, agree, download...
export type KeyPlace = "search" | "text" | "press" | "risky" | "other";

export interface Keyboard {
  // A control type or a tag, from a fixed set: it is logged.
  kind: string;
  // Data from the screen: shown in the question, never logged.
  name: string;
  does: KeyPlace;
  // A field she fills in herself.
  field: RefusedField | null;
}

export function isTyped(place: KeyPlace): boolean {
  return place === "text" || place === "search";
}

export function samePlace(a: Keyboard | null, b: Keyboard | null): boolean {
  return a !== null && b !== null && a.kind === b.kind && a.name === b.name && a.does === b.does;
}

// A name that agrees to something without saying what. A button's own rule lets these through, because the model picked the
// button from a list; a key lands wherever the keyboard happens to be.
const ANSWERS = [
  "ok", "okay", "yes", "continue", "confirm", "proceed", "finish", "apply", "allow", "accept", "agree", "approve", "authorize", "go ahead", "got it",
].map((phrase) => phrase.split(" "));
// Only as the whole name: "Next page" and "Go to top" say what they do.
const WHOLE_ANSWERS = ["next", "no", "go", "done", "start"];

export interface Named {
  name: string;
  id: string;
  nameAttr?: string;
  ariaLabel?: string;
}

// May the control be pressed without asking, by what it is called? One with no name says nothing, so it may not.
export function isHarmlesslyNamed({ name, id, nameAttr = "", ariaLabel = "" }: Named): boolean {
  const words = wordsOf(name);
  if (words.length === 0) return false;
  if (webRiskyWordIn({ name, facts: { idAttr: id, nameAttr, ariaLabel } }) !== null) return false;
  const texts = [words, wordsOf(ariaLabel), idWords(id), idWords(nameAttr)];
  return !texts.some((text) => WHOLE_ANSWERS.includes(text.join(" ")) || ANSWERS.some((answer) => containsPhrase(text, answer)));
}

// A box that is written in to somebody, whatever else it says ("Search or send a message").
const WRITTEN_IN = ["message", "reply", "comment", "chat", "write", "compose", "send", "post", "ask"];

export function isNamedSearch({ name, id, nameAttr = "", ariaLabel = "" }: Named): boolean {
  const texts = [wordsOf(name), wordsOf(ariaLabel), idWords(id), idWords(nameAttr)];
  if (texts.some((text) => WRITTEN_IN.some((word) => text.includes(word)))) return false;
  return texts.some((text) => text.includes("search")) || ["find", "find what"].includes(texts[0]!.join(" "));
}

const PRESSED = ["Button", "Hyperlink", "MenuItem"];

// From UI Automation: a desktop window, or a page without the extension.
//
// THE CONTROL TYPE DECIDES WHAT IS TEXT, not "it can be edited": File Explorer reports a FILE as editable, because it can be
// renamed (her apps, 2026-12-24), and Delete there deletes it.
export function uiaKeyboard(element: Pick<TaskElement, "controlType" | "name" | "automationId" | "actions" | "states" | "password">, field: RefusedField | null): Keyboard {
  const { controlType, automationId } = element;
  const name = candidateName(element.name);
  const named = { name, id: automationId };
  const takesText = !element.password && field === null && element.actions.includes("value") && element.states["readOnly"] === "False";
  let does: KeyPlace = "other";
  if (takesText && ["Edit", "ComboBox"].includes(controlType) && isNamedSearch(named)) does = "search";
  else if (takesText && ["Edit", "Document"].includes(controlType)) does = "text";
  else if (PRESSED.includes(controlType) && field === null) does = isHarmlesslyNamed(named) ? "press" : "risky";
  return { kind: controlType, name, does, field };
}

// Null when nothing in this window has the keyboard, or it can't be told.
export function desktopKeyboard(reply: FocusReply, handle: number): Keyboard | null {
  const { element } = reply;
  if (reply.foreground !== handle || !reply.inside || element === null) return null;
  // A button with a value is a page's file field (`fieldOf`), and an ordinary thing in a window.
  const field = reply.password ? "password" : element.controlType === "Button" ? null : fieldOf({ ...element, value: null });
  return uiaKeyboard(element, field);
}
