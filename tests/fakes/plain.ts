// M45f: a browser window as UI Automation reports it, built from what scripts/uia-page-recon.mjs measured on the local
// test site in Chrome, Brave and Edge (spec.md §9 M45f). Its rules are written here on their own, not by calling
// core/web/plain.ts: a page is found by its id, a tab by its id, a find is by control type within the page only, and the
// keyboard is wherever `focusAt` says. Every method waits a little, as the real host's round trip does, and fails with
// the real host's error type (ElementNotFoundError).
import { ElementNotFoundError } from "../../src/core/errors.ts";
import type { ActOutcome, HostRequest, KeysOutcome } from "../../src/core/task/act.ts";
import type { KeyCombo } from "../../src/core/task/keys.ts";
import type { NativeRect } from "../../src/core/types.ts";
import type { BrowserLook, PlainElement, PlainFind, PlainFocus, PlainRead, SeenPage } from "../../src/core/web/plain.ts";
import type { PlainHost } from "../../src/core/web/plainPages.ts";

export const BRAVE = 7001;
export const WINDOW: NativeRect = { x: 0, y: 0, width: 1200, height: 900 };
export const VIEW: NativeRect = { x: 0, y: 90, width: 1200, height: 810 };
export const SITE = "http://127.0.0.1:4100";
export const OTHER_SITE = "http://127.0.0.1:4200";

const pause = (ms = 2): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let row = 0;
export function el(
  name: string,
  controlType: string,
  options: Partial<Omit<PlainElement, "name" | "controlType">> & { at?: number } = {},
): PlainElement {
  const at = options.at ?? row++;
  const { at: _, ...rest } = options;
  return {
    name,
    controlType,
    rect: { x: 40, y: 120 + (at % 40) * 18, width: 160, height: 16 },
    enabled: true,
    offscreen: false,
    focusable: true,
    automationId: "",
    actions: [],
    states: {},
    password: false,
    value: null,
    frames: [],
    ...rest,
  };
}

// The controls as the recon saw them on the test site's pages (names as the test site writes them).
export const button = (name: string, extra: Partial<PlainElement> = {}): PlainElement => el(name, "Button", { actions: ["invoke"], ...extra });
export const link = (name: string, href: string, extra: Partial<PlainElement> = {}): PlainElement =>
  el(name, "Hyperlink", { actions: ["invoke", "value"], value: href, ...extra });
export const edit = (name: string, extra: Partial<PlainElement> = {}): PlainElement =>
  el(name, "Edit", { actions: ["value"], states: { readOnly: "False" }, ...extra });
export const checkBox = (name: string, on = false, extra: Partial<PlainElement> = {}): PlainElement =>
  el(name, "CheckBox", { actions: ["toggle", "invoke", "value"], states: { toggle: on ? "On" : "Off" }, ...extra });
export const radio = (name: string, extra: Partial<PlainElement> = {}): PlainElement =>
  el(name, "RadioButton", { actions: ["select", "invoke"], states: { selected: "False" }, ...extra });

export function page(id: string, address: string | null, title = "Test page"): SeenPage {
  return { id, address, title, rect: VIEW };
}

export function look(over: Partial<BrowserLook> = {}): BrowserLook {
  return {
    foreground: BRAVE,
    windowRect: WINDOW,
    name: "Test page - Brave",
    tabs: [{ id: "42.1", selected: true }, { id: "42.2", selected: false }],
    pages: [page("p1", `${SITE}/form`)],
    asking: false,
    ...over,
  };
}

export class FakePlainHost implements PlainHost {
  current: BrowserLook = look();
  // Each page's elements and frames, by the page's id.
  readonly pages = new Map<string, PlainRead>();
  // The element the keyboard is in (an element of the page showing), the page and frames it is in; null for none.
  focusAt: { element: PlainElement; page: string; frames: (string | null)[] } | null = null;
  // What DOACT answers, in turn ("ok" once they run out); and what happens to the window after it.
  acts: ActOutcome[] = [];
  afterAct: ((host: FakePlainHost, request: HostRequest) => void) | null = null;
  // What the element acted on last holds after a set: the text set, unless `keeps` says otherwise.
  keeps: ((text: string) => string | null) | null = null;
  keys: KeysOutcome[] = [];
  failing = false;
  clock = 0;

