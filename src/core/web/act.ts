// M45c: may this control of a page be acted on, now? The page is asked again just before each act
// (core/browser/CdpTaskHands.ts asks, pageScripts.ts reports), and judged here.
//
// A CONTROL IS ITSELF ONLY WHEN ALL OF THIS HOLDS (spec.md §2, "Found again before each act"): the same node, in the
// same document (a page that went elsewhere numbers its nodes afresh), still with the role and the name it was listed
// with, and not greyed out.
//
// A CLICK IS JUDGED BY WHERE IT LANDS. It goes to whatever is under the point, and then up through everything that
// holds it. So the node under the point must be the control, or inside it, or in its label; and nothing between the
// two may be a control of its own ("Delete" drawn inside a clickable card is not a press of the card).
//
// AND IT MAY DO NO MORE THAN WAS CONFIRMED. What the click would do is worked out again from the live page, by the same
// rules as the round's read (facts.ts, risk.ts). If it would now be confirmed and was not, it is refused, and the next
// round reads the page as it is. That also catches the one thing the snapshot cannot show: which form a button really
// belongs to, when broken markup gave it one from elsewhere.
import { candidateName } from "../screen/elements.ts";
import type { ActRefusal } from "../task/act.ts";
import type { ControlAction, TaskControl } from "../task/types.ts";
import { isSearchForm, refusedFieldOf, waitsForSend } from "./facts.ts";
import { axNodes, isControlRole, readableFrames, tristate, UNNAMED_FIELD } from "./page.ts";
import { judgePage } from "./pages.ts";
import type { LiveNode, LiveReport } from "./pageScripts.ts";
import { webTier } from "./risk.ts";
import { list, numeric, record } from "./snapshot.ts";
import type { RefusedField, WebFacts } from "./types.ts";

export type Judged = "ok" | ActRefusal;

export type WebControl = TaskControl & { web: WebFacts };

// Is the page still showing the document this was read from? Its address is judged again too: one that may not be acted
// in now is a page that changed. `frameId` null: the page's own frame.
export function judgeDocument(frameTree: unknown, wanted: { frameId: string | null; loaderId: string }): Judged {
  const frames = readableFrames(frameTree);
  if ("refused" in judgePage({ url: frames[0]!.url, privateWindow: false })) return "page-changed";
  const frame = wanted.frameId === null ? frames[0]! : frames.find(({ id }) => id === wanted.frameId);
  return frame?.loaderId === wanted.loaderId ? "ok" : "page-changed";
}

// Accessibility.getPartialAXTree's answer for the one node. `expanded` is for a control asked to open or close.
export function judgeNode(reply: unknown, control: WebControl): { judged: Judged; expanded: boolean | null } {
  const node = axNodes(record(reply)["nodes"]).find(({ backendNodeId }) => backendNodeId === control.web.backendNodeId);
  if (node === undefined || node.role !== control.web.axRole) return { judged: "none", expanded: null };
  const name = candidateName(node.name);
  if ((name.length === 0 ? UNNAMED_FIELD : name) !== control.name) return { judged: "none", expanded: null };
  if (node.properties.get("disabled") === true) return { judged: "disabled", expanded: null };
  const expanded = tristate(node.properties.get("expanded"));
  return { judged: "ok", expanded: expanded === null ? null : expanded !== "off" };
}

// Each element of the path, and the field each label in it would click.
function touched(path: readonly LiveNode[]): LiveNode[] {
  return path.flatMap((node) => (node.field === null ? [node] : [node, node.field]));
}

export function refusedFieldIn(path: readonly LiveNode[]): RefusedField | null {
  for (const node of touched(path)) {
    const field = refusedFieldOf(node.tag, node.type, node.autocomplete);
    if (field !== null) return field;
  }
  return null;
}

// What a click along this path does, from the live page: the same facts as the round's read (facts.ts).
export function clickDoes(path: readonly LiveNode[]): { submits: boolean; searches: boolean; downloads: boolean } {
  const nodes = touched(path);
  const sends = nodes.filter(({ type, inForm }) => inForm && (type === "submit" || type === "image"));
  return {
    submits: sends.length > 0,
    searches: sends.length > 0 && sends.every(({ form }) => form !== null && isSearchForm(form)),
    downloads: nodes.some(({ download }) => download),
  };
}

