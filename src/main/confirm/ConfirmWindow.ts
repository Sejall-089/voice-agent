import { randomUUID } from "node:crypto";
import { confirmBounds, CONFIRM_MIN_HEIGHT, CONFIRM_WIDTH, type ConfirmView } from "../../core/notch/confirm.ts";
import { keepOutOfCaptures } from "../contentProtection.ts";
import type { Rect } from "../../core/jobs/pill.ts";

// M39e. The app's own confirm window, in place of `dialog.showMessageBox` (docs/M39-plan.md).
//
// NO ELECTRON IMPORT, as PillWindow: main.ts hands in a factory, so every rule below — which
// options the window has, when it is shown, which message counts as the answer, and what every
// way of it going wrong counts as — is asserted in a test against a fake window.
//
// THE GATE'S RULES, AND WHY EACH IS HERE RATHER THAN IN THE PAGE:
//   - The answer is TRUE only when the page of THIS request's window sends `true` with THIS
//     request's nonce, once. Anything else — another window's message, a stale nonce, a second
//     answer, a value that is not a boolean — is ignored. The page cannot approve anything but
//     the one question it was given.
//   - A person closing the window (Alt+F4, or anything else that closes it) is a No.
//   - The window FAILING is not a No but an error: a page that will not load, a renderer that
//     crashes or hangs, or one that never says it is ready inside READY_TIMEOUT_MS rejects, so
//     the run fails as a failure ("something went wrong") and is never reported as a cancel the
//     person did not make. Either way, nothing is approved: the only path to `true` is the button.
//   - A new window for every question: no previous question's picture can show (taskbar finding
//     1.1), and nothing from one question survives into the next.
//
// IT IS OWNED BY THE ISLAND (`owner`, passed to `create` as `parent`, here where a test sees it).
// Measured (scripts/own-confirm-recon.cjs,
// M39a): owned by the island it stays in front at 9 of 9 points, with the island shown, hidden or
// raised again; not owned, the island covers it (0 of 9). Every always-on-top window shares one
// band on Windows and the last raised wins, so `raise()` is called after a jobs-notch or pointer
// overlay show while a question is up, and main clears the pointer marker when one opens.
export const CONFIRM_WINDOW_OPTIONS = {
  show: false,
  frame: false,
  transparent: false,
  hasShadow: true,
  resizable: false,
  movable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  // It must take the keyboard: Tab, Enter and Esc are how it is answered without a mouse.
  focusable: true,
  skipTaskbar: true,
  alwaysOnTop: true,
  width: CONFIRM_WIDTH,
  height: CONFIRM_MIN_HEIGHT,
} as const;

export type ConfirmWindowOptions = typeof CONFIRM_WINDOW_OPTIONS;

// How long the page has, from the window being made, to say it has drawn the question. Past it,
// the question fails as an error, and the window goes: a gate nobody can see must not hold the
// hotkeys for ever (M23: one confirm at a time, so a stuck one blocks every other).
export const READY_TIMEOUT_MS = 5_000;

// What the page is sent: the question, and the nonce its answer must carry back.
export interface ConfirmRequestMessage {
  nonce: string;
  view: ConfirmView;
}

// Just enough of a BrowserWindow, and of its webContents, to be the confirm.
export interface ConfirmBrowserWindow {
  setContentProtection(enable: boolean): void;
  on(event: "show", listener: () => void): unknown;
  on(event: "closed", listener: () => void): unknown;
  on(event: "unresponsive", listener: () => void): unknown;
  setBounds(bounds: Rect): void;
  show(): void;
  focus(): void;
  moveTop(): void;
  isDestroyed(): boolean;
  destroy(): void;
  webContents: {
    send(channel: string, ...args: unknown[]): void;
    on(event: "render-process-gone", listener: () => void): unknown;
    on(event: "did-fail-load", listener: () => void): unknown;
  };
}

