import type { JobService, PillAction, PillView } from "../../core/jobs/pillView.ts";
import { notchPath, SHOULDER } from "../../core/notch/shape.ts";
import {
  JOBS_LIST_GAP,
  JOBS_NOTCH_DOT_WIDTH,
  JOBS_NOTCH_FULL_WIDTH,
  JOBS_NOTCH_HEIGHT,
} from "../../core/jobs/pill.ts";
import gmail from "../assets/logos/gmail.svg";
import calendar from "../assets/logos/calendar.svg";
import slack from "../assets/logos/slack.svg";
import notion from "../assets/logos/notion.svg";
import linear from "../assets/logos/linear.svg";
import github from "../assets/logos/github.svg";

// Drawing the jobs notch (M23's status pill; a compact notch at the top centre since M39d). One
// function from a view to DOM, with no state of its own: main decides everything
// (core/jobs/pill.ts) and this draws it.
//
// EVERY STRING IS SET WITH `textContent`. A row's title is the user's instruction and its
// detail can be a tool's result — an email, a ticket, text someone else wrote. None of it is
// ever parsed as HTML, and no link is made out of any of it.
//
// THE BUTTON LABELS ARE FIXED HERE, by action, and never come from the view: a button reads
// as a command, and the same rule that keeps a confirm dialog's approve label in a tool's code
// (CLAUDE.md, M21) keeps these out of reach of anything a job produced.

export interface PillHandlers {
  onAction(id: string, action: PillAction): void;
  onDismissAll(): void;
  onExpand(expanded: boolean): void;
  onMute(muted: boolean): void;
}

// "Review…" with an ellipsis on purpose: it opens a dialog and decides nothing itself. Cancel
// and Dismiss are the × (M39d), and these are its accessible names.
export const ACTION_LABEL: Readonly<Record<PillAction, string>> = {
  review: "Review…",
  resume: "Resume",
  start: "Start",
  open: "Open",
  cancel: "Cancel",
  dismiss: "Dismiss",
};

// The list's own button, at its top-left (M39d; M27's "Dismiss all"). Fixed here like the rows'.
export const DISMISS_ALL_LABEL = "Clear all";

// Which of a row's actions is its button, and which its ×.
const PRIMARY: readonly PillAction[] = ["review", "resume", "start", "open"];
const CLOSE: readonly PillAction[] = ["cancel", "dismiss"];

// The service logos, as in the island (../notch/ServiceLogo.tsx, ../assets/logos/SOURCES.md).
const LOGOS: Readonly<Record<Exclude<JobService, "pointing" | "app">, string>> = {
  gmail,
  calendar,
  slack,
  notion,
  linear,
  github,
};

const SVG_NS = "http://www.w3.org/2000/svg";

// How tall the window has to be to show the whole open list without scrolling: the list's full
// content height (its `scrollHeight`, which does not shrink when the box is too small), its
// border, the gap and the compact notch above it. Null when the list is not open.
export function measurePill(root: HTMLElement): number | null {
  const list = root.querySelector<HTMLElement>(".list");
  if (list === null) return null;
  const border = list.offsetHeight - list.clientHeight;
  return Math.ceil(list.scrollHeight + border + JOBS_LIST_GAP + JOBS_NOTCH_HEIGHT);
}

export interface PillReports {
  contentHeight(height: number): void;
}

// After a view is drawn: tell main how tall the open list is, so the window fits it. Reported
// only when the view shows main does not have it yet — otherwise every report would come
// straight back as a new view and be reported again.
export function reportMeasurements(root: HTMLElement, view: PillView, send: PillReports): void {
  const height = measurePill(root);
  if (height !== null && height !== view.contentHeight) send.contentHeight(height);
}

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

