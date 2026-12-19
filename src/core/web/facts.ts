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

function fieldOf(doc: SnapshotDocument, index: number): RefusedField | null {
  return refusedFieldOf(doc.tag(index), typeOf(doc, index), doc.attribute(index, "autocomplete") ?? "");
}

export interface ClickFacts {
  submits: boolean;
  downloads: boolean;
  field: RefusedField | null;
}

// Reads the facts of one document's controls. What is asked once per document (its labels, its forms) is kept.
export class DocumentFacts {
  private readonly stray: boolean;
  // Every element with an id, not only the first: a page can use one twice, and a label then must be judged by all.
  private readonly byIdAttr = new Map<string, number[]>();
  // A label's node -> the field inside it (a label with no `for`).
  private readonly insideLabel = new Map<number, number>();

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

  of(index: number): ClickFacts {
    const facts: ClickFacts = { submits: false, downloads: false, field: null };
    const take = (node: number): void => {
      if (isSubmitter(this.doc, node, this.stray)) facts.submits = true;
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
