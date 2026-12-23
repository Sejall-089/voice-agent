// M45b: one page, from what the browser answered: the accessibility trees say what each control is and is called, the
// DOM snapshot says where it is and what it really does (facts.ts). Pure, so it is tested from Chrome's own answers
// (tests/fixtures/web/m45/captures).
//
// WHAT IS LEFT OUT, AND WHY:
//   - a control the snapshot does not know: nothing can say whether it sends something, so it is not offered at all;
//   - a control with no box: there is nowhere to click it. Two exceptions: a <select>'s options are chosen through
//     their select, and take its box; and a field with no size takes its label's;
//   - another site's frame, and everything inside it, a same-site frame in it included. Judged by the frame's
//     `securityOrigin`, never by whether it can be read: here the other port's frame CAN be read (W4);
//   - a control with no name (counted). A text field is kept as "unnamed field", because its number and place are
//     enough to fill it in.
//
// IN VIEW means the control's CENTRE is in the view, because the centre is where a click goes (M45c). A control clipped
// by a scrolling box inside the page still reads as in view; the hit test before a click is what catches it.
import { candidateName, cleanName } from "../screen/elements.ts";
import type { ControlAction } from "../task/types.ts";
import type { NativeRect } from "../types.ts";
import { DocumentFacts } from "./facts.ts";
import { list, numeric, readSnapshot, record, type Snapshot, type SnapshotDocument } from "./snapshot.ts";
import { WebReadFailed, type WebContext, type WebElement, type WebPage } from "./types.ts";

export const MAX_VALUE_CHARS = 100;
// Frames smaller than this on either side are trackers and spacers, not part of what she sees.
const MIN_FRAME_PX = 10;
export const UNNAMED_FIELD = "unnamed field";

// What the browser answered, as it answered it (read.ts asks; the captures hold the same).
export interface RawPage {
  // Page.getFrameTree's `frameTree`.
  frameTree: unknown;
  // Accessibility.getFullAXTree's `nodes`, by frame id.
  ax: Readonly<Record<string, unknown>>;
  snapshot: unknown;
  // Page.getLayoutMetrics.
  metrics: unknown;
}

export interface FrameInfo {
  id: string;
  loaderId: string;
  url: string;
}

function frameOf(node: unknown): FrameInfo & { origin: string } {
  const frame = record(record(node)["frame"]);
  const text = (key: string): string => {
    const value = frame[key];
    if (typeof value !== "string") throw new WebReadFailed("unreadable");
    return value;
  };
  return { id: text("id"), loaderId: text("loaderId"), url: text("url"), origin: text("securityOrigin") };
}

// The page's own frame, then every frame of the SAME ORIGIN reached only through such frames.
export function readableFrames(frameTree: unknown): FrameInfo[] {
  const top = frameOf(frameTree);
  const found: FrameInfo[] = [];
  const walk = (node: unknown): void => {
    const { origin, ...frame } = frameOf(node);
    if (origin !== top.origin) return;
    found.push(frame);
    for (const child of list(record(node)["childFrames"] ?? [])) walk(child);
  };
  walk(frameTree);
  return found;
}

// A control's role -> how it is acted on. A role not here is not a control a task can use.
const TEXT_ROLES = ["textbox", "searchbox", "spinbutton"];
const ROLE_ACTIONS: Readonly<Record<string, readonly ControlAction[]>> = {
  button: ["invoke"],
  link: ["invoke"],
  menuitem: ["invoke"],
  gridcell: ["invoke"],
  checkbox: ["toggle"],
  switch: ["toggle"],
  menuitemcheckbox: ["toggle"],
  radio: ["select"],
  tab: ["select"],
  option: ["select"],
  menuitemradio: ["select"],
  treeitem: ["select"],
  textbox: ["value"],
  searchbox: ["value"],
  spinbutton: ["value"],
  combobox: ["invoke"],
  // A <summary>: it only opens and closes (its `expanded` state gives it that).
  DisclosureTriangle: [],
  // Shown to her to set, for now: text typed into a date or a colour does not set it (M45c may, through the page).
  slider: [],
  Date: [],
  DateTime: [],
  InputTime: [],
  ColorWell: [],
};
// Something that can be pressed or typed into in its own right, by its role.
export function isControlRole(role: string): boolean {
  return ROLE_ACTIONS[role] !== undefined;
}

// The ones whose value is worth saying beside their name.
const VALUE_ROLES = ["slider", "Date", "DateTime", "InputTime", "ColorWell"];
const CONTEXT_ROLES = ["heading", "navigation", "main", "banner", "contentinfo", "search", "form", "dialog", "alertdialog"];

export interface AxNode {
  backendNodeId: number;
  role: string;
  name: string;
  value: string;
  properties: ReadonlyMap<string, unknown>;
}

function axText(value: unknown): string {
  if (typeof value !== "object" || value === null) return "";
  const held = (value as { value?: unknown }).value;
  return typeof held === "string" ? held : typeof held === "number" ? String(held) : "";
}

