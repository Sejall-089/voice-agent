// M45c: the few functions that run INSIDE a page during an act. Each is shipped with `toString()`, so it may use nothing
// from outside itself: no import, no helper, no constant of this file (as gmailScript.ts and notionScript.ts).
//
// THEY REPORT, THEY DO NOT DECIDE. What a click would do, and whether it may go ahead, is judged in core/web/act.ts,
// where a test reaches it (CLAUDE.md, M27).
//
// THEY RUN IN A WORLD OF THEIR OWN (`Page.createIsolatedWorld`), where the page's scripts cannot have replaced the
// browser's own functions. A page can still do one thing to them there: name a form's field "parentNode" or "tagName",
// and the form's own property of that name is gone (checked 2026-12-19). So what is read from an ancestor is read
// through the prototypes, never as `node.parentNode`.

import type { FormField, FormShape } from "./facts.ts";

// One element of the path a click travels up.
export interface LiveNode {
  // It is the control itself.
  same: boolean;
  // It is a label of the control, so a click on it is a click on the control.
  labels: boolean;
  tag: string;
  // A button's or an input's type, as the browser understands it (a <button type="banana"> is "submit").
  type: string;
  // It belongs to a form (a button or an input only).
  inForm: boolean;
  download: boolean;
  autocomplete: string;
  role: string;
  id: string;
  name: string;
  ariaLabel: string;
  // It has an address to go to.
  link: boolean;
  // It is made to take the focus, or a press.
  takesFocus: boolean;
  editable: boolean;
  readOnly: boolean;
  disabled: boolean;
  // Its words, cut at 300 characters. Never a field's value.
  text: string;
  // A label's field, as itself.
  field: LiveNode | null;
  // M45 F3 and F4. A button's, an input's or a textarea's form, as the browser has it, or null: facts.ts judges it.
  form: FormShape | null;
  // The markup does something when this changes, here or in what holds it.
  acts: boolean;
}

export interface LiveReport {
  // This tab is the one showing in its window.
  visible: boolean;
  connected: boolean;
  focused: boolean;
  // From where the click lands (or from the control itself) up to the page's root.
  path: LiveNode[];
}

// The page's own things, as little of them as is used, written out rather than taken from the `dom` library: core has
// no DOM types on purpose (tsconfig.node.json; gmailScript.ts says why). They exist only where these functions run.
export interface PageNode {
  assignedSlot?: PageNode | null;
}
export interface PageElement extends PageNode {
  type?: string;
  value?: string;
  form?: unknown;
  files?: ArrayLike<object> | null;
  readOnly?: boolean;
  selected?: boolean;
  isContentEditable?: boolean;
  innerText?: string;
  textContent: string | null;
  labels?: ArrayLike<PageElement> | null;
  shadowRoot: { activeElement: PageElement | null } | null;
  select?(): void;
  closest(selectors: string): PageElement | null;
  matches(selectors: string): boolean;
  dispatchEvent(event: object): boolean;
}
interface PageType<T> {
  new (): T;
  prototype: T;
}
declare const document: {
  activeElement: PageElement | null;
  body: PageElement | null;
  visibilityState: string;
  readyState: string;
  createRange(): { selectNodeContents(node: PageElement): void };
};
declare const window: { devicePixelRatio: number; innerWidth: number; innerHeight: number };
declare const getSelection: () => { removeAllRanges(): void; addRange(range: object): void } | null;
declare const Node: PageType<PageNode>;
declare const Element: PageType<PageElement>;
declare const ShadowRoot: PageType<PageNode & { host: PageElement }>;
declare const HTMLInputElement: PageType<PageElement>;
declare const HTMLTextAreaElement: PageType<PageElement>;
declare const HTMLButtonElement: PageType<PageElement>;
declare const HTMLLabelElement: PageType<PageElement>;
declare const HTMLOptionElement: PageType<PageElement>;
declare const HTMLFormElement: PageType<PageElement>;
declare const Event: new (type: string, init: { bubbles: boolean; composed?: boolean }) => object;
declare const MutationObserver: new (changed: () => void) => {
  observe(target: object, options: Readonly<Record<string, boolean>>): void;
  disconnect(): void;
};

