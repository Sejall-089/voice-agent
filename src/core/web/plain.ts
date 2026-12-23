// M45f: a web page in a browser WITHOUT the Voice Agent extension, seen through UI Automation only (docs/M45-plan.md, "the
// UI Automation fallback"). The host (src/main/uia/WindowsElements.ts) reports what is in the browser's window; this
// judges it. Measured in Chrome, Brave and Edge on 2026-12-19 (scripts/uia-page-recon.mjs; spec.md §9 M45f).
//
// WHAT UI AUTOMATION CAN SAY of a page: its address (the page's own, not the address bar, which she may be typing in),
// which tab is showing, another site's frame, a link's address, an HTML id, and a password field.
//
// WHAT IT CAN'T: whether a button sends a form, whether a link downloads, and what a field is for unless it is a password.
// So, by her calls (2026-12-23):
//   - an act is confirmed when the control's name or HTML id holds a risky word, as on the other tiers; a harmlessly
//     named button that sends a form is not caught (SECURITY.md says so);
//   - a field is refused by its words ("Card number", id="otp"), and the words can only refuse;
//   - a guest window is worked in as an ordinary one; a private one never is;
//   - no download can be stopped here.
import { OUT_OF_VIEW_WORDS, candidateOf, cleanName, keptElements, outOfViewElements } from "../screen/elements.ts";
import { MAX_OUT_OF_VIEW, canScroll } from "../task/controls.ts";
import type { FindReply, FocusReply } from "../task/act.ts";
import { containsPhrase, idWords, wordsOf } from "../task/riskyNames.ts";
import type { ControlAction, TaskControl, TaskElement, TaskWindow } from "../task/types.ts";
import type { TargetKind } from "../task/targets.ts";
import type { NativeRect } from "../types.ts";
import { isBlankTab, judgePage, type PageRefusal } from "./pages.ts";
import { webRiskyWordIn } from "./risk.ts";
import { MAX_IN_VIEW, scores } from "./webControls.ts";
import type { PlainFacts, RefusedField } from "./types.ts";

// --- What the host reports ---

export interface SeenPage {
  // UI Automation's id of the page's document: another one after any navigation.
  id: string;
  address: string | null;
  title: string;
  rect: NativeRect;
}

// One look at a browser's window.
export interface BrowserLook {
  foreground: number;
  windowRect: NativeRect;
  // The name of the browser's own frame: "<title> - Google Chrome (Incognito)". Null when there is none.
  name: string | null;
  // The id stays the tab's own while it goes from page to page.
  tabs: readonly { id: string; selected: boolean }[];
  // The documents where a tab's page goes. A dialog's, a side panel's and a bubble's are not among them. Two in a split view.
  pages: readonly SeenPage[];
  // A dialog the page opened is up (alert, confirm).
  asking: boolean;
}

export interface PlainElement extends TaskElement {
  // A link's address, or a button's value. Null for everything else: what a field holds is never reported.
  value: string | null;
  // The frames it is in, outermost first, as places in the read's `frames`.
  frames: readonly number[];
}

export interface PlainRead {
  // Each frame's address, or null when it gave none.
  frames: readonly (string | null)[];
  elements: readonly PlainElement[];
}

export interface PlainFind extends FindReply {
  look: BrowserLook;
  frames: readonly (string | null)[];
  elements: readonly PlainElement[];
}

export interface PlainFocus extends FocusReply {
  look: BrowserLook;
  // The document the focused element is in (the page's, however deep its frames), or null.
  page: string | null;
  frames: readonly (string | null)[];
  element: PlainElement | null;
}

// --- The window and its page ---

// The browsers measured, by process: each one's name as its frame's name ends. Any other browser is "Show me" only.
const PRODUCTS: Readonly<Record<string, string>> = { chrome: "Google Chrome", msedge: "Microsoft Edge", brave: "Brave" };

export function isPlainBrowser(program: string): boolean {
  return Object.hasOwn(PRODUCTS, program.toLowerCase());
}

// An ordinary window's frame is "<title> - <browser>", or with a profile's name after it, and a guest window's ends in
// " (Guest)" (her call, 2026-12-23: worked in as an ordinary one). A private window ends in another "(...)", whatever the
// language (measured with no profile's name; one with it is taken as private all the same); an app's own window has no
// browser's name. The title is the page's to write, so it is the LAST "- <browser>" that counts.
export function judgeFrame(name: string | null, program: string): "ordinary" | "private" | "unknown" {
  const product = PRODUCTS[program.toLowerCase()];
  if (name === null || product === undefined) return "unknown";
  const clean = cleanName(name);
  const mark = ` - ${product}`;
  const at = clean.lastIndexOf(mark);
  if (at === -1) return "unknown";
  const after = clean.slice(at + mark.length);
  // The English word, as measured in Chrome and Edge. In another language it reads as private, which is the safe way.
  if (after === " (Guest)") return "ordinary";
  // Any other bracketed ending is private, after a profile's name too (and a profile named "Work (main)" is taken as one).
  if (/ \(.+\)$/.test(after)) return "private";
  return after === "" || after.startsWith(" - ") ? "ordinary" : "unknown";
}

