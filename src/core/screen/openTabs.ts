// M45 F13. In a browser, the pages she has open are listed beside its buttons, each by its page's title: "Settings - …" is
// an open tab, and was pointed at for "Brave's settings". So the model is told which entries are open tabs.
//
// UI Automation calls both a browser's tab and a tab inside a page `TabItem`. The browser's own strip is along the top edge
// of the window, above its toolbar, so where the tab begins tells them apart. With tabs down the side they stay "TabItem".
import type { NativeRect } from "../types.ts";

export const OPEN_TAB = "open tab";
// Native pixels from the window's top edge: a strip's tabs begin within a few of it at every scale (maximised, the window
// begins a little above the screen), and a page begins below the toolbar, at 80 or more.
const STRIP_TOP = 40;

interface Listed {
  controlType: string;
  rect: NativeRect;
}

export function isOpenTab(control: Listed, windowRect: NativeRect): boolean {
  return control.controlType === "TabItem" && control.rect.y - windowRect.y < STRIP_TOP;
}

// The entry as the model is shown it. Only its type's words change: it is still found, judged and acted on as it was read.
export function asShown<T extends Listed>(control: T, windowRect: NativeRect): T {
  return isOpenTab(control, windowRect) ? { ...control, controlType: OPEN_TAB } : control;
}
