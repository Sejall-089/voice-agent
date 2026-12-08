import type { AudioClip, Transcriber } from "../../core/types.ts";
import type { ForegroundWindow, InputInjector } from "./InputInjector.ts";
import type { VoiceShell, VoiceState } from "./VoiceShell.ts";
import type { ResultLook } from "../../core/notch/look.ts";

// M39b: how dictation's endings are drawn until M39c gives dictation its own notch states:
// nothing heard is grey (nothing broke), every other failure red.
const BROKE: ResultLook = { kind: "error" };
const NOTHING: ResultLook = { kind: "cantDo" };

// System-wide dictation (M12): hold nothing, tap a SEPARATE hotkey to start, then press
// ENTER to stop and type the transcript into whatever OS window currently has focus — in ANY
// app, not just this one. Escape cancels, same as everywhere else in this app.
//
//   idle ──begin()──► recording ──finish()──► transcribing ──► inserting ──► idle
//            │              └──cap (30s)──► stopped ──finish()──►┘
//            └──abandon()──► idle (silent, mirrors VoiceSession)
//
// This is now the SAME shape as VoiceSession's begin()/finish()/abandon() (M12 originally
// shipped a same-hotkey TOGGLE instead, rejecting this shape for one reason: the dictation
// window is shown via showInactive() and never takes OS focus, so a renderer <input> keydown
// listener for Enter would never fire — there was nothing to hook it to. That objection
// dissolves once Enter is registered as a GLOBAL shortcut instead (WindowsShell.armStopKey/
// disarmStopKey), exactly the precedent WindowsShell already set for Escape, which has the
// identical focus problem. M12.1 switched to this shape after live use showed the same-hotkey
// toggle was the wrong mental model — people reflexively reach for Enter, the way the
// instruction bar's own M8 flow already works.
//
// THE tradeoff this brings: for as long as a recording is live ("recording" or "stopped"),
// Enter is captured GLOBALLY — it stops dictation and types the transcript instead of
// reaching whatever app has focus for its normal purpose (submitting a form, a newline).
// That is inherent to "Enter finishes it, no matter what has focus" and is the whole point.
//
// Shares WindowsShell's existing voiceState field and showVoiceState/hasUnsubmittedAudio/
// pinnedAgainstBlur plumbing with VoiceSession rather than adding a parallel "busy" concept
// (see VoiceShell.ts's note on "inserting") — the two are mutually exclusive at runtime
// because they share the one microphone (main.ts arbitrates), so one field safely serves
// both machines.
//
// No electron import — same discipline as VoiceSession — so this runs headless under vitest.

const DEFAULT_MAX_RECORDING_MS = 90_000; // Raised from 30s after live use: the original
// value assumed dictation would always be a short phrase, but real use showed people
// dictate genuinely longer thoughts, and 30s cut speech off mid-sentence with no warning
// beforehand. Now matches the instruction bar's own 90s cap — still a SAFETY CEILING for a
// forgotten Enter press, not a target length; the normal ending is still pressing Enter.
const DEFAULT_MIN_CLIP_MS = 300; // shorter than this is a stray keypress, not speech
const WARNING_BEFORE_CAP_MS = 10_000; // how long before the cap to give a heads-up, so a
// long dictation never gets cut off mid-sentence blind — see the note above on why the cap
// was raised to 90s in the first place.
const NOTHING_HEARD = "I didn't catch that — nothing was typed.";

export interface DictationSessionOptions {
  maxRecordingMs?: number;
  minClipMs?: number;
}

// The shell surface dictation needs: the same microphone primitives VoiceShell already
// defines, plus `narrate` (WindowsShell.narrate — the same commandbar:status channel M10
// wired for `caution`-tool narration) to name the window it is about to type into before it
// types into it, plus arm/disarmStopKey (WindowsShell's global Enter registration, scoped to
// exactly one recording's lifetime).
export interface DictationShell extends VoiceShell {
  narrate(text: string): void;
  armStopKey(onStop: () => void | Promise<void>): void;
  disarmStopKey(): void;
}

