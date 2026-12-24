// M45c's fake tab: a page of the local test site that can be ACTED in. Written from what Chrome did (W4, the probe of
// 2026-12-19 and scripts/web-act-check.ts, which runs the same hands on the real thing), not from the hands' code:
//
// - the page is the site's own file, in jsdom, with its own scripts running; the app's in-page functions run in it as
//   shipped. Roles, names, node numbers and boxes are Chrome's, from the same page's capture;
// - every answer is async;
// - boxes and mouse events are in the view's coordinates, and DOM.getNodeForLocation wants the page's (W4);
// - the node under a point is the topmost box there, whatever was meant to be pressed: a click lands on IT;
// - while a dialog of the page's is up, every command is held until it is answered, the one that opened it included;
// - a page that went elsewhere no longer knows the old document's nodes, worlds or objects;
// - `focus` fails on what cannot take it, and a page's focus handlers run before it returns;
// - inserted text goes to whatever has the focus, on one line in an input, and no longer than its maxlength;
// - a refused command is the CdpError a real connection throws.
// What it does not do: layout (a box moves only when a test moves it), and other sites' frames.
import { readFileSync } from "node:fs";
import { join } from "node:path";
// @ts-expect-error jsdom has no types here; what is used of it is written out below.
import { JSDOM as RealJSDOM, VirtualConsole } from "jsdom";
import { buildWebPage, type RawPage } from "../../src/core/web/page.ts";
import { CdpError, type CdpErrorKind, type CdpTransport } from "../../src/core/web/types.ts";
import { webWindow } from "../../src/core/web/webControls.ts";
import type { TaskControl, TaskWindow } from "../../src/core/task/types.ts";
import { capture, type CaptureName } from "./web.ts";

const SITE = join(import.meta.dirname, "..", "fixtures", "web", "m45", "site");
// A turn of the event loop for each way. Not a timer: Windows rounds 1 ms up to about 15, and an act is 25 commands.
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
// The page's own timers run this much faster, so a 300 ms wait for quiet does not slow every test.
const FASTER = 30;

// The page's own things, as little of them as is used (the node project has no DOM types: gmailScript.ts says why).
export interface El {
  insertAdjacentHTML(where: string, html: string): void;
  tagName: string;
  id: string;
  value: string;
  type: string;
  checked: boolean;
  selected: boolean;
  disabled: boolean;
  textContent: string | null;
  maxLength: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  isContentEditable: boolean;
  form: { requestSubmit(): void } | null;
  click(): void;
  focus(): void;
  append(...nodes: (El | string)[]): void;
  setAttribute(name: string, value: string): void;
  closest(selectors: string): El | null;
  compareDocumentPosition(other: El): number;
  addEventListener(type: string, then: (event: { preventDefault(): void }) => void): void;
  dispatchEvent(event: object): boolean;
}
interface Doc extends Pick<El, "addEventListener"> {
  activeElement: El | null;
  querySelector(selectors: string): El | null;
  querySelectorAll(selectors: string): Iterable<El>;
  getSelection(): { toString(): string } | null;
}
interface Win {
  document: Doc;
  setTimeout: unknown;
  HTMLElement: { prototype: object };
  Event: new (type: string, init: { bubbles: boolean }) => object;
  eval(script: string): unknown;
}
const JSDOM = RealJSDOM as new (html: string, options: Record<string, unknown>) => { window: Win };

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RawSnapshot {
  strings: string[];
  documents: {
    nodes: { nodeName: number[]; nodeType: number[]; backendNodeId: number[] };
    layout: { nodeIndex: number[]; bounds: number[][] };
    scrollOffsetY?: number;
  }[];
}
interface RawAx {
  backendDOMNodeId?: number;
  ignored?: boolean;
  role?: { value: string };
  name?: { value: string };
  properties?: { name: string; value: { value: unknown } }[];
}
type Frame = { id: string; loaderId: string; url: string };

export class FakeTab implements CdpTransport {
  readonly sent: { method: string; params: Readonly<Record<string, unknown>> }[] = [];
  // The next answer to this command fails this way.
  readonly failing = new Map<string, CdpErrorKind>();
  // 1: the page's timers run at their own speed, for a test that changes the page while it is waited for.
  faster = FASTER;
  // Run just before this command is carried out: the page changing under the hands.
  readonly before = new Map<string, () => void>();
  // Another site's frame lies over the page: Chrome answers with the node inside it, and that frame's id.
  frameOnTop = false;
  // What the browser says about going to this address, beyond the frame it is in.
  navigated: (url: string) => object = () => ({});
  // Sends of a form that reached the page.
  sends = 0;
  readonly document: Doc;
  private readonly page: RawPage;
  private readonly dom: { window: Win };
  private readonly ids = new Map<El, number>();
  private readonly elements = new Map<number, El>();
  private readonly boxes = new Map<number, Box[]>();
  private readonly objects = new Map<string, unknown>();
  private readonly listeners = new Map<string, Set<(params: unknown) => void>>();
  private readonly frame: Frame;
  private readonly view: { width: number; height: number };
  private scrollY = 0;
  private world = 1;
  private nextObject = 1;
  private pointer: { x: number; y: number } | null = null;
  private held: Promise<void> | null = null;
  private release = (): void => undefined;
  private closed = false;

