import { captionsFor, splitForSpeech } from "../../core/speech.ts";
import { wavDurationMs } from "./playbackLimit.ts";
import { formatSpeechTiming } from "../../core/timing.ts";
import type { SubmitMark } from "../../core/timing.ts";
import type { SpeechSynthesizer } from "../../core/types.ts";
import type { SpeechShell } from "./SpeechShell.ts";

// Saying things, one at a time, and shutting up the instant you want to talk (M14).
//
// The same shape as VoiceSession and DictationSession — a small state machine in the main
// process, no electron import, fully testable headless — but with the opposite job: those two
// turn sound into text, this turns text into sound.
//
//   idle ──speak()──► synthesizing ──► playing ──► idle
//                          │              │
//                          └──stop()──────┴──► idle (queue cleared, nothing said)
//
// TWO PROPERTIES DO ALL THE WORK HERE.
//
// 1. `speak()` RETURNS IMMEDIATELY. It queues; it does not wait for audio. A `caution` tool
//    narrates and then acts, and if speaking blocked, the app would announce "opening the reply
//    box" and then sit there for two seconds doing nothing before opening it. The announcement
//    is meant to overlap the action — that is what "narrate while acting" means.
//
// 2. `stop()` IS INSTANT AND TOTAL. It clears the queue, stops what is playing, and invalidates
//    work already in flight. This is the barge-in path, and it is not a nicety: the instruction
//    hotkey opens the command bar AND the microphone in the same moment (spec §4a), so an app
//    still talking would be transcribed by whisper into the user's own instruction. "Keep
//    speaking while listening" is not a worse UX, it is a correctness bug.
//
// Nothing here is lost when it is cut off, which is what makes barge-in safe rather than
// destructive: the full text is already on screen (§4d's two-representations decision). Speech
// is the disposable channel.

// If this many utterances are waiting, the app is talking far more than anyone is listening to.
// The OLDEST unsaid ones are dropped rather than the newest: at that point the most recent thing
// is the one still worth hearing, and reading out a backlog is exactly the behaviour "brief
// unless asked" exists to prevent.
const DEFAULT_MAX_QUEUED = 8;

// How long an utterance may sit unsaid before it is dropped instead of spoken.
//
// This is a CORRECTNESS rule, not a performance workaround, and the difference matters. Speech
// describes a moment: "there's a confirmation waiting" is true while the dialog is up and false
// the instant it is answered. A queue that always drains eventually will happily announce a
// state the world has already left — which is what live testing found, hearing the app refer to
// a dialog that had been cancelled five seconds earlier.
//
// Latency is what makes it VISIBLE (the engine reloads its model on every invocation, measured
// at roughly five seconds), but a faster engine would only shrink the window, not close it. The
// fix for the latency is a persistent process, and that is a separate change; the fix for
// saying stale things is to stop saying them.
//
// WHAT COUNTS AS WAITING (M24). Time spent behind a clip that is PLAYING does not age an
// utterance; time spent with nothing playing — a synthesis backlog, the gap between clips — does.
// The rule was written when every clip was cut at 15 s, so waiting behind one was short. Once a
// clip plays to its end, a "Sent." queued during a 30 s read-out would be dropped as stale for no
// reason but the length of what came before it: the world did not move on, the user was
// listening. A barge-in still clears the queue outright (`stop()`), which is what handles "the
// user has moved on" while something is playing.
const DEFAULT_STALE_AFTER_MS = 8_000;

export interface SpeechSessionOptions {
  maxQueued?: number;
  staleAfterMs?: number;
  // Injectable clock, the same seam DraftStore.get(now) and SpeechStore.take(now) already use,
  // so the staleness rule is provable without a test that waits eight seconds.
  now?: () => number;
  // Where a synthesis failure is reported. Injected rather than hardcoded because the honest
  // channel for "I cannot speak" is the screen, and only main.ts knows how to reach it.
  onFailure?: (message: string) => void;
  // M37a. Where Enter was last marked (the hotkey sets it), and where each played utterance's
  // timing line goes: its synthesis time, and for the first one after an Enter, the time from
  // that Enter to the sound starting (core/timing.ts). Both absent: nothing is reported.
  submitted?: SubmitMark;
  onTiming?: (line: string) => void;
  // M37b. The sentence being heard, as it starts to play, and null once the voice stops (the
  // queue ran dry, or a barge-in). main.ts sends it to the bar as a caption.
  // M39b: with its clip's length in ms, read from the WAV header (null when the header cannot be
  // read), so the notch can light its words as they are said (core/notch/wordTiming.ts).
  onSpeaking?: (text: string | null, clipMs: number | null) => void;
}

