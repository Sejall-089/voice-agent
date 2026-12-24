// M45c, "Do it" in a web page over CDP: the hands (core/task/act.ts `TaskHands`) for one tab, whichever CDP tier it is
// reached through. They ask the page and act in it; what may be done is judged in core/web/act.ts.
//
// THE ORDER OF A PRESS, each step a command to the browser:
//   1. the same document, the same node, the same role and name, not greyed out (judgeDocument, judgeNode);
//   2. what pressing it would do, from the live page: no refused field, nothing that was not confirmed (judgePath);
//   3. scrolled into view, and its box asked for until it has stopped moving;
//   4. the page's pointer moved there (a page can open something under a hovering pointer, so this comes first);
//   5. her window still in front;
//   6. the hit test: what is under that point, now (judgeHit);
//   7. pressed and let go. Nothing is asked between the hit test and the press.
// Her own cursor never moves: these are events sent into the page, not into Windows.
//
// TEXT: the field is found the same way, focused, and LOOKED AT AGAIN, because a page can turn a text field into a
// password field as it gets the focus (checked 2026-12-19), or move the focus on. Text goes to whatever has the keyboard,
// so that look is the last thing before it is sent, after her window was asked about. Then the text is read back.
//
// A DIALOG OF THE PAGE'S OWN ENDS IT at any step (core/web/watch.ts): it answers "asked", and nothing more is sent, not
// even when she has closed the dialog.
//
// ONCE SOMETHING WAS SENT, A FAILURE IS NEVER "not done": a press whose answer did not come may have landed, so it is
// "late" (done, as far as anyone can tell) and is not tried again.
//
// No text, name or address is ever logged here.
import type { ActOutcome, ActRequest, ActWindow, KeysOutcome, TaskHands, WebRefusal } from "../task/act.ts";
import { isTyped, type Keyboard } from "../task/keyboard.ts";
import { PASTE, placeMatters, stillMeant, type KeyMeant } from "../task/keyRisk.ts";
import type { KeyCombo } from "../task/keys.ts";
import type { NativeRect } from "../types.ts";
import type { ControlAction, TaskControl } from "../task/types.ts";
import {
  gained,
  hasSize,
  holds,
  judgeDocument,
  judgeHit,
  judgeNode,
  judgePath,
  pointIn,
  refusedFieldIn,
  takesText,
  type Judged,
  type Point,
  type WebControl,
} from "../web/act.ts";
import type { StoppedDownloads } from "../web/downloads.ts";
import { keyEventsFor, LEAVES_A_FIELD } from "../web/keys.ts";
import { around, onScreen } from "../web/onScreen.ts";
import { webKeyboard } from "../web/keyboard.ts";
import { axNodes, readableFrames } from "../web/page.ts";
import {
  focusedElement, isShowing, labelOf, pickOption, selectAllIn, textIn, viewOnScreen, whatIsThere, type LiveReport, type Picked,
} from "../web/pageScripts.ts";
import { settlePage, worldOf } from "../web/settle.ts";
import { numeric, record } from "../web/snapshot.ts";
import type { CdpTransport } from "../web/types.ts";
import { PageAsked, type PageWatch } from "../web/watch.ts";

// A box that has not stopped moving after this long is not pressed.
export const STILL_LIMIT_MS = 1500;
const STILL_POLL_MS = 50;
// A page can hold the keyboard in a frame in a frame; more than this is not a page.
const MAX_FRAMES_DEEP = 10;
const OBJECTS = "voice-agent-task";

export interface CdpHandsDeps {
  cdp: CdpTransport;
  watch: PageWatch;
  downloads: StoppedDownloads;
  // Is the window that holds this tab the one in front? A check that cannot say is false.
  inFront(): Promise<boolean>;
  // M45d. Where the page is on the screen, in its own window (UI Automation's rectangle of it), or null.
  pageRect(window: number): Promise<NativeRect | null>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

// Why an act ended before anything was sent.
class Refused extends Error {
  constructor(readonly why: Exclude<Judged, "ok">) {
    super(`refused: ${why}`);
  }
}

function must(judged: Judged): void {
  if (judged !== "ok") throw new Refused(judged);
}

// An element of the page, held by the browser for the length of one act.
interface Held {
  backendNodeId: number;
  objectId: string;
}

export class CdpTaskHands implements TaskHands {
  constructor(private readonly deps: CdpHandsDeps) {}

