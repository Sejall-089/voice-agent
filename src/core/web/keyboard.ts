// The keys plan (docs/keys-plan.md): where the keyboard is in a page read over CDP, for the rules in core/task/keyRisk.ts.
// From the live page's own report (pageScripts.ts), just before it is needed.
import { candidateName } from "../screen/elements.ts";
import { isHarmlesslyNamed, isNamedSearch, type Keyboard, type KeyPlace } from "../task/keyboard.ts";
import { clickDoes, refusedFieldIn, takesText } from "./act.ts";
import { isSearchField } from "./facts.ts";
import type { LiveNode, LiveReport } from "./pageScripts.ts";

const PRESSED_INPUTS = ["button", "submit", "image"];
const PRESSED_ROLES = ["button", "link", "menuitem"];
const KINDS = ["INPUT", "TEXTAREA", "BUTTON", "A", "SELECT"];

const roleOf = (node: LiveNode): string => node.role.trim().toLowerCase();

// Is Enter here a search? In a form, by the form's own rule. A search box in no form (GitHub's) has only its name to go by.
// A textarea counts only when it says it is a one-line box (Google's): in any other, Enter is a line break or a send.
function searches(path: readonly LiveNode[], name: string): boolean {
  const at = path[0]!;
  const role = roleOf(at);
  if (at.tag !== "INPUT" && !(at.tag === "TEXTAREA" && ["combobox", "searchbox"].includes(role))) return false;
  if (at.form !== null) return isSearchField(at.form, at.tag);
  if (path.some(({ tag }) => tag === "FORM")) return false;
  const named = { name, id: at.id, nameAttr: at.name, ariaLabel: at.ariaLabel };
  return isNamedSearch(at.type === "search" || role === "searchbox" ? { ...named, name: `${name} search` } : named);
}

function isPressed(at: LiveNode): boolean {
  const role = roleOf(at);
  if (role !== "") return PRESSED_ROLES.includes(role);
  if (at.tag === "INPUT") return PRESSED_INPUTS.includes(at.type);
  return (at.tag === "BUTTON" && at.type !== "reset") || (at.tag === "A" && at.link);
}

export function webKeyboard(report: LiveReport, accessibleName: string): Keyboard {
  const { path } = report;
  const at = path[0]!;
  const name = candidateName(accessibleName);
  const field = refusedFieldIn(path);
  let does: KeyPlace = "other";
  if (field === null && takesText(at)) does = searches(path, name) ? "search" : "text";
  else if (field === null && isPressed(at)) {
    const { submits, searches: search, downloads } = clickDoes(path);
    const harmless = (!submits || search) && !downloads && isHarmlesslyNamed({ name, id: at.id, nameAttr: at.name, ariaLabel: at.ariaLabel });
    does = harmless ? "press" : "risky";
  }
  // The tag, when it is one of the browser's own: a page can make up others, and this is logged.
  return { kind: KINDS.includes(at.tag) ? at.tag : at.editable ? "editable" : "other", name, does, field };
}
