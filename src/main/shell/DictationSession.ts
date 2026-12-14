import type { AudioClip, Transcriber } from "../../core/types.ts";
import type { ForegroundWindow, InputInjector } from "./InputInjector.ts";
import type { VoiceShell, VoiceState } from "./VoiceShell.ts";
import { appNameFromTitle, countWords, type DictationView } from "../../core/notch/dictation.ts";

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

// M41f. The dictation's own Realtime press: opened as the recording starts (after the refusals,
// so a refused dictation never connects), and closed at every ending. Closing clears anything
// streamed and not committed, so Escape mid-dictation leaves nothing on the server's buffer.
export interface DictationPressLink {
  begin(): void;
  close(): void;
}

export interface DictationSessionOptions {
  maxRecordingMs?: number;
  minClipMs?: number;
  realtime?: DictationPressLink;
}

// The shell surface dictation needs: the same microphone primitives VoiceShell already
// defines, plus `showDictation` (M39c: the notch's dictation states, core/notch/dictation.ts,
// which name the window it is about to type into before it types into it), arm/disarmStopKey
// (WindowsShell's global Enter registration, scoped to exactly one recording's lifetime), and
// `copyToClipboard`, used only when the user clicks "Copy what you said" after a refusal.
export interface DictationShell extends VoiceShell {
  showDictation(view: DictationView): void;
  armStopKey(onStop: () => void | Promise<void>): void;
  disarmStopKey(): void;
  copyToClipboard(text: string): Promise<void>;
}

// Logged so a live run shows how each dictation ended. Never the dictated text itself: a log is
// kept, and what someone dictates is theirs.
type Log = (line: string) => void;

export class DictationSession {
  private state: VoiceState = "idle";
  private capTimer: ReturnType<typeof setTimeout> | null = null;
  private warningTimer: ReturnType<typeof setTimeout> | null = null;
  // Audio captured by the 30s cap, held until the next tap (or abandon()).
  private heldClip: AudioClip | null = null;
  // Where focus was when recording began — re-checked right before typing, so a focus
  // change while speaking or transcribing refuses rather than typing into the wrong window.
  private target: ForegroundWindow | null = null;
  // The app's name for the notch ("Notepad"), from the target's title.
  private app: string | null = null;
  // M39c. What was heard and NOT typed (a refusal), held for "Copy what you said". Kept in main
  // and never sent to the page: the clipboard is written only on that click, and only with this.
  private untyped: string | null = null;

  private readonly maxRecordingMs: number;
  private readonly minClipMs: number;
  private readonly press: DictationPressLink | null;

