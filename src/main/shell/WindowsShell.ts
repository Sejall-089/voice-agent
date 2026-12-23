import {
  BrowserWindow,
  clipboard,
  globalShortcut,
  ipcMain,
  shell as electronShell,
} from "electron";
import type { AudioClip } from "../../core/types.ts";
import {
  BUILT_IN_CATALOG,
  createAppLauncher,
  spawnDetached,
  type AppLauncher,
} from "./appLaunch.ts";
import { pressesFor } from "../../core/media.ts";
import { ScreenshotSlot, startScreenshot, type Screenshot } from "../../core/screen/screenshot.ts";
import { mayOpenResultLink, type ResultSource } from "../../core/resultLinks.ts";
import type { InputInjector } from "./InputInjector.ts";
import { virtualKeyFor } from "./mediaKeys.ts";
import { approveLabel } from "./confirmLabel.ts";
import { ConfirmBroker } from "./ConfirmBroker.ts";
import type { ConfirmPresenter } from "../confirm/ConfirmWindow.ts";
import { confirmView, workingLine } from "../../core/notch/confirm.ts";
import { playbackLimitMs } from "./playbackLimit.ts";
import { CONFIRM_WAITING } from "../instructionHotkey.ts";
import type { CapturedContext, ConfirmOptions, LocalAction, OSShell } from "./OSShell.ts";
import type { SpeechShell } from "./SpeechShell.ts";
import type { VoiceShell, VoiceState } from "./VoiceShell.ts";
import { ANSWER, buttonFor, fileChoiceOf, RESULT_HOLD_MS, resultHoldMs, vouchedSources, type NotchEcho, type ResultLook } from "../../core/notch/look.ts";
import type { StepsView } from "../../core/notch/steps.ts";
import type { CueEvent } from "../../core/screen/pointingCue.ts";
import { foldAfterMs, type DictationView } from "../../core/notch/dictation.ts";

// What this shell needs from the speech queue — declared here rather than importing
// SpeechSession so the dependency runs one way: the session depends on the shell (it plays
// through it), and the shell only knows this much about the session.
export interface Speaker {
  // `shown`: the written text `text` came from, for the caption only (M37 finding 3).
  speak(text: string, shown?: string): void;
  stop(): void;
  isSpeaking(): boolean;
}

// How long to wait for the renderer to answer a voice request before giving up. Without
// this a crashed renderer would leave VoiceSession stuck in "transcribing" forever, and
// the hotkey dead.
//
// A bound on a REPLY ("the microphone is on", "here is the audio"), and only that. It is NOT
// how long a spoken clip may play: that wait lasts as long as the clip does, and has its own
// limit computed from the clip (playbackLimit.ts). Reusing this one there is what cut every
// utterance longer than 15 s short (M24).
const RENDERER_REPLY_TIMEOUT_MS = 15_000;
// M42b. Shown after the notch's page crashed while it was listening or being typed into: what was said
// or typed went with it, so the one thing to do is ask again. Any other crash says nothing.
export const PAGE_LOST_INPUT = "Something went wrong and I lost that. Please say or type it again.";
// M41c. A streamed frame is about 85 ms (4096 samples at 48 kHz, 1366 at 16 kHz); the tail at the
// stop is shorter. One second of 16 kHz is far past either.
const MAX_VOICE_CHUNK_SAMPLES = 16_000;

// How long a result stays on screen when the bar was never focused (the voice path shows
// it with showInactive, so the usual blur-to-hide never fires). A result's own hold is
// resultHoldMs (core/notch/look.ts): longer for an update offer (M42 F1).
const AUTO_HIDE_MS = RESULT_HOLD_MS;
// M37b. While the voice is still speaking when that time is up, how often to look again.
const AUTO_HIDE_SPEECH_POLL_MS = 500;

// How long a question (`askUser`) waits for an answer before cancelling itself. A question does
// not go away when the user clicks elsewhere, so without a ceiling a forgotten one would hold
// its planner run — and both hotkeys — for ever. Counted from when it was asked.
const ASK_TIMEOUT_MS = 60_000;

// Windows implementation of the OSShell contract, plus the VoiceShell contract (M7).
export class WindowsShell implements OSShell, VoiceShell, SpeechShell {
  // What voice is doing right now. Tracked as the STATE rather than one "busy" boolean
  // because two different questions hang off it and they have different answers in the
  // "stopped" case — see the two getters below.
  private voiceState: VoiceState = "idle";
  private autoHideTimer: ReturnType<typeof setTimeout> | null = null;
  // The single in-flight showInput(), if any. Held on the instance rather than captured by
  // per-call IPC listeners: listeners registered inside showInput() could only ever be
  // removed by a submit or an Escape, so any OTHER way of hiding the bar (a blur, an
  // auto-hide) stranded them. One stranded listener = one extra planner run, and therefore
  // one extra LLM call, on the next submit. Measured at 6 concurrent runs from a single
  // keystroke. With one resolver on the instance the leak cannot be expressed.
  private pendingInput: ((text: string) => void) | null = null;
  // Fired when the bar goes away without a submit (Escape, blur, auto-hide) so voice can
  // discard its recording instead of transcribing something the user walked away from.
  private onDismiss: (() => void) | null = null;
  // M38 F3: a typed instruction sent from the open island with nothing waiting for it (the
  // capture the hotkey opened was already used). main.ts routes it to `createOnIslandInstruction`.
  private islandSubmit: ((text: string) => void) | null = null;
  // M38 F6. Puts the island where it belongs (main.ts: IslandPlacement.reposition), called before
  // every show of a hidden bar. Null in tests that do not attach it.
  private placeBeforeShow: (() => void) | null = null;
  // Whether the global Escape shortcut is currently ours. Scoped to exactly the window's
  // visible lifetime (below) — Escape is not stolen system-wide the rest of the time.
  private escapeRegistered = false;
  // Whether the global Enter ("Return") shortcut is currently ours — DictationSession's stop
  // key (M12.1). Scoped to exactly one dictation session's recording, via armStopKey/
  // disarmStopKey below, NOT to window visibility like Escape: the window can be visible for
  // other reasons (the instruction bar, caution-tool narration) where Enter must behave
  // completely normally for whatever app has real OS focus.
  private stopKeyRegistered = false;
  // The speech queue (M14), or null on an install with no synthesizer configured. Held rather
  // than constructed here because it needs this shell to play through.
  private speech: Speaker | null = null;
  // The clip main is waiting on, if any (M24). Each `play()` numbers its clip, and the renderer
  // names that number when it reports the end — so a report that arrives late, for a clip main
  // has already stopped waiting for, can never end the wait for the clip playing now.
  private playbackSeq = 0;
  private playbackWait: { id: number; end: (why: string | null) => void } | null = null;
  // How to open an installed app (M18). Unlike `speech` and `dismissPointer` this is NOT
  // nullable and does NOT default to doing nothing: the built-in catalog needs no
  // configuration to work (three of its four entries ship with Windows), so an install where
  // main.ts never called `attachApps` can still open Notepad. `attachApps` exists only to
  // widen this with the user's own APPS_EXTRA entries, which is composition's business because
  // it reads `.env` — and a shell that silently refused everything until wired would be a
  // capability that fails by appearing broken.
  private apps: AppLauncher = createAppLauncher(BUILT_IN_CATALOG, {
    spawn: spawnDetached,
    openExternal: (uri: string) => electronShell.openExternal(uri),
  });
  // The synthetic-input host (M18), or null until main.ts hands one over. THE SAME INSTANCE
  // DictationSession gets — one PowerShell host for the whole app, not one per feature, since
  // starting a second would mean a second ~500ms Add-Type compile and a second process to
  // dispose. Nullable rather than self-constructed for exactly that reason: the shell must not
  // own a thing another part of the app also needs.
  private input: InputInjector | null = null;
  // How to take the pointing marker away (M15), or null on an install with vision off. Held as a
  // bare callback rather than the whole ScreenSurface because this is the only thing the shell
  // has any business doing to it — the shell does not capture and does not point, it only knows
  // that "never mind" should mean never mind for everything on screen at once.
  private dismissPointer: (() => void) | null = null;
  // M39f. Where an answer shown and each sentence said are reported, so a marker waiting to fly
  // can go (core/screen/pointingCue.ts). Null with pointing off.
  private pointerCue: ((event: CueEvent) => void) | null = null;
  // What Escape does to the job that has the bar (M25), once main.ts has built the jobs. The
  // shell never learns what a job is — it only knows that Escape should mean never mind.
  private escapeJob: (() => void) | null = null;
  // And what focus leaving a visible bar does to it (M25, an outside click).
  private focusLeft: (() => void) | null = null;
  private snapshotTarget: (() => Promise<void>) | null = null;
  // M36. The screenshot started at the hotkey, until the instruction takes it; and how to take
  // one, with whether the setting allows it. Unset means no capture, ever.
  private readonly screenshots = new ScreenshotSlot();
  private screenCapture: { enabled: () => boolean; capture: () => Promise<Screenshot | null> } | null = null;
  // Every confirm dialog, one at a time (M23). Through M22 this was a boolean,
  // `confirmPending`, set around a single dialog — which two jobs' confirms overlapping would
  // have corrupted, the first answer clearing it while the second dialog was still up. The
  // queue owns the fact now, and `confirmPending` below is read from it. A request is
  // presented synchronously when nothing else is showing, so there is still no instant in
  // which a dialog is visible and the guards do not know (M14 §8).
  private readonly confirms = new ConfirmBroker<ConfirmRequest>(
    (request) => this.presentConfirm(request),
    (request) => this.afterConfirm(request),
  );
  // M39e. The app's own confirm window (main/confirm/ConfirmWindow.ts), which replaced
  // `dialog.showMessageBox`. Null until main.ts hands it over; a confirm asked for before then
  // fails as an error, never as a yes or a no.
  private confirmPresenter: ConfirmPresenter | null = null;
  // Something was delivered to the bar while a detached job's dialog was up and the bar was
  // not on screen. Shown once that dialog is gone.
  private showAfterDetachedDialog = false;
  // Was the bar open AND focused when a detached dialog opened? Recorded once, at the first
  // dialog of a run of queued ones, and acted on when the last of them has closed; null when no
  // detached dialog is outstanding.
  //
  // WHY THIS EXISTS (measured, live finding after M23). The detached dialog hung off the status
  // pill, and when it closed Windows handed the foreground back to the pill, so the bar, which had
  // the keyboard a moment earlier with an instruction half typed in it, never got it back. Since
  // M39e the confirm is owned by the island itself, so Windows activates the island; the bar is
  // still told to put the caret back, which it would otherwise not do (`commandbar:focus`).
  private barFocusedBeforeDialog: boolean | null = null;
  // The status line the bar is showing right now, as far as this shell has told it — set by
  // `narrate`, and forgotten wherever the renderer drops its status (a result, a reset, a new
  // opening of the bar). Read for ONE purpose: to take down CONFIRM_WAITING once nothing is
  // waiting (live finding after M23: it outlived a cancelled detached dialog in an open bar).
  private barStatus: string | null = null;
  // M42b. What the page is drawing that main would have to draw again on a new page, kept as it is sent.
  private thinking = false;
  private confirmWaiting = false;
  // M42b. While the page is being brought back (pageGone to pageBack): what was sent to it meanwhile,
  // in order. Null the rest of the time. A page that has not loaded loses whatever it is sent.
  private heldForPage: [channel: string, args: unknown[]][] | null = null;
  private lostInput = false;
  // The waits for the page's own answers (the recorder), so that a page that went ends them at once.
  private readonly pageWaits = new Set<(error: Error) => void>();
  // The single open question (`askUser`), if any — its resolver, held on the instance for the
  // reason `pendingInput` is: nothing per-call to strand. Non-null IS "a question is waiting",
  // and it is assigned synchronously, so the hotkey guards can never see the bar asking while
  // this still says it is not.
  private pendingAsk: ((answer: string | null) => void) | null = null;
  private askTimer: ReturnType<typeof setTimeout> | null = null;