  constructor(readonly name: CaptureName) {
    this.page = capture(name);
    this.frame = (this.page.frameTree as { frame: Frame }).frame;
    const metrics = this.page.metrics as { cssVisualViewport: { clientWidth: number; clientHeight: number }; visualViewport: { clientWidth: number } };
    this.view = { width: metrics.cssVisualViewport.clientWidth, height: metrics.cssVisualViewport.clientHeight };
    const scale = metrics.visualViewport.clientWidth / metrics.cssVisualViewport.clientWidth;

    this.dom = new JSDOM(readFileSync(join(SITE, `${name}.html`), "utf8"), {
      url: this.frame.url,
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole: new (VirtualConsole as new () => object)(),
      beforeParse: (window: Win) => {
        const real = (window.setTimeout as (then: () => void, ms?: number) => number).bind(window);
        Object.assign(window, {
          setTimeout: (then: () => void, ms = 0) => real(then, ms / this.faster),
          fetch: () => Promise.resolve({}),
          alert: () => this.ask("alert"),
          confirm: () => {
            this.ask("confirm");
            return false;
          },
        });
        // jsdom has no layout and no editing; these two say what Chrome says of the same markup.
        Object.defineProperty(window.HTMLElement.prototype, "isContentEditable", {
          get(this: El) {
            return this.closest('[contenteditable="true"]') !== null;
          },
        });
      },
    });
    this.document = this.dom.window.document;
    this.document.addEventListener("submit", (event) => {
      this.sends += 1;
      event.preventDefault();
    });

    // Chrome's element nodes, in document order, against jsdom's: the same page, so the same elements.
    const snapshot = this.page.snapshot as RawSnapshot;
    const doc = snapshot.documents[0]!;
    const ours = [...this.document.querySelectorAll("*")];
    const theirs = doc.nodes.nodeType.flatMap((type, at) => (type === 1 && !snapshot.strings[doc.nodes.nodeName[at]!]!.startsWith("::") ? [at] : []));
    if (ours.length !== theirs.length) throw new Error(`${name}: ${ours.length} elements here, ${theirs.length} in Chrome`);
    for (const [at, element] of ours.entries()) {
      const tag = snapshot.strings[doc.nodes.nodeName[theirs[at]!]!]!;
      if (tag.toUpperCase() !== element.tagName.toUpperCase()) throw new Error(`${name}: element ${at} is ${element.tagName} here, ${tag} in Chrome`);
      const id = doc.nodes.backendNodeId[theirs[at]!]!;
      this.ids.set(element, id);
      this.elements.set(id, element);
    }
    for (const [at, node] of doc.layout.nodeIndex.entries()) {
      const id = doc.nodes.backendNodeId[node]!;
      const [x, y, width, height] = doc.layout.bounds[at]!.map((value) => value / scale) as [number, number, number, number];
      if (this.elements.has(id)) this.boxes.set(id, [{ x, y, width, height }]);
    }
  }

  // ---- for a test ----

  window(wanted = ""): TaskWindow {
    return webWindow(buildWebPage(this.page, new URL(this.frame.url).host), {
      handle: 4242, target: "browser", app: "Chrome", windowRect: { x: 0, y: 0, width: 1100, height: 820 }, wanted,
    });
  }

  control(name: string, window = this.window(name)): TaskControl {
    const found = window.controls.filter((control) => control.name === name);
    if (found.length !== 1) throw new Error(`${found.length} controls called ${name} on ${this.name}`);
    return found[0]!;
  }

  element(selector: string): El {
    const found = this.document.querySelector(selector);
    if (found === null) throw new Error(`nothing matches ${selector} on ${this.name}`);
    return found;
  }

  // Its box in the page (the scroll not taken off), and a new one.
  boxOf(element: El): Box {
    return this.boxes.get(this.ids.get(element)!)![0]!;
  }

  place(element: El, ...boxes: Box[]): void {
    this.boxes.set(this.ids.get(element)!, boxes);
  }

  // The accessibility node Chrome gave this element, to change what it now says.
  ax(element: El): RawAx {
    const nodes = this.page.ax[this.frame.id] as RawAx[];
    return nodes.find((node) => node.backendDOMNodeId === this.ids.get(element))!;
  }