  constructor(
    private readonly shell: DictationShell,
    private readonly transcriber: Transcriber,
    private readonly injector: InputInjector,
    options: DictationSessionOptions = {},
    private readonly log: Log = (line) => console.log(line),
  ) {
    this.maxRecordingMs = options.maxRecordingMs ?? DEFAULT_MAX_RECORDING_MS;
    this.minClipMs = options.minClipMs ?? DEFAULT_MIN_CLIP_MS;
    this.press = options.realtime ?? null;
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
    this.untyped = null;
    try {
      this.target = await this.injector.getForegroundWindow();
    } catch {
      this.target = null;
    }
    this.app = appNameFromTitle(this.target?.title ?? null);

    // M39 live 3.6 (P9). A window run as administrator: Windows gives this app no keys while it is
    // in front, so Enter could not finish a recording (it ran to the cap), and it would block the
    // typing anyway. Refused before the microphone opens; nothing is recorded or held.
    if (this.target?.aboveUs === true) {
      this.end({ kind: "elevated", app: this.app }, "refused, the window runs as administrator");
      return;
    }

    this.enter("recording");
    this.press?.begin();
    this.shell.armStopKey(() => this.finish());
    this.shell.showDictation({ kind: "dictating", app: this.app });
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
        this.shell.showDictation({ kind: "warning", app: this.app });
      }
    }, warningDelay);

    try {
      await this.shell.startRecording();
    } catch (error) {
      if (this.is("recording")) {
        this.end({ kind: "failed", sentence: `Couldn't start recording: ${messageOf(error)}` }, "the microphone did not start");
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
    this.shell.showDictation({ kind: "transcribing" });

    const clip = wasStopped ? this.heldClip : await this.stopRecording();
    this.heldClip = null;
    if (!clip) return;

    if (clip.durationMs < this.minClipMs || clip.wav.byteLength === 0) {
      this.end({ kind: "nothing" }, "nothing heard");
      return;
    }

    let transcript: string;
    try {
      transcript = await this.transcriber.transcribe(clip);
    } catch (error) {
      this.end({ kind: "failed", sentence: `Couldn't transcribe that: ${messageOf(error)}` }, "the transcription failed");
      return;
    }

    const text = transcript.trim();
    if (text.length === 0) {
      this.end({ kind: "nothing" }, "nothing heard");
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
      // Checked before any key is sent, so here it is KNOWN that nothing was typed.
      this.untyped = text;
      this.end({ kind: "refused", reason: "focusMoved", detail: null }, "refused, focus moved before typing");
      return;
    }

    this.enter("inserting");
    this.shell.showDictation({ kind: "inserting", app: this.app });
    try {
      await this.injector.typeText(text);
    } catch (error) {
      // NOT "nothing was typed": the host types a character at a time, and a block partway
      // through, or a timeout, may have left some of it in the window. Its own sentence says how
      // far it got, and is shown as it is (M39c; until then "Nothing was typed." was added to it,
      // which a partial block made untrue).
      this.untyped = text;
      this.end({ kind: "refused", reason: "typingFailed", detail: messageOf(error) }, "refused, typing failed");
      return;
    }

    const words = countWords(text);
    this.end({ kind: "typed", words, app: this.app }, `typed ${words} ${words === 1 ? "word" : "words"}`);
  }

  // "Copy what you said", after a refusal: the text that was heard and not typed goes on the
  // clipboard, on this click and no other way. False when there is nothing held (no refusal, or a
  // new dictation has started since), or when the clipboard could not
  // be written: the button must never say "Copied" for that.
  async copyUntyped(): Promise<boolean> {
    const text = this.untyped;
    if (text === null) return false;
    try {
      await this.shell.copyToClipboard(text);
    } catch {
      this.log("[dictate] the clipboard could not be written: nothing was copied");
      return false;
    }
    this.log(`[dictate] copied what was said to the clipboard (${text.length} characters)`);
    return true;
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
    this.untyped = null;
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
    this.shell.showDictation({ kind: "paused", seconds: Math.round(this.maxRecordingMs / 1000) });
  }

  private async stopRecording(): Promise<AudioClip | null> {
    try {
      return await this.shell.stopRecording();
    } catch (error) {
      this.end({ kind: "failed", sentence: `Couldn't finish recording: ${messageOf(error)}` }, "the recording did not finish");
      return null;
    }
  }

  // Every ending: back to idle (which disarms Enter), the ending drawn, and one log line saying
  // how it ended.
  private end(view: DictationView, how: string): void {
    this.enter("idle");
    this.shell.showDictation(view);
    this.log(`[dictate] ${how}`);
  }

  private enter(state: VoiceState): void {
    if (this.capTimer !== null) {
      clearTimeout(this.capTimer);
      this.capTimer = null;
    }
    if (this.warningTimer !== null) {
      clearTimeout(this.warningTimer);
      this.warningTimer = null;
    }
    this.state = state;
    // No `detail`: the bar would take it as the words of an instruction (M39b puts heard words in
    // the box), and dictated words are not one.
    this.shell.showVoiceState(state);
    // The single centralized disarm point: every exit path (a successful finish(), every
    // end() failure branch, and abandon()) already funnels through enter("idle"), so
    // this one line covers all of them — no per-call-site disarming needed. armStopKey()
    // itself is idempotent, so there's no matching "arm on entering recording" needed here;
    // begin() arms it once, directly, at the one place a fresh recording actually starts.
    if (state === "idle") {
      this.shell.disarmStopKey();
      // M41f. The same single point closes the dictation's press, on every ending.
      this.press?.close();
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
