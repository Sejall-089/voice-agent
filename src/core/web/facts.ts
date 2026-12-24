// M45b: what a control of a page really does, from the page's structure (docs/M45-plan.md, question 7). Read from
// the DOM snapshot by code: never from the control's text, and never from a model.
//
// A CLICK LANDS ON MORE THAN THE CONTROL. It goes up through everything the control sits in, so a "button" drawn as a
// span inside a real <button> sends that button's form, and a <label> clicks the field it labels (odd.html holds
// both, and Chrome lists both as a plain "button"). So `submits`, `downloads` and `field` are read from the control
// AND everything above it, and through a label to its field.
//
// WHAT SUBMITS (HTML's own rules, checked against the page's `form` property, scripts/web-capture.mjs):
//   - a <button> in a form whose type is "submit", missing, or not a type at all (type="banana" submits);
//   - the same button outside the form with a form="..." attribute, whether or not that form can be found;
//   - a <button type="submit"> anywhere, and an <input type="submit"> or <input type="image"> anywhere;
//   - a typeless <button> outside any form on a page where a form sits straight in a table: the parser gives that
//     form controls that are not inside it (odd.html's "Table send": it has a form, and no form above it).
// Other broken markup can do the same without a table. The snapshot cannot show it, so M45c's re-find must ask the page
// for the button's real `form` just before the click, and refuse one that was not confirmed as a send.
import type { SnapshotDocument } from "./snapshot.ts";
import { containsPhrase, idWords, wordsOf } from "../task/riskyNames.ts";
import { webRiskyWordIn } from "./risk.ts";
import type { RefusedField } from "./types.ts";

const TABLE_PARTS = ["TABLE", "TBODY", "THEAD", "TFOOT", "TR"];
const LABELLED = ["INPUT", "BUTTON", "SELECT", "TEXTAREA", "METER", "OUTPUT", "PROGRESS"];

function typeOf(doc: SnapshotDocument, index: number): string {
  return (doc.attribute(index, "type") ?? "").trim().toLowerCase();
}

function strayForms(doc: SnapshotDocument): boolean {
  return doc.nodesTagged("FORM").some((form) => {
    const [, parent] = [...doc.upFrom(form)];
    return parent !== undefined && TABLE_PARTS.includes(doc.tag(parent));
  });
}

function isSubmitter(doc: SnapshotDocument, index: number, stray: boolean): boolean {
  const tag = doc.tag(index);
  const type = typeOf(doc, index);
  if (tag === "INPUT") return type === "submit" || type === "image";
  if (tag !== "BUTTON" || type === "button" || type === "reset") return false;
  if (type === "submit" || doc.attribute(index, "form") !== null || stray) return true;
  for (const above of doc.upFrom(index)) if (doc.tag(above) === "FORM") return true;
  return false;
}

// What an input is for. `autocomplete` is a list of words in any case ("section-a Billing CC-Number"). Asked of the
// snapshot here, and again of the live page just before an act (act.ts): one rule for both.
export function refusedFieldOf(tag: string, type: string, autocomplete: string): RefusedField | null {
  if (tag === "INPUT") {
    if (type === "file") return "file";
    if (type === "password") return "password";
  }
  if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") return null;
  const words = autocomplete.toLowerCase().split(/\s+/);
  if (words.includes("current-password") || words.includes("new-password")) return "password";
  if (words.includes("one-time-code")) return "code";
  if (words.some((word) => word.startsWith("cc-"))) return "card";
  return null;
}

// --- M45's live pass, F3 and F4 (her calls, 2026-12-24; spec.md §2) -----------------------------------------------------
//
// Two shapes of page that a task may act on without asking. Each is one rule, asked twice of the same facts: of the
// snapshot here, when the list is read, and of the live page just before the click (pageScripts.ts reports, act.ts judges).
// Anything these don't know is "no", and then she is asked as before.

// One control of a form, as its attributes say.
export interface FormField {
  tag: string;
  type: string;
  autocomplete: string;
  role: string;
  id: string;
  name: string;
  ariaLabel: string;
  placeholder: string;
  // It can be typed into although it is no field (contenteditable).
  editable: boolean;
  // A button that sends the form somewhere else, or another way (its own `formaction` or `formmethod`). From the live page
  // only: Enter in a field presses the form's button without naming it.
  elsewhere?: boolean;
  // A file picker with a file in it. From the live page only: what a field holds is never read from the snapshot.
  holdsFile?: boolean;
}

// A form, and what the button in question adds to it.
export interface FormShape {
  method: string;
  action: string;
  role: string;
  // The button's own `formmethod` and `formaction`, or null: either one changes where or how the form is sent.
  buttonMethod: string | null;
  buttonAction: string | null;
  fields: readonly FormField[];
  // More controls than were reported.
  more: boolean;
}