  // The page goes to another document.
  goElsewhere(url = this.frame.url): void {
    Object.assign(this.frame, { loaderId: `${this.frame.loaderId}-next`, url });
    this.elements.clear();
    this.objects.clear();
    this.world += 1;
    this.tell("Page.frameNavigated", { frame: { ...this.frame } });
  }

  load(state: "started" | "stopped"): void {
    this.tell(state === "started" ? "Page.frameStartedLoading" : "Page.frameStoppedLoading", { frameId: this.frame.id });
  }

  // The page opens a dialog: everything is held until she answers it.
  ask(type: string): void {
    this.held = new Promise((resolve) => {
      this.release = resolve;
    });
    this.tell("Page.javascriptDialogOpening", { type, message: "x" });
  }

  answer(): void {
    this.held = null;
    this.release();
  }

  tell(event: string, params: unknown): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(params);
  }

  inputs(): string[] {
    return this.sent.filter(({ method }) => method.startsWith("Input.")).map(({ method, params }) => `${method.slice(6)}:${String(params["type"] ?? "text")}`);
  }

  clicks(): number {
    return this.inputs().filter((input) => input.endsWith("mousePressed")).length;
  }

  // ---- the browser ----

  on(event: string, listener: (params: unknown) => void): () => void {
    const told = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, told);
    told.add(listener);
    return () => told.delete(listener);
  }

  close(): void {
    this.closed = true;
  }

  async send(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    this.sent.push({ method, params });
    await turn();
    await turn();
    if (this.held !== null) await this.held;
    if (this.closed) throw new CdpError("closed", method);
    this.before.get(method)?.();
    this.before.delete(method);
    const failure = this.failing.get(method);
    if (failure !== undefined) {
      this.failing.delete(method);
      throw new CdpError(failure, method);
    }
    const answer = await this.carryOut(method, params);
    // The command that opened a dialog does not return either.
    if (this.held !== null) await this.held;
    return answer;
  }

  private async carryOut(method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> {
    const refuse = (): never => {
      throw new CdpError("rejected", method);
    };
    const nodeOf = (): El => {
      const { objectId, backendNodeId } = params;
      const found = objectId !== undefined ? (this.objects.get(String(objectId)) as El | undefined) : this.elements.get(Number(backendNodeId));
      return found ?? refuse();
    };
    switch (method) {
      case "Page.enable":
      case "Accessibility.enable":
      case "Runtime.releaseObjectGroup":
      case "Browser.setDownloadBehavior":
        return {};
      case "Page.getFrameTree":
        return structuredClone({ frameTree: this.page.frameTree });
      case "Page.createIsolatedWorld":
        return params["frameId"] === this.frame.id ? { executionContextId: this.world } : refuse();
      case "Page.getLayoutMetrics": {
        const { width, height } = this.view;
        return { ...(this.page.metrics as object), cssVisualViewport: { clientWidth: width, clientHeight: height, pageX: 0, pageY: this.scrollY } };
      }
      case "Accessibility.getFullAXTree": {
        const nodes = this.page.ax[String(params["frameId"])];
        return Array.isArray(nodes) ? { nodes: structuredClone(nodes) } : refuse();
      }
      case "DOMSnapshot.captureSnapshot":
        return structuredClone(this.page.snapshot);
      // Answers before the page has loaded (probed 2026-12-19: 43 ms, the load at 79).
      case "Page.navigate":
        return { frameId: this.frame.id, loaderId: this.frame.loaderId, ...this.navigated(String(params["url"])) };
      case "Accessibility.getPartialAXTree": {
        const id = this.ids.get(nodeOf());
        return { nodes: structuredClone((this.page.ax[this.frame.id] as RawAx[]).filter((node) => node.backendDOMNodeId === id)) };
      }
      case "DOM.resolveNode":
        return params["executionContextId"] === this.world ? { object: this.keep(nodeOf()) } : refuse();
      case "DOM.describeNode": {
        const node = nodeOf();
        return { node: { backendNodeId: this.ids.get(node), ...(node.tagName === "IFRAME" ? { frameId: "another-frame" } : {}) } };
      }
      case "DOM.scrollIntoViewIfNeeded": {
        const [box] = this.boxes.get(this.ids.get(nodeOf())!) ?? refuse();
        const top = box!.y - this.scrollY;
        if (top < 0 || top + box!.height > this.view.height) this.scrollY = Math.max(0, box!.y + box!.height / 2 - this.view.height / 2);
        return {};
      }
      case "DOM.getContentQuads": {
        const boxes = this.boxes.get(this.ids.get(nodeOf())!) ?? [];
        const quads = boxes.map(({ x, y, width, height }) => {
          const [top, bottom] = [y - this.scrollY, y + height - this.scrollY];
          return [x, top, x + width, top, x + width, bottom, x, bottom];
        });
        return { quads };
      }
      case "DOM.getNodeForLocation": {
        if (this.frameOnTop) return { backendNodeId: 999_999, frameId: "another-frame" };
        const under = this.at(Number(params["x"]), Number(params["y"]));
        return under === null ? refuse() : { backendNodeId: this.ids.get(under), frameId: this.frame.id };
      }
      case "DOM.focus": {
        const element = nodeOf();
        element.focus();
        return this.document.activeElement === element ? {} : refuse();
      }
      case "Runtime.callFunctionOn":
        return await this.run(params, refuse);
      case "Input.insertText":
        this.insert(String(params["text"]));
        return {};
      case "Input.dispatchMouseEvent":
        this.mouse(params);
        return {};
      case "Input.dispatchKeyEvent":
        this.key(params);
        return {};
      default:
        return refuse();
    }
  }

  private keep(value: unknown): { objectId: string } {
    const objectId = `object-${this.nextObject}`;
    this.nextObject += 1;
    this.objects.set(objectId, value);
    return { objectId };
  }

  private async run(params: Readonly<Record<string, unknown>>, refuse: () => never): Promise<unknown> {
    const { objectId, executionContextId } = params;
    if (objectId === undefined ? executionContextId !== this.world : !this.objects.has(String(objectId))) return refuse();
    const loaderId = this.frame.loaderId;
    const script = this.dom.window.eval(`(${String(params["functionDeclaration"])})`) as (...args: unknown[]) => unknown;
    const args = ((params["arguments"] ?? []) as { value?: unknown; objectId?: string }[]).map((arg) =>
      arg.objectId === undefined ? arg.value : this.objects.get(arg.objectId),
    );
    let value: unknown;
    try {
      value = script.apply(objectId === undefined ? this.dom.window : this.objects.get(String(objectId)), args);
      if (params["awaitPromise"] === true) value = await value;
    } catch {
      return { result: {}, exceptionDetails: { text: "Uncaught" } };
    }
    // The document it was waiting in is gone.
    if (this.frame.loaderId !== loaderId) return refuse();
    if (params["returnByValue"] === true) return { result: value === undefined ? { type: "undefined" } : { value: JSON.parse(JSON.stringify(value)) as unknown } };
    return { result: value === null || value === undefined ? { subtype: "null", value: null } : this.keep(value) };
  }

  // The topmost element at a point of the PAGE: later in the document is on top, as these pages are built.
  private at(x: number, y: number): El | null {
    let top: El | null = null;
    for (const [id, boxes] of this.boxes) {
      const element = this.elements.get(id);
      if (element === undefined || element.closest("[data-gone]") !== null) continue;
      if (!boxes.some((box) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height)) continue;
      if (top === null || (top.compareDocumentPosition(element) & 4) !== 0) top = element;
    }
    return top;
  }

  private mouse(params: Readonly<Record<string, unknown>>): void {
    const point = { x: Number(params["x"]), y: Number(params["y"]) };
    if (params["type"] === "mousePressed") this.pointer = point;
    if (params["type"] !== "mouseReleased" || this.pointer === null) return;
    const on = this.at(point.x, point.y + this.scrollY);
    this.pointer = null;
    if (on === null) return;
    if (on.closest("a[download]") !== null) this.tell("Browser.downloadWillBegin", {});
    on.click();
  }

  private insert(text: string): void {
    const on = this.document.activeElement;
    if (on === null) return;
    const field = on.tagName === "INPUT" || on.tagName === "TEXTAREA";
    if (field) {
      const oneLine = on.tagName === "INPUT" ? text.replace(/\n/g, " ") : text;
      const start = on.selectionStart ?? on.value.length;
      const end = on.selectionEnd ?? on.value.length;
      const next = on.value.slice(0, start) + oneLine + on.value.slice(end);
      on.value = on.maxLength >= 0 ? next.slice(0, on.maxLength) : next;
    } else if (on.isContentEditable) {
      const selected = this.document.getSelection();
      if (selected !== null && selected.toString() === on.textContent) on.textContent = text;
      else on.textContent += text;
    }
    on.dispatchEvent(new this.dom.window.Event("input", { bubbles: true }));
  }

  private key(params: Readonly<Record<string, unknown>>): void {
    const on = this.document.activeElement;
    // Enter in a field of a form sends it (W4).
    if (params["type"] === "keyDown" && params["text"] === "\r" && on?.tagName === "INPUT" && on.form !== null) on.form.requestSubmit();
  }
}