// The path up from `from` (the node under the point), or from the control itself when there is none.
export function whatIsThere(this: PageElement, from: PageNode | null): LiveReport {
  const read = (proto: object, key: string) => {
    const get = Object.getOwnPropertyDescriptor(proto, key)!.get!;
    return (node: PageNode): unknown => get.call(node) as unknown;
  };
  const parentOf = read(Node.prototype, "parentNode") as (node: PageNode) => PageNode | null;
  const tagOf = read(Element.prototype, "tagName");
  const textOf = read(Node.prototype, "textContent");
  const connectedOf = read(Node.prototype, "isConnected");
  const fieldOf = read(HTMLLabelElement.prototype, "control") as (node: PageNode) => PageElement | null;
  const { getAttribute, matches, closest, querySelector } = Element.prototype as unknown as {
    getAttribute: (name: string) => string | null;
    matches: (selectors: string) => boolean;
    closest: (selectors: string) => PageElement | null;
    querySelector: (selectors: string) => PageElement | null;
  };
  const controlsOf = read(HTMLFormElement.prototype, "elements") as (form: PageNode) => ArrayLike<PageElement>;
  const { getRootNode } = Node.prototype as unknown as { getRootNode: () => { activeElement: PageElement | null } };
  const is = (node: object, type: PageType<object>): boolean => node instanceof type;
  const control = this;

  // A form's fields can hide its own properties here too, so nothing is asked of the form itself.
  const formShape = (form: PageElement, button: PageElement): FormShape => {
    const all = Array.from(controlsOf(form)).filter((element) => !["FIELDSET", "OBJECT", "OUTPUT"].includes(String(tagOf(element)).toUpperCase()));
    const text = (element: PageElement, name: string): string => getAttribute.call(element, name) ?? "";
    const fields: FormField[] = all.slice(0, 200).map((element) => ({
      tag: String(tagOf(element)).toUpperCase(),
      type: is(element, HTMLInputElement) || is(element, HTMLButtonElement) ? String(element.type) : "",
      autocomplete: text(element, "autocomplete"),
      role: text(element, "role").trim().toLowerCase(),
      id: text(element, "id"),
      name: text(element, "name"),
      ariaLabel: text(element, "aria-label"),
      placeholder: text(element, "placeholder"),
      editable: false,
      elsewhere: getAttribute.call(element, "formaction") !== null || getAttribute.call(element, "formmethod") !== null,
      holdsFile: (element.files?.length ?? 0) > 0,
    }));
    const box = querySelector.call(form, "[contenteditable]:not([contenteditable=false])");
    if (box !== null) fields.push({ tag: "", type: "", autocomplete: "", role: "", id: "", name: "", ariaLabel: "", placeholder: "", editable: true });
    return {
      method: text(form, "method").trim().toLowerCase(),
      action: text(form, "action"),
      role: text(form, "role").trim().toLowerCase(),
      buttonMethod: getAttribute.call(button, "formmethod")?.trim().toLowerCase() ?? null,
      buttonAction: getAttribute.call(button, "formaction"),
      more: all.length > 200,
      fields,
    };
  };

  const describe = (element: PageElement, deep: boolean): LiveNode => {
    const attribute = (name: string): string | null => getAttribute.call(element, name);
    const isInput = is(element, HTMLInputElement);
    const hasType = isInput || is(element, HTMLButtonElement);
    const labelled = is(element, HTMLLabelElement) ? fieldOf(element) : null;
    const type = hasType ? String(element.type) : "";
    const words = isInput ? (["submit", "button", "reset"].includes(type) ? element.value : "") : textOf(element);
    return {
      same: element === control,
      labels: labelled !== null && labelled === control,
      tag: String(tagOf(element)).toUpperCase(),
      type,
      inForm: hasType && element.form !== null,
      download: attribute("download") !== null,
      autocomplete: attribute("autocomplete") ?? "",
      role: attribute("role") ?? "",
      id: attribute("id") ?? "",
      name: attribute("name") ?? "",
      ariaLabel: attribute("aria-label") ?? "",
      link: attribute("href") !== null,
      takesFocus: attribute("tabindex") !== null || attribute("onclick") !== null,
      editable: !is(element, HTMLFormElement) && element.isContentEditable === true,
      readOnly: (isInput || is(element, HTMLTextAreaElement)) && element.readOnly === true,
      disabled: matches.call(element, ":disabled"),
      text: String(words ?? "").slice(0, 300),
      field: deep && labelled !== null ? describe(labelled, false) : null,
      form: (hasType || is(element, HTMLTextAreaElement)) && element.form !== null && element.form !== undefined ? formShape(element.form as PageElement, element) : null,
      acts: attribute("onclick") !== null || closest.call(element, "[onchange],[oninput]") !== null,
    };
  };

  // As a mouse event travels: into the slot that shows a node, and out of a shadow tree to what holds it.
  const up = (node: PageNode): PageNode | null => {
    if (is(node, HTMLFormElement)) return parentOf(node);
    return node.assignedSlot ?? (node instanceof ShadowRoot ? node.host : parentOf(node));
  };

  const path: LiveNode[] = [];
  for (let node = from ?? control; node !== null && path.length < 500; node = up(node)!) {
    if (node instanceof Element) path.push(describe(node, true));
  }
  return {
    visible: document.visibilityState === "visible",
    connected: connectedOf(control) === true,
    focused: getRootNode.call(control).activeElement === control,
    path,
  };
}