export const FORM_FIELDS_MAX = 200;
// What a field of a form can be besides a text box. Every type not here is one, because that is what a browser makes of it.
const NOT_TEXT = ["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file"];
const SENDS = ["submit", "image"];

function isSearchBox(field: FormField, form: FormShape): boolean {
  if (field.type === "search" || field.role === "searchbox" || form.role === "search") return true;
  if (["q", "query"].includes(field.name.toLowerCase())) return true;
  return [idWords(field.id), idWords(field.name), wordsOf(field.ariaLabel), wordsOf(field.placeholder)].some((words) => containsPhrase(words, ["search"]));
}

// Is sending this form no more than a search? It fetches a page (GET), the button changes nothing about that, and the only
// thing to type is a search box.
export function isSearchForm(form: FormShape): boolean {
  return searchesBy(form, "INPUT");
}

// Is Enter in the form's own `tag` a search? As above, and no button of the form does anything else: Enter presses one.
export function isSearchField(form: FormShape, tag: "INPUT" | "TEXTAREA"): boolean {
  const buttons = form.fields.filter((field) => SENDS.includes(field.type));
  const other = buttons.some(
    ({ elsewhere, id, name, ariaLabel }) => elsewhere === true || webRiskyWordIn({ name: "", facts: { idAttr: id, nameAttr: name, ariaLabel } }) !== null,
  );
  return !other && searchesBy(form, tag);
}

// A field a search has no use for: a password, a card, a code, or a file picker that holds a file. An empty picker sends
// nothing, and a real search has one (Google's, for searching by picture: her live look, 2026-12-24, 1.3).
function isHers({ tag, type, autocomplete, holdsFile }: FormField): boolean {
  const refused = refusedFieldOf(tag, type, autocomplete);
  return refused !== null && (refused !== "file" || holdsFile === true);
}

function searchesBy(form: FormShape, wanted: "INPUT" | "TEXTAREA"): boolean {
  if (form.more || form.buttonAction !== null) return false;
  if (!["", "get"].includes(form.method) || !["", "get"].includes(form.buttonMethod ?? "")) return false;
  if (/^\s*javascript:/i.test(form.action)) return false;
  if (form.fields.some((field) => field.editable || isHers(field))) return false;
  const boxes = form.fields.filter(({ tag, type }) => tag === "TEXTAREA" || (tag === "INPUT" && !NOT_TEXT.includes(type)));
  return boxes.length === 1 && boxes[0]!.tag === wanted && isSearchBox(boxes[0]!, form);
}

// Does ticking this wait for the form's own send? `acts`: the markup does something when it changes.
export function waitsForSend(box: { tag: string; type: string; role: string; acts: boolean }, form: FormShape | null): boolean {
  if (box.tag !== "INPUT" || !["checkbox", "radio"].includes(box.type) || box.role === "switch" || box.acts || form === null) return false;
  return form.fields.some(({ tag, type }) => (tag === "BUTTON" && type === "submit") || (tag === "INPUT" && SENDS.includes(type)));
}

function fieldOf(doc: SnapshotDocument, index: number): RefusedField | null {
  return refusedFieldOf(doc.tag(index), typeOf(doc, index), doc.attribute(index, "autocomplete") ?? "");
}

export interface ClickFacts {
  submits: boolean;
  searches: boolean;
  downloads: boolean;
  waits: boolean;
  field: RefusedField | null;
}

// Reads the facts of one document's controls. What is asked once per document (its labels, its forms) is kept.
export class DocumentFacts {
  private readonly stray: boolean;
  // Every element with an id, not only the first: a page can use one twice, and a label then must be judged by all.
  private readonly byIdAttr = new Map<string, number[]>();
  // A label's node -> the field inside it (a label with no `for`).
  private readonly insideLabel = new Map<number, number>();
  // A form's node -> its controls. Made when first asked for.
  private fieldsOf: Map<number, number[]> | null = null;

  constructor(private readonly doc: SnapshotDocument) {
    this.stray = strayForms(doc);
    for (let index = 0; index < doc.size; index += 1) {
      const id = doc.attribute(index, "id");
      if (id !== null) {
        const same = this.byIdAttr.get(id);
        if (same === undefined) this.byIdAttr.set(id, [index]);
        else same.push(index);
      }
      if (!LABELLED.includes(doc.tag(index))) continue;
      for (const above of doc.upFrom(index)) {
        if (doc.tag(above) !== "LABEL") continue;
        if (!this.insideLabel.has(above)) this.insideLabel.set(above, index);
        break;
      }
    }
  }