  // Is a confirm on screen, or queued behind the one that is?
  private get confirmPending(): boolean {
    return this.confirms.isPending();
  }

  constructor(private readonly window: BrowserWindow) {
    // Both listeners are registered ONCE, for the app's lifetime.
    ipcMain.on("commandbar:close", () => this.hide());
    ipcMain.on("commandbar:submit", (_event, text: unknown) => {
      const typed = typeof text === "string" ? text : "";
      // A new instruction (or an answer) starts here: an old "confirmation waiting" is not
      // about it. (A new OPENING of the bar is covered by the renderer's own reset on show.)
      this.clearConfirmWaiting();
      // ONE submit channel, routed by what is open. The two can never both be: a question is
      // refused while a capture is pending, and the instruction hotkey is blocked by a question.
      if (this.pendingAsk !== null) this.endAsk(typed);
      else if (this.pendingInput !== null) this.resolveInput(typed);
      else this.submitFromIsland(typed);
    });

    // A click on a link in the result bar (M21). Registered once, like the two above.
    ipcMain.on("commandbar:open-link", (_event, url: unknown) => {
      void this.openResultLink(url);
    });

    // THE BAR'S OWN WINDOW NEVER NAVIGATES AND NEVER OPENS ANOTHER (M21).
    //
    // This window is the app's UI, with the preload bridge attached. A web page loaded INTO it
    // would have that bridge within reach, and a result is partly text other people wrote. The
    // renderer's link handler prevents the browser's own navigation and asks main instead — and
    // these two refusals are what holds if that handler is ever not the thing that runs: a
    // middle click, a drag, a link someone adds later without one.
    //
    // The one navigation let through is the page reloading ITSELF: same URL, nothing new
    // loaded. That is what the dev server's hot reload does, and blocking it would break
    // development while protecting nothing.
    this.window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    this.window.webContents.on("will-navigate", (event, url) => {
      if (url !== this.window.webContents.getURL()) event.preventDefault();
    });

    // The capture is tied to the WINDOW being hidden, not to our own hide() having been the
    // thing that hid it. That distinction is the whole point: cleanup bound to one method
    // only holds while every path politely goes through that method, and main.ts used to
    // call window.hide() directly. Bound to the window's own events, the invariant survives
    // a direct hide(), a close, and any path nobody has written yet.
    this.window.on("hide", () => this.endCapture());
    this.window.on("closed", () => this.endCapture());
    // M39i: the jobs notch is told (attachHidden).
    this.window.on("hide", () => this.onHidden?.());
    // And the same binding for a question, for the same reason: one nobody can see any more
    // must not stay pending because whatever hid the bar did not go through hide().
    this.window.on("hide", () => this.endAsk(null));
    this.window.on("closed", () => this.endAsk(null));
    // And a clip that can no longer finish (M24). A renderer that crashed or a window that is
    // gone will never report `speech:ended`; waiting out the clip's whole limit would keep the
    // app "speaking" — chime held, next utterance queued — for as long as the clip would have
    // lasted, with nothing playing.
    this.window.on("closed", () => this.endPlaybackWait("the window closed mid-clip"));
    this.window.webContents.on("render-process-gone", (_event, details) =>
      this.endPlaybackWait(`the renderer went away mid-clip (${details.reason})`),
    );

    // A renderer keydown listener for Escape only fires when the bar's own <input> has DOM
    // focus, which requires the WINDOW to have OS focus first. That's routinely false: voice
    // shows the bar via showInactive() ON PURPOSE (dictation is about the app you're already
    // in, so stealing focus would defeat the point), so during the entire time the "Esc to
    // discard" hint is on screen, no keyboard event can ever reach the renderer. Escape is
    // registered as a GLOBAL shortcut instead, bound to "show"/"hide" (not called explicitly
    // at each show()/showInactive() call site) for the same reason endCapture is bound to
    // the window's own events: it holds for every path that shows or hides the window, not
    // just the ones that happen to go through our own methods. No ordering dependency here
    // the way there is for endCapture, so the event binding alone is enough.
    this.window.on("show", () => this.registerEscape());
    this.window.on("hide", () => this.unregisterEscape());
    this.window.on("closed", () => this.unregisterEscape());
  }

  // Every message to the notch's page goes through here (M42b).
  private toPage(channel: string, ...args: unknown[]): void {
    if (this.heldForPage !== null) this.heldForPage.push([channel, args]);
    else this.window.webContents.send(channel, ...args);
  }

  // M42b. THE NOTCH'S PAGE CRASHED, or froze and was stopped (recovery/PageGuard.ts, which is already
  // bringing it back). The work is not in the page, so a run carries on and its answer arrives as it
  // would have. What was in the page is lost: the microphone, a half-typed line, a question's box.
  //   * Listening, typing or asking: ended the way Escape ends it, and said once the page is back.
  //   * Thinking, transcribing, dictating, waiting for an OK: main has what it needs. The notch stays
  //     up and is drawn again in about a tenth of a second.
  //   * An answer, or nothing: put away. The answer is in History.
  pageGone(): void {
    this.heldForPage = [];
    const heard = this.voiceState === "transcribing" || this.voiceState === "inserting";
    this.lostInput =
      this.pendingInput !== null || this.pendingAsk !== null || (this.voiceState !== "idle" && !heard);
    if (this.lostInput || !(this.thinking || heard || this.confirmWaiting)) this.hide();
    // After the hide: a dismissed recording says nothing about the recorder that went with it.
    for (const fail of [...this.pageWaits]) fail(new Error("The recorder stopped."));
  }