// One `speak()` call: its sentences, played in order as one unit (M37b).
interface Utterance {
  parts: string[];
  // What the bar shows while each part plays: the part as written where it has a written twin
  // (M37 finding 3), else the part itself. Same length as `parts`.
  captions: string[];
  at: number;
  playedAt: number;
}

// A synthesis that never rejects, so one started ahead of its turn cannot surface as an
// unhandled rejection if the turn never comes (a barge-in, a failure before it).
type Synthesis = { wav: Uint8Array; ms: number } | { error: unknown };

export class SpeechSession {
  // Each utterance remembers WHEN it was queued, and how much playing had happened by then, so
  // its age can leave out the time it spent behind a clip that was still playing. One that has
  // been overtaken by events can be dropped instead of spoken. See DEFAULT_STALE_AFTER_MS above.
  private readonly queue: Utterance[] = [];
  // Whether a caption is up, so "the voice stopped" is reported once and only after a start.
  private captioned = false;
  private draining: Promise<void> | null = null;
  // Total time spent inside shell.play() so far, and when the clip playing now started (null
  // when nothing is playing). Together they say how much of any interval was spent playing.
  private playedMs = 0;
  private playingSince: number | null = null;
  // Bumped by every stop(). Work already in flight compares the value it started with against
  // this one; a mismatch means "you were interrupted, throw it away". A boolean flag could not
  // do this job — two barge-ins in quick succession have to invalidate two different utterances.
  private generation = 0;
  // Whether the last synthesis attempt failed. A misconfigured engine fails on EVERY utterance,
  // and reporting each one would bury the screen in the same message; reporting none would make
  // a broken speaker indistinguishable from a quiet one, which is this project's least favourite
  // failure mode (a dead hotkey looks exactly like a broken app — spec §4a).
  private reportedFailure = false;

  private readonly maxQueued: number;
  private readonly staleAfterMs: number;
  private readonly now: () => number;
  private readonly onFailure: (message: string) => void;
  private readonly submitted: SubmitMark | undefined;
  private readonly onTiming: ((line: string) => void) | undefined;
  private readonly onSpeaking: ((text: string | null, clipMs: number | null) => void) | undefined;

  constructor(
    private readonly shell: SpeechShell,
    private readonly synthesizer: SpeechSynthesizer,
    options: SpeechSessionOptions = {},
  ) {
    this.maxQueued = options.maxQueued ?? DEFAULT_MAX_QUEUED;
    this.staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
    this.now = options.now ?? Date.now;
    this.onFailure =
      options.onFailure ??
      ((message) => console.error(`[SpeechSession] ${message}`));
    this.submitted = options.submitted;
    this.onTiming = options.onTiming;
    this.onSpeaking = options.onSpeaking;
  }

  // Is anything queued or being said right now? The shell asks, so it can avoid hiding the bar
  // out from under an utterance the user is still hearing.
  isSpeaking(): boolean {
    return this.draining !== null;
  }

  // Queue one utterance. Deliberately `void`, not `Promise<void>` — see property 1 above. A
  // caller that awaited this would reintroduce exactly the blocking it exists to avoid.
  //
  // M37b: one clip per sentence (core/speech.ts `splitForSpeech`), so the first sentence can be
  // heard while the rest are still being made. The sentences stay one utterance: one entry in the
  // queue, aged and dropped as a whole.
  //
  // `shown` is the written text `text` was derived from, for the captions only; never spoken.
  speak(text: string, shown?: string): void {
    const parts = splitForSpeech(text);
    if (parts.length === 0) return; // the engine exits non-zero on empty input

    this.queue.push({ parts, captions: captionsFor(parts, shown), at: this.now(), playedAt: this.playedSoFar() });
    while (this.queue.length > this.maxQueued) this.queue.shift();

    if (this.draining === null) {
      this.draining = this.drain().finally(() => {
        this.draining = null;
      });
    }
  }

