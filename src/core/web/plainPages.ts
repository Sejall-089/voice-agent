// M45f: the page a task is in, in a browser without the Voice Agent extension, seen and acted in through UI Automation
// (core/web/plain.ts judges what the host reports). The other tiers' twin is core/web/taskPages.ts; this one has no
// connection to the browser at all, so it keeps only which TAB is the task's, and checks again before each act that the
// same page is showing in it.
//
// THE TASK'S TAB: the one showing when the task began. A new tab that was not there when the task last acted, and is
// showing just after that act, is one the act opened, and is followed (UI Automation can't say who opened a tab; she
// would have had to open it in the moment between the act and the next look). Any other tab showing is her moving on.
//
// AFTER AN ACT, nothing in a browser's interface says a page is loading (measured: no name, help text or state changes).
// So the page is watched until its document or address changes, or a dialog opens, for a while that depends on what was
// pressed: a link's page takes longest.
import {
  judgeFind,
  type ActOutcome,
  type ActRefusal,
  type ActWindow,
  type FindAction,
  type FoundElement,
  type HostRequest,
  type KeysOutcome,
  type KeysRefusal,
  type TaskHands,
} from "../task/act.ts";
import { SwitchedAway } from "../task/follow.ts";
import { uiaKeyboard, type Keyboard } from "../task/keyboard.ts";
import { PASTE, stillMeant, type KeyMeant } from "../task/keyRisk.ts";
import type { KeyCombo } from "../task/keys.ts";
import type { TaskControl, TaskWindow } from "../task/types.ts";
import type { BrowserFront } from "../task/types.ts";
import { holds } from "./act.ts";
import { LEAVES_A_FIELD } from "./keys.ts";
import { PageRefused, TabUnclear } from "./pages.ts";
import {
  fieldOf,
  isOwn,
  isPlainBrowser,
  judgeLook,
  plainActions,
  plainFacts,
  plainWindow,
  showingTab,
  type BrowserLook,
  type PlainElement,
  type PlainFind,
  type PlainFocus,
  type PlainRead,
  type SeenPage,
} from "./plain.ts";
import { WebReadFailed } from "./types.ts";
import { PageAsked } from "./watch.ts";