  pageBack(): void {
    const held = this.heldForPage;
    if (held === null) return;
    this.heldForPage = null;
    if (this.window.isDestroyed()) return;
    if (this.window.isVisible()) {
      if (this.thinking) this.toPage("commandbar:thinking", true);
      if (this.voiceState !== "idle") this.toPage("voice:state", this.voiceState);
      if (this.confirmWaiting) this.toPage("commandbar:confirm-waiting", true);
      this.toPage("commandbar:opened");
    }
    for (const [channel, args] of held) this.toPage(channel, ...args);
    // Not over a new press that has already begun.
    const busy = this.pendingInput !== null || this.pendingAsk !== null || this.voiceState !== "idle" || this.thinking;
    if (this.lostInput && !busy) this.showResult(PAGE_LOST_INPUT, { kind: "error" });
    this.lostInput = false;
  }

  private registerEscape(): void {
    if (this.escapeRegistered) return;
    // Never while a confirm dialog is up (M19 live fix). The dialog owns Escape as its own
    // Cancel, and `confirm()` releases this hook for exactly that reason — but this method is
    // bound to the window's "show" event, so anything that showed the bar mid-dialog would have
    // quietly taken the key back. `confirm()` re-arms it itself once the answer is in.
    if (this.confirmPending) return;
    this.escapeRegistered = globalShortcut.register("Escape", () => {
      // M25: the running instruction first (cancelled, or sent to the pill), then everything
      // on screen — so nothing it does next can re-show the bar Escape is about to hide.
      this.escapeJob?.();
      this.neverMind();
    });
    if (!this.escapeRegistered) {
      // Rare (something else already owns global Escape) — the renderer's own keydown
      // listener remains as a fallback whenever the bar happens to have focus.
      console.error(
        "[WindowsShell] Failed to register Escape (already in use) — Esc will only " +
          "close the bar while it has focus.",
      );
    }
  }

  // What Escape does — and what a question that has waited too long does to itself, which is
  // why it is a method rather than the shortcut's own body.
  private neverMind(): void {
    // Escape means "never mind" everywhere else in this app, and live use found the only way
    // to interrupt speech was the instruction hotkey — which also opens the bar and the
    // microphone, so "just be quiet" left you with a bar to dismiss afterwards. This gives
    // that gesture a key of its own without changing what the hotkey does.
    this.stopSpeaking();
    // M15: and takes the pointing marker with it. "Never mind" has to mean everything on
    // screen at once, or the gesture that dismisses the bar leaves a highlight floating over
    // another app with no obvious way to be rid of it.
    this.dismissPointer?.();
    this.hide();
  }

  private unregisterEscape(): void {
    if (!this.escapeRegistered) return;
    globalShortcut.unregister("Escape");
    this.escapeRegistered = false;
  }

  // DictationSession's stop key (M12.1): "press Enter to finish" only means anything while a
  // dictation recording is actually live, so this is armed in DictationSession.begin() and
  // disarmed the moment it returns to idle — never left registered the rest of the time,
  // where Enter must reach whatever app has real OS focus like any other keypress.
  //
  // `() => void | Promise<void>` mirrors Tool.narrate/confirmSummary's own widening (M11) —
  // the same "let a nominally-sync slot carry async work" shape, which is what lets
  // MockShell's test double hand back an awaitable promise instead of being unawaitable.
  armStopKey(onStop: () => void | Promise<void>): void {
    if (this.stopKeyRegistered) return;
    this.stopKeyRegistered = globalShortcut.register("Return", () => {
      void onStop();
    });
    if (!this.stopKeyRegistered) {
      // Rare — Enter/Return is not a common global-shortcut target — and there is no in-app
      // fallback: the dictate hotkey itself only ever starts a recording now, so a failed
      // registration here means the ONLY way out of this recording is Escape (cancel) or the
      // 30s cap (releases the mic, still requires Enter to ever type it — so effectively
      // stuck until Enter frees up). Logged loudly for exactly that reason.
      console.error(
        "[WindowsShell] Failed to register Enter for dictation (already in use) — this " +
          "recording can only be cancelled with Esc, not finished.",
      );
    }
  }

  disarmStopKey(): void {
    if (!this.stopKeyRegistered) return;
    globalShortcut.unregister("Return");
    this.stopKeyRegistered = false;
  }

  // Whether a typed-text capture (showInput()) is currently pending — used to widen the
  // dictation hotkey's mutual-exclusion guard (dictate.ts's combineInstructionBusy) beyond
  // "is voice recording" to "is the bar open at all", now that Enter is a trigger both flows
  // can reach for.
  isInputCapturing(): boolean {
    return this.pendingInput !== null;
  }

  // Ends an in-flight capture as a DISMISSAL — no text, and voice throws its recording away.
  // Idempotent, so hide() and the window event can both call it.
  //
  // Guards on voiceState too, not just pendingInput (M12): dictation never calls showInput()
  // — there is no typed-text capture to resolve — so pendingInput is null for the entire
  // life of a dictation session, and this must still fire so DictationSession hears about an
  // Escape/blur/direct hide and discards its recording instead of typing into whatever the
  // user walked away from.
  private endCapture(): void {
    if (this.pendingInput === null && this.voiceState === "idle") return;
    // Dismiss before resolving, so the awaiting caller already sees an abandoned session.
    this.onDismiss?.();
    // Own the busy flag here too, rather than trusting the async abandon() this triggers to
    // reset it in time: hide() below reaches endCapture() via TWO paths on a single call —
    // its own explicit invocation, and the "hide" event that same window.hide() emits a few
    // lines later. The old pendingInput-only guard was self-clearing (resolveInput() nulls
    // it), so the second path always no-op'd. voiceState is not self-clearing the same way
    // unless this method clears it directly, so without this line the second path would see
    // a still-non-idle voiceState and fire this same dismissal a second time.
    this.voiceState = "idle";
    this.resolveInput("");
  }

  // May a BLUR hide the bar? Not while the microphone is live, whisper is running, or
  // dictation is inserting text: the bar is deliberately unfocused in all three cases, and
  // hiding would take the indicator with it.
  private get pinnedAgainstBlur(): boolean {
    return (
      this.voiceState === "recording" ||
      this.voiceState === "transcribing" ||
      this.voiceState === "inserting"
    );
  }

  // Is voice holding something the user has not decided about? Any non-idle state, and
  // "stopped" is the one that matters: the 90s cap has released the microphone but the
  // audio is still sitting there waiting for Enter. A TIMER must never throw that away.
  // Only a deliberate act — Escape, clicking away, typing — may discard it.
  private get hasUnsubmittedAudio(): boolean {
    return this.voiceState !== "idle";
  }

  registerHotkey(combo: string, onTrigger: () => void): boolean {
    const ok = globalShortcut.register(combo, onTrigger);
    if (!ok) {
      console.error(`[WindowsShell] Failed to register hotkey: ${combo} (already in use)`);
    }
    return ok;
  }

  // M42c: the hotkey was changed in the Voice Agent window.
  unregisterHotkey(combo: string): void {
    globalShortcut.unregister(combo);
  }

  // Show + focus the command bar and resolve with the text the renderer submits.
  // Resolves with "" if the user dismisses the bar (Escape) without submitting.
  // `prefill` (M39g, "Ask again"): the box opens holding it. Nothing is run until Enter.
  // `listening` (M41 F1): the microphone opens with it (the caller starts the voice at once), so the
  // page opens as the listening notch, at that size, and never draws the typing one.
  showInput(prefill?: string, options: { listening?: boolean } = {}): Promise<string> {
    this.cancelAutoHide();
    // A capture that never resolved must not outlive this one.
    this.resolveInput("");
    this.showWindow(false);
    this.window.focus();
    if (options.listening === true) this.toPage("commandbar:show", { listening: true });
    else if (prefill === undefined) this.toPage("commandbar:show");
    else this.toPage("commandbar:show", { prefill });
    this.barStatus = null; // the renderer clears its status on show
    this.thinking = false;

    return new Promise<string>((resolve) => {
      this.pendingInput = resolve;
    });
  }

  // M41d. Letting go of a held hotkey: the capture ends as Enter on an empty box ends it — the
  // same `resolveInput("")` the submit channel runs — and only while that capture is pending, no
  // question is up, and its voice is recording or held at the cap. The renderer's own Enter also
  // clears a stale "confirmation waiting", and so does this.
  submitSpoken(): boolean {
    if (this.pendingInput === null || this.pendingAsk !== null) return false;
    if (this.voiceState !== "recording" && this.voiceState !== "stopped") return false;
    this.clearConfirmWaiting();
    this.resolveInput("");
    return true;
  }

  // Ends the in-flight capture, if there is one. Safe to call any number of times.
  private resolveInput(text: string): void {
    const resolve = this.pendingInput;
    this.pendingInput = null;
    resolve?.(text);
  }

  // --- Asking the user a question ---

