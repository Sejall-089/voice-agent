// M45b: the numbered list one round shows the model, cut from a page that can hold thousands of controls (W1: her
// largest tab had 3,115).
//
// THE CAPS: 150 in view and 50 out of view (W1), and 20 options of one drop-down. When there are more, code chooses:
// first the controls whose names share words with what she asked, the rarer the word the better ("Open the archive"
// finds one row of 200 by "archive", where "open" is on every row); then the nearest to the view, below before above,
// because pages are read downwards. The list is then shown in the page's own order, and what was left out is counted,
// so the model is never told a page holds less than it does.
import { positionIn } from "../screen/geometry.ts";
import type { TargetKind } from "../task/targets.ts";
import { wordsOf } from "../task/riskyNames.ts";
import type { TaskControl, TaskWindow } from "../task/types.ts";
import type { NativeRect } from "../types.ts";
import type { WebContext, WebElement, WebPage } from "./types.ts";

export const MAX_IN_VIEW = 150;
export const MAX_OUT_OF_VIEW = 50;
export const MAX_OPTIONS = 20;
export const MAX_OUTLINE = 40;

// Too common to say which control is meant.
const COMMON_WORDS = new Set([
  "a", "an", "and", "at", "can", "for", "from", "i", "in", "is", "it", "me", "my", "of", "on", "or", "please", "that",
  "the", "then", "this", "to", "with", "you",
]);

// How well each control's name matches her words: the sum, over the words they share, of one over how many controls
// hold that word.
// M45f: any list of named things (the UI Automation tier ranks its controls the same way).
export function scores<T extends { name: string }>(elements: readonly T[], wanted: string): Map<T, number> {
  const asked = new Set(wordsOf(wanted).filter((word) => !COMMON_WORDS.has(word)));
  const shared = new Map<T, string[]>();
  const holders = new Map<string, number>();
  for (const element of elements) {
    const words = [...new Set(wordsOf(element.name))].filter((word) => asked.has(word));
    shared.set(element, words);
    for (const word of words) holders.set(word, (holders.get(word) ?? 0) + 1);
  }
  return new Map([...shared].map(([element, words]) => [element, words.reduce((sum, word) => sum + 1 / holders.get(word)!, 0)]));
}

function distance(element: WebElement, view: NativeRect): number {
  const y = element.rect.y + element.rect.height / 2;
  switch (element.facts.outOfView) {
    case null:
      return 0;
    case "below":
      return y - view.height;
    // Half as near as the same distance below.
    case "above":
      return -y * 2;
    case "aside":
      return view.height;
  }
}

function choose(from: readonly WebElement[], cap: number, rank: (a: WebElement, b: WebElement) => number): WebElement[] {
  return from.length <= cap ? [...from] : [...from].sort(rank).slice(0, cap);
}

// Role -> the word the model is shown and the `[task]` log line carries. A fixed list, so nothing a page wrote can
// reach the log through a role.
const TYPE_WORDS: Readonly<Record<string, string>> = {
  button: "Button",
  link: "Link",
  menuitem: "MenuItem",
  gridcell: "Cell",
  checkbox: "CheckBox",
  switch: "Switch",
  menuitemcheckbox: "MenuItem",
  radio: "RadioButton",
  tab: "Tab",
  option: "Option",
  menuitemradio: "MenuItem",
  treeitem: "TreeItem",
  textbox: "Edit",
  searchbox: "Edit",
  spinbutton: "Edit",
  combobox: "ComboBox",
  select: "ComboBox",
  slider: "Slider",
  DisclosureTriangle: "Button",
  Date: "DateField",
  DateTime: "DateField",
  InputTime: "TimeField",
  ColorWell: "ColorField",
};

const OUT_OF_VIEW = { above: "out of view, above", below: "out of view, below", aside: "out of view, to the side" } as const;