// What main's UI Automation host does for this tier. Each method rejects when the host can't answer.
export interface PlainHost {
  look(handle: number): Promise<BrowserLook>;
  // That page's elements, or null when it is no longer the page in the window.
  read(handle: number, page: string): Promise<PlainRead | null>;
  // `all` (M45g, for a scroll): every control of the page, those off screen too; otherwise only those on screen.
  find(handle: number, query: { controlType: string; page: string; all: boolean }): Promise<PlainFind>;
  focus(handle: number, page: string): Promise<PlainFocus>;
  // Acts on the element the last find reported at `index`.
  doAct(index: number, request: HostRequest): Promise<ActOutcome>;
  // What the element acted on last holds now, or null.
  readBack(): Promise<string | null>;
  typeInto(handle: number, text: string): Promise<KeysOutcome>;
  pressCombo(handle: number, combo: KeyCombo): Promise<KeysOutcome>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

// Tab ids from this tier carry a mark of their own, so a task's starting tab is never taken for an extension's.
export const PLAIN_TAB = "uia:";

// How long the page is watched after an act, by what it was.
export const AFTER_LINK_MS = 3000;
export const AFTER_PRESS_MS = 800;
// A page whose document changed is given this long to fill in before it is read.
export const NEW_PAGE_MS = 300;
// A read is taken once the page's count of elements has not changed over this long (at most SETTLE_LIMIT_MS).
export const STEADY_MS = 300;
export const SETTLE_LIMIT_MS = 3000;
// How long a set text is read back for.
export const READ_BACK_MS = 500;
const POLL_MS = 100;

// May this element, as the host found it again, be acted on as the round's control? `foreground`, the window and the rect
// are judgeFind's (core/task/act.ts); then the page itself: the same document, the page's own frame, and not a field she
// fills in. Whether it is confirmed depends only on its name and id, which judgeFind matches exactly.
export function judgePlainFind(
  found: PlainFind,
  wanted: { handle: number; windowRect: ActWindow["windowRect"]; control: TaskControl; action: FindAction; page: SeenPage },
): { index: number } | { refused: ActRefusal } {
  const { look } = found;
  const [page, other] = look.pages;
  if (page === undefined || other !== undefined || page.id !== wanted.page.id || page.address !== wanted.page.address) {
    return { refused: "page-changed" };
  }
  const address = wanted.page.address ?? "";
  // Another site's elements keep their place in the list (the host acts by place) and match nothing.
  const rows = found.elements.map((element): FoundElement => {
    const own = isOwn(element, found.frames, address);
    const readOnly = element.states["readOnly"];
    return {
      name: own ? element.name : "",
      controlType: own ? element.controlType : "",
      automationId: element.automationId,
      rect: element.rect,
      enabled: element.enabled,
      password: element.password,
      readOnly: readOnly === "True" ? true : readOnly === "False" ? false : null,
      actions: element.actions,
    };
  });
  const judged = judgeFind({ foreground: found.foreground, windowRect: found.windowRect, found: rows }, wanted);
  if ("refused" in judged) return judged;
  const element = found.elements[judged.index]!;
  // M45g. A scroll presses, sets and types nothing, so a field she fills in may be brought into view for her. (That the
  // element offers ScrollItem, judgeFind has checked.)
  if (wanted.action === "scroll") return judged;
  const facts = plainFacts(element);
  if (facts.field !== null) return { refused: facts.field };
  if (!plainActions(element).includes(wanted.action)) return { refused: "unsupported" };
  return judged;
}

// May text be typed, or a key pressed, where the keyboard is? Only into the page read this round, in its own frames, and
// never into a field she fills in herself: from one of those only the keys that leave it.
export function judgePlainFocus(
  reply: PlainFocus,
  wanted: { handle: number; tab: string | null; page: SeenPage },
  what: "text" | KeyCombo,
  // What let the key through (core/task/keyRisk.ts).
  meant?: KeyMeant,
): "ok" | "asked" | KeysRefusal {
  if (reply.foreground !== wanted.handle) return "not-front";
  if (reply.look.asking) return "asked";
  if (wanted.tab === null || PLAIN_TAB + (showingTab(reply.look) ?? "") !== wanted.tab) return "not-front";
  if (!reply.inside) return "not-in-window";
  if (reply.page === null) return "no-focus";
  if (reply.page !== wanted.page.id) return "page-changed";
  const { element } = reply;
  const foreign = element !== null && !isOwn(element, reply.frames, wanted.page.address ?? "");
  const field = reply.password ? "password" : element === null ? null : fieldOf(element);
  if (what === "text" || what.label === PASTE) {
    if (element === null || !plainActions(element).includes("value")) return "no-focus";
    if (foreign) return "another-site";
    return field ?? "ok";
  }
  if ((field !== null || foreign) && !LEAVES_A_FIELD.includes(what.label)) return field ?? "another-site";
  return meant !== undefined && stillMeant(what, plainKeyboard(reply, wanted.page), meant) ? "ok" : "unconfirmed";
}

// Null: nothing in the page's own document has the keyboard.
function plainKeyboard({ element, password, frames }: PlainFocus, page: SeenPage): Keyboard | null {
  if (element === null || !isOwn(element, frames, page.address ?? "")) return null;
  return uiaKeyboard(element, password ? "password" : fieldOf(element));
}

export class PlainPages {
  private tab: string | null = null;
  private first: string | null = null;
  // The tabs there were when the task last looked: before an act, or at the round's read.
  private known: ReadonlySet<string> = new Set();
  // The page read this round, in the window `handle`.
  private page: SeenPage | null = null;
  private handle = 0;
  // An act was done since the last read: a new tab showing now is the act's.
  private acted = false;

  constructor(private readonly host: PlainHost) {}

