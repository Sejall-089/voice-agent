// M39i (live finding F6). The rectangle the pointer's box is drawn around: the word or the icon,
// not the control's padded rectangle.
//
// Live, the box around Notepad's View menu and its Settings button looked bigger than what it
// pointed at. It was drawn TRACE_GAP (3 px) outside UI Automation's rectangle, and that
// rectangle is the whole menu item or button, padding included. Measured first
// (scripts/hug-recon.ps1, her Notepad at 150 %, read-only):
//   - View: a MenuItem of 75x48 px; inside it a TextBlock "View" of 45x28. UIA has the word's
//     own rectangle, but the app's enumerate asks for CONTROL elements only and the TextBlock is
//     not one, so it never arrived. `readInner` now reads it for the chosen control alone.
//   - Settings: a Button of 45x48 with NO children. Its gear glyph (16 DIP, 24 px at 150 %) is
//     not exposed, so its size can only be estimated: a centred square of ICON_SHARE of the
//     smaller side (45 x 0.55 = 25 px, the glyph's 24).
// So, in order:
//   1. what is inside the control (its text and images), when that is a real part of it;
//   2. for a small, square-ish button-like control with nothing inside, the centred square;
//   3. otherwise the control's own rectangle, as before (a large control, a long thin one, a
//      Group, a Document: there is nothing to say its content is smaller).
// The taskbar is not hugged at all: its boxes were watched centred, 14 of 14 (pointAt does not
// call this for it).
//
// Native pixels in and out (the space UIA answers in); `nativePerDip` is the display's scale
// (1.5 at 150 %), used only to size the limits in DIP. Pure: no electron, no UIA.

import type { NativeRect } from "../types.ts";

// The icon square's side, as a share of the control's smaller side.
export const ICON_SHARE = 0.55;
// The icon square is never smaller than a 16 DIP glyph (unless the control itself is).
export const ICON_MIN_DIP = 16;
// Only a control this small (DIP, either side) is hugged as an icon: a large square control is
// more likely a picture or a tile than a glyph in padding.
export const ICON_MAX_DIP = 48;
// How square "square-ish" is: the longer side at most this many times the shorter.
export const ICON_ASPECT = 1.25;
// Only a control at most this tall (DIP) is hugged at all: menu items, buttons, tabs. Anything
// taller is a region, and its children are content, not its label.
export const HUG_MAX_HEIGHT_DIP = 64;
// An inner part smaller than this (native px, either side) is a stray: not hugged to.
export const INNER_MIN_PX = 4;

// The control types a glyph-in-padding button comes as. A Group or a Pane is not one (VS Code's
// activity bar icons are Groups, M16 recon, but a Group is also a whole panel).
const ICON_TYPES: ReadonlySet<string> = new Set(["Button", "MenuItem", "SplitButton", "TabItem", "ListItem", "Hyperlink"]);

export type HugWay = "inner" | "icon" | "control";

export interface Hugged {
  rect: NativeRect;
  // Which rule drew it, for the log (the re-watch's proof).
  way: HugWay;
}

export function hugRect(control: NativeRect, inner: NativeRect | null, controlType: string, nativePerDip: number): Hugged {
  const scale = Number.isFinite(nativePerDip) && nativePerDip > 0 ? nativePerDip : 1;
  if (control.height > HUG_MAX_HEIGHT_DIP * scale) return { rect: control, way: "control" };

  // 1. The inner part, clipped to the control: it must be inside it (a pixel of slack either
  //    side), be a real size, and be smaller than the control (otherwise there is no padding).
  if (inner !== null) {
    const clipped = clip(inner, control);
    if (
      clipped !== null &&
      clipped.width >= INNER_MIN_PX &&
      clipped.height >= INNER_MIN_PX &&
      within(inner, control, 1) &&
      clipped.width * clipped.height < control.width * control.height
    ) {
      return { rect: clipped, way: "inner" };
    }
  }

  // 2. A small square-ish button with nothing inside: the centred glyph.
  const short = Math.min(control.width, control.height);
  const long = Math.max(control.width, control.height);
  if (inner === null && ICON_TYPES.has(controlType) && long <= ICON_ASPECT * short && long <= ICON_MAX_DIP * scale) {
    const side = Math.min(short, Math.max(Math.round(short * ICON_SHARE), Math.round(ICON_MIN_DIP * scale)));
    return {
      rect: {
        x: Math.round(control.x + (control.width - side) / 2),
        y: Math.round(control.y + (control.height - side) / 2),
        width: side,
        height: side,
      },
      way: "icon",
    };
  }

  return { rect: control, way: "control" };
}

function clip(a: NativeRect, b: NativeRect): NativeRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

function within(a: NativeRect, b: NativeRect, slack: number): boolean {
  return (
    a.x >= b.x - slack &&
    a.y >= b.y - slack &&
    a.x + a.width <= b.x + b.width + slack &&
    a.y + a.height <= b.y + b.height + slack
  );
}