// "asking" comes first: a page's dialog takes its document out of the tree.
export type SeenTab =
  | { tab: string; page: SeenPage; host: string }
  | { blank: string }
  | "asking"
  | "unclear"
  | "unknown"
  | { refused: PageRefusal };

// The page she is on, or why nothing is done in it. Judged before anything on the page is read.
export function judgeLook(look: BrowserLook, program: string): SeenTab {
  const frame = judgeFrame(look.name, program);
  if (frame === "private") return { refused: "private" };
  if (frame === "unknown") return "unknown";
  if (look.asking) return "asking";
  const tab = showingTab(look);
  const [page, second] = look.pages;
  if (tab === null || page === undefined || second !== undefined || page.address === null) return "unclear";
  // An empty tab, where "go to ... and" is often said: nothing on it is read, and only openSite works.
  if (isBlankTab(page.address)) return { blank: tab };
  const judged = judgePage({ url: page.address, privateWindow: false });
  return "refused" in judged ? judged : { tab, page, host: judged.host };
}

// The tab that is showing, when exactly one says it is.
export function showingTab(look: BrowserLook): string | null {
  const [tab, other] = look.tabs.filter(({ selected }) => selected);
  return tab === undefined || other !== undefined ? null : tab.id;
}

// Is this element the page's own, or another site's? In a frame, it is the page's only when every frame around it has an
// address on the same site as the page.
export function isOwn(element: Pick<PlainElement, "frames">, frames: readonly (string | null)[], address: string): boolean {
  const site = originOf(address);
  const around = element.frames.map((at) => frames[at] ?? null);
  // The <iframe> itself has no address; the document in it has.
  if (around.length > 0 && around[around.length - 1] === null) return false;
  return site !== null && around.every((frame) => frame === null || originOf(frame) === site);
}

export function originOf(address: string): string | null {
  try {
    const { origin, protocol } = new URL(address);
    return protocol === "http:" || protocol === "https:" ? origin : null;
  } catch {
    return null;
  }
}

// --- One control ---

const TEXT_TYPES = ["Edit", "ComboBox", "Spinner", "Document"];

// What a task can do with it here. "Set text" is kept for places that hold text: a check box claims the pattern too. Where
// it can be chosen or turned over, pressing it as well would be the same act by another name.
export function plainActions(element: Pick<TaskElement, "controlType" | "actions">): ControlAction[] {
  const has = (action: ControlAction): boolean => element.actions.includes(action);
  const chosen = has("select") || has("toggle");
  return [
    ...(has("invoke") && !chosen ? (["invoke"] as const) : []),
    ...(["toggle", "expand", "select"] as const).filter(has),
    ...(has("value") && TEXT_TYPES.includes(element.controlType) ? (["value"] as const) : []),
  ];
}

// The words that say what a field is for, in its name or its HTML id. UI Automation knows only `type=password`.
const FIELD_WORDS: readonly (readonly [RefusedField, readonly string[]])[] = [
  ["password", ["password", "passwords", "passcode", "passphrase", "passwd", "pwd", "pin", "pin code"]],
  [
    "card",
    [
      "card number", "cardnumber", "card no", "credit card", "debit card", "card details", "name on card", "cardholder", "card holder",
      "cc number", "ccnumber", "cc num", "cc exp", "cc csc", "cc name", "cvv", "cvv 2", "cvc", "cvc 2", "csc", "security code",
      "card code", "expiry", "expiration", "exp date", "exp month", "exp year", "mm yy", "mm yyyy",
    ],
  ],
  [
    "code",
    [
      "one time", "onetime", "otp", "totp", "2 fa", "mfa", "two factor", "verification code", "verify code", "authentication code",
      "auth code", "access code", "login code", "sms code", "confirmation code", "code from your phone", "authenticator",
    ],
  ],
];
const FIELD_PHRASES = FIELD_WORDS.flatMap(([field, phrases]) => phrases.map((phrase) => ({ field, words: wordsOf(phrase) })));

export function fieldOf(element: Pick<PlainElement, "controlType" | "actions" | "password" | "name" | "automationId" | "value">): RefusedField | null {
  if (element.password) return "password";
  // A file field is a Button with a value ("No file chosen"), and so is a colour's ("0% red 50% green ...").
  if (element.controlType === "Button" && element.actions.includes("value") && element.actions.includes("invoke")) {
    return /^\d+% red\b/.test(element.value ?? "") ? null : "file";
  }
  if (!TEXT_TYPES.includes(element.controlType) || !element.actions.includes("value")) return null;
  // Digits stand apart in an id ("cvv2"), so they do in a name too.
  const texts = [idWords(element.name.toLowerCase()), idWords(element.automationId), wordsOf(element.automationId)];
  return FIELD_PHRASES.find(({ words }) => texts.some((text) => containsPhrase(text, words)))?.field ?? null;
}