// Would acting along this path do only what the round's read said? `path` is from where a click lands, or from the
// control itself.
export function judgePath(path: readonly LiveNode[], control: WebControl, action: ControlAction): Judged {
  const field = refusedFieldIn(path);
  if (field !== null) return field;
  if (webTier({ name: control.name, facts: control.web }, action) === "dangerous") return "ok";
  const nodes = touched(path);
  const itself = nodes.find(({ same }) => same);
  const does = {
    ...control.web,
    // M45 F3 and F4: a search and a waiting tick were not asked about, so they must still be that.
    ...clickDoes(path),
    waits: itself !== undefined && waitsForSend({ ...itself, role: itself.role.trim().toLowerCase() }, itself.form),
  };
  // The risky words of the control as it is now, and of anything inside it that the click goes through.
  const through = path.slice(0, path.findIndex(({ same, labels }) => same || labels) + 1);
  const worse = through.some(
    ({ id, name, ariaLabel }) =>
      webTier({ name: control.name, facts: { ...does, idAttr: id, nameAttr: name, ariaLabel } }, action) === "dangerous",
  );
  return worse ? "unconfirmed" : "ok";
}

const PRESSABLE_TAGS = ["BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY", "OPTION"];

// A control in its own right, inside the one that is meant.
function pressable(node: LiveNode): boolean {
  if (PRESSABLE_TAGS.includes(node.tag) || node.takesFocus || node.editable) return true;
  if ((node.tag === "A" || node.tag === "AREA") && node.link) return true;
  if (node.tag === "LABEL" && node.field !== null) return true;
  return isControlRole(node.role.trim().toLowerCase());
}

// Where the click would land: on the control?
export function judgeHit(report: LiveReport, control: WebControl, action: ControlAction): Judged {
  // Another tab is showing in that window: she has moved on from this one.
  if (!report.visible) return "not-front";
  if (!report.connected) return "none";
  const at = report.path.findIndex(({ same, labels }) => same || labels);
  if (at === -1) return "covered";
  // One with the control's own words is the control drawn twice (a link around a button), so it is let through.
  const other = report.path
    .slice(0, at)
    .filter(pressable)
    .some(({ text, ariaLabel }) => ![text, ariaLabel].some((words) => candidateName(words) === control.name));
  if (other) return "covered";
  return judgePath(report.path, control, action);
}

export interface Point {
  x: number;
  y: number;
}

// The centre of the part of the control that shows. An inline link over several lines is several boxes (its corner to
// corner box can have its centre beside the words): the largest is used. Null when none of it is in the view.
export function pointIn(reply: unknown, view: { width: number; height: number }): Point | null {
  let best: (Point & { area: number }) | null = null;
  for (const raw of list(record(reply)["quads"])) {
    const quad = list(raw).map(numeric);
    const xs = quad.filter((_, at) => at % 2 === 0);
    const ys = quad.filter((_, at) => at % 2 === 1);
    const left = Math.max(0, Math.min(...xs));
    const right = Math.min(view.width, Math.max(...xs));
    const top = Math.max(0, Math.min(...ys));
    const bottom = Math.min(view.height, Math.max(...ys));
    const area = Math.max(0, right - left) * Math.max(0, bottom - top);
    if (area > (best?.area ?? 0)) best = { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2), area };
  }
  return best === null ? null : { x: best.x, y: best.y };
}

// Has it any size at all, in view or not? A check box drawn by its label has none (its corners are one point).
export function hasSize(reply: unknown): boolean {
  return list(record(reply)["quads"]).some((raw) => {
    const quad = list(raw).map(numeric);
    return quad[0] !== quad[4] && quad[1] !== quad[5];
  });
}

// An input keeps its text on one line, and an editable box has its own idea of lines.
function flat(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function holds(value: string, wanted: string, tag: string): boolean {
  if (tag === "TEXTAREA") return value.replace(/\r\n/g, "\n") === wanted.replace(/\r\n/g, "\n");
  return flat(value) === flat(wanted);
}

// After text typed where the keyboard was: it is in there, and was not all along.
export function gained(before: string, after: string, typed: string): boolean {
  return after !== before && flat(after).includes(flat(typed));
}

const TEXT_TYPES = ["text", "search", "url", "tel", "email", "number"];

// Can what has the keyboard be typed into?
export function takesText(node: LiveNode): boolean {
  if (node.readOnly || node.disabled) return false;
  if (node.tag === "INPUT") return TEXT_TYPES.includes(node.type);
  return node.tag === "TEXTAREA" || node.editable;
}