  // Before a task: what is this browser window showing? Nothing of the page is read.
  async look(handle: number, program: string): Promise<{ browser: BrowserFront; tab: string | null; site?: string }> {
    if (!isPlainBrowser(program)) return { browser: "unreached", tab: null };
    let seen;
    try {
      seen = judgeLook(await this.host.look(handle), program);
    } catch {
      return { browser: "unreached", tab: null };
    }
    if (seen === "unknown" || seen === "asking") return { browser: "unreached", tab: null };
    if (seen === "unclear") return { browser: "unclear", tab: null };
    if ("refused" in seen) return { browser: seen.refused, tab: null };
    if ("blank" in seen) return { browser: "blank", tab: PLAIN_TAB + seen.blank };
    return { browser: "plain", tab: PLAIN_TAB + seen.tab, site: seen.host };
  }

  start(tab: string | null): void {
    this.first = tab !== null && tab.startsWith(PLAIN_TAB) ? tab : null;
    this.tab = null;
    this.known = new Set();
    this.page = null;
    this.acted = false;
  }

  finish(): void {
    this.start(null);
  }

  // This round's page in the browser's window `handle`, or null when it is not one this tier works in. `front` is the
  // window in front: one of the browser's own over its frame (a dialog of the page's, or the browser's) stops the run.
  async read(handle: number, front: number, about: { app: string; wanted: string; program: string }): Promise<TaskWindow | null> {
    if (!isPlainBrowser(about.program)) return null;
    if (front !== handle) throw new PageAsked();
    const look = await this.host.look(handle);
    const seen = judgeLook(look, about.program);
    if (seen === "unknown") return null;
    if (seen === "asking") throw new PageAsked();
    if (seen === "unclear") throw new TabUnclear();
    if ("refused" in seen) throw new PageRefused(seen.refused);
    this.follow(PLAIN_TAB + ("blank" in seen ? seen.blank : seen.tab), look);
    this.handle = handle;
    const from = { handle, target: "browser" as const, app: about.app, windowRect: look.windowRect };
    if ("blank" in seen) {
      this.page = null;
      return { ...from, title: "New tab", controls: [] };
    }
    const read = await this.steady(handle, seen.page.id);
    this.page = seen.page;
    return plainWindow(read, seen, { ...from, wanted: about.wanted });
  }

  // Is the task's tab the one showing? True while the page holds a dialog: the hands will say so.
  async showing(): Promise<boolean> {
    if (this.tab === null) return false;
    try {
      const look = await this.host.look(this.handle);
      return look.asking || PLAIN_TAB + (showingTab(look) ?? "") === this.tab;
    } catch {
      return false;
    }
  }

  readonly hands: TaskHands = {
    act: (...asked) => this.act(...asked),
    typeText: (window, text) => this.keys(window, "text", (handle) => this.host.typeInto(handle, text)),
    pressKeys: (window, combo, meant) => this.keys(window, combo, (handle) => this.host.pressCombo(handle, combo), meant),
    keyboardAt: (window) => this.keyboardAt(window),
    // A control's rect here is the screen's own.
    boxOf: async (_window, control) => control.rect,
    scroll: (window, control) => this.act(window, control, { action: "scroll" }),
  };

  private follow(tab: string, look: BrowserLook): void {
    if (this.tab === null) {
      if (this.first !== null && this.first !== tab) throw new SwitchedAway();
    } else if (tab !== this.tab && !(this.acted && !this.known.has(tab))) {
      throw new SwitchedAway();
    }
    this.tab = tab;
    this.known = tabsOf(look);
    this.acted = false;
  }

  // Read until the count of elements holds still: a page's tree fills in after it is first there.
  private async steady(handle: number, page: string): Promise<PlainRead> {
    let read = await this.host.read(handle, page);
    const until = this.host.now() + SETTLE_LIMIT_MS;
    while (read !== null && this.host.now() < until) {
      await this.host.sleep(STEADY_MS);
      const again = await this.host.read(handle, page);
      const still = again !== null && again.elements.length === read.elements.length;
      read = again;
      if (still) break;
    }
    if (read === null) throw new WebReadFailed("changed");
    return read;
  }