export interface ConfirmWindowDeps<W extends ConfirmBrowserWindow, O> {
  // The window that owns every question: the island. Read for each one.
  owner: () => O;
  // Make the window with these options, `parent` included. main.ts adds the preload and the sandbox.
  create: (options: ConfirmWindowOptions & { parent: O }) => W;
  // Load the confirm page. Resolves when it can be sent the question.
  load: (window: W) => Promise<void>;
  // The work area (DIP) of the display under the pointer, read when the window is placed.
  workArea: () => Rect;
  // The window is on screen: main clears the pointer marker (M39a change 3).
  onOpen?: () => void;
  // A fixed line per event, never the question's text (it can quote an email).
  log?: (line: string) => void;
  // Seams for tests; the real ones by default.
  makeNonce?: () => string;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

// What WindowsShell needs of it.
export interface ConfirmPresenter {
  present(view: ConfirmView): Promise<boolean>;
}

interface Open<W> {
  win: W;
  nonce: string;
  shown: boolean;
  timer: unknown;
  resolve: (approved: boolean) => void;
  reject: (error: Error) => void;
}

export class ConfirmWindow<W extends ConfirmBrowserWindow = ConfirmBrowserWindow, O = unknown>
  implements ConfirmPresenter
{
  private open: Open<W> | null = null;

  constructor(private readonly deps: ConfirmWindowDeps<W, O>) {}

  // Put one question on screen and wait for its answer. The broker in front of this
  // (ConfirmBroker) means there is never a second; if there were, it is refused, not stacked.
  present(view: ConfirmView): Promise<boolean> {
    if (this.open !== null) {
      return Promise.reject(new Error("A confirmation is already on screen."));
    }
    return new Promise<boolean>((resolve, reject) => {
      const win = this.deps.create({ ...CONFIRM_WINDOW_OPTIONS, parent: this.deps.owner() });
      // Now AND on every show (M36: set only before the first show, Electron 33 loses it). The
      // text it shows is what is about to be sent.
      keepOutOfCaptures(win);
      const nonce = (this.deps.makeNonce ?? randomUUID)();
      const setTimer = this.deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
      const open: Open<W> = {
        win,
        nonce,
        shown: false,
        timer: null,
        resolve,
        reject,
      };
      this.open = open;
      open.timer = setTimer(() => this.fail(open, "it was not ready in time"), READY_TIMEOUT_MS);

      // A person closing it is a No. Everything else that ends it early is a failure.
      win.on("closed", () => this.settle(open, false, "closed"));
      win.on("unresponsive", () => this.fail(open, "its page stopped responding"));
      win.webContents.on("render-process-gone", () => this.fail(open, "its page crashed"));
      win.webContents.on("did-fail-load", () => this.fail(open, "its page did not load"));

      void this.deps.load(win).then(
        () => {
          if (this.open !== open || win.isDestroyed()) return;
          const message: ConfirmRequestMessage = { nonce, view };
          win.webContents.send("confirm:request", message);
        },
        () => this.fail(open, "its page did not load"),
      );
    });
  }

  // The page has drawn the question and measured it. Only now is the window placed and shown, so
  // it never appears empty or at the wrong size. From another window, or with the wrong nonce, it
  // is ignored; a second `ready` changes nothing.
  ready(sender: unknown, nonce: unknown, height: unknown): void {
    const open = this.open;
    if (open === null || open.shown || !this.isFrom(open, sender, nonce)) return;
    open.shown = true;
    (this.deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>)))(open.timer);
    open.timer = null;
    const contentHeight = typeof height === "number" ? height : CONFIRM_MIN_HEIGHT;
    open.win.setBounds(confirmBounds(this.deps.workArea(), contentHeight));
    open.win.show();
    open.win.focus();
    this.deps.log?.("confirm window shown");
    this.deps.onOpen?.();
  }

  // The page's answer. Accepted once, only from this question's window, only with its nonce,
  // only once the window has been shown, and only as a boolean: anything else is ignored and
  // the question stays up.
  answer(sender: unknown, nonce: unknown, approved: unknown): void {
    const open = this.open;
    if (open === null || !open.shown || !this.isFrom(open, sender, nonce)) return;
    if (typeof approved !== "boolean") return;
    this.settle(open, approved, approved ? "approved" : "cancelled");
  }

  // Back in front of every other always-on-top window: called after the jobs notch or the pointer
  // overlay shows while a question is up (M39a change 3).
  raise(): void {
    const open = this.open;
    if (open === null || !open.shown || open.win.isDestroyed()) return;
    open.win.moveTop();
  }

  isOpen(): boolean {
    return this.open !== null;
  }

  // Quitting with a question up: it is a No, the same as closing it.
  dispose(): void {
    if (this.open !== null) this.settle(this.open, false, "closed");
  }

  private isFrom(open: Open<W>, sender: unknown, nonce: unknown): boolean {
    return !open.win.isDestroyed() && sender === open.win.webContents && nonce === open.nonce;
  }

  private settle(open: Open<W>, approved: boolean, how: string): void {
    if (this.open !== open) return;
    this.finish(open);
    this.deps.log?.(`confirm window ${how}`);
    open.resolve(approved);
  }

  private fail(open: Open<W>, why: string): void {
    if (this.open !== open) return;
    this.finish(open);
    this.deps.log?.(`confirm window failed: ${why}`);
    open.reject(new Error(`The confirmation window failed: ${why}. Nothing was approved.`));
  }

  // Forget the question FIRST, so the "closed" that destroying the window fires is a no-op.
  private finish(open: Open<W>): void {
    this.open = null;
    if (open.timer !== null) {
      (this.deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>)))(open.timer);
      open.timer = null;
    }
    if (!open.win.isDestroyed()) open.win.destroy();
  }
}
