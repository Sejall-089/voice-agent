import { ElementNotFoundError } from "../errors.ts";
import type {
  ElementSurface,
  FileSelection,
  FrontKind,
  NativeRect,
  PageRead,
  TargetCheck,
  WindowElements,
  WindowProbe,
} from "../types.ts";
import type { FrontAppFacts } from "./frontApp.ts";

// The default `ElementSurface` (M16) — the exact counterpart of `UnavailableScreen`,
// `UnavailableGmail`, `UnavailableNotion` and `UnavailableCalendar`.
//
// A Planner built without a way to read a window's controls gets this, so "pointing isn't turned
// on" is a missing capability that explains itself rather than a null that blows up somewhere
// deeper. In the running app `pointAt` is not even offered to the model when pointing is off
// (see registry.buildRegistry), so this is the second line of defence, not the first.
//
// It throws `ElementNotFoundError("unreadable")` rather than inventing a new error family. That
// is deliberate and it is the honest classification: from the caller's point of view "this build
// has no UIA surface" and "this window's controls could not be read" are the same fact — the
// controls are unreadable — and they want the same thing from the user, which is to click it
// themselves. The MESSAGE is what differs, because only one of them is fixed by a setting.
export class UnavailableElements implements ElementSurface {
  probe(): Promise<WindowProbe> {
    return Promise.reject(unavailable());
  }

  enumerate(): Promise<WindowElements> {
    return Promise.reject(unavailable());
  }

  verifyTarget(): Promise<TargetCheck> {
    return Promise.reject(unavailable());
  }

  // No taskbar to offer: pointAt then refuses exactly as it did before taskbar pointing, with the
  // window read's own sentence above.
  readTaskbar(): Promise<WindowElements | null> {
    return Promise.resolve(null);
  }

  // Nothing to read inside: the box is the control's own (M39i).
  readInner(): Promise<NativeRect | null> {
    return Promise.resolve(null);
  }

  // M43b. Reading the page needs the window reader too (her call, 2026-12-16: page reading is part
  // of Pointing), so it refuses with the same sentence, which names the setting.
  readPage(): Promise<PageRead> {
    return Promise.reject(unavailable());
  }

  selectedFile(): Promise<FileSelection> {
    return Promise.reject(unavailable());
  }

  frontKind(): Promise<FrontKind> {
    return Promise.reject(unavailable());
  }

  // M44 F8. No window reader, no name: the planner is told nothing, as before.
  frontApp(): Promise<FrontAppFacts | null> {
    return Promise.resolve(null);
  }

  fileAt(): Promise<FileSelection> {
    return Promise.reject(unavailable());
  }
}

function unavailable(): ElementNotFoundError {
  return new ElementNotFoundError(
    "unreadable",
    "I can't read your windows' controls — turn on Pointing in Settings (POINTING_ENABLED=1 in .env from source) and restart me.",
  );
}