  // The command bar, reused: the question is shown above the input, and one typed line comes
  // back. See OSShell for what `""` and `null` each mean.
  //
  // TYPED ONLY. The microphone is not opened: voice is wired in by the instruction hotkey, not
  // by the bar, and an answer here is usually a name ("#bugs") that speech would mangle.
  askUser(question: string): Promise<string | null> {
    // IT NEVER TAKES THE BAR FROM SOMETHING ALREADY USING IT. An ordinary planner run does not
    // block either hotkey, so a question can arrive while an instruction is being typed, the
    // microphone is live, or dictation is mid-sentence into another app — and showing the bar
    // then would discard that work, or steal focus from the window being dictated into. So:
    // null, at once, and nothing touched. The caller hears "no answer" and does not proceed.
    if (
      this.confirmPending ||
      this.pendingAsk !== null ||
      this.pendingInput !== null ||
      this.voiceState !== "idle"
    ) {
      return Promise.resolve(null);
    }

    const asking = new Promise<string | null>((resolve) => {
      // Synchronously, before any window call — the executor runs inline.
      this.pendingAsk = resolve;
    });

    this.cancelAutoHide();
    this.showWindow(false);
    this.window.focus();
    this.toPage("commandbar:ask", question);

    // "Treated like Escape": the same path, so a question that times out leaves exactly what a
    // dismissed one does — no bar, no question, null to the caller.
    this.askTimer = setTimeout(() => {
      this.askTimer = null;
      if (this.pendingAsk !== null) this.neverMind();
    }, ASK_TIMEOUT_MS);

    return asking;
  }

  // Is a question open, waiting for a typed answer? Read by both hotkey guards.
  isAskPending(): boolean {
    return this.pendingAsk !== null;
  }

  // Give the waiting question the keyboard back (the instruction hotkey, while one is open).
  // A no-op with no question: this must never be a way to open the bar.
  //
  // `commandbar:focus`, not `commandbar:show` — the renderer resets the input on `show`, and
  // whatever the user had half-typed as their answer has to survive coming back to it.
  focusAsk(): void {
    if (this.pendingAsk === null) return;
    if (!this.window.isVisible()) this.showWindow(false);
    this.window.focus();
    this.toPage("commandbar:focus");
  }

  // The instruction hotkey, while the bar's OWN capture is under way and the bar has lost the
  // keyboard (M36 fix): give it back, and change nothing else. `voiceState` is this shell's own
  // record of the bar's capture, so dictation (which shows the bar inactive on purpose and has
  // its own guard before this one) never reaches here. Never shows a hidden bar, and
  // `commandbar:focus` rather than `:show`, which would reset the bar.
  refocusCapture(): boolean {
    if (this.voiceState === "idle") return false;
    if (!this.window.isVisible() || this.window.isFocused()) return false;
    this.window.focus();
    this.toPage("commandbar:focus");
    return true;
  }

  // Ends the open question, if there is one, with `answer` — a typed line, or null for every
  // way of not answering. Idempotent, so hide() and the window's own events can both call it.
  private endAsk(answer: string | null): void {
    const resolve = this.pendingAsk;
    if (resolve === null) return;
    this.pendingAsk = null;
    if (this.askTimer !== null) {
      clearTimeout(this.askTimer);
      this.askTimer = null;
    }
    // Take the question down in the renderer, whichever way it ended.
    if (!this.window.isDestroyed()) this.toPage("commandbar:ask", null);
    resolve(answer);
  }

  // Blur, handled here rather than in main.ts so the "am I recording?" rule and the
  // dismissal bookkeeping live together.
  handleBlur(): void {
    if (this.pinnedAgainstBlur) return; // unfocused on purpose, must stay visible
    // A question stays up when the user clicks away: they may be going to look up the thing
    // it asked for. Only an answer, Escape or its own timeout ends it.
    if (this.pendingAsk !== null) return;
    // A confirm is up. Since M39e the island STAYS on screen under it, saying "Waiting for your
    // OK", and the confirm window taking the keyboard blurs it: that blur is the confirm opening,
    // not the person leaving, so it must neither hide the island nor detach its job (M25: this
    // guard is what keeps a dialog from counting as an outside click — measured with the message
    // box by scripts/blur-recon.cjs, and the same holds for any window that takes focus).
    if (this.confirmPending) return;
    // M25: focus went to another window while the bar was still on screen — an outside click, or
    // Alt+Tab. A blur caused by the app hiding the bar itself (Escape, the auto-hide, a dismissal)
    // arrives AFTER the hide, with the window already invisible (measured), so it never gets here
    // as visible. With an open capture (the user is typing) there is no job yet. Whatever job is
    // still working gets detached by main's hook; the bar then hides as it always did. Speech is
    // never touched.
    if (this.window.isVisible() && this.pendingInput === null) this.focusLeft?.();
    this.hide();
  }

  // main.ts routes this to VoiceSession.abandon().
  onDismissed(handler: () => void): void {
    this.onDismiss = handler;
  }

  // M38 F3. main.ts routes this to the island's instruction handler (instructionHotkey.ts).
  onIslandSubmit(handler: (text: string) => void): void {
    this.islandSubmit = handler;
  }

  // THE THIRD SUBMIT ROUTE (M38 F3, live box 3.4). The bar took one instruction per hotkey press:
  // `showInput()` arms one capture and the first Enter uses it, so a second instruction typed into
  // the open island went nowhere, silently, since M0. The island is a conversation now: a line
  // typed there with nothing waiting is a new typed instruction, handed to the same guards the
  // hotkey runs.
  //
  // Only a non-empty line, and only into a visible bar: an empty Enter means something only while
  // dictating or answering (both routed above), and a hidden window has no one typing into it.
  private submitFromIsland(typed: string): void {
    if (typed.trim().length === 0) {
      console.log("[WindowsShell] submit ignored - an empty line with nothing waiting for it");
      return;
    }
    if (!this.window.isVisible()) {
      console.log("[WindowsShell] submit ignored - the bar is hidden");
      return;
    }
    this.islandSubmit?.(typed);
  }

  // M39b. What the notch is sent for a result: the text, its look (core/notch/look.ts), and
  // whether the voice is expected to read it, so the notch draws it grey and lights each word as
  // it is said rather than drawing it white and then greying it when the first sentence starts.
  // "Expected" only: a voice that never comes (no synthesizer, a dropped stale utterance) is
  // covered in the page, which lights everything when the voice stops or after a wait.
  private echoOf(text: string, look: ResultLook | undefined): NotchEcho {
    const shown = look ?? ANSWER;
    return { text, look: shown, willSpeak: this.speech !== null, button: buttonFor(shown, this.packaged) };
  }

  // M39b. Whether this is the installed app (main sets it from app.isPackaged): Google Calendar's
  // not-set-up reply gets no button there (core/notch/look.ts setupButton).
  private packaged = false;
  setPackaged(packaged: boolean): void {
    this.packaged = packaged;
  }

  // M43a. The pages the result on screen vouched for. Replaced by every result, so a page a past answer
  // cited can't be opened once another result has taken its place.
  private vouched: readonly ResultSource[] = [];

  // M43c part 2. The words behind the "Choose a file…" button on screen, kept here in main and replaced by every
  // result, so a press can only answer the offer it was drawn with. Gone once the bar hides (hide()).
  private fileChoice: string | null = null;

  // The press: the words, once, and the bar hidden so the open-file dialog is not under it. Null when no
  // offer is on screen (a stale or forged press opens nothing).
  takeFileChoice(): string | null {
    const words = this.fileChoice;
    if (words === null) return null;
    this.hide();
    return words;
  }

  showResult(text: string, look?: ResultLook): void {
    this.vouched = vouchedSources(look);
    this.fileChoice = fileChoiceOf(look);
    // M39f. A marker waiting for its answer may fly now, or waits for the voice to name it.
    this.pointerCue?.({ kind: "result", willSpeak: this.speech !== null });
    // A modal confirm dialog blurs the bar, and the blur handler hides it. Re-show it, or the
    // result of the action the user just approved would land in an invisible window.
    //
    // NOT while a confirm dialog is up (M19 live fix). The text is delivered and the window is
    // left alone: a hidden bar is not shown over a question someone is answering, and
    // `afterConfirm` puts it back if it was taken away.
    if (this.confirmPending) {
      this.toPage("commandbar:echo", this.echoOf(text, look));
      this.barStatus = null; // a result replaces the status line in the renderer
      if (!this.window.isVisible()) {
        this.noteHiddenDelivery();
      } else if (this.confirms.showing()?.detached === true && !this.window.isFocused()) {
        // SOMEONE ELSE'S dialog (M23): a detached job's, which never hid this bar. The result
        // is already on screen in an unfocused bar, and nothing about that dialog closing will
        // ever hide it — so it gets the auto-hide any unfocused result gets.
        this.scheduleAutoHide(resultHoldMs(look));
      }
      return;
    }
    if (!this.window.isVisible()) {
      // showInactive, not show: a voice result must not yank focus out of whatever the user
      // is actually working in. A typed run already owns focus, so nothing changes there.
      this.showWindow(true);
    }
    this.toPage("commandbar:echo", this.echoOf(text, look));
    this.barStatus = null;
    // A never-focused bar (the voice path) gets no blur, so it would sit there forever.
    if (!this.window.isFocused()) {
      this.scheduleAutoHide(resultHoldMs(look));
    }
  }