// Also the one node asked for again just before an act (core/browser/CdpTaskHands.ts).
export function axNodes(raw: unknown): AxNode[] {
  return list(raw).flatMap((entry) => {
    const node = record(entry);
    if (node["ignored"] === true || typeof node["backendDOMNodeId"] !== "number") return [];
    const properties = new Map<string, unknown>();
    for (const property of list(node["properties"] ?? [])) {
      const { name, value } = record(property);
      if (typeof name === "string") properties.set(name, (value as { value?: unknown } | undefined)?.value);
    }
    return [
      {
        backendNodeId: node["backendDOMNodeId"],
        role: axText(node["role"]),
        name: axText(node["name"]),
        value: axText(node["value"]),
        properties,
      },
    ];
  });
}

// "true", "false" and "mixed" arrive as words (a button's `pressed`) or as booleans (`selected`).
export function tristate(value: unknown): "on" | "off" | "mixed" | null {
  if (value === true || value === "true") return "on";
  if (value === false || value === "false") return "off";
  return value === "mixed" ? "mixed" : null;
}

function bool(value: unknown): boolean | null {
  const state = tristate(value);
  return state === null ? null : state !== "off";
}

function cut(text: string): string {
  const clean = cleanName(text);
  return clean.length > MAX_VALUE_CHARS ? `${clean.slice(0, MAX_VALUE_CHARS).trimEnd()}...` : clean;
}

function intersection(a: NativeRect, b: NativeRect): NativeRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

function holdsCentre(clip: NativeRect, rect: NativeRect): boolean {
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  return x >= clip.x && x < clip.x + clip.width && y >= clip.y && y < clip.y + clip.height;
}

function whereOutside(clip: NativeRect, rect: NativeRect): "above" | "below" | "aside" | null {
  if (holdsCentre(clip, rect)) return null;
  const y = rect.y + rect.height / 2;
  if (y < clip.y) return "above";
  return y >= clip.y + clip.height ? "below" : "aside";
}

// Device pixels to CSS pixels: the same view, measured in both. Never a guess of 1: a wrong scale would say the wrong
// controls are in view. The VISUAL viewport, because its CSS width keeps its fraction; the layout viewport's is rounded
// (1594 / 1062 is 1.5009, not 1.5), and that error grows with the scroll: 2 px at 3,000, 60 at 100,000.
function scaleOf(metrics: Readonly<Record<string, unknown>>): number {
  const css = numeric(record(metrics["cssVisualViewport"])["clientWidth"]);
  const device = numeric(record(metrics["visualViewport"])["clientWidth"]);
  if (css <= 0 || device <= 0) throw new WebReadFailed("unreadable");
  return device / css;
}

class PageBuilder {
  readonly elements: WebElement[] = [];
  readonly context: WebContext[] = [];
  unnamed = 0;
  framesNotRead = 0;
  private order = 0;

  constructor(
    private readonly snapshot: Snapshot,
    private readonly ax: RawPage["ax"],
    private readonly frames: ReadonlyMap<string, FrameInfo>,
  ) {}

  // One document: `origin` is where its top left is in the page's view, `clip` the part of the view it shows through.
  addDocument(place: number, frame: FrameInfo, origin: { x: number; y: number }, clip: NativeRect): void {
    const doc = this.snapshot.documents[place]!;
    const facts = new DocumentFacts(doc);
    const nodes = new Map<number, AxNode>();
    for (const node of axNodes(this.ax[frame.id])) {
      const index = doc.indexOf(node.backendNodeId);
      // Not in the snapshot: its facts cannot be known, so it is not offered.
      if (index !== null) nodes.set(index, node);
    }
    const inner = ["IFRAME", "FRAME", "FENCEDFRAME"].flatMap((tag) => doc.nodesTagged(tag));
    const places = [...new Set([...nodes.keys(), ...inner])].sort((a, b) => a - b);
    const frameNodes = new Set(inner);
    const inView = (box: NativeRect): NativeRect => ({ ...box, x: box.x + origin.x, y: box.y + origin.y });

    for (const index of places) {
      if (frameNodes.has(index)) {
        this.addFrame(doc, index, inView, clip);
        continue;
      }
      this.addNode(doc, facts, frame, index, nodes.get(index)!, inView, clip);
    }
  }

  private addFrame(doc: SnapshotDocument, index: number, inView: (box: NativeRect) => NativeRect, clip: NativeRect): void {
    const box = doc.box(index);
    if (box === null) return;
    const place = doc.contentOf(index);
    const held = place === null ? undefined : this.snapshot.documents[place];
    const frame = held === undefined ? undefined : this.frames.get(held.frameId);
    if (place === null || held === undefined || frame === undefined) {
      if (box.width >= MIN_FRAME_PX && box.height >= MIN_FRAME_PX) this.framesNotRead += 1;
      return;
    }
    // The frame's border and padding are not taken off, so what is in it reads a few pixels off. Enough to list it and
    // say where it is; M45c asks for a control's own box just before it clicks.
    const at = inView(box);
    this.addDocument(place, frame, { x: at.x - held.scrollX, y: at.y - held.scrollY }, intersection(clip, at));
  }