export function plainFacts(element: PlainElement): PlainFacts {
  return { field: fieldOf(element), address: element.controlType === "Hyperlink" ? element.value : null };
}

// Is an act on this control confirmed? Only when its name or HTML id holds a risky word (M44's names and the web words);
// setting text never is. Both are found again exactly before the act (judgeFind), so neither can change unseen.
export function isPlainRisky(control: { name: string; automationId: string }, action: ControlAction): boolean {
  if (action === "value") return false;
  return webRiskyWordIn({ name: control.name, facts: { idAttr: control.automationId, nameAttr: "", ariaLabel: "" } }) !== null;
}

// --- One round's list ---

function isTextField(element: PlainElement): boolean {
  return plainActions(element).includes("value") && element.states["readOnly"] === "False" && !element.password;
}

// A larger same-named control hides a nested one only when it can do all the nested one can (core/task/controls.ts, F2).
function hides(outer: PlainElement, inner: PlainElement): boolean {
  const can = plainActions(outer);
  return plainActions(inner).every((action) => can.includes(action)) && fieldOf(outer) === fieldOf(inner);
}

function controlOf(element: PlainElement, number: number, view: NativeRect): TaskControl {
  const { states } = element;
  const actions = plainActions(element);
  const facts = plainFacts(element);
  const toggle = states["toggle"];
  const expand = states["expand"];
  const selected = states["selected"];
  const readOnly = states["readOnly"];
  return {
    ...candidateOf(element, number, view),
    automationId: element.automationId,
    actions,
    ...(toggle === "On" ? { toggled: "on" as const } : toggle === "Off" ? { toggled: "off" as const } : toggle === "Indeterminate" ? { toggled: "mixed" as const } : {}),
    ...(expand === "Collapsed" ? { expanded: false } : expand === "Expanded" || expand === "PartiallyExpanded" ? { expanded: true } : {}),
    ...(selected === "True" ? { selected: true } : selected === "False" ? { selected: false } : {}),
    ...(actions.includes("value") && readOnly === "True" ? { readOnly: true } : actions.includes("value") && readOnly === "False" ? { readOnly: false } : {}),
    password: element.password || facts.field === "password",
    plain: facts,
  };
}

// At most `cap` of them: the ones whose names share her words first, then the page's order, kept in the page's order.
function chosen<E extends PlainElement>(elements: readonly E[], cap: number, wanted: string): E[] {
  if (elements.length <= cap) return [...elements];
  const match = scores(elements, wanted);
  const order = new Map(elements.map((element, at) => [element, at]));
  return [...elements]
    .sort((a, b) => match.get(b)! - match.get(a)! || order.get(a)! - order.get(b)!)
    .slice(0, cap)
    .sort((a, b) => order.get(a)! - order.get(b)!);
}

// The numbered list: the page's own controls in view that a task can act on, and the fields only she fills in, then
// (M45g) the same out of view, which only scrollTo uses. Another site's frames are left out whole. Over a cap, the ones
// whose names share her words are kept first, then the page's order.
export function plainWindow(
  read: PlainRead,
  seen: { tab: string; page: SeenPage; host: string },
  from: { handle: number; target: TargetKind; app: string; windowRect: NativeRect; wanted: string },
): TaskWindow {
  const { page } = seen;
  const address = page.address ?? "";
  const own = read.elements.filter((element) => isOwn(element, read.frames, address));
  const useful = own.filter((element) => plainActions(element).length > 0 || fieldOf(element) !== null);
  const kept = keptElements({ elements: useful, windowRect: page.rect }, isTextField, hides);
  const shown = chosen(kept, MAX_IN_VIEW, from.wanted);
  // M45g. Measured (uia-scroll-recon): a page's rows out of view are marked off screen, with a rectangle above or below
  // the page's, and all offer ScrollItem.
  const away = outOfViewElements({ elements: useful, windowRect: page.rect }, canScroll, hides);
  const where = new Map(away.map(({ element, where }) => [element, where]));
  const awayShown = chosen(away.map(({ element }) => element), MAX_OUT_OF_VIEW, from.wanted);
  const site = originOf(address);
  const otherSite = read.frames.filter((frame) => frame !== null && originOf(frame) !== site);
  return {
    handle: from.handle,
    target: from.target,
    windowRect: from.windowRect,
    app: from.app,
    title: cleanName(page.title),
    controls: [
      ...shown.map((element, at) => controlOf(element, at + 1, page.rect)),
      ...awayShown.map((element, at): TaskControl => ({
        ...controlOf(element, shown.length + at + 1, page.rect),
        position: OUT_OF_VIEW_WORDS[where.get(element)!],
        outOfView: where.get(element)!,
      })),
    ],
    ...(away.length > awayShown.length ? { outOfViewNotListed: away.length - awayShown.length } : {}),
    plain: {
      host: seen.host,
      page: page.id,
      notListed: kept.length - shown.length,
      framesNotRead: otherSite.length,
    },
  };
}