  // Open a link the user clicked in the result bar — if, checked again HERE, it is one this app
  // is willing to open (core/resultLinks.ts: https, an exact host from the allowlist, no
  // username or password, nothing else). Resolves true only when something was opened.
  //
  // The argument is `unknown` because it arrives over IPC from the renderer, which is the
  // process displaying text other people wrote. It is not trusted to have checked anything.
  // A URL that fails is DROPPED: nothing is opened, nothing is shown, nothing is logged — a
  // rejection that announced itself would be a way to make the app say things.
  //
  // What passes goes through the SAME `openUrl` action a tool uses, so there is one path from
  // this app to the OS's URL handler and its own http(s) check still applies.
  //
  // M43a: or one of the pages the result on screen vouched for (`vouched`, kept here in main).
  async openResultLink(url: unknown): Promise<boolean> {
    if (!mayOpenResultLink(url, this.vouched)) return false;
    const result = await this.executeAction({ kind: "openUrl", payload: url });
    return result.ok;
  }

  // Says what is about to happen (or just happened) BEFORE/without stealing focus. Original
  // use was `caution`-tool narration (M10, via executeAction's "notify"); M12's
  // DictationSession reuses it verbatim — same channel, same reasoning — to name the window
  // it is about to type into ("Dictating into — Untitled - Notepad") rather than adding a
  // parallel status surface for a second narration source.
  narrate(text: string, icon?: "pointing"): void {
    // While a confirm dialog is up a hidden bar stays hidden (M19 live fix). This is the path the
    // instruction hotkey takes to say "there's a confirmation waiting" — and re-showing an
    // always-on-top bar to say so is how the bar once ended up covering the very dialog it was
    // pointing at. (Since M39e the confirm is owned by the island and stays above it; the rule is
    // kept, because a bar that was put away has no reason to come back for this.) The line is
    // still delivered, and it is still spoken.
    // Not re-shown while a dialog is up — and NOT remembered for afterwards either: the line
    // most often delivered here is the hotkey's own "there's a confirmation waiting", which is
    // stale the instant the dialog is answered.
    if (!this.window.isVisible() && !this.confirmPending) this.showWindow(true);
    this.cancelAutoHide();
    // M39i: with an icon the page draws the pointer icon instead of the words (OSShell `notify`).
    if (icon === undefined) this.toPage("commandbar:status", text);
    else this.toPage("commandbar:status", text, icon);
    this.barStatus = text;
  }

  // M39c. Dictation's state, drawn by the notch (core/notch/dictation.ts). Shown inactive, as
  // narrate does: dictation is about the app you are already in, and must not take its focus. A
  // finished dictation folds away by itself (4 s typed or empty, 12 s after a refusal, for "Copy
  // what you said"); any other state keeps the bar up.
  showDictation(view: DictationView): void {
    if (this.window.isDestroyed()) return;
    if (!this.window.isVisible() && !this.confirmPending) this.showWindow(true);
    this.toPage("commandbar:dictation", view);
    const fold = foldAfterMs(view);
    if (fold === null) this.cancelAutoHide();
    else this.scheduleAutoHide(fold);
  }

  // M39c. "Copy what you said": DictationSession calls this only on that click, with the text it
  // held back from a refusal. Resolves once Windows has the text (M42a: since Electron 44 the write
  // is asynchronous, so a caller that did not wait would say "Copied" before anything was).
  copyToClipboard(text: string): Promise<void> {
    return clipboard.writeText(text);
  }

  // Take the "there's a confirmation waiting" line down — and ONLY that line, and only while it
  // is still the one on screen. Anything that has replaced it since (a result, a refusal, a
  // question, another narration) is left alone; so is "Thinking…", which is its own channel.
  // Called when the last queued dialog has closed, and when the bar's text is submitted.
  private clearConfirmWaiting(): void {
    if (this.barStatus !== CONFIRM_WAITING) return;
    this.barStatus = null;
    this.toPage("commandbar:status", null);
  }

  // A RESULT reached a bar that is hidden while a dialog is up. For an ATTACHED dialog that is the
  // M19 behaviour and `afterConfirm` restores the bar exactly as it always has. For a detached
  // one nothing would ever bring the bar back, so it is remembered and shown afterwards.
  private noteHiddenDelivery(): void {
    if (this.confirms.showing()?.detached === true) this.showAfterDetachedDialog = true;
  }

  // --- Jobs (M23) ---

  // M39e. The confirm window every question is asked in. Same shape as attachPointer: the shell is
  // handed it and never learns what a window is.
  attachConfirmPresenter(presenter: ConfirmPresenter): void {
    this.confirmPresenter = presenter;
  }

  // Can the user be handed something that needs their screen right now? Not while a dialog, a
  // question or an instruction capture is open, and not while the microphone is in use.
  isForegroundFree(): boolean {
    return (
      !this.confirmPending &&
      this.pendingAsk === null &&
      this.pendingInput === null &&
      this.voiceState === "idle"
    );
  }

  // The needs-you chime. Its own channel and its own `Audio` element in the renderer — not
  // `speech:play`, whose player stops whatever is playing first and whose one `speech:ended`
  // reply would end an utterance early. Fire-and-forget: nothing waits on a chime.
  playChime(): void {
    if (!this.window.isDestroyed()) this.toPage("chime:play");
  }

  // --- SpeechShell (M14) ---

  // The queue, once main.ts has built one. Set after construction because the session needs
  // THIS shell to play through — the same shape as onDismissed/onTypingStarted.
  attachSpeech(session: Speaker): void {
    this.speech = session;
  }

  // --- Opening apps (M18) ---

  // Replace the built-in catalog with a wider one, once main.ts has read APPS_EXTRA. Same
  // shape as attachSpeech and attachPointer: the shell is handed a built thing and never
  // learns what `.env` is.
  attachApps(launcher: AppLauncher): void {
    this.apps = launcher;
  }

  // --- Media keys (M18) ---

  // The injector to press keys through, once main.ts has built one. Same shape as attachApps
  // and attachSpeech above.
  attachInput(injector: InputInjector): void {
    this.input = injector;
  }

  // --- The pointing marker (M15) ---

  // How to take the marker down, once main.ts has built something that can put one up. Set after
  // construction for the same reason attachSpeech is: the shell is a dependency of the thing it
  // is being handed, not the other way round.
  //
  // M39f: and where to report the cues a waiting marker flies on (an answer shown, a sentence
  // said). The shell only reports them; the pointer decides.
  attachPointer(dismiss: () => void, cue?: (event: CueEvent) => void): void {
    this.dismissPointer = dismiss;
    this.pointerCue = cue ?? null;
  }

  // M39f. The pointer is drawing (true) or has gone (false): the island's answer gets the
  // pointer's blue dot while it is.
  showPointing(on: boolean): void {
    if (this.window.isDestroyed()) return;
    this.toPage("commandbar:pointing", on);
  }

  // M38 F6. main.ts hands in IslandPlacement.reposition.
  attachPlacement(place: () => void): void {
    this.placeBeforeShow = place;
  }

  // EVERY SHOW OF THE BAR GOES THROUGH HERE (M38 F6). A hidden bar is placed first, so where it
  // opens cannot be stale. Measured (scripts/scale-recon.cjs, Sejal, 2026-12-07): a window hidden
  // through a change of display scale grew correctly but kept its OLD position converted to the new
  // scale, about 53 DIP right of centre, and the re-placement main makes on
  // `display-metrics-changed` was lost for it. A window on screen kept that re-placement, so a
  // visible bar is left alone here. Placing at show holds by construction, whatever happened while
  // the bar was hidden; it is the same size the window already has, so nothing is resized while
  // hidden (the island recon's flash).
  private showWindow(inactive: boolean): void {
    const wasHidden = !this.window.isVisible();
    if (wasHidden) this.placeBeforeShow?.();
    if (inactive) this.window.showInactive();
    else this.window.show();
    // M41 F1. The page draws nothing from its reset until it hears this. Sent LAST of this moment's
    // messages (a microtask, after the caller has said what the notch shows), so the first thing
    // drawn is already the new state, at its size.
    if (wasHidden) {
      queueMicrotask(() => {
        // Not if it was hidden again in the same moment: its reset was the last word.
        if (!this.window.isDestroyed() && this.window.isVisible()) this.toPage("commandbar:opened");
      });
    }
    // M39d. The island now covers the jobs notch: an open job list, which hangs below it, folds
    // (M39a change 4). Every show goes through here, so this cannot be missed by a new path.
    if (wasHidden) this.onShown?.();
  }

  // M39d. Called each time the island goes from hidden to shown (main closes the job list).
  private onShown: (() => void) | null = null;
  attachShown(handler: () => void): void {
    this.onShown = handler;
  }

  // M39i. Run whenever the island's window hides, by any path (bound to the window's own "hide"
  // event, as endCapture is): the jobs notch under it may show its full label again.
  private onHidden: (() => void) | null = null;
  attachHidden(handler: () => void): void {
    this.onHidden = handler;
  }

