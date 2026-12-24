// M44d, "Do it": the real hands (core/task/act.ts `TaskHands`). Two hosts, no decisions of their own: the UIA host
// reports (FIND, FOCUS) and acts (DOACT), the input host types and presses (TYPETO, COMBO), and every judgement in
// between is core's (`judgeFind`, `judgeFocus`), where a test reaches it. Wired into the task setup in M44e.
//
// The order of an act, each step a host call:
//   1. FIND: every control of the type in the window read this round, the window in front, and its rect;
//   2. judgeFind: exactly one, by name, id and rect; the window in front and unmoved; enabled; the pattern there;
//   3. DOACT: that element, by its place in FIND's report, while FIND's window is still in front (checked again by
//      the host at the moment of acting).
// The text of a set or a typing goes only into the host's pipe, as base64. It is never logged here.
import type { ActOutcome, ActRequest, ActWindow, HostRequest, KeysOutcome, KeysRefusal, TaskHands } from "../../core/task/act.ts";
import { isWhereRead, judgeFind, judgeFocus } from "../../core/task/act.ts";
import { modifierVk, type KeyCombo } from "../../core/task/keys.ts";
import { desktopKeyboard, type Keyboard } from "../../core/task/keyboard.ts";
import { PASTE, placeMatters, stillMeant, type KeyMeant } from "../../core/task/keyRisk.ts";
import type { TaskControl } from "../../core/task/types.ts";
import type { DoActResult, WindowsElements } from "../uia/WindowsElements.ts";
import type { SentResult, WindowsInputInjector } from "../shell/WindowsInputInjector.ts";

type Reader = Pick<WindowsElements, "findForAct" | "doAct" | "focusIn">;
const LOOKS = 4;
const LOOK_AGAIN_MS = 100;

type Typist = Pick<WindowsInputInjector, "typeInto" | "pressCombo">;

// DOACT's answer as an act's outcome. "stale" (no FIND before it, or a place past its list) cannot happen in the
// order above; if it does, it is a failure, never a retry.
export function actOutcomeOf(result: DoActResult): ActOutcome {
  switch (result) {
    case "ok":
    case "late":
    case "unsupported":
    case "disabled":
    case "none":
    case "failed":
    case "not-front":
      return result;
    case "stale":
      return "failed";
  }
}

// The input host's answer as a key outcome: another window in front before anything went is a clean "not-front";
// anything that went only in part, or could not be confirmed, is "partial" (never retried: it may have landed).
// The combo as the injector presses it.
export function virtualKeysOf(combo: KeyCombo): { modifiers: number[]; vk: number; extended: boolean } {
  return { modifiers: combo.modifiers.map(modifierVk), vk: combo.key.vk, extended: combo.key.extended };
}

export function keysOutcomeOf(result: SentResult): KeysOutcome {
  switch (result.kind) {
    case "ok":
      return "ok";
    case "moved":
      return result.sent === 0 ? "not-front" : "partial";
    case "blocked":
      return result.sent === 0 ? "failed" : "partial";
    case "unconfirmed":
      return "partial";
  }
}

export class WindowsTaskHands implements TaskHands {
  constructor(
    private readonly reader: Reader,
    private readonly typist: Typist,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  async act(window: ActWindow, control: TaskControl, request: ActRequest): Promise<ActOutcome> {
    return await this.found(window, control, request);
  }

  // M45g. Found again exactly as for an act, then ScrollItem: into view, nothing pressed.
  async scroll(window: ActWindow, control: TaskControl): Promise<ActOutcome> {
    return await this.found(window, control, { action: "scroll" });
  }

  // M45 R1. A look that fails says nothing about the control, so it rejects.
  async stillThere(window: ActWindow, control: TaskControl): Promise<boolean> {
    return isWhereRead(await this.reader.findForAct(window.handle, control.controlType), { handle: window.handle, windowRect: window.windowRect, control });
  }

  private async found(window: ActWindow, control: TaskControl, request: HostRequest): Promise<ActOutcome> {
    try {
      const found = await this.reader.findForAct(window.handle, control.controlType);
      const judged = judgeFind(found, { handle: window.handle, windowRect: window.windowRect, control, action: request.action });
      if ("refused" in judged) return judged.refused;
      return actOutcomeOf(await this.reader.doAct(judged.index, request));
    } catch {
      return "failed";
    }
  }

  async typeText({ handle }: ActWindow, text: string): Promise<KeysOutcome> {
    try {
      const focus = judgeFocus(await this.reader.focusIn(handle), handle);
      if (focus !== "ok") return focus;
      return keysOutcomeOf(await this.typist.typeInto(handle, text));
    } catch {
      return "failed";
    }
  }

  async keyboardAt({ handle }: ActWindow): Promise<Keyboard | null> {
    try {
      return desktopKeyboard(await this.reader.focusIn(handle), handle);
    } catch {
      return null;
    }
  }

  async pressKeys({ handle }: ActWindow, combo: KeyCombo, meant: KeyMeant): Promise<KeysOutcome> {
    try {
      if (placeMatters(combo)) {
        const refused = await this.keyRefused(handle, combo, meant);
        if (refused !== null) return refused;
      } else if (meant.confirmed) {
        await this.questionGone(handle);
      }
      return keysOutcomeOf(await this.typist.pressCombo(handle, virtualKeysOf(combo)));
    } catch {
      return "failed";
    }
  }
  // Dialogs D2. As the question closes, no window is in front for a moment. The injector checks which one is, just before the key.
  private async questionGone(handle: number): Promise<void> {
    for (let look = 1; look < LOOKS && (await this.reader.focusIn(handle)).foreground === 0; look += 1) await this.sleep(LOOK_AGAIN_MS);
  }
  // Where the keyboard is, asked again just before the press. After her yes, the window is given a moment to put the keyboard
  // back where it was: the question took it.
  private async keyRefused(handle: number, combo: KeyCombo, meant: KeyMeant): Promise<KeysRefusal | null> {
    for (let look = 1; ; look += 1) {
      const reply = await this.reader.focusIn(handle);
      if (reply.foreground === 0 && look < LOOKS) {
        await this.sleep(LOOK_AGAIN_MS);
        continue;
      }
      if (reply.foreground !== handle) return "not-front";
      const now = desktopKeyboard(reply, handle);
      if (combo.label === PASTE) {
        const focus = judgeFocus(reply, handle);
        return focus === "ok" ? (now?.field ?? null) : focus;
      }
      if (stillMeant(combo, now, meant)) return null;
      if (!meant.confirmed || look === LOOKS) return "unconfirmed";
      await this.sleep(LOOK_AGAIN_MS);
    }
  }
}