  // The fields a label may click.
  private labelled(label: number): readonly number[] {
    const wanted = this.doc.attribute(label, "for");
    if (wanted !== null) return this.byIdAttr.get(wanted) ?? [];
    const inside = this.insideLabel.get(label);
    return inside === undefined ? [] : [inside];
  }

  // The label to click for a field that has no size of its own: the one around it, or the first that names its id.
  labelOf(index: number): number | null {
    for (const above of this.doc.upFrom(index)) if (this.doc.tag(above) === "LABEL") return above;
    const id = this.doc.attribute(index, "id");
    if (id === null) return null;
    return this.doc.nodesTagged("LABEL").find((label) => this.doc.attribute(label, "for") === id) ?? null;
  }

  // The form a control belongs to, or null when there is none or it can't be told (broken markup, an id used twice).
  private formOf(index: number): number | null {
    if (this.stray) return null;
    const named = this.doc.attribute(index, "form");
    if (named !== null) {
      const [form, ...others] = this.byIdAttr.get(named) ?? [];
      return form !== undefined && others.length === 0 && this.doc.tag(form) === "FORM" ? form : null;
    }
    for (const above of this.doc.upFrom(index)) if (this.doc.tag(above) === "FORM") return above;
    return null;
  }

  private controlsOf(form: number): readonly number[] {
    if (this.fieldsOf === null) {
      this.fieldsOf = new Map();
      for (let index = 0; index < this.doc.size; index += 1) {
        if (!["INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(this.doc.tag(index)) && !this.editable(index)) continue;
        const of = this.formOf(index);
        if (of === null) continue;
        const same = this.fieldsOf.get(of);
        if (same === undefined) this.fieldsOf.set(of, [index]);
        else same.push(index);
      }
    }
    return this.fieldsOf.get(form) ?? [];
  }

  private editable(index: number): boolean {
    const value = this.doc.attribute(index, "contenteditable");
    return value !== null && value.trim().toLowerCase() !== "false";
  }

  private shapeOf(control: number): FormShape | null {
    const form = this.formOf(control);
    if (form === null) return null;
    const text = (index: number, name: string): string => this.doc.attribute(index, name) ?? "";
    const word = (index: number, name: string): string => text(index, name).trim().toLowerCase();
    const all = this.controlsOf(form);
    return {
      method: word(form, "method"),
      action: text(form, "action"),
      role: word(form, "role"),
      buttonMethod: this.doc.attribute(control, "formmethod")?.trim().toLowerCase() ?? null,
      buttonAction: this.doc.attribute(control, "formaction"),
      more: all.length > FORM_FIELDS_MAX,
      fields: all.slice(0, FORM_FIELDS_MAX).map((index) => ({
        tag: this.doc.tag(index),
        type: this.doc.tag(index) === "BUTTON" && !["button", "reset"].includes(typeOf(this.doc, index)) ? "submit" : typeOf(this.doc, index),
        autocomplete: text(index, "autocomplete"),
        role: word(index, "role"),
        id: text(index, "id"),
        name: text(index, "name"),
        ariaLabel: text(index, "aria-label"),
        placeholder: text(index, "placeholder"),
        editable: this.editable(index),
      })),
    };
  }

  // Does the page's markup do something when this changes? A change is heard by everything it sits in.
  private acts(index: number): boolean {
    if (this.doc.attribute(index, "onclick") !== null) return true;
    for (const node of this.doc.upFrom(index)) {
      if (this.doc.attribute(node, "onchange") !== null || this.doc.attribute(node, "oninput") !== null) return true;
    }
    return false;
  }

  of(index: number): ClickFacts {
    const box = { tag: this.doc.tag(index), type: typeOf(this.doc, index), role: (this.doc.attribute(index, "role") ?? "").trim().toLowerCase(), acts: this.acts(index) };
    const facts: ClickFacts = { submits: false, searches: false, downloads: false, waits: waitsForSend(box, this.shapeOf(index)), field: null };
    const take = (node: number): void => {
      if (isSubmitter(this.doc, node, this.stray)) {
        const form = this.shapeOf(node);
        const searches = form !== null && isSearchForm(form);
        // Two sends on the way up (a button in a button's label): both must be a search.
        facts.searches = facts.submits ? facts.searches && searches : searches;
        facts.submits = true;
      }
      if (this.doc.attribute(node, "download") !== null) facts.downloads = true;
      facts.field ??= fieldOf(this.doc, node);
    };
    for (const node of this.doc.upFrom(index)) {
      take(node);
      if (this.doc.tag(node) === "LABEL") this.labelled(node).forEach(take);
    }
    return facts;
  }
}