  // M25. Same shape as attachPointer: run on an Escape press — and only then, not when a
  // question times out (that also goes through neverMind) — before the bar is hidden.
  attachEscapeJob(handler: () => void): void {
    this.escapeJob = handler;
  }

  // M36 fix (Sejal's live H5). The gear was clicked. If the bar's own capture is under way, end
  // it the way Escape does: hide() -> endCapture() -> onDismiss (VoiceSession/DictationSession
  // .abandon()), and the pending input resolves to "", so nothing is transcribed or run. Without
  // this a recording bar, pinned against blur, stayed always on top of Settings with the
  // microphone live. Returns the state it ended, or null when there was none and nothing was
  // touched (an idle bar hides on Settings' blur, as it always did).
  leaveCaptureForSettings(): VoiceState | null {
    const state = this.voiceState;
    if (state === "idle") return null;
    this.hide();
    return state;
  }

  // M25. Run when focus leaves the bar for another window while the bar is still on screen —
  // never for a blur the app caused by hiding it, and never while a dialog is up (handleBlur).
  attachFocusLeft(handler: () => void): void {
    this.focusLeft = handler;
  }

  // M16.9. Same shape as attachPointer: the shell is handed the thing to call, and never learns
  // what a UIA host is.
  attachTargetSnapshot(snapshot: () => Promise<void>): void {
    this.snapshotTarget = snapshot;
  }

  // M36. Same shape as attachTargetSnapshot.
  attachScreenCapture(enabled: () => boolean, capture: () => Promise<Screenshot | null>): void {
    this.screenCapture = { enabled, capture };
  }

  // Called by the instruction hotkey after its guards and before the bar opens. Not awaited.
  beginScreenCapture(): void {
    const wired = this.screenCapture;
    startScreenshot(this.screenshots, () => wired !== null && wired.enabled(), () => wired!.capture());
  }

  // The planner's `captureContext` takes it once; a second take, or one with no press behind
  // it, is null.
  takeScreenshot(): Promise<Screenshot | null> {
    return this.screenshots.take();
  }

  // Called by the instruction hotkey BEFORE showInput() steals focus, and AWAITED — see
  // instructionHotkey.ts for why fire-and-forget was wrong.
  snapshotPointTarget(): Promise<void> {
    return this.snapshotTarget?.() ?? Promise.resolve();
  }

  // Called by the hotkey handlers before a new instruction starts, so a marker never outlives
  // the question it answered.
  clearPointer(): void {
    this.dismissPointer?.();
  }

  isSpeaking(): boolean {
    return this.speech?.isSpeaking() ?? false;
  }

  // Everything about to be said is dropped, and what is playing is cut off. Called on either
  // hotkey (main.ts) and, structurally, whenever the microphone opens (below).
  stopSpeaking(): void {
    this.speech?.stop() ?? this.stopPlayback();
  }