// The label to press for a control that has no size of its own.
export function labelOf(this: PageElement): PageElement | null {
  return this.labels?.[0] ?? null;
}

// Everything in the field, selected, so that what is typed replaces it.
export function selectAllIn(this: PageElement): void {
  if (this.select !== undefined) {
    this.select();
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(this);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

export function textIn(this: PageElement): string {
  const field: object = this;
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return this.value ?? "";
  return this.innerText ?? this.textContent ?? "";
}

export type Picked = "ok" | "disabled" | "gone" | "unchanged";

// Chooses an <option>, and tells the page as a person's choice would: an `input` event, then a `change`.
export function pickOption(this: PageElement): Picked {
  const option: object = this;
  const select = option instanceof HTMLOptionElement ? this.closest("select") : null;
  if (select === null) return "gone";
  if (this.matches(":disabled") || select.matches(":disabled")) return "disabled";
  if (this.selected === true) return "ok";
  this.selected = true;
  select.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  return this.selected ? "ok" : "unchanged";
}

// Is this tab the one showing in its window?
export function isShowing(): boolean {
  return document.visibilityState === "visible";
}

// M45d. Has this document finished loading?
export function isLoaded(): boolean {
  return document.readyState === "complete";
}

// Keys K6. Is all of this document's own content in? Pictures, scripts and frames may still be on their way.
export function contentIn(): boolean {
  return document.readyState !== "loading";
}

// M45d. How many screen pixels one of the page's pixels is (its zoom times the screen's scale), and the page's whole view,
// scroll bar included: what maps a box in the page to the screen (recon W2).
export function viewOnScreen(): { ratio: number; width: number; height: number } {
  return { ratio: window.devicePixelRatio, width: window.innerWidth, height: window.innerHeight };
}

// Where the keyboard is in THIS document: the innermost focused element, through any shadow tree. A frame that holds
// the keyboard comes back as the frame; whose it is, is judged outside. Null when nothing has the focus.
export function focusedElement(): PageElement | null {
  let at = document.activeElement;
  while (at !== null && at.shadowRoot !== null && at.shadowRoot.activeElement !== null) at = at.shadowRoot.activeElement;
  return at === document.body ? null : at;
}

// Resolves once nothing in the page has changed for `steadyMs`, or after `limitMs`.
export function quiet(steadyMs: number, limitMs: number): Promise<void> {
  return new Promise((resolve) => {
    let steady = setTimeout(() => done(), steadyMs);
    const cap = setTimeout(() => done(), limitMs);
    const observer = new MutationObserver(() => {
      clearTimeout(steady);
      steady = setTimeout(() => done(), steadyMs);
    });
    const done = (): void => {
      observer.disconnect();
      clearTimeout(cap);
      clearTimeout(steady);
      resolve();
    };
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}
