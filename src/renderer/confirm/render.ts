import type { ConfirmView } from "../../core/notch/confirm.ts";
import type { JobService } from "../../core/jobs/pillView.ts";
import gmail from "../assets/logos/gmail.svg";
import calendar from "../assets/logos/calendar.svg";
import slack from "../assets/logos/slack.svg";
import notion from "../assets/logos/notion.svg";
import linear from "../assets/logos/linear.svg";
import github from "../assets/logos/github.svg";

// M39e. The confirm window's page (docs/M39-plan.md, Part A "Confirm dialog"): the service's icon,
// the question, the exact text, and two equal buttons, Cancel then the tool's own word.
//
// Plain DOM, and EVERY piece of text is set with `textContent`: the question and the text can
// quote an email, a page or a server, and none of it may become markup. The approve button's word
// is the tool's fixed label, sent by main; Cancel's is fixed here. Nothing here decides anything:
// main accepts the answer only from this window, with its nonce, once (ConfirmWindow).

export const CANCEL_LABEL = "Cancel";

const LOGOS: Readonly<Record<Exclude<JobService, "pointing" | "app">, string>> = {
  gmail,
  calendar,
  slack,
  notion,
  linear,
  github,
};

const SVG_NS = "http://www.w3.org/2000/svg";

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// The service's logo in its own colours, or the app's own mark when the tool has no service
// (remember's "Change it"). Decorative: the question says what it is about.
function serviceIcon(doc: Document, service: JobService): Element {
  if (service === "pointing" || service === "app") {
    const icon = doc.createElementNS(SVG_NS, "svg");
    for (const [name, value] of Object.entries({
      class: "confirm-icon confirm-icon-app",
      width: "28",
      height: "28",
      viewBox: "0 0 24 24",
      "aria-hidden": "true",
    })) {
      icon.setAttribute(name, value);
    }
    const ring = doc.createElementNS(SVG_NS, "circle");
    for (const [name, value] of Object.entries({
      cx: "12",
      cy: "12",
      r: "6",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2.4",
    })) {
      ring.setAttribute(name, value);
    }
    icon.append(ring);
    return icon;
  }
  const img = el(doc, "img", "confirm-icon service-logo");
  img.src = LOGOS[service];
  img.alt = "";
  img.draggable = false;
  img.dataset["service"] = service;
  return img;
}

export interface ConfirmHandlers {
  onAnswer(approved: boolean): void;
}

// Draw the question. Returns the answer function the keys use, which, like the buttons, answers
// once: after the first answer both buttons are disabled and nothing more is sent.
export function renderConfirm(root: HTMLElement, view: ConfirmView, handlers: ConfirmHandlers): (approved: boolean) => void {
  const doc = root.ownerDocument;
  let answered = false;
  const cancel = el(doc, "button", "btn confirm-cancel", CANCEL_LABEL);
  const approve = el(doc, "button", view.tone === "danger" ? "btn confirm-approve danger" : "btn confirm-approve", view.approveLabel);
  const answer = (approved: boolean): void => {
    if (answered) return;
    answered = true;
    cancel.disabled = true;
    approve.disabled = true;
    handlers.onAnswer(approved);
  };

  root.replaceChildren();
  root.setAttribute("role", "alertdialog");
  root.setAttribute("aria-modal", "true");

  const head = el(doc, "div", "confirm-head");
  const question = el(doc, "p", "confirm-question", view.question);
  question.id = "confirm-question";
  root.setAttribute("aria-labelledby", question.id);
  head.append(serviceIcon(doc, view.service), question);
  root.append(head);

  if (view.text !== "") {
    const text = el(doc, "div", "confirm-text", view.text);
    text.id = "confirm-text";
    // Out of the Tab order, so Tab goes Cancel then the action and nothing else (Part A). It still
    // scrolls with the wheel; and a long text is all on the page, never cut.
    text.tabIndex = -1;
    root.setAttribute("aria-describedby", text.id);
    root.append(text);
  }

  // Cancel FIRST: the first Tab lands on it, and it is on the left, where a reflex goes.
  cancel.type = "button";
  approve.type = "button";
  cancel.addEventListener("click", () => answer(false));
  approve.addEventListener("click", () => answer(true));
  const buttons = el(doc, "div", "confirm-buttons");
  buttons.append(cancel, approve);
  root.append(buttons);
  return answer;
}

// The keys. Esc is Cancel. Enter is Cancel too unless a button has the keyboard, in which case
// that button's own click answers (Enter on the approve button, reached with Tab, approves). So a
// stray Enter with nothing chosen can never send anything (Part A: Cancel is the default).
// Returns how to unbind them.
export function bindConfirmKeys(doc: Document, answer: (approved: boolean) => void): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      answer(false);
      return;
    }
    if (event.key === "Enter") {
      if (doc.activeElement?.tagName === "BUTTON") return;
      event.preventDefault();
      answer(false);
    }
  };
  doc.addEventListener("keydown", onKey);
  return () => doc.removeEventListener("keydown", onKey);
}

// How tall the window must be to show everything without scrolling: the page's own padding, the
// head, the whole text (its `scrollHeight`, which does not shrink when the window is too short),
// the buttons and the gaps between them. main clamps it (core/notch/confirm.ts confirmBounds).
export function measureConfirm(root: HTMLElement): number {
  const view = root.ownerDocument.defaultView;
  if (view === null) return 0;
  const style = view.getComputedStyle(root);
  const px = (value: string): number => {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : 0;
  };
  const gap = px(style.rowGap);
  let height =
    px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
  const children = Array.from(root.children) as HTMLElement[];
  children.forEach((child, i) => {
    if (i > 0) height += gap;
    if (child.classList.contains("confirm-text")) {
      height += child.scrollHeight + (child.offsetHeight - child.clientHeight);
    } else {
      height += child.offsetHeight;
    }
  });
  return Math.ceil(height);
}