function svg(doc: Document, tag: string, attributes: Record<string, string>): SVGElement {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

// A job's app: its logo, the pointer's arrow, or the app's own mark. Decorative: the words
// beside it carry the meaning.
function serviceIcon(doc: Document, service: JobService): Element {
  if (service === "pointing" || service === "app") {
    const icon = svg(doc, "svg", {
      class: `job-icon job-icon-${service}`,
      width: "16",
      height: "16",
      viewBox: "0 0 24 24",
      "aria-hidden": "true",
    });
    icon.append(
      service === "pointing"
        ? svg(doc, "path", {
            d: "M5 3l13 7.5-5.6 1.4L9.8 17.5Z",
            fill: "var(--pointer)",
            stroke: "#fff",
            "stroke-width": "1.5",
            "stroke-linejoin": "round",
          })
        : svg(doc, "circle", { cx: "12", cy: "12", r: "5", fill: "none", stroke: "currentColor", "stroke-width": "2.2" }),
    );
    return icon;
  }
  const img = el(doc, "img", "job-icon service-logo");
  img.src = LOGOS[service];
  img.alt = "";
  img.draggable = false;
  img.dataset["service"] = service;
  return img;
}

// The compact notch: the shape, and one icon and one word on it (M39d).
function drawCompact(doc: Document, view: PillView, handlers: PillHandlers): HTMLElement {
  const compact = view.compact;
  const full = view.expanded || compact?.full === true;
  const width = full ? JOBS_NOTCH_FULL_WIDTH : JOBS_NOTCH_DOT_WIDTH;
  // A button, the whole notch: a click opens or closes the list, as resting the pointer on it does.
  const notch = el(doc, "button", `notch${full ? " full" : " folded"}`);
  notch.type = "button";
  notch.setAttribute("aria-expanded", String(view.expanded));
  notch.style.width = `${width + 2 * SHOULDER}px`;
  notch.style.height = `${JOBS_NOTCH_HEIGHT}px`;
  const shape = svg(doc, "svg", {
    class: "notch-shape",
    width: String(width + 2 * SHOULDER),
    height: String(JOBS_NOTCH_HEIGHT),
    viewBox: `0 0 ${width + 2 * SHOULDER} ${JOBS_NOTCH_HEIGHT}`,
    "aria-hidden": "true",
  });
  shape.append(svg(doc, "path", { d: notchPath(width, JOBS_NOTCH_HEIGHT), fill: "#0b0b0b" }));
  notch.append(shape);

  const content = el(doc, "span", `notch-content tone-${compact?.tone ?? "grey"}`);
  if (compact !== null) {
    if (compact.service !== null) content.append(serviceIcon(doc, compact.service));
    if (full) {
      if (compact.spinner) content.append(el(doc, "span", "spinner"));
      content.append(el(doc, "span", "word", compact.word));
      if (compact.more > 0) content.append(el(doc, "span", "more", `+${compact.more}`));
    } else {
      // Folded: just the icon and a dot in the word's colour. The word stays for a screen reader.
      const dot = el(doc, "span", "dot");
      dot.setAttribute("aria-label", compact.word);
      content.append(dot);
    }
  }
  notch.append(content);
  // M39d: a click OPENS, it never closes. Resting the pointer here already opened the list
  // (hover), so a click that toggled would close the list the person had just reached, the
  // moment they clicked out of habit. Leaving the notch, a click outside, Esc or the hotkey close.
  notch.addEventListener("click", () => {
    if (!view.expanded) handlers.onExpand(true);
  });
  return notch;
}

function drawRow(doc: Document, item: PillView["items"][number], handlers: PillHandlers): HTMLElement {
  const row = el(doc, "div", `row state-${item.state}`);
  row.dataset["job"] = item.id;
  row.append(serviceIcon(doc, item.service));
  const text = el(doc, "div", "row-text");
  text.append(el(doc, "div", "title", item.title));
  if (item.detail.length > 0) text.append(el(doc, "div", "detail", item.detail));
  row.append(text);

  // The row's button, and the × it reveals when pointed at (M39d). A running row has no button:
  // its spinner, and the × beside it.
  const actions = el(doc, "div", "row-actions");
  const primary = item.actions.find((action) => PRIMARY.includes(action));
  const close = item.actions.find((action) => CLOSE.includes(action));
  if (primary !== undefined) {
    const button = el(doc, "button", `action action-${primary}`, ACTION_LABEL[primary]);
    button.type = "button";
    button.addEventListener("click", () => handlers.onAction(item.id, primary));
    actions.append(button);
  } else if (item.state === "running" || item.state === "queued") {
    actions.append(el(doc, "span", "spinner"));
  }
  if (close !== undefined) {
    const x = el(doc, "button", `x action-${close}`, "×");
    x.type = "button";
    x.setAttribute("aria-label", ACTION_LABEL[close]);
    x.title = ACTION_LABEL[close];
    x.addEventListener("click", () => handlers.onAction(item.id, close));
    actions.append(x);
  }
  row.append(actions);
  return row;
}

// The chime's bell, in the list's header (M39d). Crossed out when muted.
function bell(doc: Document, muted: boolean): SVGElement {
  const icon = svg(doc, "svg", { width: "15", height: "15", viewBox: "0 0 24 24", "aria-hidden": "true" });
  const stroke = { fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round", "stroke-linejoin": "round" };
  icon.append(
    svg(doc, "path", { d: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z", ...stroke }),
    svg(doc, "path", { d: "M10 20a2 2 0 0 0 4 0", ...stroke }),
  );
  if (muted) icon.append(svg(doc, "path", { d: "M4 4l16 16", ...stroke }));
  return icon;
}

export function renderPill(root: HTMLElement, view: PillView, handlers: PillHandlers): void {
  const doc = root.ownerDocument;
  root.replaceChildren();
  root.className = `pill mode-${view.mode}${view.pulse ? " pulse" : ""}${view.expanded ? " expanded" : ""}`;
  if (view.mode === "hidden") return;

  root.append(drawCompact(doc, view, handlers));
  if (!view.expanded) return;

  const list = el(doc, "div", "list");
  // The list's own row: "Clear all" at the top-left (when main offers it), the bell at the right.
  // Pinned to the top of the list by the stylesheet, so both stay reachable however far the rows
  // are scrolled.
  const header = el(doc, "div", "header");
  if (view.dismissAll === true) {
    const all = el(doc, "button", "dismiss-all", DISMISS_ALL_LABEL);
    all.type = "button";
    all.addEventListener("click", () => handlers.onDismissAll());
    header.append(all);
  } else {
    header.append(el(doc, "span", "heading", "Background jobs"));
  }
  const mute = el(doc, "button", "mute");
  mute.type = "button";
  mute.setAttribute("aria-pressed", String(view.muted));
  mute.setAttribute("aria-label", view.muted ? "Chime off" : "Chime on");
  mute.title = view.muted ? "The needs-you chime is muted" : "Mute the needs-you chime";
  mute.append(bell(doc, view.muted));
  mute.addEventListener("click", () => handlers.onMute(!view.muted));
  header.append(mute);
  list.append(header);

  if (typeof view.notice === "string" && view.notice.length > 0) {
    list.append(el(doc, "div", "notice", view.notice));
  }
  for (const item of view.items) list.append(drawRow(doc, item, handlers));
  root.append(list);
}