  async act(window: ActWindow, control: TaskControl, request: ActRequest, told: () => Promise<void> | void = () => undefined): Promise<ActOutcome> {
    if (control.web === undefined || window.web === undefined) return "failed";
    const target = { ...control, web: control.web };
    return (await this.guarded("late", (mark) => {
      const sent = (): void => {
        mark();
        void told();
      };
      if (request.action === "value") return this.setText(target, request.text, sent);
      if (target.web.optionOf !== null) return this.choose(target, sent);
      return this.press(target, request, mark, told);
    })) as ActOutcome;
  }

  async typeText(window: ActWindow, text: string): Promise<KeysOutcome> {
    const loaderId = window.web?.loaderId;
    if (loaderId === undefined) return "failed";
    return (await this.guarded("partial", async (sent) => {
      await this.mustBeInFront();
      const focused = await this.focused(loaderId);
      if (focused === null) throw new Refused("no-focus");
      const before = await this.call<string>(focused.objectId, textIn);
      const { path, focused: still } = await this.look(focused.objectId);
      const field = refusedFieldIn(path);
      if (field !== null) throw new Refused(field);
      if (!still || !takesText(path[0]!)) throw new Refused("no-focus");
      sent();
      await this.send("Input.insertText", { text });
      return gained(before, await this.call<string>(focused.objectId, textIn), text) ? "ok" : "different";
    })) as KeysOutcome;
  }

  // Where the keyboard is, for a key that depends on it. Nothing is sent. Null when it can't be said.
  async keyboardAt(window: ActWindow): Promise<Keyboard | null> {
    if (window.web === undefined) return null;
    try {
      const focused = await this.focused(window.web.loaderId);
      return focused === null ? null : await this.keyboardOn(focused);
    } catch {
      return null;
    } finally {
      void this.deps.cdp.send("Runtime.releaseObjectGroup", { objectGroup: OBJECTS }).catch(() => undefined);
    }
  }

  // The name first, and the look at the page last: before a press, nothing is asked after it.
  private async keyboardOn(focused: Held): Promise<Keyboard> {
    const reply = await this.send("Accessibility.getPartialAXTree", { backendNodeId: focused.backendNodeId, fetchRelatives: false }).catch(gone);
    const node = axNodes(record(reply)["nodes"]).find(({ backendNodeId }) => backendNodeId === focused.backendNodeId);
    const report = await this.look(focused.objectId);
    if (!report.focused) throw new Refused("no-focus");
    return webKeyboard(report, node?.name ?? "");
  }

  async pressKeys(window: ActWindow, combo: KeyCombo, meant: KeyMeant): Promise<KeysOutcome> {
    const loaderId = window.web?.loaderId;
    const events = keyEventsFor(combo);
    if (loaderId === undefined || events === null) return "failed";
    return (await this.guarded("partial", async (sent) => {
      await this.mustBeInFront();
      const focused = await this.focused(loaderId);
      if (focused !== null && !LEAVES_A_FIELD.includes(combo.label)) {
        const field = refusedFieldIn((await this.look(focused.objectId)).path);
        if (field !== null) throw new Refused(field);
      }
      if (placeMatters(combo)) {
        const keyboard = focused === null ? null : await this.keyboardOn(focused);
        if (keyboard !== null && keyboard.field !== null) throw new Refused(keyboard.field);
        if (combo.label === PASTE && !(keyboard !== null && isTyped(keyboard.does))) throw new Refused("no-focus");
        if (!stillMeant(combo, keyboard, meant)) throw new Refused("unconfirmed");
      }
      sent();
      for (const event of events) await this.send("Input.dispatchKeyEvent", event);
      return "ok";
    })) as KeysOutcome;
  }

