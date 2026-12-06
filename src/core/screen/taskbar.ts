import { buildCandidates, candidateName } from "./elements.ts";
import { positionIn } from "./geometry.ts";
import type { Candidate, DisplayBounds, NativeRect, UiElement, WindowElements } from "../types.ts";

// Taskbar pointing (after M37). Pure: what the taskbar contributes to the list, how its places
// are named, and whether a chosen button is still where it was.
//
// M16 scoped pointing to the foreground window. The taskbar is a separate top-level window
// (Shell_TrayWnd), always on screen whatever is in front, and the recon (scripts/taskbar-recon.ps1,
// 2026-12-06) read it the same way: 31 on-screen controls, each with a name and an exact rect,
// stable from the first read. So it joins the list as a second block, numbered on from the
// window's, and the model still answers with one number.

// The taskbar's pointable buttons, numbered from `firstNumber`.
//
// ONLY BUTTONS WHOLLY ON THE DISPLAY. An auto-hidden taskbar slides off the bottom edge with a
// sliver showing, and its buttons keep their rects out there; pointing at one would draw a marker
// at the very edge of the screen, or off it. The window filter cannot catch this, because the
// buttons ARE inside the taskbar's own rect. Their display is the test.
export function taskbarCandidates(
  taskbar: WindowElements,
  display: DisplayBounds,
  firstNumber: number,
): Candidate[] {
  const visible: WindowElements = {
    ...taskbar,
    elements: taskbar.elements.filter((element) => onDisplay(element.rect, display)),
  };
  return buildCandidates(visible, firstNumber).map((candidate) => ({
    ...candidate,
    position: taskbarPosition(candidate.rect, taskbar.windowRect),
    surface: "taskbar" as const,
  }));
}

// "left end", "middle" or "right end" of the taskbar ("top end" / "bottom end" for one standing
// on its side). Windows 11 centres its icons, so Start is "middle" there, and the clock is at the
// right end. A window's nine-way phrase ("top left") would read oddly for a strip one row high.
export function taskbarPosition(rect: NativeRect, bar: NativeRect): string {
  const phrase = positionIn(rect, bar);
  const vertical = bar.height > bar.width;
  const end = vertical
    ? phrase.startsWith("top")
      ? "top"
      : phrase.startsWith("bottom")
        ? "bottom"
        : null
    : phrase.endsWith("left")
      ? "left"
      : phrase.endsWith("right")
        ? "right"
        : null;
  return end === null ? "middle" : `${end} end`;
}

// Is the chosen button still where it was, on a fresh read of the taskbar?
//
// The taskbar does not move when the user switches apps, so the window's "still in front" check
// does not apply to it. What can change in the ~2 s between the read and the marker is the
// taskbar itself: an app opening or closing shifts every button after it, and an auto-hidden
// taskbar slides away. So the button is found again and its rect must be unchanged.
//
// FOUND BY IDENTITY, NOT BY NAME. The recon's names carry live values that change on their own:
// "Clock 6:15 PM", "Volume Speakers: 88%", "Battery status: 100%". Matching names would refuse
// the clock whenever a minute ticked. The identity is the AutomationId where it names one button
// ("StartButton", "Appid: Brave"), and the first word of the name where the id is shared
// (every tray icon is "SystemTrayIcon": "Clock", "Volume", "Network", "Power").
export function sameButtonStill(
  chosen: Candidate,
  before: WindowElements,
  after: WindowElements | null,
): boolean {
  if (after === null) return false;
  const original = before.elements.find(
    (element) =>
      element.controlType === chosen.controlType &&
      sameRect(element.rect, chosen.rect) &&
      candidateName(element.name) === chosen.name,
  );
  if (original === undefined) return false;
  const key = identity(original, before.elements);
  const now = after.elements.filter(
    (element) => element.controlType === chosen.controlType && identity(element, after.elements) === key,
  );
  return now.length === 1 && sameRect(now[0]!.rect, chosen.rect);
}

function identity(element: UiElement, all: readonly UiElement[]): string {
  const id = element.automationId.trim();
  const shared = all.filter((other) => other.automationId.trim() === id).length > 1;
  if (id.length > 0 && !shared) return `id:${id}`;
  const firstWord = candidateName(element.name).split(" ")[0] ?? "";
  return `name:${firstWord.toLowerCase()}`;
}

function onDisplay(rect: NativeRect, display: DisplayBounds): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= display.nativeX &&
    rect.y >= display.nativeY &&
    rect.x + rect.width <= display.nativeX + display.nativeWidth &&
    rect.y + rect.height <= display.nativeY + display.nativeHeight
  );
}

function sameRect(a: NativeRect, b: NativeRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