  readonly done: { what: "act" | "type" | "keys"; detail: string }[] = [];
  private lastFind: PlainElement[] = [];
  private actedOn: { element: PlainElement; text: string } | null = null;

  constructor(read: PlainRead = { frames: [], elements: [] }) {
    this.pages.set("p1", read);
  }

  private async round(): Promise<void> {
    await pause();
    this.clock += 20;
    if (this.failing) throw new ElementNotFoundError("unreadable", "The host is gone.");
  }

  async look(handle: number): Promise<BrowserLook> {
    await this.round();
    if (handle !== BRAVE) throw new ElementNotFoundError("unreadable", "No such window.");
    return structuredClone(this.current);
  }

  async read(handle: number, id: string): Promise<PlainRead | null> {
    await this.round();
    if (handle !== BRAVE) throw new ElementNotFoundError("unreadable", "No such window.");
    if (!this.current.pages.some((entry) => entry.id === id)) return null;
    return structuredClone(this.pages.get(id) ?? { frames: [], elements: [] });
  }

  // M45g. Whether each find looked among the controls off screen too.
  readonly finds: boolean[] = [];

  async find(handle: number, query: { controlType: string; page: string; all: boolean }): Promise<PlainFind> {
    await this.round();
    this.finds.push(query.all);
    const read = this.current.pages.some((entry) => entry.id === query.page) ? this.pages.get(query.page) : undefined;
    // As the host's condition: on screen only (not IsOffscreen), unless `all`.
    const elements = (read?.elements ?? []).filter((element) => element.controlType === query.controlType && (query.all || !element.offscreen));
    this.lastFind = handle === BRAVE ? elements : [];
    return {
      foreground: this.current.foreground,
      windowRect: this.current.windowRect,
      found: elements.map((element) => ({
        name: element.name, controlType: element.controlType, automationId: element.automationId, rect: element.rect,
        enabled: element.enabled, password: element.password, actions: element.actions,
        readOnly: element.states["readOnly"] === "True" ? true : element.states["readOnly"] === "False" ? false : null,
      })),
      look: structuredClone(this.current),
      frames: [...(read?.frames ?? [])],
      elements: structuredClone(elements),
    };
  }

  async focus(_handle: number, _page: string): Promise<PlainFocus> {
    await this.round();
    const at = this.focusAt;
    return {
      foreground: this.current.foreground,
      inside: at !== null,
      password: at?.element.password ?? false,
      page: at?.page ?? null,
      frames: [...(at?.frames ?? [])],
      element: at === null ? null : { ...at.element, frames: at.frames.map((_, index) => index) },
      look: structuredClone(this.current),
    };
  }

  async doAct(index: number, request: HostRequest): Promise<ActOutcome> {
    await this.round();
    const element = this.lastFind[index];
    this.lastFind = [];
    if (element === undefined) return "failed";
    this.done.push({ what: "act", detail: `${request.action} ${element.name}` });
    this.actedOn = { element, text: request.action === "value" ? request.text : "" };
    this.afterAct?.(this, request);
    return this.acts.shift() ?? "ok";
  }

  async readBack(): Promise<string | null> {
    await this.round();
    if (this.actedOn === null) return null;
    return this.keeps === null ? this.actedOn.text : this.keeps(this.actedOn.text);
  }

  async typeInto(_handle: number, text: string): Promise<KeysOutcome> {
    await this.round();
    this.done.push({ what: "type", detail: text });
    return this.keys.shift() ?? "ok";
  }

  async pressCombo(_handle: number, combo: KeyCombo): Promise<KeysOutcome> {
    await this.round();
    this.done.push({ what: "keys", detail: combo.label });
    return this.keys.shift() ?? "ok";
  }

  sleep(ms: number): Promise<void> {
    this.clock += ms;
    return pause(1);
  }

  now(): number {
    return this.clock;
  }
}