export class DictationSession {
  private state: VoiceState = "idle";
  private capTimer: ReturnType<typeof setTimeout> | null = null;
  private warningTimer: ReturnType<typeof setTimeout> | null = null;
  // Audio captured by the 30s cap, held until the next tap (or abandon()).
  private heldClip: AudioClip | null = null;
  // Where focus was when recording began — re-checked right before typing, so a focus
  // change while speaking or transcribing refuses rather than typing into the wrong window.
  private target: ForegroundWindow | null = null;

  private readonly maxRecordingMs: number;
  private readonly minClipMs: number;

  constructor(
    private readonly shell: DictationShell,
    private readonly transcriber: Transcriber,
    private readonly injector: InputInjector,
    options: DictationSessionOptions = {},
  ) {
    this.maxRecordingMs = options.maxRecordingMs ?? DEFAULT_MAX_RECORDING_MS;
    this.minClipMs = options.minClipMs ?? DEFAULT_MIN_CLIP_MS;
  }

  getState(): VoiceState {
    return this.state;
  }

  private is(s: VoiceState): boolean {
    return this.state === s;
  }

  // The dictation hotkey. A no-op unless idle — once a recording has started, the ONLY way to
  // stop it is Enter (armStopKey below), not a repeat press of this hotkey.
  async begin(): Promise<void> {
    if (!this.is("idle")) return;

    // Captured BEFORE the microphone opens (which takes a moment), and BEFORE anything is
    // narrated — the whole point is knowing where text will land before you speak, not after.
    try {
      this.target = await this.injector.getForegroundWindow();
    } catch {
      this.target = null;
    }

    this.enter("recording");
    this.shell.armStopKey(() => this.finish());
    this.shell.narrate(
      `Dictating into — ${this.target?.title ?? "the focused window"} — press Enter when done, Esc to cancel.`,
    );
    this.capTimer = setTimeout(
      () => void this.stopAtCap(),
      this.maxRecordingMs,
    );
    const warningDelay = Math.max(
      0,
      this.maxRecordingMs - WARNING_BEFORE_CAP_MS,
    );
    this.warningTimer = setTimeout(() => {
      if (this.is("recording")) {
        this.shell.narrate(
          "10 seconds left — wrap up, or recording will pause automatically.",
        );
      }
    }, warningDelay);

    try {
      await this.shell.startRecording();
    } catch (error) {
      if (this.is("recording")) {
        this.enter("idle");
        this.shell.showResult(`Couldn't start recording: ${messageOf(error)}`, BROKE);
      }
    }
  }

  // Fires on the global Enter press (armed only while recording/stopped). A no-op unless
  // there is something to stop — a stray Enter during transcribing/inserting/idle is silently
  // ignored, mirroring VoiceSession.finish()'s own guard.
  async finish(): Promise<void> {
    if (!this.is("recording") && !this.is("stopped")) return;

    // Claim this session BEFORE the first await, not after — otherwise a second finish() call
    // arriving while this one is mid-flight (Enter firing its global callback twice for one
    // physical press is a real Windows/Electron quirk) passes the guard above too, since
    // neither call has changed the state yet. Both would then race independently through
    // transcription and typing into the same window — exactly the interleaved, duplicated-
    // letters corruption seen live. Moving this up makes the guard-check-and-claim atomic.
    const wasStopped = this.is("stopped");
    this.enter("transcribing");

    const clip = wasStopped ? this.heldClip : await this.stopRecording();
    this.heldClip = null;
    if (!clip) return;

    if (clip.durationMs < this.minClipMs || clip.wav.byteLength === 0) {
      this.giveUp(NOTHING_HEARD, NOTHING);
      return;
    }

    let transcript: string;
    try {
      transcript = await this.transcriber.transcribe(clip);
    } catch (error) {
      this.giveUp(`Couldn't transcribe that: ${messageOf(error)}`);
      return;
    }

    const text = transcript.trim();
    if (text.length === 0) {
      this.giveUp(NOTHING_HEARD, NOTHING);
      return;
    }

    // Re-check focus immediately before typing — the entire capture (speaking, whisper) took
    // real time, and the one thing worse than refusing is typing a paragraph of dictated text
    // into a window the user has since moved on from, with no undo.
    let current: ForegroundWindow | null;
    try {
      current = await this.injector.getForegroundWindow();
    } catch {
      current = null;
    }
    if (!this.focusUnchanged(current)) {
      this.giveUp(
        `Focus moved before I could type that — nothing was typed. You said: "${text}"`,
      );
      return;
    }

    this.enter("inserting");
    try {
      await this.injector.typeText(text);
    } catch (error) {
      this.giveUp(`${messageOf(error)} Nothing was typed. You said: "${text}"`);
      return;
    }

    this.enter("idle", text);
    this.shell.showResult(`Typed: "${text}"`);
  }