function controlOf(element: WebElement, number: number, view: NativeRect): TaskControl {
  const { facts } = element;
  return {
    number,
    name: element.name,
    controlType: TYPE_WORDS[element.role] ?? "Control",
    position: facts.outOfView === null ? positionIn(element.rect, view) : OUT_OF_VIEW[facts.outOfView],
    enabled: element.enabled,
    rect: element.rect,
    automationId: facts.idAttr,
    actions: element.actions,
    ...(element.toggled === null ? {} : { toggled: element.toggled }),
    ...(element.expanded === null ? {} : { expanded: element.expanded }),
    ...(element.selected === null ? {} : { selected: element.selected }),
    ...(element.readOnly === null ? {} : { readOnly: element.readOnly }),
    password: facts.field === "password",
    web: facts,
  };
}

// The headings and landmarks worth saying: every heading in view, and the nearest heading and landmark above a listed
// control. Each is placed before the control that follows it.
function outlineFor(context: readonly WebContext[], listed: readonly WebElement[]): { before: number; role: string; name: string }[] {
  const keep = new Set(context.filter((entry) => entry.role === "heading" && entry.inView));
  let at = 0;
  let heading: WebContext | null = null;
  let landmark: WebContext | null = null;
  for (const element of listed) {
    while (at < context.length && context[at]!.order < element.order) {
      const entry = context[at]!;
      if (entry.role === "heading") heading = entry;
      else landmark = entry;
      at += 1;
    }
    if (heading !== null) keep.add(heading);
    if (landmark !== null) keep.add(landmark);
  }
  return context
    .filter((entry) => keep.has(entry))
    .slice(0, MAX_OUTLINE)
    .map((entry) => {
      const next = listed.findIndex((element) => element.order > entry.order);
      return { before: next === -1 ? listed.length + 1 : next + 1, role: entry.role, name: entry.name };
    });
}

// `wanted`: her own words and the goal, which only choose what is listed.
export function webWindow(
  page: WebPage,
  from: { handle: number; target: TargetKind; app: string; windowRect: NativeRect; wanted: string },
): TaskWindow {
  const match = scores(page.elements, from.wanted);
  const rank = (a: WebElement, b: WebElement): number =>
    match.get(b)! - match.get(a)! || distance(a, page.view) - distance(b, page.view) || a.order - b.order;
  const options = page.elements.filter((element) => element.facts.optionOf !== null);
  const others = page.elements.filter((element) => element.facts.optionOf === null);
  const inView = others.filter((element) => element.facts.outOfView === null);
  const outOfView = others.filter((element) => element.facts.outOfView !== null);
  const shown = [...choose(inView, MAX_IN_VIEW, rank), ...choose(outOfView, MAX_OUT_OF_VIEW, rank)];

  // A drop-down's options, right after it: the chosen one, then her words, then the page's order.
  const optionRank = (a: WebElement, b: WebElement): number =>
    Number(b.selected === true) - Number(a.selected === true) || match.get(b)! - match.get(a)! || a.order - b.order;
  const shownOptions = shown.flatMap((select) =>
    choose(
      options.filter(
        ({ facts }) => facts.optionOf === select.facts.backendNodeId && facts.frameId === select.facts.frameId,
      ),
      MAX_OPTIONS,
      optionRank,
    ),
  );

  const listed = [...shown, ...shownOptions].sort((a, b) => a.order - b.order);
  const left = (all: readonly WebElement[]): number => all.filter((element) => !listed.includes(element)).length;
  return {
    handle: from.handle,
    target: from.target,
    windowRect: from.windowRect,
    app: from.app,
    title: page.title,
    controls: listed.map((element, index) => controlOf(element, index + 1, page.view)),
    web: {
      host: page.host,
      loaderId: page.loaderId,
      outline: outlineFor(page.context, listed),
      notListed: { inView: left(inView) + left(options), outOfView: left(outOfView), unnamed: page.unnamed },
      framesNotRead: page.framesNotRead,
    },
  };
}