  // Resolves when THIS clip is over, as the renderer reports it: finished, cut off by a
  // barge-in, or failed to play. Never rejects: the queue upstream awaits this, and a rejection
  // would strand every utterance behind one bad clip — a failure resolves and is logged instead.
  //
  // How long it waits is the clip's own length plus a grace (playbackLimit.ts), never a fixed
  // bound: `SpeechSession.isSpeaking()` is true for exactly as long as this is pending, and the
  // chime and the queue both trust that to mean "the user is still listening" (M24).
  play(wav: Uint8Array): Promise<void> {
    // A window that is gone can play nothing, and `send` on it would throw.
    if (this.window.isDestroyed()) return Promise.resolve();
    // One clip at a time — the queue awaits each — so a wait still open here has been
    // overtaken. Release it rather than leave it to run out on its own.
    this.endPlaybackWait(null);

    const id = (this.playbackSeq += 1);
    const limit = playbackLimitMs(wav);

    return new Promise<void>((resolve) => {
      let over = false;
      const end = (why: string | null): void => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        ipcMain.removeListener("speech:ended", onEnded);
        if (this.playbackWait?.id === id) this.playbackWait = null;
        if (why !== null) console.error(`[WindowsShell] ${why}`);
        resolve();
      };
      // The renderer reports (id, error?). An `ended` naming another clip is a late report for
      // one main already stopped waiting for, and must not end this one.
      const onEnded = (_event: Electron.IpcMainEvent, endedId: unknown, error: unknown): void => {
        if (endedId !== id) return;
        if (typeof error === "string" && error.length > 0) {
          console.error(`[WindowsShell] playback failed: ${error}`);
        }
        end(null);
      };
      const timer = setTimeout(() => {
        const clip =
          limit.clipMs === null
            ? "a clip of unknown length"
            : `a ${(limit.clipMs / 1000).toFixed(1)} s clip (${limit.basis})`;
        end(
          `playback did not finish or report back within ${(limit.limitMs / 1000).toFixed(1)} s ` +
            `for ${clip}; moving on.`,
        );
      }, limit.limitMs);

      this.playbackWait = { id, end };
      ipcMain.on("speech:ended", onEnded);
      this.toPage("speech:play", wav, id);
    });
  }

  stopPlayback(): void {
    // Fire-and-forget. Stopping the renderer's player resolves the clip's own play(), and that
    // is what reports `speech:ended` for it — so the wait in play() above ends as soon as the
    // sound does, without main having to guess.
    if (!this.window.isDestroyed()) this.toPage("speech:stop");
  }

  private endPlaybackWait(why: string | null): void {
    this.playbackWait?.end(why);
  }

  // --- VoiceShell (M7) ---

  async startRecording(): Promise<void> {
    // THE invariant, enforced at the one chokepoint every path to the microphone passes
    // through rather than at each hotkey — M8's lesson about binding cleanup to the event and
    // not to one code path. Not a UX preference: the instruction hotkey opens the bar AND the
    // microphone in the same moment (spec §4a), so an app still speaking would be transcribed
    // by whisper into the user's own instruction. MockShell mirrors this exactly.
    this.stopSpeaking();
    // And the chime with it (M23), for the same reason: whisper hears what the speaker plays.
    if (!this.window.isDestroyed()) this.toPage("chime:stop");

    this.cancelAutoHide();
    this.voiceState = "recording";
    // showInactive: dictation is about the app you are already in. Stealing focus to show a
    // recording dot would defeat the point of a global hotkey.
    this.showWindow(true);

    const started = this.awaitRenderer<null>("voice:started", (_clip, error) => {
      if (error) throw new Error(error);
      return null;
    });
    this.toPage("voice:start");
    await started;
  }

  async stopRecording(): Promise<AudioClip> {
    const audio = this.awaitRenderer<AudioClip>("voice:audio", (clip, error) => {
      if (error) throw new Error(error);
      if (!isAudioClip(clip)) throw new Error("The recorder returned no audio.");
      return clip;
    });
    this.toPage("voice:stop");
    return audio;
  }

  // Silences the microphone. Deliberately does NOT touch bar visibility — this is called
  // from VoiceSession.abandon() on TWO different triggers that want opposite outcomes:
  // typing (onTypingStarted) must leave the bar open and focused for the rest of the
  // instruction, while a dismissal (onDismissed) wants the bar closed, but that closing
  // already happened in whatever called hide() and produced the dismissal in the first
  // place — hide() is what triggers endCapture() -> onDismiss() -> abandon() -> here, not
  // the other way around. A hide() call in here used to run unconditionally on both paths,
  // which meant typing a single character during a recording closed the whole bar instead
  // of just cancelling the capture.
  async cancelRecording(): Promise<void> {
    this.toPage("voice:cancel");
    this.voiceState = "idle";
    return Promise.resolve();
  }

  showVoiceState(state: VoiceState, detail?: string): void {
    // "Busy" means the microphone is genuinely live, or whisper is running — the two cases
    // where hiding the bar would destroy something in flight. NOT "stopped": there the mic
    // is already released and the audio is just sitting there waiting for a decision, so
    // clicking away should dismiss it like any other bar. Treating stopped as busy pinned
    // the bar on screen with a live capture and no auto-hide, which contradicted the
    // documented rule that clicking away discards everything.
    this.voiceState = state;
    this.toPage("voice:state", state, detail);
    if (state === "idle") {
      // Voice is done, but a planner result is usually seconds away — keep the bar up long
      // enough to show it rather than blinking out between the two.
      this.scheduleAutoHide();
    }
  }

  // The planner is working. Reuses the bar's existing status channel rather than adding a
  // parallel one — the indicator is a general "what is the bar doing" line, and voice was
  // simply its first user. Deliberately NOT part of VoiceState: thinking is not something
  // VoiceSession can ever be doing, and widening its state machine to carry a planner
  // concern would be a lie about the type.
  // M37b. The sentence the voice is saying now, or null when it stops (SpeechSession's
  // `onSpeaking`). Sent whether or not the bar is up: it never shows the bar, and the renderer
  // draws it only beside a result.
  // M39b: with the clip's length, so the notch can light each word as it is said.
  showCaption(text: string | null, clipMs: number | null = null): void {
    // M39f. The sentence being said may be the one naming what a waiting marker points at.
    this.pointerCue?.({ kind: "caption", text, clipMs });
    if (this.window.isDestroyed()) return;
    this.toPage("commandbar:caption", text === null ? null : { text, clipMs });
  }

  // M39b. A chain's steps, as the notch lists them (core/notch/steps.ts). Delivered whether or not
  // the bar is on screen, like a narration; it shows nothing by itself.
  showSteps(view: StepsView | null): void {
    if (this.window.isDestroyed()) return;
    this.toPage("commandbar:steps", view);
  }

  showThinking(on: boolean): void {
    if (on) this.cancelAutoHide(); // don't let the bar vanish mid-run
    this.thinking = on;
    this.toPage("commandbar:thinking", on);
  }

  // The user started typing instead of speaking. main.ts routes this to
  // VoiceSession.abandon(); the shell only carries the signal.
  onTypingStarted(handler: () => void): void {
    ipcMain.on("commandbar:typing", handler);
  }

  // M41c. The recording as it is spoken, from the bar's renderer only: 16 kHz PCM16 frames. A
  // message from any other sender, or anything that is not a bounded Int16Array, is dropped.
  onVoiceChunk(handler: (pcm: Int16Array) => void): void {
    ipcMain.on("voice:chunk", (event, pcm: unknown) => {
      if (event.sender !== this.window.webContents) return;
      if (!(pcm instanceof Int16Array) || pcm.length === 0 || pcm.length > MAX_VOICE_CHUNK_SAMPLES) return;
      handler(pcm);
    });
  }

  // One-shot request/response over IPC, with a timeout so a dead renderer can't hang the
  // voice state machine. `parse` turns the raw reply into the value (or throws).
  private awaitRenderer<T>(
    channel: string,
    parse: (payload: unknown, error?: string) => T,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const over = (): void => {
        clearTimeout(timer);
        ipcMain.removeListener(channel, onReply);
        this.pageWaits.delete(fail);
      };
      const fail = (error: Error): void => {
        over();
        reject(error);
      };
      const timer = setTimeout(() => fail(new Error("The recorder didn't respond.")), RENDERER_REPLY_TIMEOUT_MS);
      this.pageWaits.add(fail);

      const onReply = (_event: Electron.IpcMainEvent, payload: unknown, error?: string): void => {
        over();
        try {
          resolve(parse(payload, error));
        } catch (failure) {
          reject(failure instanceof Error ? failure : new Error(String(failure)));
        }
      };
      ipcMain.once(channel, onReply);
    });
  }

  private scheduleAutoHide(afterMs: number = AUTO_HIDE_MS): void {
    this.cancelAutoHide();
    this.autoHideTimer = setTimeout(() => {
      this.autoHideTimer = null;
      // The one automatic path to hide(), and hide() discards voice's held audio. So it
      // must refuse whenever voice still has something unsubmitted — otherwise a recording
      // the user stopped at the 90s cap could vanish while they were deciding what to do
      // with it, with no action on their part. Nothing here may destroy unreviewed work.
      if (this.hasUnsubmittedAudio) return;
      // Nor a question still waiting: it is unfocused on purpose (see handleBlur), and has its
      // own, longer, deliberate timeout.
      if (this.pendingAsk !== null) return;
      // M37b. Nor while the voice is still saying it: the caption is in this bar, and a long
      // answer outlasts 12 s. Wait for the voice to end, then give the 12 s again.
      if (this.isSpeaking()) {
        this.waitForSpeechThenAutoHide();
        return;
      }
      if (!this.window.isFocused()) this.hide();
    }, afterMs);
  }

  // Checked rather than notified: the voice can end without a caption ever going up (every
  // sentence failed to synthesize), and a bar waiting on a notice that never comes would stay up.
  // Same timer field, so anything that cancels the auto-hide cancels this too.
  private waitForSpeechThenAutoHide(): void {
    this.autoHideTimer = setTimeout(() => {
      this.autoHideTimer = null;
      if (this.isSpeaking()) this.waitForSpeechThenAutoHide();
      else this.scheduleAutoHide();
    }, AUTO_HIDE_SPEECH_POLL_MS);
  }

  private cancelAutoHide(): void {
    if (this.autoHideTimer !== null) {
      clearTimeout(this.autoHideTimer);
      this.autoHideTimer = null;
    }
  }

  // M44e. A task's start has been shown and said: the island steps aside, so the keyboard can go back to her window
  // (core/task/follow.ts). The ordinary hide: a question or a capture still open in it is over, as on Escape.
  stepAsideForTask(): void {
    if (this.window.isVisible()) this.hide();
  }

  private hide(): void {
    this.cancelAutoHide();
    this.fileChoice = null;
    // Explicit, so the ordering is deterministic rather than dependent on when Electron
    // emits "hide". The window event below is the backstop, not the primary path.
    this.endCapture();
    this.endAsk(null);
    this.toPage("commandbar:reset");
    this.barStatus = null;
    this.thinking = false;
    this.window.hide();
  }

  // v0 context capture (spec.md §4): the current clipboard is the "selected text".
  // Workflow is select → copy (Ctrl+C) → hotkey. active-win is deferred (spec §3 optional).
  //
  // M42a: the read is asynchronous since Electron 44 and so can reject. A clipboard that can't be read
  // is an empty one: it must never stop an instruction that may not need it.
  async getContext(): Promise<CapturedContext> {
    const selectedText = (await clipboard.readText().catch(() => "")) || null;
    return { selectedText, activeApp: null, activeWindowTitle: null };
  }

  // The local side effects a tool handler can ask for (spec.md §4). Returns { ok: false }
  // rather than throwing, per the OSShell contract.
  async executeAction(action: LocalAction): Promise<{ ok: boolean; error?: string }> {
    try {
      switch (action.kind) {
        case "openUrl": {
          // The payload originates from LLM output — only ever hand http(s) to the OS.
          const url = new URL(action.payload);
          if (url.protocol !== "http:" && url.protocol !== "https:") {
            return { ok: false, error: `Refusing to open a non-web URL: ${url.protocol}` };
          }
          await electronShell.openExternal(url.toString());
          return { ok: true };
        }
        case "copyToClipboard": {
          await clipboard.writeText(action.payload);
          return { ok: true };
        }
        case "speak": {
          // M14. Handed to the queue, which never blocks: `speak` returns once the utterance is
          // queued, not once it has been heard, so a `caution` tool announces itself and then
          // acts rather than waiting two seconds in between.
          //
          // With no synthesizer configured there is no session, and this is accepted and
          // discarded. "The app cannot speak" is a real, supported state — the same one every
          // install is in when PIPER_EXE_PATH is unset — and a planner run must not fail
          // because the machine is silent, exactly as it does not fail with no microphone.
          this.speech?.speak(action.payload, action.shown);
          // M39b: the notch is drawing the answer grey for the voice to light; this says the voice
          // is coming (useLitWords lights everything when it hears nothing soon after a result).
          if (this.speech !== null && !this.window.isDestroyed()) this.toPage("commandbar:speech-queued");
          return { ok: true };
        }
        case "notify": {
          // Narration for `caution` tools (M10, core/risk.ts): what is about to happen inside
          // another app, said before it happens. This is the action kind the OSShell contract
          // has carried unimplemented since M0 — M10 is the first tool with something to say.
          this.narrate(action.payload, action.icon);
          return { ok: true };
        }
        case "openApp": {
          // M18. The payload is a NAME; the launcher resolves it against the catalog and
          // refuses anything it cannot match, without starting a process.
          //
          // NOTE THAT `spotify:` REACHES `openExternal` WITHOUT PASSING THE http(s) CHECK the
          // `openUrl` case above applies, and that is correct rather than an oversight. That
          // check exists because `openUrl`'s payload ORIGINATES IN LLM OUTPUT, so the protocol
          // is whatever a model wrote. Here the URI comes from a hard-coded table keyed by a
          // name that had to match the catalog exactly, and `APPS_EXTRA` protocol entries are
          // shape-checked and denylisted at parse time (appLaunch.ts). Adding an http(s) guard
          // here would simply break Spotify; moving the catalog's URIs through `openUrl` would
          // be worse, because then there WOULD be a path from model output to a protocol
          // handler. Do not "fix" this by making the two cases symmetric.
          return await this.apps.launch(action.payload);
        }
        case "mediaKey": {
          // No injector means the input host was never wired up. Said out loud rather than
          // reported as success: a volume key that silently does nothing is indistinguishable
          // from a broken app, which is the same reasoning registerHotkey's boolean exists for.
          if (this.input === null) {
            return {
              ok: false,
              error: "I can't press media keys - the input host isn't wired up on this machine.",
            };
          }
          // RESOLVED HERE, NOT TRUSTED FROM THE ACTION. `pressesFor` clamps to 1-15 and forces
          // a single press for every key where a repeat is meaningless or harmful (mute and
          // play/pause are toggles; five `next` presses skip five tracks). The tool applies the
          // same function, so this is defence in depth against an action that arrives with a
          // count no tool would have sent - never a second, disagreeing policy.
          const presses = pressesFor(action.payload, action.count);
          // A short write throws, and the surrounding catch turns that into { ok: false } with
          // the host's own explanation. Never downgraded to a silent success.
          await this.input.pressKey(virtualKeyFor(action.payload), presses);
          return { ok: true };
        }
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // The gate in front of every `dangerous` action (spec.md §5 step 6b). The message it shows is
  // built by the planner from the RESOLVED arguments, so the user approves the concrete action.
  // Is a `dangerous` action sitting on screen waiting for a yes or no? (M14 §8.)
  //
  // The hotkeys read this. Without it, pressing the instruction hotkey mid-dialog starts a
  // SECOND concurrent planner run while the first is still parked at the confirm gate — and
  // `showInput()` calls `window.focus()`, which takes focus off the dialog, and `window.show()`
  // re-registers the global Escape that `confirm()` deliberately released so the dialog's own
  // cancel would work. Found in live testing, exactly as predicted, because the guard that was
  // designed to prevent it never got built.
  isConfirmPending(): boolean {
    return this.confirmPending;
  }

  // M42f. Something the user is in the middle of here: typing, a question, the microphone, a run, a
  // confirm. Finished results don't count.
  isInUse(): boolean {
    return (
      this.confirmPending ||
      this.pendingAsk !== null ||
      this.pendingInput !== null ||
      this.voiceState !== "idle" ||
      this.thinking
    );
  }

  isUp(): boolean {
    return this.window.isVisible();
  }

  // EVERY confirm in the app comes through here and is queued (M23): exactly one dialog is on
  // screen at a time, and the next opens when it is answered.
  confirm(message: string, options?: ConfirmOptions): Promise<boolean> {
    return this.confirms.request({
      message,
      options,
      detached: options?.detached === true,
      barWasVisible: false,
    });
  }

  // Show one dialog. Called by the queue, never directly.
  private async presentConfirm(request: ConfirmRequest): Promise<boolean> {
    // The bar is still visible (and its Escape registration still live) at this point — nothing
    // hides it between submit and the confirm gate. The confirm window has its own Esc (Cancel),
    // so the global hook steps aside for as long as a question is up, or the two would race for
    // the same key. True of a detached dialog too: a bar that is open for typing has the hook armed.
    this.unregisterEscape();

    // No confirm window: an ERROR, never an answer. The run fails and the step is not run.
    const presenter = this.confirmPresenter;
    if (presenter === null) {
      throw new Error("There is no confirmation window to ask with.");
    }

    // WHAT A DETACHED DIALOG DOES NOT DO (M23), and each omission is the point. It belongs to a
    // job the user walked away from and was opened by their click in the jobs notch, at a moment
    // when the bar may be mid-instruction, holding a recording, or showing a question:
    //   - the bar is NOT hidden or changed — `window.hide()` fires the window's own "hide" event,
    //     which ends a capture and a question (see the constructor);
    //   - the island does not say "Waiting for your OK": the question is not its job's;
    //   - speech is NOT stopped when it closes — what is being said belongs to something else.
    if (request.detached) {
      // Where the keyboard is NOW, before the confirm takes it — once, for the first dialog of a
      // run: by the second, the first has already moved focus away. (A click on the jobs notch
      // does not move focus: it cannot be activated, so the bar still has it here.)
      if (this.barFocusedBeforeDialog === null) {
        this.barFocusedBeforeDialog = this.window.isVisible() && this.window.isFocused();
      }
    } else {
      // THE ISLAND STAYS, inactive, and says "Waiting for your OK" (M39e; Part A). Until M39e the
      // bar was hidden here (M19 live fix: an unfocused bar on top covered the message box's
      // buttons). That fix is no longer needed for what it did: the confirm window is OWNED by
      // the island, and an owned window stays above its owner whatever the owner does —
      // measured, 9 of 9 points with the island shown, hidden and raised again
      // (scripts/own-confirm-recon.cjs). Its auto-hide is stopped, so the island does not fold
      // away under a question; its blur is ignored while the question is up (`handleBlur`).
      //
      // What hiding used to end as a side effect is now ended ON PURPOSE (CLAUDE.md, M19: make a
      // property hold where it matters, not by accident): an instruction capture or a question
      // open in the island when its own job's gate fires is over — its "hide" handlers used to do
      // this — so the island shows the waiting line and nothing that can no longer be answered.
      this.endCapture();
      this.endAsk(null);
      request.barWasVisible = this.window.isVisible();
      if (request.barWasVisible) {
        this.cancelAutoHide();
        this.confirmWaiting = true;
        this.toPage("commandbar:confirm-waiting", true);
      }
    }

    // The approve button's word is the tool's own ("Create issue", "Send reply"), or "Send"; the
    // icon comes from the tool's registered name. Neither is anything a model wrote.
    const label = approveLabel(request.options);
    const approved = await presenter.present(confirmView(request.message, label, request.options?.tool ?? null));
    // Between the yes and the result, the island says what is happening ("Sending…"), and only
    // where it said "Waiting for your OK". A no says nothing here: the planner's cancel wording
    // is the result.
    if (approved && !request.detached && request.barWasVisible && this.window.isVisible()) {
      this.narrate(workingLine(label));
    }
    return approved;
  }

  // The dialog is gone — answered, or it threw. Called by the queue on EVERY path out, after
  // it has stopped counting this dialog as pending: a dialog that failed must not leave the
  // hotkeys blocked for ever with nothing on screen to answer, and the Escape hook below can
  // only be re-armed once the dialog no longer owns the key.
  private afterConfirm(request: ConfirmRequest): void {
    if (request.detached) {
      if (request.options?.readAloud === true) this.stopSpeaking();
      if (this.showAfterDetachedDialog) {
        this.showAfterDetachedDialog = false;
        if (!this.window.isVisible()) {
          this.showWindow(true);
          this.scheduleAutoHide();
        }
      }
    } else {
      // The question has been answered, so anything still queued about it is describing a
      // decision the user has already made. Live use heard the app refer to a dialog cancelled
      // five seconds earlier, because a ~5s synthesis had the summary still waiting behind it.
      // Safe to do here and not a moment later: the handler's own result is spoken AFTER this
      // returns, so nothing that matters is dropped.
      this.stopSpeaking();
      // The island is no longer hidden for a question (M39e), so this only acts if something else
      // put it away while the question was up. Put it back if — and only if — it was on screen
      // when the question was asked. showInactive, never show: the answer was given in the
      // dialog, and the bar must not take focus from wherever it went next. An unfocused bar gets
      // no blur to dismiss it, so it is given the same auto-hide a voice result gets; a result
      // arriving a moment later simply restarts that timer.
      if (request.barWasVisible && !this.window.isVisible()) {
        this.showWindow(true);
        this.scheduleAutoHide();
      }
      // "Waiting for your OK" comes down, whichever way it ended (M39e).
      this.confirmWaiting = false;
      if (request.barWasVisible) this.toPage("commandbar:confirm-waiting", false);
    }
    // Re-arm Escape only if the bar is on screen. The "show" event normally does it; this
    // covers a bar that was visible throughout (a detached dialog) or that something else made
    // visible while the dialog was up, when registerEscape() was refusing.
    if (this.window.isVisible()) this.registerEscape();

    // GIVE THE KEYBOARD BACK — only after the LAST queued dialog, only after a detached one, and
    // only if the bar had it when the first of them opened and is still open now. Otherwise
    // nothing is taken: the user was in another app, or the bar was closed, and the app must
    // not pull focus to itself over that. (Windows itself activates the confirm's owner, the
    // island, when the confirm closes, if the island is on screen: a known limit, M39e's
    // checklist. That is the OS's choice and is left alone here.)
    if (!this.confirmPending) {
      // Nothing is waiting any more, so the line that said so comes down — whichever way the
      // last dialog ended. While any dialog is still up (or queued) it stays: it is true.
      this.clearConfirmWaiting();
      const restore =
        request.detached && this.barFocusedBeforeDialog === true && this.window.isVisible();
      this.barFocusedBeforeDialog = null;
      if (restore) {
        this.window.focus();
        // The renderer puts the caret back at the END of what was typed, selecting nothing —
        // the same message the instruction hotkey uses to return to a waiting question.
        this.toPage("commandbar:focus");
      }
    }
  }
}

// One queued confirm. `barWasVisible` is filled in when it is PRESENTED, not when it is asked
// for: a request can wait behind another dialog, and what matters is the bar at its own turn.
interface ConfirmRequest {
  message: string;
  options: ConfirmOptions | undefined;
  detached: boolean;
  barWasVisible: boolean;
}

// The IPC payload crosses a process boundary, so it is validated rather than trusted.
function isAudioClip(value: unknown): value is AudioClip {
  if (typeof value !== "object" || value === null) return false;
  const clip = value as { wav?: unknown; durationMs?: unknown };
  return clip.wav instanceof Uint8Array && typeof clip.durationMs === "number";
}
