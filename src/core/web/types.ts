// M45b, the page engine (docs/M45-plan.md, "Three ways into a browser, one page engine in core"). The types its parts
// share, and the ONE interface both CDP tiers stand behind: the agent's Chrome over its port (M45c) and her own
// browser through the Voice Agent extension (M45e). Nothing here knows which of the two it is talking to.
//
// What is read from a page is DATA. A control's facts (does it submit? is it a password field?) come from the page's
// own structure, judged by code (facts.ts, risk.ts); never from a model, and never from what the page's text says.
import type { ControlAction } from "../task/types.ts";
import type { NativeRect } from "../types.ts";

// A CDP connection to one tab.
export interface CdpTransport {
  // Resolves with the command's `result`. Rejects with a CdpError, and nothing else.
  send(method: string, params?: Readonly<Record<string, unknown>>, session?: string): Promise<unknown>;
  // Listens for an event; the returned function stops listening.
  on(event: string, listener: (params: unknown, session?: string) => void): () => void;
  close(): void;
}

// timeout: no answer in time (W4: a page's own dialog holds the command that opened it);
// closed: the tab, the browser or the connection went away (M45e: or she pressed Cancel on the browser's bar);
// rejected: the browser answered with an error.
export type CdpErrorKind = "timeout" | "closed" | "rejected";

// Its message names the command and the kind, never the browser's own words: those can quote a page.
export class CdpError extends Error {
  constructor(
    readonly kind: CdpErrorKind,
    readonly method: string,
  ) {
    super(`The browser command ${method} failed (${kind}).`);
    this.name = "CdpError";
  }
}

// Why a page could not be read. `changed`: it went to another document twice while being read.
export type WebReadFailure = "changed" | "unreadable";

export class WebReadFailed extends Error {
  constructor(readonly why: WebReadFailure) {
    super(why === "changed" ? "The page kept changing while it was being read." : "The page could not be read.");
    this.name = "WebReadFailed";
  }
}

// A field a task never types into or presses, by what it is for (facts.ts).
export type RefusedField = "password" | "card" | "code" | "file";

// What code knows about one control of a page. The `...Attr` texts are the page's own, kept for the risky words.
export interface WebFacts {
  // Which node this is. Found again by all three before an act (M45c): a node id means something only in the
  // document (loader id) it was read in.
  frameId: string;
  loaderId: string;
  backendNodeId: number;
  // The accessibility role exactly as Chrome said it: the same node must still have it when it is acted on.
  axRole: string;
  // The HTML tag, in capitals ("BUTTON").
  tag: string;
  idAttr: string;
  nameAttr: string;
  ariaLabel: string;
  // Clicking it sends a form.
  submits: boolean;
  // M45 F3. What it sends is a plain search: a form that only fetches a page, with one text box, which is a search box
  // (facts.ts, isSearchForm). False when it sends nothing.
  searches: boolean;
  // Clicking it downloads (a `download` attribute).
  downloads: boolean;
  // M45 F4. A check box or radio button in a form with a send button of its own, and nothing in the page's markup that acts
  // when it changes: what it says is only sent with the form (facts.ts, waitsForSend).
  waits: boolean;
  field: RefusedField | null;
  // An <option> of a <select>: the select's node. It is chosen through the page, never clicked.
  optionOf: number | null;
  outOfView: "above" | "below" | "aside" | null;
  // A text field's or a <select>'s value, cut at 100 characters. Null when there is none, and ALWAYS null for a
  // refused field.
  value: string | null;
}

// One control as read, before the list is cut and numbered (webControls.ts).
export interface WebElement {
  facts: WebFacts;
  // The accessibility role as Chrome computes it ("button", "link").
  role: string;
  name: string;
  enabled: boolean;
  actions: readonly ControlAction[];
  toggled: "on" | "off" | "mixed" | null;
  expanded: boolean | null;
  selected: boolean | null;
  readOnly: boolean | null;
  // CSS pixels from the top left of the page's view. Not screen pixels.
  rect: NativeRect;
  // Its place in the document.
  order: number;
}

// A heading or a landmark (navigation, main, a dialog...): said between the controls, never numbered.
export interface WebContext {
  role: string;
  name: string;
  inView: boolean;
  order: number;
}

export interface WebPage {
  // The site: host and port. NEVER the path or the query (PRIVACY.md).
  host: string;
  // M45c. The document that was read: typing and keys go only to this one.
  loaderId: string;
  title: string;
  // The page's view in CSS pixels, from (0, 0).
  view: NativeRect;
  elements: readonly WebElement[];
  context: readonly WebContext[];
  // Controls with no name at all, so nothing to call them by. Counted, not listed.
  unnamed: number;
  // Frames not read because they are another site's (payment widgets, captchas). Nothing in them is read or acted on.
  framesNotRead: number;
}

// M45f. What code knows of a control in a page seen through UI Automation only (core/web/plain.ts).
export interface PlainFacts {
  // A field she fills in herself, by the words of its name or its id (UI Automation knows only `type=password`).
  field: RefusedField | null;
  // A link's address, or null when it has none (a button that says it is a link).
  address: string | null;
}

// M45f. What a round's window carries when it is a page seen through UI Automation only (TaskWindow.plain).
export interface PlainSurface {
  host: string;
  // UI Automation's id of the page's document: an act is refused once it is another.
  page: string;
  // Left out by the cap, and with no name.
  notListed: number;
  // Parts of the page from another site, never read or acted in.
  framesNotRead: number;
}

// What a round's window carries when it is a web page (TaskWindow.web).
export interface WebSurface {
  host: string;
  loaderId: string;
  // Headings and landmarks, each said just before control number `before`.
  outline: readonly { before: number; role: string; name: string }[];
  // Controls left out by the caps.
  notListed: { inView: number; outOfView: number; unnamed: number };
  framesNotRead: number;
}