  // Barge-in. Everything unsaid is dropped, what is playing is cut off, and anything mid-flight
  // is invalidated. Safe to call when nothing is happening.
  stop(): void {
    this.generation += 1;
    this.queue.length = 0;
    this.shell.stopPlayback();
    this.caption(null);
  }

  // Test seam: wait for the queue to empty. Production never needs this — nothing is allowed to
  // block on speech — which is exactly why it has to be exposed for the tests that assert what
  // was said.
  async settled(): Promise<void> {
    while (this.draining !== null) await this.draining;
  }

  private async drain(): Promise<void> {
    while (this.queue.length > 0) {
      const queued = this.queue.shift();
      if (queued === undefined) break;

      // Overtaken by events while it waited. Saying it now would describe a world that has
      // already moved on, which is worse than saying nothing. Time behind a playing clip is
      // not waiting (M24).
      if (this.ageOf(queued) > this.staleAfterMs) continue;
      await this.say(queued.parts, queued.captions);
    }
    this.caption(null);
  }

  // One utterance's sentences, in order. Each sentence's synthesis is started as the one before
  // it starts to PLAY (M37b), so the engine works while the person listens: the gap between
  // sentences is whatever synthesis outlasts playback, not all of it.
  private async say(parts: string[], captions: string[]): Promise<void> {
    const mine = this.generation;
    let timed = false;
    let next: Promise<Synthesis> | null = this.synthesize(parts[0]!);

    for (let i = 0; i < parts.length && next !== null; i += 1) {
      const result = await next;
      next = null;

      // Interrupted while the engine was working. Playing this now would be the app answering a
      // question the user has already moved on from — the audio equivalent of a stale write.
      // The rest of the utterance goes with it.
      if (mine !== this.generation) return;

      const following = parts[i + 1];
      if ("error" in result) {
        // One bad sentence must not wedge everything behind it. This is M12's lesson from the
        // other side: there, a short SendInput return had to become a loud error rather than a
        // silent partial write; here, a failure has to be loud AND survivable, because the next
        // thing in the queue may be a confirm question.
        this.report(messageOf(result.error));
        if (following !== undefined) next = this.synthesize(following);
        continue;
      }

      // The next sentence is made while this one plays.
      if (following !== undefined) next = this.synthesize(following);

      this.reportedFailure = false;
      this.playingSince = this.now();
      // M37a. Reported as it starts to play — the moment the person hears it — once per
      // utterance, for its first sentence that plays: one cut off above never uses up the Enter
      // mark.
      if (!timed) {
        timed = true;
        this.onTiming?.(formatSpeechTiming(result.ms, this.submitted?.take(this.playingSince) ?? null));
      }
      this.caption(captions[i] ?? parts[i]!, wavDurationMs(result.wav));
      try {
        await this.shell.play(result.wav);
      } catch (error) {
        // The contract says play() resolves rather than rejects, but a shell is real code and
        // this loop is the one thing that must not die.
        this.report(messageOf(error));
      } finally {
        this.playedMs += this.now() - this.playingSince;
        this.playingSince = null;
      }
    }
  }

  private synthesize(text: string): Promise<Synthesis> {
    const started = this.now();
    return this.synthesizer.synthesize(text).then(
      (wav) => ({ wav, ms: this.now() - started }),
      (error: unknown) => ({ error }),
    );
  }

  private caption(text: string | null, clipMs: number | null = null): void {
    if (text === null && !this.captioned) return;
    this.captioned = text !== null;
    this.onSpeaking?.(text, text === null ? null : clipMs);
  }

  private playedSoFar(): number {
    return this.playedMs + (this.playingSince === null ? 0 : this.now() - this.playingSince);
  }

  // How long this utterance has waited, not counting time spent behind a clip that was playing.
  private ageOf(queued: { at: number; playedAt: number }): number {
    return this.now() - queued.at - (this.playedSoFar() - queued.playedAt);
  }

  private report(message: string): void {
    if (this.reportedFailure) return;
    this.reportedFailure = true;
    this.onFailure(`Couldn't say that out loud: ${message}`);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