  private async act(window: ActWindow, control: TaskControl, request: HostRequest, sent?: () => Promise<void> | void): Promise<ActOutcome> {
    const page = this.page;
    if (window.plain === undefined || control.plain === undefined || page === null) return "failed";
    try {
      const scroll = request.action === "scroll";
      // M45 F7, R2. The box goes first, then the control is found and judged, and then acted on: a page is watched for up
      // to 3 s after a link, with the next page already there.
      await sent?.();
      // Only a scroll looks among the controls off screen: anything else is done to a control on the screen.
      const found = await this.host.find(window.handle, { controlType: control.controlType, page: page.id, all: scroll });
      if (found.look.asking) return "asked";
      if (PLAIN_TAB + (showingTab(found.look) ?? "") !== this.tab) return "not-front";
      this.known = tabsOf(found.look);
      const judged = judgePlainFind(found, { handle: window.handle, windowRect: window.windowRect, control, action: request.action, page });
      if ("refused" in judged) return judged.refused;
      const outcome = await this.host.doAct(judged.index, request);
      // A scroll is not an act on the page: nothing to read back or watch, and no new tab is followed after it.
      if (scroll) return outcome;
      if (outcome !== "ok" && outcome !== "late") return outcome;
      this.acted = true;
      if (request.action === "value" && !(await this.kept(request.text, control))) return "different";
      const link = control.controlType === "Hyperlink" && request.action === "invoke";
      return (await this.after(page, request.action === "value" ? 0 : link ? AFTER_LINK_MS : AFTER_PRESS_MS)) ? "asked" : outcome;
    } catch {
      return "failed";
    }
  }

  private async keyboardAt(window: ActWindow): Promise<Keyboard | null> {
    const page = this.page;
    if (window.plain === undefined || page === null) return null;
    try {
      const focus = await this.host.focus(window.handle, page.id);
      return focus.inside && focus.page === page.id ? plainKeyboard(focus, page) : null;
    } catch {
      return null;
    }
  }

  private async keys(window: ActWindow, what: "text" | KeyCombo, send: (handle: number) => Promise<KeysOutcome>, meant?: KeyMeant): Promise<KeysOutcome> {
    const page = this.page;
    if (window.plain === undefined || page === null) return "failed";
    try {
      const focus = await this.host.focus(window.handle, page.id);
      const judged = judgePlainFocus(focus, { handle: window.handle, tab: this.tab, page }, what, meant);
      if (judged !== "ok") return judged;
      this.known = tabsOf(focus.look);
      const outcome = await send(window.handle);
      if (outcome !== "ok" && outcome !== "partial") return outcome;
      this.acted = true;
      return (await this.after(page, what === "text" ? 0 : AFTER_PRESS_MS)) ? "asked" : outcome;
    } catch {
      return "failed";
    }
  }

  // Does the field hold what was set? The page may take a moment to take it.
  private async kept(text: string, control: TaskControl): Promise<boolean> {
    const until = this.host.now() + READ_BACK_MS;
    for (;;) {
      const value = await this.host.readBack();
      if (value !== null && holds(value, text, control.controlType === "Document" ? "TEXTAREA" : "INPUT")) return true;
      if (this.host.now() >= until) return false;
      await this.host.sleep(POLL_MS);
    }
  }

  // Watches the page after an act, up to `ms`, until it goes elsewhere or opens a dialog. True for a dialog.
  private async after(page: SeenPage, ms: number): Promise<boolean> {
    const until = this.host.now() + ms;
    while (this.host.now() < until) {
      await this.host.sleep(POLL_MS);
      const look = await this.host.look(this.handle);
      if (look.asking) return true;
      const [now] = look.pages;
      if (now?.id !== page.id || now.address !== page.address || PLAIN_TAB + (showingTab(look) ?? "") !== this.tab) {
        await this.host.sleep(NEW_PAGE_MS);
        return false;
      }
    }
    return false;
  }
}

function tabsOf(look: BrowserLook): ReadonlySet<string> {
  return new Set(look.tabs.map(({ id }) => PLAIN_TAB + id));
}

export type { PlainElement };