  // M45d. Where this control is on the screen, scrolled into view first; null when that can't be said. It acts on nothing,
  // so a password field has a box too: she may have to be shown it.
  async boxOf(window: ActWindow, control: TaskControl): Promise<NativeRect | null> {
    if (control.web === undefined || window.web === undefined || control.web.optionOf !== null) return null;
    try {
      const { element } = await this.same({ ...control, web: control.web });
      await this.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: element.backendNodeId });
      const pressed = await this.pressedBy(element);
      await this.stillPoint(pressed);
      const box = around(await this.send("DOM.getContentQuads", { backendNodeId: pressed }));
      const page = await this.deps.watch.race(this.deps.pageRect(window.handle));
      if (box === null || page === null) return null;
      return onScreen(box, await this.call<{ ratio: number; width: number; height: number }>(element.objectId, viewOnScreen), page);
    } catch {
      return null;
    } finally {
      void this.deps.cdp.send("Runtime.releaseObjectGroup", { objectGroup: OBJECTS }).catch(() => undefined);
    }
  }

  // M45g. The same node in the same document, brought into view. Nothing is pressed, so there is no settle wait.
  async scroll(window: ActWindow, control: TaskControl): Promise<ActOutcome> {
    if (control.web === undefined || window.web === undefined) return "failed";
    try {
      await this.mustBeInFront();
      const { element } = await this.same({ ...control, web: control.web });
      await this.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: element.backendNodeId });
      return "ok";
    } catch (error) {
      if (error instanceof PageAsked) return "asked";
      return error instanceof Refused ? error.why : "failed";
    } finally {
      void this.deps.cdp.send("Runtime.releaseObjectGroup", { objectGroup: OBJECTS }).catch(() => undefined);
    }
  }

  // Runs one act: `sent` is called just before the first thing that reaches the page. Then waits for the page to settle.
  private async guarded(
    unsure: "late" | "partial",
    work: (sent: () => void) => Promise<"ok" | "different">,
  ): Promise<ActOutcome | "partial"> {
    const { cdp, watch, downloads } = this.deps;
    const before = downloads.count();
    let wasSent = false;
    let outcome: ActOutcome | "partial";
    try {
      outcome = await work(() => {
        wasSent = true;
      });
    } catch (error) {
      if (error instanceof PageAsked) return "asked";
      if (error instanceof Refused) outcome = error.why;
      else outcome = wasSent ? unsure : "failed";
    }
    void cdp.send("Runtime.releaseObjectGroup", { objectGroup: OBJECTS }).catch(() => undefined);
    if (!wasSent) return outcome;
    if ((await settlePage(cdp, watch, this.deps)) === "asked") return "asked";
    return outcome === "ok" && downloads.count() > before ? "downloaded" : outcome;
  }

  private async press(control: WebControl, request: ActRequest, mark: () => void, told: () => Promise<void> | void): Promise<"ok"> {
    const { element, expanded } = await this.find(control, request.action);
    // Already as asked: pressing it would undo it.
    if (request.action === "expand" && expanded === request.open) return "ok";
    await this.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: element.backendNodeId }).catch(gone);
    const point = await this.stillPoint(await this.pressedBy(element));
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    // M45 R2. The box is off the screen before the click can bring the next page. The checks come after: they are the last thing
    // before the press.
    await told();
    await this.mustBeInFront();
    must(judgeHit(await this.underPoint(element, control, point), control, request.action));
    mark();
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
    return "ok";
  }

  // An <option>: its list is drawn by the browser, not the page, so it is chosen through the page and never clicked.
  private async choose(control: WebControl, sent: () => void): Promise<"ok"> {
    const { element, report } = await this.find(control, "select");
    if (!report.visible) throw new Refused("not-front");
    await this.mustBeInFront();
    sent();
    const picked = await this.call<Picked>(element.objectId, pickOption);
    if (picked === "ok") return "ok";
    throw new Refused(picked === "disabled" ? "disabled" : picked === "gone" ? "none" : "failed");
  }

  private async setText(control: WebControl, text: string, sent: () => void): Promise<"ok" | "different"> {
    const { element } = await this.find(control, "value");
    await this.send("DOM.focus", { backendNodeId: element.backendNodeId }).catch(gone);
    await this.mustBeInFront();
    await this.call(element.objectId, selectAllIn);
    const report = await this.look(element.objectId);
    if (!report.visible) throw new Refused("not-front");
    must(judgePath(report.path, control, "value"));
    const field = report.path[0]!;
    if (field.readOnly) throw new Refused("readonly");
    if (!report.focused || !takesText(field)) throw new Refused("no-focus");
    sent();
    // An empty text over a selection clears it (checked 2026-12-19).
    await this.send("Input.insertText", { text });
    return holds(await this.call<string>(element.objectId, textIn), text, field.tag) ? "ok" : "different";
  }

  // Step 1: the control itself, still what it was.
  private async same(control: WebControl): Promise<{ element: Held; expanded: boolean | null }> {
    const { frameId, loaderId, backendNodeId } = control.web;
    must(judgeDocument(record(await this.send("Page.getFrameTree"))["frameTree"], { frameId, loaderId }));
    const { judged, expanded } = judgeNode(
      await this.send("Accessibility.getPartialAXTree", { backendNodeId, fetchRelatives: false }).catch(gone),
      control,
    );
    must(judged);
    return { element: await this.hold(backendNodeId, await worldOf(this.ask, frameId)).catch(gone), expanded };
  }

  // Steps 1 and 2.
  private async find(
    control: WebControl,
    action: ControlAction,
  ): Promise<{ element: Held; report: LiveReport; expanded: boolean | null }> {
    const { element, expanded } = await this.same(control);
    const report = await this.look(element.objectId);
    if (!report.connected) throw new Refused("none");
    must(judgePath(report.path, control, action));
    return { element, report, expanded };
  }

  // What to click for this control: itself, or its label when it has no size of its own.
  private async pressedBy(element: Held): Promise<number> {
    if (hasSize(await this.send("DOM.getContentQuads", { backendNodeId: element.backendNodeId }).catch(gone))) return element.backendNodeId;
    const label = record(record(await this.callRaw(element.objectId, labelOf, [], false))["result"])["objectId"];
    if (typeof label !== "string") throw new Refused("none");
    const { backendNodeId } = record(record(await this.send("DOM.describeNode", { objectId: label }))["node"]);
    const id = numeric(backendNodeId);
    await this.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: id }).catch(gone);
    return id;
  }

  private async stillPoint(backendNodeId: number): Promise<Point> {
    const until = this.deps.now() + STILL_LIMIT_MS;
    let last: Point | null = null;
    for (;;) {
      const view = record(record(await this.send("Page.getLayoutMetrics"))["cssVisualViewport"]);
      const quads = await this.send("DOM.getContentQuads", { backendNodeId }).catch(gone);
      const at = pointIn(quads, { width: numeric(view["clientWidth"]), height: numeric(view["clientHeight"]) });
      if (at !== null && last !== null && at.x === last.x && at.y === last.y) return at;
      last = at;
      // Never in view (under a fixed header's clip, or scrolled by something that will not scroll) ends here too.
      if (this.deps.now() >= until) throw new Refused(at === null ? "covered" : "moving");
      await this.deps.sleep(STILL_POLL_MS);
    }
  }

  // The hit test. Boxes and mouse events are in the view's coordinates; this one command wants the page's, so the
  // scroll is added (W4's first trap).
  private async underPoint(element: Held, control: WebControl, point: Point): Promise<LiveReport> {
    const view = record(record(await this.send("Page.getLayoutMetrics"))["cssVisualViewport"]);
    const hit = record(
      await this.send("DOM.getNodeForLocation", {
        x: Math.round(point.x + numeric(view["pageX"])),
        y: Math.round(point.y + numeric(view["pageY"])),
        includeUserAgentShadowDOM: false,
      }),
    );
    if (hit["frameId"] !== control.web.frameId) throw new Refused("covered");
    const under = await this.hold(numeric(hit["backendNodeId"]), await worldOf(this.ask, control.web.frameId));
    return await this.call<LiveReport>(element.objectId, whatIsThere, [{ objectId: under.objectId }]);
  }

  // What has the keyboard, in the document this round read. Null: nothing has. Throws when another site's frame does, or
  // when another tab is showing: a key would reach this one all the same.
  private async focused(loaderId: string): Promise<Held | null> {
    const tree = record(await this.send("Page.getFrameTree"))["frameTree"];
    must(judgeDocument(tree, { frameId: null, loaderId }));
    const frames = readableFrames(tree);
    let frameId = frames[0]!.id;
    const showing = record(
      await this.send("Runtime.callFunctionOn", {
        functionDeclaration: isShowing.toString(), executionContextId: await worldOf(this.ask, frameId), returnByValue: true,
      }),
    );
    if (record(showing["result"])["value"] !== true) throw new Refused("not-front");
    for (let deep = 0; deep < MAX_FRAMES_DEEP; deep += 1) {
      const executionContextId = await worldOf(this.ask, frameId);
      const answer = record(
        await this.send("Runtime.callFunctionOn", {
          functionDeclaration: focusedElement.toString(), executionContextId, objectGroup: OBJECTS,
        }),
      );
      const objectId = record(answer["result"])["objectId"];
      if (typeof objectId !== "string") return null;
      const node = record(record(await this.send("DOM.describeNode", { objectId }))["node"]);
      // Only an element that holds a frame says which.
      if (typeof node["frameId"] !== "string") return { backendNodeId: numeric(node["backendNodeId"]), objectId };
      const inner = node["frameId"];
      if (!frames.some(({ id }) => id === inner)) throw new Refused("another-site" satisfies WebRefusal);
      frameId = inner;
    }
    throw new Refused("failed");
  }

  // The element as it is now, and everything that holds it.
  private async look(objectId: string): Promise<LiveReport> {
    return await this.call<LiveReport>(objectId, whatIsThere, [{ value: null }]);
  }

  private async mustBeInFront(): Promise<void> {
    if (!(await this.deps.watch.race(this.deps.inFront().catch(() => false)))) throw new Refused("not-front");
  }

  // Every command of an act goes through here: none is sent once the page has asked something, and none is waited for
  // while a dialog holds it.
  private async send(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    const { cdp, watch } = this.deps;
    if (watch.asked) throw new PageAsked();
    return await watch.race(cdp.send(method, params));
  }

  private readonly ask = (method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> => this.send(method, params);

  private async hold(backendNodeId: number, executionContextId: number): Promise<Held> {
    const { object } = record(await this.send("DOM.resolveNode", { backendNodeId, executionContextId, objectGroup: OBJECTS }));
    const objectId = record(object)["objectId"];
    if (typeof objectId !== "string") throw new Refused("none");
    return { backendNodeId, objectId };
  }

  private async callRaw(objectId: string, script: (...args: never[]) => unknown, args: readonly unknown[], byValue: boolean): Promise<unknown> {
    const answer = await this.send("Runtime.callFunctionOn", {
      objectId, functionDeclaration: script.toString(), arguments: args, returnByValue: byValue, objectGroup: OBJECTS,
    });
    if (record(answer)["exceptionDetails"] !== undefined) throw new Error("a page script threw");
    return answer;
  }

  private async call<T>(objectId: string, script: (...args: never[]) => unknown, args: readonly unknown[] = []): Promise<T> {
    return record(record(await this.callRaw(objectId, script, args, true))["result"])["value"] as T;
  }
}

// The browser refusing a command about the control itself: it is not there any more, or cannot take it. A dialog is
// passed on as one.
function gone(error: unknown): never {
  if (error instanceof PageAsked || error instanceof Refused) throw error;
  throw new Refused("none");
}