  private addNode(
    doc: SnapshotDocument,
    facts: DocumentFacts,
    frame: FrameInfo,
    index: number,
    node: AxNode,
    inView: (box: NativeRect) => NativeRect,
    clip: NativeRect,
  ): void {
    this.order += 1;
    const own = doc.box(index);
    if (CONTEXT_ROLES.includes(node.role)) {
      const name = candidateName(node.name);
      // A heading with no words says nothing; a landmark's role alone does.
      if (node.role === "heading" && name.length === 0) return;
      this.context.push({ role: node.role, name, inView: own !== null && holdsCentre(clip, inView(own)), order: this.order });
      return;
    }
    const tag = doc.tag(index);
    const isSelect = tag === "SELECT";
    // An editable box with no role of its own (a comment box is often one): a "generic" that takes the focus.
    const isBox = node.properties.get("editable") === "richtext" && node.properties.get("focusable") === true;
    const role = isSelect ? "select" : ROLE_ACTIONS[node.role] === undefined && isBox ? "textbox" : node.role;
    const roleActions = isSelect ? [] : ROLE_ACTIONS[role];
    if (roleActions === undefined) return;
    // A grid's every cell is a "gridcell"; the ones made to be used (a date picker's days) take the focus.
    if (node.role === "gridcell" && node.properties.get("focusable") !== true) return;

    let select: number | null = null;
    if (tag === "OPTION") for (const above of doc.upFrom(index)) if (doc.tag(above) === "SELECT") select = above;
    let box = select === null ? own : doc.box(select);
    // A check box drawn by its label: the real one has no size, and clicking the label is clicking it.
    if (box === null && tag === "INPUT") {
      const label = facts.labelOf(index);
      if (label !== null) box = doc.box(label);
    }
    if (box === null) return;

    const click = facts.of(index);
    const isText = TEXT_ROLES.includes(role) || (role === "combobox" && node.properties.has("editable"));
    const name = candidateName(node.name);
    if (name.length === 0 && !isText) {
      this.unnamed += 1;
      return;
    }

    const pressed = tristate(node.properties.get("pressed"));
    const checked = tristate(node.properties.get("checked"));
    const expanded = isSelect ? null : bool(node.properties.get("expanded"));
    const chosen = roleActions.includes("select") ? (bool(node.properties.get("selected")) ?? bool(node.properties.get("checked"))) : null;
    const actions: ControlAction[] = [];
    // A refused field offers nothing: there is no act on it to ask for.
    if (click.field === null && !isSelect) {
      if (isText) actions.push("value");
      else actions.push(...roleActions);
      if (pressed !== null) actions.push("toggle");
      if (expanded !== null) actions.push("expand");
    }
    const rect = inView(box);
    const value = click.field === null && (isText || isSelect || VALUE_ROLES.includes(role)) ? cut(node.value) : "";
    this.elements.push({
      facts: {
        frameId: frame.id,
        loaderId: frame.loaderId,
        backendNodeId: node.backendNodeId,
        axRole: node.role,
        tag,
        idAttr: doc.attribute(index, "id") ?? "",
        nameAttr: doc.attribute(index, "name") ?? "",
        ariaLabel: doc.attribute(index, "aria-label") ?? "",
        submits: click.submits,
        searches: click.searches,
        downloads: click.downloads,
        waits: click.waits,
        field: click.field,
        optionOf: select === null ? null : doc.backendIdOf(select),
        outOfView: whereOutside(clip, rect),
        value: value.length === 0 ? null : value,
      },
      role,
      name: name.length === 0 ? UNNAMED_FIELD : name,
      enabled: node.properties.get("disabled") !== true,
      actions,
      toggled: roleActions.includes("toggle") ? checked : pressed,
      expanded,
      selected: chosen,
      readOnly: isText ? node.properties.get("readonly") === true : null,
      rect,
      order: this.order,
    });
  }
}

// `host`: from pages.ts, which judged the address before any of this was asked for.
export function buildWebPage(raw: RawPage, host: string): WebPage {
  const frames = readableFrames(raw.frameTree);
  const top = frames[0]!;
  const metrics = record(raw.metrics);
  const snapshot = readSnapshot(raw.snapshot, scaleOf(metrics));
  const place = snapshot.documents.findIndex((doc) => doc.frameId === top.id);
  const doc = snapshot.documents[place];
  if (doc === undefined) throw new WebReadFailed("unreadable");
  const viewport = record(metrics["cssLayoutViewport"]);
  const view = { x: 0, y: 0, width: numeric(viewport["clientWidth"]), height: numeric(viewport["clientHeight"]) };
  const builder = new PageBuilder(snapshot, raw.ax, new Map(frames.map((frame) => [frame.id, frame])));
  builder.addDocument(place, top, { x: -doc.scrollX, y: -doc.scrollY }, view);
  return {
    host,
    loaderId: top.loaderId,
    // Cut like a name: a page writes its own title, at any length.
    title: candidateName(doc.title),
    view,
    elements: builder.elements,
    context: builder.context,
    unnamed: builder.unnamed,
    framesNotRead: builder.framesNotRead,
  };
}
