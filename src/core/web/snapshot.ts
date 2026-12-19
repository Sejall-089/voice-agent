// M45b: reading DOMSnapshot.captureSnapshot's answer (strings kept once in a table, nodes as parallel arrays). Only
// what the facts need is taken from it: a node's tag, its attributes, its parent, its box, and which document a frame
// holds.
//
// ITS `inputValue` IS NEVER READ. The snapshot carries every field's text, a password's included (captured
// 2026-12-19: the password of odd.html is in it in the clear, where the accessibility tree has dots). No code here
// touches that array; a field's value comes from the accessibility tree, and only for fields that are not refused.
//
// ITS BOXES ARE DEVICE PIXELS: at a device scale of 1.5, every box is 1.5 times the CSS one (captured 2026-12-19:
// none equal to DOM.getBoxModel's, then 153 of 153 once divided). Every box is divided by `scale` here, so nothing
// outside this file sees one.
import { WebReadFailed } from "./types.ts";
import type { NativeRect } from "../types.ts";

type Json = Readonly<Record<string, unknown>>;

export function record(value: unknown): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new WebReadFailed("unreadable");
  return value as Json;
}

export function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new WebReadFailed("unreadable");
  return value;
}

export function numeric(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new WebReadFailed("unreadable");
  return value;
}

// One document of the snapshot. Nodes are named by their index, which is document order.
export class SnapshotDocument {
  readonly frameId: string;
  readonly title: string;
  readonly scrollX: number;
  readonly scrollY: number;
  private readonly tags: readonly unknown[];
  private readonly parents: readonly unknown[];
  private readonly attributes: readonly unknown[];
  private readonly byBackendId = new Map<number, number>();
  private readonly backendIds: readonly unknown[];
  private readonly boxes = new Map<number, NativeRect>();
  // A frame element's node index -> the document it holds (an index into Snapshot.documents).
  private readonly contents = new Map<number, number>();

  constructor(raw: unknown, private readonly strings: readonly unknown[], scale: number) {
    const doc = record(raw);
    const nodes = record(doc["nodes"]);
    const layout = record(doc["layout"]);
    this.frameId = this.text(doc["frameId"]);
    this.title = this.text(doc["title"]);
    this.scrollX = numeric(doc["scrollOffsetX"] ?? 0) / scale;
    this.scrollY = numeric(doc["scrollOffsetY"] ?? 0) / scale;
    this.tags = list(nodes["nodeName"]);
    this.parents = list(nodes["parentIndex"]);
    this.attributes = list(nodes["attributes"]);
    this.backendIds = list(nodes["backendNodeId"]);
    for (const [index, id] of this.backendIds.entries()) this.byBackendId.set(numeric(id), index);
    const bounds = list(layout["bounds"]);
    for (const [place, node] of list(layout["nodeIndex"]).entries()) {
      const [x, y, width, height] = list(bounds[place]).map(numeric);
      this.boxes.set(numeric(node), { x: x! / scale, y: y! / scale, width: width! / scale, height: height! / scale });
    }
    const content = record(nodes["contentDocumentIndex"] ?? { index: [], value: [] });
    const held = list(content["value"]);
    for (const [place, node] of list(content["index"]).entries()) this.contents.set(numeric(node), numeric(held[place]));
  }

  private text(index: unknown): string {
    const found = typeof index === "number" ? this.strings[index] : undefined;
    return typeof found === "string" ? found : "";
  }

  get size(): number {
    return this.tags.length;
  }

  // Null when this document has no such node: the control cannot be judged, so it is not listed.
  indexOf(backendNodeId: number): number | null {
    return this.byBackendId.get(backendNodeId) ?? null;
  }

  backendIdOf(index: number): number {
    return numeric(this.backendIds[index]);
  }

  tag(index: number): string {
    return this.text(this.tags[index]).toUpperCase();
  }

  // An attribute's value, or null when the element does not have it (`download` with no value is "").
  attribute(index: number, name: string): string | null {
    const pairs = this.attributes[index];
    if (!Array.isArray(pairs)) return null;
    for (let at = 0; at + 1 < pairs.length; at += 2) {
      if (this.text(pairs[at]).toLowerCase() === name) return this.text(pairs[at + 1]);
    }
    return null;
  }

  // The node, then each one it sits in, up to the document. Through a shadow root to its host.
  *upFrom(index: number): Generator<number> {
    let at = index;
    for (let steps = 0; at >= 0 && steps <= this.tags.length; steps += 1) {
      yield at;
      at = numeric(this.parents[at]);
    }
  }

  // In CSS pixels, from the document's top left. Null when nothing is drawn for it.
  box(index: number): NativeRect | null {
    const box = this.boxes.get(index);
    return box === undefined || box.width <= 0 || box.height <= 0 ? null : box;
  }

  nodesTagged(tag: string): number[] {
    const found: number[] = [];
    for (let index = 0; index < this.tags.length; index += 1) if (this.tag(index) === tag) found.push(index);
    return found;
  }

  contentOf(index: number): number | null {
    return this.contents.get(index) ?? null;
  }
}

export interface Snapshot {
  documents: readonly SnapshotDocument[];
}

export function readSnapshot(raw: unknown, scale: number): Snapshot {
  const snapshot = record(raw);
  const strings = list(snapshot["strings"]);
  return { documents: list(snapshot["documents"]).map((doc) => new SnapshotDocument(doc, strings, scale)) };
}