  private focusUnchanged(current: ForegroundWindow | null): boolean {
    // No captured target (couldn't read it at begin()) means there is nothing to compare
    // against — refuse rather than guess it is safe to type.
    if (this.target === null || current === null) return false;
    return current.handle === this.target.handle;
  }

  // You hit Escape, clicked away, or the window closed. Silent, like VoiceSession's abandon —
  // an explicit cancel is not an error.
  async abandon(): Promise<void> {
    if (this.is("idle")) return;
    const wasCapturing = this.is("recording");
    this.heldClip = null;
    this.target = null;
    this.enter("idle");
    if (wasCapturing) {
      try {
        await this.shell.cancelRecording();
      } catch {
        // The recording is meant to disappear, and it has.
      }
    }
  }

  // The cap: release the microphone, keep the audio, act on neither. Mirrors VoiceSession's
  // stopAtCap() exactly, for the same reason — holding the mic open is the actual harm;
  // spending whisper CPU (or typing) on a take the user has not asked to finish yet would be
  // worse.
  private async stopAtCap(): Promise<void> {
    if (!this.is("recording")) return;
    const clip = await this.stopRecording();
    if (!clip) return;
    this.heldClip = clip;
    this.enter("stopped");
    // Derived from maxRecordingMs, not a literal — this drifted out of sync with the actual
    // cap once DEFAULT_MAX_RECORDING_MS changed from 30s to 90s and would have kept
    // announcing the old duration regardless of what was actually configured.
    const seconds = Math.round(this.maxRecordingMs / 1000);
    this.shell.narrate(
      `Recording paused at ${seconds}s — press Enter to type it, or Esc to discard.`,
    );
  }

  private async stopRecording(): Promise<AudioClip | null> {
    try {
      return await this.shell.stopRecording();
    } catch (error) {
      this.giveUp(`Couldn't finish recording: ${messageOf(error)}`);
      return null;
    }
  }

  private giveUp(message: string, look: ResultLook = BROKE): void {
    this.enter("idle");
    this.shell.showResult(message, look);
  }

  private enter(state: VoiceState, detail?: string): void {
    if (this.capTimer !== null) {
      clearTimeout(this.capTimer);
      this.capTimer = null;
    }
    if (this.warningTimer !== null) {
      clearTimeout(this.warningTimer);
      this.warningTimer = null;
    }
    this.state = state;
    this.shell.showVoiceState(state, detail);
    // The single centralized disarm point: every exit path (a successful finish(), every
    // giveUp() failure branch, and abandon()) already funnels through enter("idle", …), so
    // this one line covers all of them — no per-call-site disarming needed. armStopKey()
    // itself is idempotent, so there's no matching "arm on entering recording" needed here;
    // begin() arms it once, directly, at the one place a fresh recording actually starts.
    if (state === "idle") {
      this.shell.disarmStopKey();
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
